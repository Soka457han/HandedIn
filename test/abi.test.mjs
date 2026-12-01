import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { keyHash } from "../signer.mjs";

const file = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

// abi.json is what the Vercel site uses; it must match the compiled contract.
test("abi.json matches the compiled HandIn", () => {
  assert.deepEqual(JSON.parse(file("abi.json")), JSON.parse(file("artifacts/contracts/HandIn.sol/HandIn.json")).abi);
});

// teacher.pub is the public key the forged-command drill borrows; it must be the key HandIn trusts.
test("teacher.pub hashes to the deployed teacherKeyHash", () => {
  assert.equal(keyHash(file("teacher.pub").trim()), JSON.parse(file("deployments.json")).teacherKeyHash);
});
