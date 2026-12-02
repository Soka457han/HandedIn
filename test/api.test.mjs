import assert from "node:assert/strict";
import { test } from "node:test";
import { tmpdir } from "node:os";
// No real keys in tests, and every chain call below is a stub.
process.env.HANDEDIN_DIR = tmpdir() + "/handedin-test-no-keys";
delete process.env.RELAY_MNEMONIC;
const { deps, handleHandIn, handleDrill, handleVerify, handleState, handleWindow, handleReceipts } = await import("../api.mjs");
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
async function post(handler, body, ip, opts) { const r = res(); await handler(req(body, ip), r, opts); return r; }
/** Stub the chain: `dry` is the dry run's answer; returns the list of sends. */
function stub(dry, { nonce = 0n } = {}) {
  const sent = [];
  Object.assign(deps, {
    dryRun: async () => dry,
    send: async (data, gas) => { sent.push({ data, gas }); return { ok: true, tx: "AB12", evmTx: "0xab12", logs: [] }; },
    studentNonce: async () => nonce,
    findHandIn: async () => receipt,
    receiptFromLogs: async () => receipt,
    budgetMs: 45_000,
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
    { ...good, id: 100 }, { ...good, fileHash: [fileHash] }, { ...good, pubkey: { toString: () => good.pubkey } },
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

test("every route answers 429 after 30 requests a minute from one address", async () => {
  stub({ gas: 1n });
  const get = () => { const r = res(); handleState(req(undefined, "198.51.100.10"), r); return r; };
  for (let i = 0; i < 30; i++) assert.equal(get().code, 200);
  assert.equal(get().code, 429);
  assert.equal((await post(handleVerify, { fileHash }, "198.51.100.10")).code, 429);
  assert.equal((await post(handleVerify, { fileHash }, "198.51.100.11")).code, 200);
});

test("a send that outlasts the time budget answers 202 pending and hands the send to waitUntil", async () => {
  stub({ gas: 1n });
  let finished = false;
  deps.budgetMs = 20;
  deps.send = async () => { await new Promise((s) => setTimeout(s, 80)); finished = true; return { ok: true, tx: "EF56", logs: [] }; };
  const kept = [];
  const r = await post(handleHandIn, handIn(), "198.51.100.12", { waitUntil: (p) => kept.push(p) });
  assert.equal(r.code, 202);
  assert.deepEqual(r.body, { ok: true, pending: true, fileHash });
  assert.equal(kept.length, 1, "Vercel's waitUntil keeps the function alive after the 202");
  assert.equal(finished, true, "the send still finishes");
  // the drill's slow path does the same
  deps.forgedTeacher = async () => { await new Promise((s) => setTimeout(s, 80)); return { ok: false, by: "chain", reason: "BadTeacherSignature()", tx: "CD34" }; };
  const d = await post(handleDrill, { kind: "forged-teacher" }, "198.51.100.12", { waitUntil: (p) => kept.push(p) });
  assert.deepEqual([d.code, d.body, kept.length], [202, { ok: false, pending: true }, 2]);
});

test("verify passes an optional who through, and refuses a malformed one", async () => {
  stub({ gas: 1n });
  const asked = [];
  deps.findHandIn = async (q) => { asked.push(q); return receipt; };
  const who = `0x${"de".repeat(32)}`;
  assert.equal((await post(handleVerify, { fileHash, who }, "198.51.100.17")).code, 200);
  assert.equal((await post(handleVerify, { fileHash }, "198.51.100.17")).code, 200);
  assert.deepEqual(asked, [{ fileHash, who }, { fileHash, who: undefined }]);
  for (const bad of ["de43b8f6fa640e02", `0x${"de".repeat(31)}`, 7, null]) assert.equal((await post(handleVerify, { fileHash, who: bad }, "198.51.100.17")).code, 400);
});

test("relay sends run one at a time, while dry runs don't wait in the queue", async () => {
  stub({ gas: 1n });
  const log = [];
  let dryRuns = 0;
  deps.dryRun = async () => { dryRuns++; return { gas: 1n }; };
  deps.send = async (data) => { log.push("start"); await new Promise((s) => setTimeout(s, 30)); log.push("end"); return { ok: true, tx: "AB", logs: [] }; };
  const both = Promise.all([post(handleHandIn, handIn(), "198.51.100.13"), post(handleHandIn, handIn(), "198.51.100.14")]);
  await new Promise((s) => setTimeout(s, 10));
  assert.equal(dryRuns, 2, "the second request's dry run ran while the first send was in flight");
  assert.deepEqual((await both).map((r) => r.code), [200, 200]);
  assert.deepEqual(log, ["start", "end", "start", "end"]);
});

test("an empty relay answers 503 with a plain message and gives the visitor's slot back", async () => {
  stub({ gas: 1n });
  const { RelayBudget } = await import("../chain.mjs");
  deps.send = async () => { throw new RelayBudget("The demo's test QOR is used up for now. Try again later, or run Handed In yourself from the repo."); };
  for (let i = 0; i < 4; i++) {
    const r = await post(handleHandIn, handIn(), "198.51.100.15");
    assert.equal(r.code, 503);
    assert.match(r.body.error, /test QOR is used up for now/);
  }
});

test("a server error says something plain, never a path", async (t) => {
  stub({ gas: 1n });
  const quiet = t.mock.method(console, "error", () => {});
  deps.findHandIn = async () => { throw new Error("missing C:\Users\someone\.config\handedin\relay.env: run init"); };
  const r = await post(handleVerify, { fileHash }, "198.51.100.16");
  assert.equal(r.code, 500);
  assert.equal(r.body.error, "Something went wrong on the server. Try again in a minute.");
  assert.equal(quiet.mock.callCount(), 1);
});

test("the local server refuses a cross-origin POST and a foreign Host with 403", async (t) => {
  const { spawn } = await import("node:child_process");
  const port = 5900 + Math.floor(Math.random() * 90);
  const srv = spawn(process.execPath, [new URL("../server.mjs", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1")], { env: { ...process.env, PORT: String(port) }, stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => srv.kill());
  await new Promise((ok) => srv.stdout.once("data", ok));
  const at = `http://127.0.0.1:${port}`;
  const evil = await fetch(`${at}/api/verify`, { method: "POST", headers: { origin: "https://evil.example", "content-type": "application/json" }, body: JSON.stringify({ fileHash }) });
  assert.equal(evil.status, 403);
  const plain = await fetch(`${at}/api/verify`, { method: "POST", headers: { origin: at, "content-type": "text/plain" }, body: JSON.stringify({ fileHash }) });
  assert.equal(plain.status, 403);
  // fetch won't send a custom Host, so this one uses node:http (a DNS-rebinding page would arrive like this)
  const { request } = await import("node:http");
  const rebound = await new Promise((ok, no) => request(`${at}/api/state`, { headers: { host: "attacker.example" } }, (r) => { r.resume(); ok(r.statusCode); }).on("error", no).end());
  assert.equal(rebound, 403);
  assert.equal((await fetch(`${at}/api/state`)).status, 200);
});

test("the window route checks the address and sends the window's numbers as strings", async () => {
  const get = async (q, ip) => { const r = res(); await handleWindow({ ...req(undefined, ip), url: `/api/window?${q}` }, r); return r; };
  assert.equal((await get("address=qor1abc", "203.0.113.90")).code, 400);
  deps.evmWindow = async () => ({ found: true, live: true, remainingTxs: 1n, remainingBlocks: 180n, remainingValue: 400000n, allowedTargets: [contractAddress()] });
  const r = await get(`address=0x${"12".repeat(20)}`, "203.0.113.90");
  assert.equal(r.code, 200);
  assert.deepEqual(r.body, { found: true, live: true, remainingTxs: "1", remainingBlocks: "180", remainingValue: "400000", allowedTargets: [contractAddress()] });
});

test("receipts lists the newest hand-ins, 24 by default, never more than 48, and refuses a bad limit", async () => {
  const asked = [];
  deps.recentHandIns = async (n) => { asked.push(n); return { total: 3, receipts: [{ ...receipt, who: `0x${"e0".repeat(32)}`, fileHash }] }; };
  const get = async (q, ip = "203.0.113.91") => { const r = res(); await handleReceipts({ ...req(undefined, ip), url: `/api/receipts${q}` }, r); return r; };
  const r = await get("");
  assert.equal(r.code, 200);
  assert.equal(r.body.total, 3);
  assert.deepEqual(Object.keys(r.body.receipts[0]).sort(), [...Object.keys(receipt), "who", "fileHash"].sort());
  assert.equal((await get("?limit=6")).code, 200);
  assert.equal((await get("?limit=500")).code, 200);
  assert.deepEqual(asked, [24, 6, 48]);
  for (const bad of ["0", "-1", "abc", "1e3", "12345", ""]) assert.equal((await get(`?limit=${bad}`)).code, 400, bad);
  assert.equal(asked.length, 3);
});
