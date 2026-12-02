// The Verify trust path and the relay's spending guard, against a stubbed testnet (fetch answers both the EVM
// JSON-RPC and the REST API, including the Native receipts contract), so the real chain.mjs code runs end to end.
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
const note = (h = fileHash, w = who, kind = "k") => `HANDIN a=100 ${kind}=${w.slice(2, 18)} h=${h.slice(2)}`;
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
  const seen = { ids: [], rpc: [] };
  globalThis.fetch = async (url, init) => {
    url = String(url);
    const reply = (x) => new Response(JSON.stringify(x));
    if (init?.body && !url.includes("/cosmos/") && !url.includes("/cosmwasm/")) {
      const { id, method, params } = JSON.parse(init.body);
      seen.rpc.push(method);
      const ok = (result) => reply({ jsonrpc: "2.0", id, result });
      if (method === "eth_blockNumber") return ok(toHex(chain.latest));
      if (method === "eth_getBlockByNumber") return ok({ number: params[0], timestamp: toHex(1_764_600_000n), hash: `0x${"22".repeat(32)}`, transactions: [] });
      if (method === "eth_getTransactionCount") {
        if (chain.noHistory && params[1] !== toHex(chain.latest)) return reply({ jsonrpc: "2.0", id, error: { code: -32000, message: "state pruned" } });
        return ok(toHex(params[1] === toHex(chain.latest) ? chain.txsNow ?? 0 : chain.txsDayAgo ?? 0));
      }
      return reply({ jsonrpc: "2.0", id, error: { code: -32601, message: method } });
    }
    if (url.includes("/cosmwasm/wasm/v1/contract/")) {
      const q = JSON.parse(atob(decodeURIComponent(url.split("/smart/")[1])));
      if (q.count) return reply({ data: { count: Math.max(0, ...Object.keys(chain.receipts ?? {}).map(Number)) } });
      seen.ids.push(q.receipt.id);
      return reply({ data: chain.receipts?.[q.receipt.id] ?? null });
    }
    if (url.includes("/cosmos/tx/v1beta1/txs?query=")) {
      const id = decodeURIComponent(url).match(/wasm\.id='(\d+)'/)?.[1];
      return reply({ tx_responses: [{ txhash: id ? `NATIVE${id}` : "NATIVE", timestamp: "2025-12-01T14:40:00Z", events: [] }] });
    }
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
  stubChain({ receipts: { 104: receipt(104, "qor1evil0000000000000000000000000000000000") } });
  assert.deepEqual(await findHandIn({ fileHash }), { found: false });
});

test("verify refuses a receipt whose note lacks this file's h=", async (t) => {
  t.after(() => { globalThis.fetch = real; });
  const { findHandIn } = await fresh();
  stubChain({ receipts: { 104: receipt(104, ours, `HANDIN a=100 k=${who.slice(2, 18)}`) } });
  assert.deepEqual(await findHandIn({ fileHash }), { found: false });
});

test("verify returns the earliest receipt for a file, counts later copies, and skips other people's ids", async (t) => {
  t.after(() => { globalThis.fetch = real; });
  const { findHandIn } = await fresh();
  const copier = `0x${"77".repeat(32)}`;
  // 105 is someone else's note on the shared Native contract; 103 is before HandIn v2 and never read
  const chain = { receipts: { 103: receipt(103), 104: receipt(104), 105: receipt(105, "qor1other", "MTR1 n=31"), 106: receipt(106, ours, note(fileHash, copier, "w")) } };
  const seen = stubChain(chain);
  const hit = await findHandIn({ fileHash });
  assert.deepEqual([hit.found, hit.id, hit.later, hit.assignment, hit.wallet, hit.tx, hit.time], [true, 104, 1, 100, false, "NATIVE104", "2025-12-01T14:40:00.000Z"]);
  assert.ok(!seen.ids.includes(103));
  // a different file's hash is not a match, whatever the receipts say
  assert.deepEqual(await findHandIn({ fileHash: `0x${"aa".repeat(32)}` }), { found: false });
  // receipts are read once: a second search asks only for the count
  seen.ids.length = 0;
  await findHandIn({ fileHash });
  assert.deepEqual(seen.ids, []);
});

test("verify with a student's key hash or wallet who returns that student's newest receipt", async (t) => {
  t.after(() => { globalThis.fetch = real; });
  const { findHandIn } = await fresh();
  const copier = `0x${"77".repeat(20)}${"0".repeat(24)}`; // a walletWho: the address padded to 32 bytes
  stubChain({ receipts: { 104: receipt(104), 105: receipt(105), 106: receipt(106, ours, note(fileHash, copier, "w")) } });
  assert.equal((await findHandIn({ fileHash, who })).id, 105);
  const w = await findHandIn({ fileHash, who: copier });
  assert.deepEqual([w.id, w.wallet, w.later], [106, true, undefined]);
  assert.equal((await findHandIn({ fileHash })).id, 104);
  assert.deepEqual(await findHandIn({ fileHash, who: `0x${"99".repeat(32)}` }), { found: false });
});

test("recentHandIns lists ours newest first and counts only ours in total", async (t) => {
  t.after(() => { globalThis.fetch = real; });
  const { recentHandIns } = await fresh();
  stubChain({ receipts: { 104: receipt(104), 105: receipt(105, "qor1other", "MTR1 n=31"), 106: receipt(106), 107: receipt(107, "qor1evil", note()) } });
  const r = await recentHandIns(1);
  assert.equal(r.total, 2);
  assert.deepEqual(r.receipts.map((x) => [x.id, x.who, x.fileHash, x.tx]), [[106, who.slice(0, 18), fileHash, "NATIVE106"]]);
});

test("with no nativeSender in deployments.json, receipts are trusted from HandIn's own account", async () => {
  const { contractAccount } = await fresh();
  assert.equal(contractAccount(D.contract), D.nativeSender);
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
