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
