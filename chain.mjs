// chain.mjs - Handed In on the QoreChain diana testnet: accounts, EVM windows, EVM sends, dry runs.
// Broadcast, window and deploy plumbing copied and trimmed from our PocketQ repo (pocketq.mjs).
// Never prints key material.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { StargateClient } from "@cosmjs/stargate";
import { toBech32, fromHex } from "@cosmjs/encoding";
import { createPublicClient, createWalletClient, defineChain, http, decodeErrorResult, decodeEventLog, encodeFunctionData, hexToString } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { EthNativeSigner, deriveUnifiedAccount, openEvmWindowMsg } from "@qorechain/sdk";
import { evmWindowCost, evmWindowStatus, MAX_EVM_WINDOW_BLOCKS } from "@qorechain/evm";
import { smartQuery, findReceipt } from "./receipts.mjs";

export const CHAIN_ID = "qorechain-diana";
export const REST = process.env.QORE_REST ?? "https://api-testnet.qore.host";
export const RPC = process.env.QORE_RPC ?? "https://rpc-testnet.qore.host";
export const EVM_RPC = process.env.QORE_EVM_RPC ?? "https://evm-testnet.qore.host";
export const EXPLORER = "https://explore.qore.network/tx/";
/** A transaction on the explorer, opened on the testnet (the explorer reads ?network= and remembers it). */
export const txUrl = (hash) => `${EXPLORER}${hash}?network=testnet`;
export const RECEIPTS = "qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8";
// Keys live outside the repo. teacher.env pays for deploy and teacher commands; relay.env pays for hand-ins.
export const DIR = process.env.HANDEDIN_DIR ?? join(homedir(), ".config", "handedin");
export const TEACHER_ENV = join(DIR, "teacher.env");
export const RELAY_ENV = join(DIR, "relay.env");
export const TEACHER_SIGN = join(DIR, "teacher-sign.key");
export const STUDENTS = join(DIR, "students");
// The repo root. The Vercel build bundles this file into dist/, so step back up from there.
const HERE = new URL(".", import.meta.url);
const ROOT = HERE.pathname.endsWith("/dist/") ? new URL("..", HERE) : HERE;
const DEPLOY = new URL("deployments.json", ROOT);
const ARTIFACT = new URL("artifacts/contracts/HandIn.sol/HandIn.json", ROOT);
// abi.json is the committed copy of the compiled ABI, for hosts that don't compile (the Vercel site).
// test/abi.test.mjs fails if it drifts from the contract.
const ABI_FILE = new URL("abi.json", ROOT);
// The teacher's ML-DSA-87 public key (public; HandIn stores only its hash). The website's forged-command drill uses it.
export const TEACHER_PUB = new URL("teacher.pub", ROOT);
// The fee cap every EVM send uses, so window budgets (gas x cap) match what the chain admits. Base fee is 100 gwei.
export const FEE_CAP = 250_000_000_000n;
export const HANDIN_GAS = 1_600_000n; // pqcVerify 311,630 + cross-VM record 842,421 + calldata; testnet charges half the limit
export const COMMAND_GAS = 900_000n; // only for drills, which must land even though they revert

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
export const abi = () => (existsSync(ARTIFACT) ? artifact().abi : JSON.parse(readFileSync(ABI_FILE, "utf8")));

