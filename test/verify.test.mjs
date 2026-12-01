// The Verify trust path and the relay's spending guard, against a stubbed testnet (fetch answers both the EVM
// JSON-RPC and the REST API), so the real chain.mjs code runs end to end.
import assert from "node:assert/strict";
import { test } from "node:test";
import { tmpdir } from "node:os";
import { readFileSync } from "node:fs";
import { encodeEventTopics, encodeAbiParameters, stringToHex, toHex } from "viem";
process.env.HANDEDIN_DIR = tmpdir() + "/handedin-test-no-keys";
delete process.env.RELAY_MNEMONIC;

const D = JSON.parse(readFileSync(new URL("../deployments.json", import.meta.url), "utf8"));
const ABI = JSON.parse(readFileSync(new URL("../abi.json", import.meta.url), "utf8"));
const START = BigInt(D.deployBlock);
const ours = D.nativeSender;
const fileHash = `0x${"c4".repeat(32)}`;
const who = `0x${"de".repeat(32)}`;
const note = (h = fileHash) => `HANDIN a=100 k=${who.slice(2, 18)} h=${h.slice(2)}`;
let n = 0;
/** A fresh chain.mjs, so each test starts with an empty log cache. */
const fresh = () => import(`../chain.mjs?test=${++n}`);

/** A HandedIn log as the RPC returns it, whose nativeReply names Native receipt `id`. */
function rawLog({ id, block, h = fileHash, w = who }) {
  return {
    address: D.contract, blockHash: `0x${"11".repeat(32)}`, blockNumber: toHex(block), logIndex: "0x0", removed: false,
    transactionHash: `0x${id.toString(16).padStart(64, "0")}`, transactionIndex: "0x0",
    topics: encodeEventTopics({ abi: ABI, eventName: "HandedIn", args: { id: 100n, who: w, fileHash: h } }),
    data: encodeAbiParameters([{ type: "bool" }, { type: "bytes" }], [false, stringToHex(JSON.stringify({ id }))]),
  };
}

/** Stub the testnet. `chain` holds what it answers; `seen` records getLogs ranges and window opens. */
function stubChain(chain) {
  const seen = { ranges: [], rpc: [] };
  globalThis.fetch = async (url, init) => {
    url = String(url);
    const reply = (x) => new Response(JSON.stringify(x));
    if (init?.body && !url.includes("/cosmos/") && !url.includes("/cosmwasm/")) {
      const { id, method, params } = JSON.parse(init.body);
      seen.rpc.push(method);
      const ok = (result) => reply({ jsonrpc: "2.0", id, result });
      if (method === "eth_blockNumber") return ok(toHex(chain.latest));
      if (method === "eth_getLogs") {
        const from = BigInt(params[0].fromBlock), to = BigInt(params[0].toBlock);
        seen.ranges.push([from - START, to - START]);
        return ok((chain.logs ?? []).filter((l) => BigInt(l.blockNumber) >= from && BigInt(l.blockNumber) <= to));
      }
      if (method === "eth_getBlockByNumber") return ok({ number: params[0], timestamp: toHex(1_764_600_000n), hash: `0x${"22".repeat(32)}`, transactions: [] });
      if (method === "eth_getTransactionCount") {
        if (chain.noHistory && params[1] !== toHex(chain.latest)) return reply({ jsonrpc: "2.0", id, error: { code: -32000, message: "state pruned" } });
        return ok(toHex(params[1] === toHex(chain.latest) ? chain.txsNow ?? 0 : chain.txsDayAgo ?? 0));
      }
      return reply({ jsonrpc: "2.0", id, error: { code: -32601, message: method } });
    }
    if (url.includes("/cosmwasm/wasm/v1/contract/")) {
      const q = JSON.parse(atob(decodeURIComponent(url.split("/smart/")[1])));
      return reply({ data: chain.receipts?.[q.receipt.id] ?? null });
    }
    if (url.includes("/cosmos/tx/v1beta1/txs?query=")) return reply({ tx_responses: [{ txhash: "NATIVE" }] });
    if (url.includes("/cosmos/bank/v1beta1/balances/")) return chain.balance === undefined ? new Response("down", { status: 500 }) : reply({ balances: [{ denom: "uqor", amount: String(chain.balance * 1e6) }] });
    if (url.includes("/qorechain/pqc/v1/evm_window/")) return reply(chain.window);
    throw new Error(`unexpected fetch ${url}`);
  };
  return seen;
}
const real = globalThis.fetch;
const receipt = (id, sender = ours, n_ = note()) => ({ id, sender, note: n_, height: 1 });

