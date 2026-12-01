import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { parseRows, describeTx, checkRow } from "../scripts/check-proof.mjs";

// Real qorechain-diana transactions from docs/PROOF.md (trimmed to the tx body and tx_response).
const tx = (n) => JSON.parse(readFileSync(new URL(`./fixtures/txs/${n}.json`, import.meta.url), "utf8"));
const d = {
  contract: "0xb697e84a48022dcb5dff179ca9cd8e846601efa2",
  deployTx: "6DB143E0911BE102265882646899C0A2666A47FB1DCBDDAEE1D9BB0AD23CFFBC",
  teacher: "qor1ysapcwpcfn8h9967urv0d97e5t9w0gfafuaanx",
  relay: "qor1xvduy3p7e0qe7c3x9v7mr83ms8wkxg2s48mqzq",
};
const row = (claim, call) => ({ step: "s", claim, call, hash: "x" });

test("each real transaction matches the row PROOF.md gives it", () => {
  assert.deepEqual(checkRow(row("done", "handIn"), tx("handin"), d), []);
  assert.deepEqual(checkRow(row("refused", "command Extend"), tx("forgedExtend"), d), []);
  assert.deepEqual(checkRow(row("done", "MsgRegisterPQCKeyV2"), tx("register"), d), []);
  assert.deepEqual(checkRow(row("done", "deploy"), tx("deploy"), d), []);
  assert.deepEqual(checkRow(row("done", "MsgOpenEVMWindow HandIn-only"), tx("relayWindow"), d), []);
});

test("a swapped or borrowed hash fails its row", () => {
  // the forged Extend under the forged-student row: right outcome, wrong call
  assert.match(checkRow(row("refused", "handIn"), tx("forgedExtend"), d).join(), /command Extend/);
  // a registration passed off as a hand-in
  assert.match(checkRow(row("done", "handIn"), tx("register"), d).join(), /MsgRegisterPQCKeyV2/);
  // a successful hand-in claimed as a refusal
  assert.match(checkRow(row("refused", "handIn"), tx("handin"), d).join(), /chain says done/);
});

test("a call to another contract, or another deploy, fails even with the right method", () => {
  const other = { ...d, contract: "0x0000000000000000000000000000000000000001", deployTx: "AB".repeat(32) };
  assert.match(checkRow(row("done", "handIn"), tx("handin"), other).join(), /not HandIn/);
  assert.match(checkRow(row("done", "deploy"), tx("deploy"), other).join(), /not the deployTx/);
  // a window scoped to some other contract is not "HandIn-only"
  assert.match(describeTx(tx("relayWindow"), other).call, /^MsgOpenEVMWindow only 0x/);
  assert.match(checkRow(row("done", "MsgRegisterPQCKeyV2"), tx("register"), { ...d, teacher: "qor1else" }).join(), /not the teacher or the relay/);
});

test("parseRows reads outcome, call and hash, and skips rows without a transaction", () => {
  const md = [
    "| Step | Result | Call | Transaction |",
    "| 3. forged | refused: `BadTeacherSignature` (error name from the dry-run replay) | `command Extend` | [EE0D719D…](https://explore.qore.network/tx/EE0D719D3B8A1B898C1494CF8012875A878B06C19E43C3E0D86F24BAF0FAAC5C) |",
    "| 7. verify | done (read-only, no transaction) | | |",
  ].join("\n");
  assert.deepEqual(parseRows(md), [{ step: "3. forged", claim: "refused", call: "command Extend", hash: "EE0D719D3B8A1B898C1494CF8012875A878B06C19E43C3E0D86F24BAF0FAAC5C" }]);
});
