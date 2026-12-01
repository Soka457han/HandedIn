// The QoreX page's hand-rolled MsgOpenEVMWindow bytes must match the QoreChain SDK's own protobuf encoder.
import assert from "node:assert/strict";
import { test } from "node:test";
import { openEvmWindowMsg, qorechainRegistry } from "@qorechain/sdk";
import { evmWindowCost } from "@qorechain/evm/window";
import { oneShotWindow, HANDIN_GAS, FEE_CAP } from "../qorex/src/window.mjs";

test("the one-shot window request encodes like the SDK's MsgOpenEVMWindow", () => {
  const address = "0x1234567890abcdef1234567890abcdef12345678", contract = "0xb697e84a48022dcb5dff179ca9cd8e846601efa2";
  const mine = oneShotWindow(address, contract);
  const sdk = openEvmWindowMsg({ sender: mine.sender, blocks: 200n, maxTxs: 1n,
    maxValue: evmWindowCost({ gas: HANDIN_GAS, maxFeePerGas: FEE_CAP }), allowedTargets: [contract] });
  const registry = qorechainRegistry();
  assert.equal(mine.typeUrl, sdk.typeUrl);
  assert.deepEqual(mine.value, registry.encode(sdk));
  assert.equal(registry.decode({ typeUrl: mine.typeUrl, value: mine.value }).maxTxs.toString(), "1");
});

const { reusable } = await import("../qorex/src/window.mjs");
const { walletError, WindowDeclined, WINDOW_LEFT } = await import("../qorex/src/messages.mjs");
const HANDIN = "0xb697e84a48022dcb5dff179ca9cd8e846601efa2";

test("only a live HandIn-only window with a transaction, a fee and 20 blocks left is reused", () => {
  const w = { live: true, remainingTxs: "1", remainingBlocks: "150", remainingValue: "400000", allowedTargets: [HANDIN.toUpperCase().replace("0X", "0x")] };
  assert.equal(reusable(w, HANDIN), true);
  for (const change of [{ live: false }, { remainingTxs: "0" }, { remainingBlocks: "19" }, { remainingValue: "399999" },
    { allowedTargets: [] }, { allowedTargets: [HANDIN, "0x" + "11".repeat(20)] }]) assert.equal(reusable({ ...w, ...change }, HANDIN), false, JSON.stringify(change));
  assert.equal(reusable({ error: "The QoreChain testnet isn't responding right now." }, HANDIN), false);
});

test("wallet errors say whether the one-shot window is still open", () => {
  const no = new Error("QoreX: signature rejected");
  assert.equal(walletError(no).body, "Nothing was sent.");
  const after = walletError(no, { opened: true });
  assert.equal(after.body, "Nothing was handed in.");
  assert.ok(after.note.includes(WINDOW_LEFT));
  const fell = walletError(no, { note: "QoreX may offer its own, wider EVM window" });
  assert.ok(fell.note.includes("wider") && !fell.note.includes(WINDOW_LEFT));
  const declined = walletError(new WindowDeclined(), { opened: false });
  assert.equal(declined.body, "You declined the one-shot window, so nothing was handed in. Press again to retry.");
  const timeout = Object.assign(new Error("Timed out while waiting for transaction"), { name: "WaitForTransactionReceiptTimeoutError" });
  assert.match(walletError(timeout).body, /It may still land; check Verify on the main page/);
  const used = walletError(new Error("EVM authorisation window exhausted"), { opened: true });
  assert.equal(used.title, "Refused by the chain");
  assert.equal(used.note, undefined);
});

test("QoreX's own words come through viem's wrapping", async () => {
  const { UnknownRpcError } = await import("viem");
  const wrapped = new UnknownRpcError(new Error("QoreX: signature rejected"));
  assert.equal(wrapped.shortMessage, "An unknown RPC error occurred.");
  assert.equal(walletError(wrapped).title, "You said no in QoreX");
  assert.equal(walletError(new UnknownRpcError(new Error("QoreX: EVM method eth_sendTransaction not yet supported"))).title, "This QoreX can't send EVM transactions");
});