test("verify refuses a receipt from a look-alike sender", async (t) => {
  t.after(() => { globalThis.fetch = real; });
  const { findHandIn } = await fresh();
  stubChain({ latest: START + 100n, logs: [rawLog({ id: 5, block: START + 10n })], receipts: { 5: receipt(5, "qor1evil0000000000000000000000000000000000") } });
  assert.deepEqual(await findHandIn({ fileHash }), { found: false });
});

test("verify refuses a receipt whose note lacks this file's h=", async (t) => {
  t.after(() => { globalThis.fetch = real; });
  const { findHandIn } = await fresh();
  stubChain({ latest: START + 100n, logs: [rawLog({ id: 5, block: START + 10n })], receipts: { 5: receipt(5, ours, `HANDIN a=100 k=${who.slice(2, 18)}`) } });
  assert.deepEqual(await findHandIn({ fileHash }), { found: false });
});

test("verify returns the earliest good receipt for a file, counts later copies, and skips a look-alike", async (t) => {
  t.after(() => { globalThis.fetch = real; });
  const { findHandIn } = await fresh();
  const copier = `0x${"77".repeat(32)}`;
  const chain = { latest: START + 100n, logs: [rawLog({ id: 5, block: START + 10n }), rawLog({ id: 6, block: START + 20n, w: copier })], receipts: { 5: receipt(5), 6: receipt(6) } };
  stubChain(chain);
  const hit = await findHandIn({ fileHash });
  assert.deepEqual([hit.found, hit.id, hit.later, hit.assignment, hit.tx, hit.time], [true, 5, 1, 100, "NATIVE", "2025-12-01T14:40:00.000Z"]);
  // a different file's hash is not a match, whatever the receipts say
  assert.deepEqual(await findHandIn({ fileHash: `0x${"aa".repeat(32)}` }), { found: false });
  // the first receipt is a look-alike: the next good one is the earliest
  const { findHandIn: again } = await fresh();
  stubChain({ ...chain, receipts: { ...chain.receipts, 5: receipt(5, "qor1evil0000000000000000000000000000000000") } });
  const next = await again({ fileHash });
  assert.deepEqual([next.found, next.id, next.later], [true, 6, 0]);
});

test("verify with a student's key hash returns that student's newest receipt", async (t) => {
  t.after(() => { globalThis.fetch = real; });
  const { findHandIn } = await fresh();
  const copier = `0x${"77".repeat(32)}`;
  stubChain({
    latest: START + 100n, receipts: { 5: receipt(5), 6: receipt(6), 7: receipt(7) },
    logs: [rawLog({ id: 5, block: START + 10n }), rawLog({ id: 6, block: START + 20n }), rawLog({ id: 7, block: START + 30n, w: copier })],
  });
  assert.equal((await findHandIn({ fileHash, who })).id, 6);
  assert.equal((await findHandIn({ fileHash, who: copier })).id, 7);
  assert.equal((await findHandIn({ fileHash })).id, 5);
});

test("with no nativeSender in deployments.json, receipts are trusted from HandIn's own account", async () => {
  const { contractAccount } = await fresh();
  assert.equal(contractAccount(D.contract), D.nativeSender);
});

