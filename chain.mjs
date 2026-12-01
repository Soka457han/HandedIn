// chain.mjs - Handed In on the QoreChain diana testnet: accounts, EVM windows, EVM sends, dry runs.
// Broadcast, window and deploy plumbing copied and trimmed from our PocketQ repo (pocketq.mjs).
// Never prints key material.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { StargateClient } from "@cosmjs/stargate";
import { createPublicClient, createWalletClient, defineChain, http, decodeErrorResult } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { EthNativeSigner, deriveUnifiedAccount, openEvmWindowMsg } from "@qorechain/sdk";
import { evmWindowCost, evmWindowStatus } from "@qorechain/evm";

export const CHAIN_ID = "qorechain-diana";
export const REST = process.env.QORE_REST ?? "https://api-testnet.qore.host";
export const RPC = process.env.QORE_RPC ?? "https://rpc-testnet.qore.host";
export const EVM_RPC = process.env.QORE_EVM_RPC ?? "https://evm-testnet.qore.host";
export const EXPLORER = "https://explore.qore.network/tx/";
export const RECEIPTS = "qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8";
// Keys live outside the repo. teacher.env pays for deploy and teacher commands; relay.env pays for hand-ins.
export const DIR = process.env.HANDEDIN_DIR ?? join(homedir(), ".config", "handedin");
export const TEACHER_ENV = join(DIR, "teacher.env");
export const RELAY_ENV = join(DIR, "relay.env");
export const TEACHER_SIGN = join(DIR, "teacher-sign.key");
export const STUDENTS = join(DIR, "students");
const DEPLOY = new URL("deployments.json", import.meta.url);
const ARTIFACT = new URL("artifacts/contracts/HandIn.sol/HandIn.json", import.meta.url);
// The fee cap every EVM send uses, so window budgets (gas x cap) match what the chain admits. Base fee is 100 gwei.
export const FEE_CAP = 250_000_000_000n;

export const diana = defineChain({
  id: 9800, name: "QoreChain diana testnet",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: [EVM_RPC] } },
});
export const pub = createPublicClient({ chain: diana, transport: http(undefined, { timeout: 8_000, retryCount: 1 }) });

export const artifact = () => {
  if (!existsSync(ARTIFACT)) throw new Error('contract not compiled yet: run "npm run build" first');
  return JSON.parse(readFileSync(ARTIFACT, "utf8"));
};

export const readEnv = (file) => {
  if (!existsSync(file)) throw new Error(`missing ${file}: run "node handin.mjs init" first`);
  return Object.fromEntries(readFileSync(file, "utf8").split("\n").filter((l) => /^[A-Z0-9_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^"(.*)"$/, "$1")]));
};
export const teacher = () => deriveUnifiedAccount(readEnv(TEACHER_ENV).TEACHER_MNEMONIC, 0);
export const relay = () => deriveUnifiedAccount(readEnv(RELAY_ENV).RELAY_MNEMONIC, 0);

export const deployment = () => (existsSync(DEPLOY) ? JSON.parse(readFileSync(DEPLOY, "utf8")) : null);
export const saveDeployment = (d) => writeFileSync(DEPLOY, JSON.stringify(d, null, 2) + "\n");
export const contractAddress = () => {
  const d = deployment();
  if (!d?.contract) throw new Error('no contract yet: run "node handin.mjs deploy"');
  return d.contract;
};
/** The account the Native contract records as the receipt's sender; known after the first real hand-in. */
export const nativeSender = () => deployment()?.nativeSender ?? null;

export async function getJson(path) {
  const r = await fetch(`${REST}${path}`);
  return r.status === 200 ? r.json() : null;
}

export async function balanceQor(cosmos) {
  const b = await getJson(`/cosmos/bank/v1beta1/balances/${cosmos}`);
  return Number(b?.balances?.find((x) => x.denom === "uqor")?.amount ?? 0) / 1e6;
}

// Sign with the account's keys and broadcast on the native lane.
// mode "classical" is only for the one-time ML-DSA key registration.
export async function broadcast(acc, messages, memo, mode = "hybrid") {
  const a = await getJson(`/cosmos/auth/v1beta1/accounts/${acc.cosmos}`);
  if (!a?.account) throw new Error(`${acc.cosmos} has no test QOR yet: fund it at https://dashboard.qorechain.io/faucet`);
  const base = a.account.base_account ?? a.account;
  const signer = new EthNativeSigner(acc, { signMode: mode, rest: REST });
  const transport = await StargateClient.connect(RPC);
  const req = { chainId: CHAIN_ID, accountNumber: BigInt(base.account_number ?? 0), sequence: BigInt(base.sequence ?? 0), memo, messages };
  try {
    let gasLimit = 1_500_000;
    try { const sim = await signer.simulate?.(transport, req); if (sim) gasLimit = Math.ceil(Number(sim) * 1.4); } catch { /* keep the default */ }
    // 0.1 uqor/gas is the testnet's minimum gas price.
    const fee = { amount: [{ denom: "uqor", amount: String(Math.ceil(gasLimit * 0.1)) }], gas: String(gasLimit) };
    return await signer.signAndBroadcast(transport, { ...req, fee });
  } finally { transport.disconnect(); }
}

export async function txEvents(hash) {
  for (let i = 0; i < 20; i++) {
    const t = await getJson(`/cosmos/tx/v1beta1/txs/${hash}`);
    if (t) return t.tx_response.events;
    await new Promise((s) => setTimeout(s, 3000));
  }
  return [];
}

