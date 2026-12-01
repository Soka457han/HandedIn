import assert from "node:assert/strict";
import { test } from "node:test";
import { tmpdir } from "node:os";
// No real keys in tests: an empty key folder, so every account maps to the "window scoped" advice.
process.env.HANDEDIN_DIR = tmpdir() + "/handedin-test-no-keys";
delete process.env.RELAY_MNEMONIC;
const { windowAdvice, windowProblem, txEvents, relay } = await import("../chain.mjs");

test("with no relay key, relay() refuses with a plain RelayBudget message the website can show", async () => {
  await assert.rejects(relay(), { name: "RelayBudget", message: /no relay key, so it can't send hand-ins or drills\. Verify still works/ });
});

const live = { found: true, live: true, remainingBlocks: 900n, remainingTxs: 3n, remainingValue: 2_000_000n };

test("windowAdvice names the fix when the window can't take the send, and stays quiet when it can", () => {
  assert.equal(windowAdvice(live, 1_600_000n, "window relay"), null);
  assert.match(windowAdvice({ found: false }, 1_600_000n, "window relay"), /no EVM window is open: run "node handin.mjs window relay"/);
  assert.match(windowAdvice({ ...live, live: false, remainingBlocks: 0n }, 1_600_000n, "window scoped"), /expired: run "node handin.mjs window scoped"/);
  assert.match(windowAdvice({ ...live, remainingTxs: 0n }, 1_600_000n, "window relay"), /used up/);
  // 1.6M gas at the 250 gwei cap is 400,000 uqor
  assert.match(windowAdvice({ ...live, remainingValue: 399_999n }, 1_600_000n, "window relay"), /399999 uqor left, this send needs up to 400000/);
  assert.match(windowAdvice(null, 1n, "window relay"), /no EVM window/);
});

test("txEvents returns code, raw log and events for a tx in a block, and throws when it failed there", async () => {
  const real = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ tx_response: { code: 0, raw_log: "", events: [{ type: "x" }] } }));
    assert.deepEqual(await txEvents("AA"), { code: 0, rawLog: "", events: [{ type: "x" }] });
    globalThis.fetch = async () => new Response(JSON.stringify({ tx_response: { code: 11, raw_log: "out of gas", events: [] } }));
    await assert.rejects(txEvents("BB"), /BB failed in its block: code 11: out of gas/);
  } finally { globalThis.fetch = real; }
});

test("windowProblem lets the send go ahead when the status query fails, and refuses only on a real answer", async () => {
  const real = globalThis.fetch, acc = { cosmos: "qor1xvduy3p7e0qe7c3x9v7mr83ms8wkxg2s48mqzq" };
  try {
    globalThis.fetch = async () => { throw new Error("ECONNRESET"); };
    assert.equal(await windowProblem(acc, 1_600_000n), null);
    globalThis.fetch = async () => new Response("bad gateway", { status: 502 });
    assert.equal(await windowProblem(acc, 1_600_000n), null);
    // the live reply for an account without a window (qorechain-diana, 2026-12-01)
    globalThis.fetch = async () => new Response(JSON.stringify({ found: false, live: false, opened_height: "0", expiry_height: "0", max_txs: "0", used_txs: "0", max_value: "", used_value: "", remaining_blocks: "0", remaining_txs: "0", remaining_value: "", native_only: false, allowed_targets: [] }));
    assert.match(await windowProblem(acc, 1_600_000n), /no EVM window is open: run "node handin.mjs window scoped"/);
    globalThis.fetch = async () => new Response(JSON.stringify({ found: true, live: true, opened_height: "1", expiry_height: "1201", max_txs: "16", used_txs: "5", max_value: "6400000", used_value: "1250000", remaining_blocks: "379", remaining_txs: "11", remaining_value: "5150000", native_only: false, allowed_targets: [] }));
    assert.equal(await windowProblem(acc, 1_600_000n), null);
  } finally { globalThis.fetch = real; }
});
