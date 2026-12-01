import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { findReceipt, smartQuery, receiptList } from "../receipts.mjs";

const receipts = JSON.parse(readFileSync(new URL("./fixtures/latest.json", import.meta.url), "utf8"));
const ours = receipts[1].sender;
const fileHash = `0x${receipts[1].note.split(" h=")[1]}`;

test("findReceipt ignores a look-alike note from another sender", () => {
  // receipt 43 is newer and carries the same h=, but it is not ours
  assert.equal(findReceipt(receipts, { fileHash, sender: ours }).id, 42);
  assert.equal(findReceipt(receipts, { fileHash, sender: "qor1nobody" }), null);
});

test("findReceipt returns null for an unknown hash and the newest of our own matches", () => {
  assert.equal(findReceipt(receipts, { fileHash: `0x${"ab".repeat(32)}`, sender: ours }), null);
  const again = { id: 50, sender: ours, note: receipts[1].note, height: 1 };
  assert.equal(findReceipt([...receipts, again], { fileHash, sender: ours }).id, 50);
});

test("receiptList unwraps the live {receipts:[...]} reply and passes a bare array through", () => {
  // shape seen on qorechain-diana 2026-12-01: {"receipts":[{"id":91,...}]}, ids are JSON numbers
  assert.deepEqual(receiptList({ receipts }), receipts);
  assert.deepEqual(receiptList(receipts), receipts);
  assert.deepEqual(receiptList(null), []);
});

test("findReceipt does not match an h= that only shares a prefix", () => {
  const short = { id: 9, sender: ours, note: `HANDIN a=1 k=00 h=${fileHash.slice(2, 40)}`, height: 1 };
  assert.equal(findReceipt([short], { fileHash, sender: ours }), null);
});

test("smartQuery GETs the base64 query and returns .data, or throws clearly", async () => {
  const real = globalThis.fetch;
  try {
    let url;
    globalThis.fetch = async (u) => { url = u; return new Response(JSON.stringify({ data: { receipts: [] } })); };
    assert.deepEqual(await smartQuery("http://rest", "qor1c", { latest: { limit: 5 } }), { receipts: [] });
    assert.equal(url, `http://rest/cosmwasm/wasm/v1/contract/qor1c/smart/${btoa('{"latest":{"limit":5}}')}`);
    globalThis.fetch = async () => new Response("nope", { status: 500 });
    await assert.rejects(smartQuery("http://rest", "qor1c", {}), /500/);
  } finally { globalThis.fetch = real; }
});