/** The native transaction that carried an EVM transaction: the explorer looks transactions up by native hash. */
export async function nativeHash(evmHash) {
  const q = encodeURIComponent(`ethereum_tx.ethereumTxHash='${evmHash}'`);
  for (let i = 0; i < 10; i++) {
    const t = await getJson(`/cosmos/tx/v1beta1/txs?query=${q}`);
    const h = t?.tx_responses?.[0]?.txhash;
    if (h) return h;
    await new Promise((s) => setTimeout(s, 2000));
  }
  return null;
}

// BridgeCallFailed carries the bridge's own Error(string): show its text, not its hex.
const inner = (a) => { try { return /^0x08c379a0/.test(a) ? JSON.stringify(decodeErrorResult({ abi: [], data: a }).args[0]) : String(a); } catch { return String(a); } };
/** Name a HandIn revert in words, e.g. "TooLate()"; otherwise the text as is. */
export function handInError(text) {
  const data = String(text).match(/0x[0-9a-fA-F]{8,}/g)?.find((h) => h.length % 2 === 0);
  if (data) { try { const e = decodeErrorResult({ abi: artifact().abi, data }); return `${e.errorName}(${(e.args ?? []).map(inner).join(", ")})`; } catch { /* not ours */ } }
  return String(text);
}

/** eth_estimateGas for a call: { gas } if it would succeed, { reason } (decoded) if it would revert. Free. */
export async function dryRun(from, to, data) {
  try { return { gas: await pub.estimateGas({ account: from, to, data }) }; }
  catch (e) { return { reason: handInError(e?.walk?.((c) => typeof c?.data === "string")?.data ?? e?.shortMessage ?? "execution reverted") }; }
}

export const windowStatus = (acc) => evmWindowStatus({ rest: REST, address: acc.cosmos });

/** Open an EVM window: `blocks` long, `maxTxs` sends of up to `gas` each, plus `qor` of value; `targets` scopes it. */
export async function openWindow(acc, { targets, maxTxs, blocks, gas = 1_600_000n, qor = 0 }) {
  const perTx = evmWindowCost({ gas: BigInt(gas), maxFeePerGas: FEE_CAP });
  const msg = openEvmWindowMsg({
    sender: acc.cosmos, blocks: BigInt(blocks), maxTxs: BigInt(maxTxs),
    maxValue: perTx * BigInt(maxTxs) + BigInt(Math.round(Number(qor) * 1e6)),
    ...(targets ? { allowedTargets: targets } : {}),
  });
  const res = await broadcast(acc, [msg], targets ? `open EVM window (${targets.join(",")} only)` : "open EVM window");
  if (!res.code) await txEvents(res.transactionHash); // opening advances the EVM nonce: wait until it is in a block
  return res;
}

const wallet = (acc) => createWalletClient({ account: privateKeyToAccount(acc.privateKey), chain: diana, transport: http(EVM_RPC) });
const why = (e) => String(e?.walk?.((c) => c?.details)?.details ?? e?.shortMessage ?? e?.message ?? e);

/** Wait for an EVM tx and find the native hash that carried it. */
async function settle(hash) {
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 90_000 });
  return { r, tx: await nativeHash(hash), evmTx: hash };
}

/**
 * Send an EVM call from `acc` inside its open window. No preflight: a doomed call still lands on chain (code 0,
 * ethereumTxFailed), which is what the drills want. `gas` defaults to the estimate plus 30%.
 * Returns { ok, tx (native hash), evmTx, reason, logs }.
 */
export async function sendEvm(acc, { to, data, gas }) {
  if (!gas) {
    const d = await dryRun(acc.evm, to, data);
    if (d.reason) return { ok: false, by: "dry run (no fee)", reason: d.reason };
    gas = (d.gas * 13n) / 10n;
  }
  let hash;
  try { hash = await wallet(acc).sendTransaction({ to, data, gas: BigInt(gas), maxFeePerGas: FEE_CAP, maxPriorityFeePerGas: 12_500_000_000n }); }
  catch (e) { return { ok: false, by: "chain (rejected before inclusion)", reason: why(e) }; }
  const { r, tx, evmTx } = await settle(hash);
  if (r.status === "success") return { ok: true, tx, evmTx, logs: r.logs, gasUsed: r.gasUsed };
  // The chain reports only "execution reverted"; replay the call (free) to name HandIn's error.
  return { ok: false, by: "chain", reason: (await dryRun(acc.evm, to, data)).reason ?? "execution reverted", tx, evmTx };
}

// estimateGas for the deploy on diana: 1,410,526 (2026-12-01)
/** Deploy HandIn from `acc` (needs an unscoped window: a scoped one refuses contract creation). */
export async function deployHandIn(acc, args) {
  const { abi, bytecode } = artifact();
  let hash;
  try { hash = await wallet(acc).deployContract({ abi, bytecode, args, gas: 2_000_000n, maxFeePerGas: FEE_CAP, maxPriorityFeePerGas: 12_500_000_000n }); }
  catch (e) { throw new Error(`${why(e)}\n  hint: open a window first ("node handin.mjs window open")`); }
  const { r, tx, evmTx } = await settle(hash);
  if (r.status !== "success") throw new Error(`deploy reverted: ${hash}`);
  return { contract: r.contractAddress, deployTx: tx, deployEvmTx: evmTx, deployBlock: Number(r.blockNumber) };
}