test("the log search reads 10,000-block chunks once, and re-reads only the newest 30 blocks", async (t) => {
  t.after(() => { globalThis.fetch = real; });
  const { findHandIn } = await fresh();
  // the newest log is in the unsettled tail on the first search, and must neither be lost nor counted twice later
  const chain = { latest: START + 25_000n, logs: [rawLog({ id: 9, block: START + 24_990n })], receipts: { 9: receipt(9) } };
  const seen = stubChain(chain);
  assert.equal((await findHandIn({ fileHash })).id, 9);
  assert.deepEqual(seen.ranges, [[0n, 9_999n], [10_000n, 19_999n], [20_000n, 25_000n]]);
  seen.ranges.length = 0;
  chain.latest = START + 25_010n;
  assert.equal((await findHandIn({ fileHash })).id, 9);
  assert.deepEqual(seen.ranges, [[24_971n, 25_010n]]);
});

test("receiptFromLogs checks a just-sent hand-in's own log the same way", async (t) => {
  t.after(() => { globalThis.fetch = real; });
  const { receiptFromLogs } = await fresh();
  const log = rawLog({ id: 11, block: START + 5n });
  stubChain({ latest: START + 6n, receipts: { 11: receipt(11) } });
  const sent = [{ ...log, blockNumber: BigInt(log.blockNumber) }];
  assert.equal((await receiptFromLogs(sent, fileHash)).id, 11);
  assert.deepEqual(await receiptFromLogs([], fileHash), { found: false });
});

const acc = { cosmos: D.relay, evm: "0x331Bc2443eCBC19f62262B3Db19E3B81dD632150" };
const liveWindow = { found: true, live: true, opened_height: "1", expiry_height: "17281", max_txs: "40", used_txs: "1", max_value: "16000000", used_value: "400000", remaining_blocks: "9000", remaining_txs: "39", remaining_value: "15600000", native_only: false, allowed_targets: [D.contract] };
const noWindow = { ...liveWindow, found: false, live: false, remaining_blocks: "0", remaining_txs: "0", remaining_value: "" };
const opener = () => { const calls = []; return { calls, open: async (a, plan) => { calls.push(plan); return { code: 0, transactionHash: "OPENED" }; } }; };

test("ensureRelayWindow opens a window only when the current one can't take the send", async (t) => {
  t.after(() => { globalThis.fetch = real; });
  const { ensureRelayWindow, HANDIN_GAS } = await fresh();
  const o = opener();
  stubChain({ latest: START, balance: 60, window: liveWindow, txsNow: 12, txsDayAgo: 0 });
  assert.equal(await ensureRelayWindow(acc, HANDIN_GAS, o), null);
  assert.equal(o.calls.length, 0);
  stubChain({ latest: START, balance: 60, window: noWindow, txsNow: 12, txsDayAgo: 0 });
  assert.equal(await ensureRelayWindow(acc, HANDIN_GAS, o), "OPENED");
  assert.deepEqual(o.calls, [{ targets: [D.contract], maxTxs: 40, blocks: 17_280, gas: HANDIN_GAS }]);
});

test("ensureRelayWindow refuses to spend under the 30 QOR floor, past the daily cap, or when the balance can't be read", async (t) => {
  t.after(() => { globalThis.fetch = real; });
  const { ensureRelayWindow, HANDIN_GAS } = await fresh();
  const o = opener();
  let seen = stubChain({ latest: START, balance: 29.9, window: noWindow });
  await assert.rejects(ensureRelayWindow(acc, HANDIN_GAS, o), { name: "RelayBudget", message: /test QOR is used up for now/ });
  assert.ok(!seen.rpc.length, "no further query once the floor says no");
  stubChain({ latest: START + 60_000n, balance: 60, window: noWindow, txsNow: 100, txsDayAgo: 36 });
  await assert.rejects(ensureRelayWindow(acc, HANDIN_GAS, o), { name: "RelayBudget", message: /all its transactions for today/ });
  stubChain({ latest: START, window: noWindow });
  await assert.rejects(ensureRelayWindow(acc, HANDIN_GAS, o), /fetch failed/);
  assert.equal(o.calls.length, 0);
  // a node without the day-old state: the floor still holds, the send goes ahead
  stubChain({ latest: START + 60_000n, balance: 60, window: noWindow, txsNow: 100, noHistory: true });
  assert.equal(await ensureRelayWindow(acc, HANDIN_GAS, o), "OPENED");
});
