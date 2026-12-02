// The QoreX page builds MsgCrossVMCall by hand (no SDK in the browser bundle); it must match the SDK's encoding byte for byte.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as sdk from "@qorechain/sdk";
import { CROSS_VM_CALL_TYPE_URL, crossVmCallMessage } from "../qorex/src/native.mjs";

test("the QoreX page's MsgCrossVMCall matches the SDK encoding", () => {
  const sender = "qor1xp45c87pm8a5he462jgd96jyzvhss2dtw3q7zd";
  const contract = "0xdd842cbe28470620b78e784e532549600fe38184";
  const payload = "0x" + "ab".repeat(68); // a handInFromWallet call is 4 + 64 bytes
  const mine = crossVmCallMessage({ sender, contract, payload });
  const registry = typeof sdk.qorechainRegistry === "function" ? sdk.qorechainRegistry() : sdk.qorechainRegistry;
  const theirs = registry.encode(sdk.crossvm.crossVmCall({ sender, sourceVm: "cosmwasm", targetVm: "evm", targetContract: contract, payload: Uint8Array.from(Buffer.from(payload.slice(2), "hex")), funds: [], async: false }));
  assert.equal(mine.typeUrl, CROSS_VM_CALL_TYPE_URL);
  assert.deepEqual(Array.from(mine.value), Array.from(theirs));
});