export const readEnv = (file) => {
  if (!existsSync(file)) throw new Error(`missing ${file}: run "node handin.mjs init" first`);
  return Object.fromEntries(readFileSync(file, "utf8").split("\n").filter((l) => /^[A-Z0-9_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^"(.*)"$/, "$1")]));
};
export const teacher = () => deriveUnifiedAccount(readEnv(TEACHER_ENV).TEACHER_MNEMONIC, 0);
// A host with no key files (the Vercel site) passes the relay's mnemonic as the RELAY_MNEMONIC environment variable.
// With neither, the local website says so plainly (a RelayBudget refusal is shown to the visitor as is).
const NO_RELAY = 'This server has no relay key, so it can\'t send hand-ins or drills. Verify still works. To send, run "node handin.mjs init" (see "Run your own class" in the README).';
const relayMnemonic = () => {
  const m = process.env.RELAY_MNEMONIC?.trim().replace(/^"(.*)"$/, "$1");
  if (m) return m;
  if (!existsSync(RELAY_ENV)) throw new RelayBudget(NO_RELAY);
  return readEnv(RELAY_ENV).RELAY_MNEMONIC;
};
let relayAcc = null; // derived once per process; a failed derivation is not kept
export const relay = () => (relayAcc ??= Promise.resolve().then(() => deriveUnifiedAccount(relayMnemonic(), 0)).catch((e) => { relayAcc = null; throw e; }));

export const deployment = () => (existsSync(DEPLOY) ? JSON.parse(readFileSync(DEPLOY, "utf8")) : null);
export const saveDeployment = (d) => writeFileSync(DEPLOY, JSON.stringify(d, null, 2) + "\n");
export const contractAddress = () => {
  const d = deployment();
  if (!d?.contract) throw new Error('no contract yet: run "node handin.mjs deploy"');
  return d.contract;
};
export const read = (fn, args) => pub.readContract({ address: contractAddress(), abi: abi(), functionName: fn, args });
export const call = (functionName, args) => encodeFunctionData({ abi: abi(), functionName, args });
/** An EVM address's account on the Native side (the same 20 bytes in bech32). */
export const contractAccount = (evm) => toBech32("qor", fromHex(evm.slice(2)));
/** The account the Native contract records as the receipt's sender: HandIn's own, unless deployments.json says otherwise. */
export const nativeSender = () => {
  const d = deployment();
  return d?.nativeSender ?? (d?.contract ? contractAccount(d.contract) : null);
};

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

/** Wait until a native tx is in a block: { code, rawLog, events }. Throws if it failed there or never showed up. */
export async function txEvents(hash) {
  for (let i = 0; i < 20; i++) {
    const t = await getJson(`/cosmos/tx/v1beta1/txs/${hash}`);
    if (t) {
      const { code, raw_log: rawLog, events } = t.tx_response;
      if (code) throw new Error(`tx ${hash} failed in its block: code ${code}: ${rawLog}`);
      return { code, rawLog, events };
    }
    await new Promise((s) => setTimeout(s, 3000));
  }
  throw new Error(`tx ${hash} is not in a block after 60 s; look it up at ${txUrl(hash)}`);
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
  if (data) { try { const e = decodeErrorResult({ abi: abi(), data }); return `${e.errorName}(${(e.args ?? []).map(inner).join(", ")})`; } catch { /* not ours */ } }
  return String(text);
}

/** eth_estimateGas for a call: { gas } if it would succeed, { reason } (decoded) if it would revert. Free. */
export async function dryRun(from, to, data) {
  try { return { gas: await pub.estimateGas({ account: from, to, data }) }; }
  catch (e) { return { reason: handInError(e?.walk?.((c) => typeof c?.data === "string")?.data ?? e?.shortMessage ?? "execution reverted") }; }
}

export const windowStatus = (acc) => evmWindowStatus({ rest: REST, address: acc.cosmos });

/**
 * Why a window can't admit a send of `gas`, with the command that fixes it; null if it can. Pure.
 * `w` is evmWindowStatus's result; `cmd` the handin.mjs window command for this account.
 */
export function windowAdvice(w, gas, cmd) {
  const fix = `: run "node handin.mjs ${cmd}"`;
  if (!w?.found) return `no EVM window is open${fix}`;
  if (!w.live || w.remainingBlocks <= 0n) return `the EVM window has expired${fix}`;
  if (w.remainingTxs <= 0n) return `the EVM window is used up${fix}`;
  const need = evmWindowCost({ gas: BigInt(gas), maxFeePerGas: FEE_CAP });
  if (w.remainingValue < need) return `the EVM window has ${w.remainingValue} uqor left, this send needs up to ${need}${fix}`;
  return null;
}
// The relay's window is "window relay"; the teacher's (for commands) is "window scoped".
const windowCmd = async (acc) => {
  try { return acc.cosmos === (await relay()).cosmos ? "window relay" : "window scoped"; } catch { return "window scoped"; }
};
/**
 * windowAdvice for this account, or null when its window can take the send. If the status query itself fails
 * (flaky REST), also null: the send goes ahead and the chain gives the real answer.
 */
