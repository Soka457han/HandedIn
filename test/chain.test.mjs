import assert from "node:assert/strict";
import { test } from "node:test";
import { windowAdvice, txEvents } from "../chain.mjs";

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
