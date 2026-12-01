import assert from "node:assert/strict";
import { test } from "node:test";
import { tmpdir } from "node:os";
// No real keys in tests, and every chain call below is a stub.
process.env.HANDEDIN_DIR = tmpdir() + "/handedin-test-no-keys";
delete process.env.RELAY_MNEMONIC;
const { deps, handleHandIn, handleDrill, handleVerify } = await import("../api.mjs");
const { keysFromSeed, signHandIn } = await import("../signer.mjs");
const { contractAddress } = await import("../chain.mjs");

const ctx = { chainId: 9800, contract: contractAddress() };
const student = keysFromSeed("11".repeat(32));
const fileHash = `0x${"ab".repeat(32)}`;
const receipt = { found: true, id: 93, height: 11097405, time: "2026-12-01T16:34:04.000Z", tx: "62176FF9", evmTx: "0xd3c8", assignment: 100, wallet: false, note: "HANDIN a=100" };

/** A Vercel-style request (body already parsed) and a response that records what was written. */
const req = (body, ip = "203.0.113.7") => ({ body, headers: { host: "handed-in.test", origin: "https://handed-in.test", "content-type": "application/json", "x-real-ip": ip } });
const res = () => ({ writeHead(code) { this.code = code; }, end(b) { this.body = JSON.parse(b); } });
const handIn = (nonce = 0n, keys = student, id = 100) => {
  const h = signHandIn(keys, { ...ctx, nonce }, id, fileHash);
  return { id: String(id), fileHash, pubkey: h.pubkey, sig: h.sig };
};
async function post(handler, body, ip) { const r = res(); await handler(req(body, ip), r); return r; }
/** Stub the chain: `dry` is the dry run's answer; returns the list of sends. */
function stub(dry, { nonce = 0n } = {}) {
  const sent = [];
  Object.assign(deps, {
    dryRun: async () => dry,
    send: async (data, gas) => { sent.push({ data, gas }); return { ok: true, tx: "AB12", evmTx: "0xab12", logs: [] }; },
    studentNonce: async () => nonce,
    findHandIn: async () => receipt,
    receiptFromLogs: async () => receipt,
    forgedTeacher: async () => { sent.push("drill"); return { ok: false, by: "chain", reason: "BadTeacherSignature()", tx: "CD34", evmTx: "0xcd34" }; },
  });
  return sent;
}

test("rate limit refuses the 4th hand-in from one IP in an hour", async () => {
  const sent = stub({ gas: 1_143_784n });
  for (let i = 0; i < 3; i++) {
    const r = await post(handleHandIn, handIn(), "198.51.100.1");
    assert.equal(r.code, 200);
    assert.equal(r.body.receipt.id, 93);
  }
  const fourth = await post(handleHandIn, handIn(), "198.51.100.1");
  assert.equal(fourth.code, 429);
  assert.match(fourth.body.error, /3 hand-ins an hour/);
  assert.equal(sent.length, 3);
  // another visitor is not held up by the first one
  assert.equal((await post(handleHandIn, handIn(), "198.51.100.2")).code, 200);
});

test("the stolen-key drill counts toward the same hourly limit", async () => {
  const sent = stub({ gas: 1n });
  for (let i = 0; i < 3; i++) assert.equal((await post(handleHandIn, handIn(), "198.51.100.3")).code, 200);
  const drill = await post(handleDrill, { kind: "forged-teacher" }, "198.51.100.3");
  assert.equal(drill.code, 429);
  assert.equal(sent.length, 3);
});

test("a refused dry run returns the error name and sends nothing", async () => {
  const sent = stub({ reason: "TooLate()" });
  const r = await post(handleHandIn, handIn(0n, student, 101), "198.51.100.4");
  assert.equal(r.code, 400);
  assert.equal(r.body.error, "TooLate");
  assert.equal(r.body.gloss, "The deadline has passed. Nothing was written on either side.");
  assert.equal(sent.length, 0);
  // refusals are free, so they don't use up the visitor's hourly hand-ins
  for (let i = 0; i < 5; i++) assert.equal((await post(handleHandIn, handIn(0n, student, 101), "198.51.100.4")).code, 400);
});

test("a duplicate request returns the first receipt's state, not a 500", async () => {
  // the first copy went through, so the student's nonce moved from 0 to 1 and the same signature no longer verifies
  const sent = stub({ reason: "BadStudentSignature()" }, { nonce: 1n });
  const r = await post(handleHandIn, handIn(0n), "198.51.100.5");
  assert.equal(r.code, 200);
  assert.equal(r.body.duplicate, true);
  assert.equal(r.body.receipt.id, 93);
  assert.equal(r.body.tx, "62176FF9");
  assert.equal(sent.length, 0);
});

test("a forged signature for a file already handed in is still refused", async () => {
  stub({ reason: "BadStudentSignature()" }, { nonce: 1n });
  const forged = { ...handIn(0n, keysFromSeed("22".repeat(32))), pubkey: handIn().pubkey };
  const r = await post(handleHandIn, forged, "198.51.100.6");
  assert.equal(r.code, 400);
  assert.equal(r.body.error, "BadStudentSignature");
  assert.equal(r.body.gloss, "This signature wasn't made by the student's post-quantum key.");
});

test("the forged-teacher drill lands as a refused transaction with its name and link", async () => {
  stub({ gas: 1n });
  const r = await post(handleDrill, { kind: "forged-teacher" }, "198.51.100.7");
  assert.equal(r.code, 200);
  assert.deepEqual([r.body.ok, r.body.error, r.body.tx], [false, "BadTeacherSignature", "CD34"]);
  assert.equal(r.body.gloss, "Only the teacher's post-quantum key can change a deadline.");
  assert.equal((await post(handleDrill, { kind: "steal-everything" }, "198.51.100.7")).code, 400);
});

test("every field is checked before anything reaches the chain", async () => {
  const sent = stub({ gas: 1n });
  const good = handIn();
  for (const bad of [
    { ...good, id: "-1" }, { ...good, id: "18446744073709551616" }, { ...good, id: "1e3" }, { ...good, fileHash: "0x1234" },
    { ...good, fileHash: `0x${"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}` }, // empty file
    { ...good, pubkey: "0xabcd" }, { ...good, sig: `${good.sig}00` }, { ...good, sig: undefined },
  ]) assert.equal((await post(handleHandIn, bad, "198.51.100.8")).code, 400, JSON.stringify(bad).slice(0, 80));
  assert.equal((await post(handleVerify, { fileHash: "nope" }, "198.51.100.8")).code, 400);
  assert.equal(sent.length, 0);
});

test("verify returns what the receipt search found", async () => {
  stub({ gas: 1n });
  const r = await post(handleVerify, { fileHash }, "198.51.100.9");
  assert.equal(r.code, 200);
  assert.equal(r.body.id, 93);
});