export async function windowProblem(acc, gas) {
  let w;
  try { w = await windowStatus(acc); } catch { return null; }
  return windowAdvice(w, gas, await windowCmd(acc));
}

/** Open an EVM window: `blocks` long, `maxTxs` sends of up to `gas` each, plus `qor` of value; `targets` scopes it. */
export async function openWindow(acc, { targets, maxTxs, blocks, gas = 1_600_000n, qor = 0 }) {
  const perTx = evmWindowCost({ gas: BigInt(gas), maxFeePerGas: FEE_CAP });
  const msg = openEvmWindowMsg({
    sender: acc.cosmos, blocks: BigInt(blocks), maxTxs: BigInt(maxTxs),
    maxValue: perTx * BigInt(maxTxs) + BigInt(Math.round(Number(qor) * 1e6)),
    ...(targets ? { allowedTargets: targets } : {}),
  });
  const res = await broadcast(acc, [msg], targets ? `open EVM window (${targets.join(",")} only)` : "open EVM window");
  // Opening advances the EVM nonce, so wait until it is in a block; this also throws if it failed there.
  if (!res.code) await txEvents(res.transactionHash);
  return res;
}

/**
 * The relay's window: HandIn only, 40 sends, the longest the chain allows (17,280 blocks, about 7 hours on diana),
 * so a visitor rarely waits for a window to open. Same as "node handin.mjs window relay".
 */
export const relayWindow = () => ({ targets: [contractAddress()], maxTxs: 40, blocks: Number(MAX_EVM_WINDOW_BLOCKS), gas: HANDIN_GAS });

// The relay's spending limits, read from the chain, so they hold across every server instance.
export const RELAY_FLOOR_QOR = 30;
export const RELAY_DAY_TXS = 64; // 40 hand-ins and drills, plus the windows they need, in about 24 hours
const DAY_BLOCKS = 59_000n; // about 24 hours at diana's 0.68 blocks a second
/** Thrown when the relay must not spend: its message is for the visitor. */
export class RelayBudget extends Error { name = "RelayBudget"; }
/**
 * Refuses (RelayBudget) when the relay's balance is under the floor, or when it has already sent RELAY_DAY_TXS
 * transactions in the last ~24 h (its nonce now minus its nonce a day of blocks ago). An unreadable balance refuses.
 */
export async function relayBudget(acc) {
  const b = await getJson(`/cosmos/bank/v1beta1/balances/${acc.cosmos}`);
  if (!b) throw new Error("fetch failed: the relay's balance can't be read");
  if (Number(b.balances?.find((x) => x.denom === "uqor")?.amount ?? 0) / 1e6 < RELAY_FLOOR_QOR) {
    throw new RelayBudget("The demo's test QOR is used up for now. Try again later, or run Handed In yourself from the repo.");
  }
  let sent = null;
  try {
    const n = await pub.getBlockNumber({ cacheTime: 0 });
    const [now, then] = await Promise.all([n, n > DAY_BLOCKS ? n - DAY_BLOCKS : 0n].map((blockNumber) => pub.getTransactionCount({ address: acc.evm, blockNumber })));
    sent = now - then;
  } catch { /* a node without that history: the per-process limits and the floor still apply */ }
  if (sent !== null && sent >= RELAY_DAY_TXS) throw new RelayBudget("The demo relay has sent all its transactions for today. Try again tomorrow, or use Verify.");
}
/**
 * Before any relay send: check the budget, then open a fresh relay window (and wait for its block) when the current
 * one can't take a send of `gas`. Returns the opening tx hash, or null when the window was fine.
 */
