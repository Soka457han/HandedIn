import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { parseRows, describeTx, checkRow } from "../scripts/check-proof.mjs";

// Real qorechain-diana transactions from docs/PROOF-v1.md (trimmed to the tx body and tx_response).
const tx = (n) => JSON.parse(readFileSync(new URL(`./fixtures/txs/${n}.json`, import.meta.url), "utf8"));
const d = {
  contract: "0xb697e84a48022dcb5dff179ca9cd8e846601efa2",
  deployTx: "6DB143E0911BE102265882646899C0A2666A47FB1DCBDDAEE1D9BB0AD23CFFBC",
  teacher: "qor1ysapcwpcfn8h9967urv0d97e5t9w0gfafuaanx",
  relay: "qor1xvduy3p7e0qe7c3x9v7mr83ms8wkxg2s48mqzq",
};
const row = (claim, call) => ({ step: "s", claim, call, hash: "x" });

test("each real transaction matches the row PROOF.md gives it", () => {
  assert.deepEqual(checkRow(row("done", "handIn a=3"), tx("handin"), d), []);
  assert.deepEqual(checkRow(row("refused", "command Extend a=3"), tx("forgedExtend"), d), []);
  assert.deepEqual(checkRow(row("done", "MsgRegisterPQCKeyV2"), tx("register"), d), []);
  assert.deepEqual(checkRow(row("done", "deploy"), tx("deploy"), d), []);
  assert.deepEqual(checkRow(row("done", "MsgOpenEVMWindow HandIn-only"), tx("relayWindow"), d), []);
});

test("a swapped or borrowed hash fails its row", () => {
  // the forged Extend under the forged-student row: right outcome, wrong call
  assert.match(checkRow(row("refused", "handIn a=3"), tx("forgedExtend"), d).join(), /command Extend a=3/);
  // same call and outcome, another assignment: steps 4 and 5, or the demo Open rows, can't trade hashes
  assert.match(checkRow(row("done", "handIn a=100"), tx("handin"), d).join(), /"handIn a=3", the row says "handIn a=100"/);
  assert.match(checkRow(row("refused", "command Extend a=101"), tx("forgedExtend"), d).join(), /command Extend a=3/);
  // a registration passed off as a hand-in
  assert.match(checkRow(row("done", "handIn"), tx("register"), d).join(), /MsgRegisterPQCKeyV2/);
  // a successful hand-in claimed as a refusal
  assert.match(checkRow(row("refused", "handIn a=3"), tx("handin"), d).join(), /chain says done/);
});

test("a call to another contract, or another deploy, fails even with the right method", () => {
  const other = { ...d, contract: "0x0000000000000000000000000000000000000001", deployTx: "AB".repeat(32) };
  assert.match(checkRow(row("done", "handIn a=3"), tx("handin"), other).join(), /not HandIn/);
  assert.match(checkRow(row("done", "deploy"), tx("deploy"), other).join(), /not the deployTx/);
  // a window scoped to some other contract is not "HandIn-only"
  assert.match(describeTx(tx("relayWindow"), other).call, /^MsgOpenEVMWindow only 0x/);
  assert.match(checkRow(row("done", "MsgRegisterPQCKeyV2"), tx("register"), { ...d, teacher: "qor1else" }).join(), /not the teacher or the relay/);
  // a row is one message: a tx with a second message tacked on fails
  const two = tx("register"); two.tx.body.messages.push(two.tx.body.messages[0]);
  assert.match(checkRow(row("done", "MsgRegisterPQCKeyV2"), two, d).join(), /2 messages/);
});

test("parseRows reads outcome, call and hash, and skips rows without a transaction", () => {
  const md = [
    "| Step | Result | Call | Transaction |",
    "| 3. forged | refused: `BadTeacherSignature` (error name from the dry-run replay) | `command Extend` | [EE0D719D…](https://explore.qore.network/tx/EE0D719D3B8A1B898C1494CF8012875A878B06C19E43C3E0D86F24BAF0FAAC5C) |",
    "| 7. verify | done (read-only, no transaction) | | |",
  ].join("\n");
  assert.deepEqual(parseRows(md), [{ step: "3. forged", claim: "refused", call: "command Extend", hash: "EE0D719D3B8A1B898C1494CF8012875A878B06C19E43C3E0D86F24BAF0FAAC5C" }]);
});

test("a native-lane hand-in (MsgCrossVMCall from a QoreX account) is read from its payload", () => {
  // docs/PROOF.md, receipt #112: sent by the student's own QoreX account, so neither the teacher nor the relay
  const v2 = { ...d, contract: "0xdd842cbe28470620b78e784e532549600fe38184" };
  assert.deepEqual(checkRow(row("done", "MsgCrossVMCall → handInFromWallet a=100"), tx("nativeHandIn"), v2), []);
  assert.match(checkRow(row("done", "MsgCrossVMCall → handInFromWallet a=3"), tx("nativeHandIn"), v2).join(), /a=100/);
  assert.match(checkRow(row("done", "MsgCrossVMCall → handInFromWallet a=100"), tx("nativeHandIn"), d).join(), /not HandIn/);
  const failed = tx("nativeHandIn"); failed.tx_response.code = 5;
  assert.match(checkRow(row("done", "MsgCrossVMCall → handInFromWallet a=100"), failed, v2).join(), /chain says refused/);
});