export async function ensureRelayWindow(acc, gas, { open = openWindow } = {}) {
  await relayBudget(acc);
  if (!(await windowProblem(acc, gas))) return null;
  const res = await open(acc, relayWindow());
  if (res.code) throw new Error(`could not open the relay's EVM window: code ${res.code}: ${res.rawLog}`);
  return res.transactionHash;
}

const wallet = (acc) => createWalletClient({ account: privateKeyToAccount(acc.privateKey), chain: diana, transport: http(EVM_RPC) });
const why = (e) => String(e?.walk?.((c) => c?.details)?.details ?? e?.shortMessage ?? e?.message ?? e);

/** Wait for an EVM tx and find the native hash that carried it. */
async function settle(hash) {
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 90_000 });
  return { r, tx: await nativeHash(hash), evmTx: hash };
}

/**
 * Send an EVM call from `acc` inside its open window. With no `gas`, a dry run (estimate plus 30%) comes first
 * and a doomed call is refused for no fee; with `gas` there is no dry run, so a doomed call still lands on chain
 * (code 0, ethereumTxFailed), which is what the drills want. Either way the window is checked first.
 * Returns { ok, tx (native hash), evmTx, reason, logs }.
 */
export async function sendEvm(acc, { to, data, gas }) {
  if (!gas) {
    const d = await dryRun(acc.evm, to, data);
    if (d.reason) return { ok: false, by: "dry run (no fee)", reason: d.reason };
    gas = (d.gas * 13n) / 10n;
  }
  // A send the window can't admit is rejected before inclusion anyway: say so plainly, for no fee.
  const problem = await windowProblem(acc, gas);
  if (problem) return { ok: false, by: "window check (no fee)", reason: problem };
  let hash;
  try { hash = await wallet(acc).sendTransaction({ to, data, gas: BigInt(gas), maxFeePerGas: FEE_CAP, maxPriorityFeePerGas: 12_500_000_000n }); }
  catch (e) {
    const hint = await windowProblem(acc, gas);
    return { ok: false, by: "chain (rejected before inclusion)", reason: `${why(e)}${hint ? ` | ${hint}` : ""}` };
  }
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

/** A HandedIn log's receipt, if the Native receipts contract agrees: HandIn's own sender and this file's h=. */
async function checkReceipt(log, fileHash) {
  let reply;
  try { reply = JSON.parse(hexToString(log.args.nativeReply)); } catch { return null; }
  if (!Number.isSafeInteger(reply?.id)) return null;
  const data = await smartQuery(REST, RECEIPTS, { receipt: { id: reply.id } });
  const r = data?.receipt ?? data;
  if (!r || !findReceipt([r], { fileHash, sender: nativeSender() })) return null;
  const [block, tx] = await Promise.all([pub.getBlock({ blockNumber: log.blockNumber }), nativeHash(log.transactionHash)]);
  return {
    found: true, id: r.id, height: r.height, time: new Date(Number(block.timestamp) * 1000).toISOString(), tx, evmTx: log.transactionHash,
    assignment: Number(log.args.id), wallet: log.args.wallet, note: r.note,
  };
}

/** The receipt a just-sent hand-in made, from its own transaction's logs (no log search, so no RPC lag). */
export async function receiptFromLogs(logs, fileHash) {
  for (const l of logs ?? []) {
    let e;
    try { e = decodeEventLog({ abi: abi(), data: l.data, topics: l.topics }); } catch { continue; }
    if (e.eventName !== "HandedIn") continue;
    // the Native query can trail the EVM side by a block; ask again briefly
    for (let i = 0; i < 4; i++) {
      const r = await checkReceipt({ ...l, args: e.args }, fileHash.toLowerCase()).catch(() => null);
      if (r) return r;
      await new Promise((s) => setTimeout(s, 2000));
    }
  }
  return { found: false };
}

// Native receipts are final, so each one we read (and its tx and time) is kept for the life of the process.
const byId = new Map(), details = new Map();
/** A note "HANDIN a=<id> k=|w=<16 hex> h=<64 hex>" as { assignment, wallet, who16, fileHash }, or null. */
export function parseNote(note) {
  const m = /^HANDIN a=(\d+) ([kw])=([0-9a-f]{16}) h=([0-9a-f]{64})$/.exec(String(note));
  return m && { assignment: Number(m[1]), wallet: m[2] === "w", who16: m[3], fileHash: `0x${m[4]}` };
}
/**
 * Every receipt HandIn wrote, oldest first, read by id from the Native contract (ids are global: anyone can post to
 * it, so only receipts from HandIn's own account with a well-formed note count). Covers both lanes: the relay's EVM
 * sends and QoreX's native MsgCrossVMCall, which leaves no EVM log.
 */
async function ourReceipts() {
  const first = deployment()?.firstReceiptId ?? 1, sender = nativeSender();
  const { count } = await smartQuery(REST, RECEIPTS, { count: {} });
  const ids = [];
  for (let i = first; i <= count; i++) if (!byId.has(i)) ids.push(i);
  await Promise.all(ids.map(async (i) => {
    const d = await smartQuery(REST, RECEIPTS, { receipt: { id: i } }).catch(() => null); // a failed read is retried next time
    const r = d?.receipt ?? d;
    const p = r?.sender === sender && parseNote(r.note);
    if (r?.id === i) byId.set(i, p ? { ...r, ...p } : false);
  }));
  return [...byId.values()].filter(Boolean).sort((x, y) => x.id - y.id);
}
/** Where a receipt was written: { tx, evmTx?, time }. The tx search finds the native tx by its wasm event. */
async function located(r) {
  if (details.has(r.id)) return details.get(r.id);
  const q = encodeURIComponent(`wasm._contract_address='${RECEIPTS}' AND wasm.id='${r.id}'`);
  const t = (await getJson(`/cosmos/tx/v1beta1/txs?query=${q}`).catch(() => null))?.tx_responses?.[0];
  const evmTx = t?.events?.find((e) => e.type === "ethereum_tx")?.attributes?.find((a) => a.key === "ethereumTxHash")?.value;
  let time = t?.timestamp;
  if (!time) time = (await getJson(`/cosmos/base/tendermint/v1beta1/blocks/${r.height}`).catch(() => null))?.block?.header?.time;
  const out = { tx: t?.txhash ?? null, ...(evmTx ? { evmTx } : {}), time: time ? new Date(time).toISOString() : null };
  if (out.tx && out.time) details.set(r.id, out); // an indexer that hasn't caught up is asked again next time
  return out;
}
const shaped = async (r) => ({
  found: true, id: r.id, height: r.height, ...(await located(r)), assignment: r.assignment, wallet: r.wallet,
  note: r.note, who: `0x${r.who16}`, fileHash: r.fileHash,
});

/**
 * The Handed In receipt for a file's sha256 (optionally only for assignment `id`). With only the file, the earliest
 * receipt, so a later copy of the same bytes can't hide the first hand-in; `later` counts the copies after it.
 * With a student key hash or wallet `who`, that student's newest receipt (matched on the note's 16-hex k= or w=).
 * { found: false } or { found: true, id, height, time, tx, evmTx?, assignment, wallet, note, later }.
 */
export async function findHandIn({ fileHash, id, who }) {
  const h = fileHash.toLowerCase(), k = who?.toLowerCase().slice(2, 18);
  const hits = (await ourReceipts()).filter((r) => r.fileHash === h && (id == null || r.assignment === Number(id)) && (!k || r.who16 === k));
  if (!hits.length) return { found: false };
  return k ? shaped(hits.at(-1)) : { ...(await shaped(hits[0])), later: hits.length - 1 };
}

/** The newest `limit` hand-ins, newest first; `total` counts every receipt HandIn wrote. */
export async function recentHandIns(limit = 24) {
  const all = await ourReceipts();
  return { total: all.length, receipts: await Promise.all(all.slice(-limit).reverse().map(shaped)) };
}
