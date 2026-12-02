// api.mjs - the website's API, shared by the local server (server.mjs) and the Vercel functions (api/*.mjs).
//
//   GET  /api/state              {contract, chainId, demo: {openId, closedId}, explorer}
//   GET  /api/nonce?key=<hash>   {nonce}: the student's next hand-in nonce (studentNonce on chain)
//   GET  /api/window?address=0x… {found, live, remainingTxs, remainingBlocks, remainingValue, allowedTargets}: an
//                                account's EVM window (the chain's REST API sends no CORS headers). The QoreX page
//                                uses it to reuse a one-shot window the student already opened.
//   POST /api/handin             {id, fileHash, pubkey, sig} -> {ok, tx, receipt}. The browser signed it with the
//                                student's ML-DSA-87 key; the relay only pays. A dry run comes first, so a refusal
//                                costs no fee and returns 400 with the contract's error name. If the send takes
//                                longer than 45 s it answers 202 {pending: true} and the page polls /api/verify.
//   POST /api/verify             {fileHash, who?} -> {found, id, height, time, tx, assignment, wallet, later}: the
//                                file's first receipt (`later` counts the copies after it), or with `who` (a key
//                                hash or wallet who) that student's newest.
//   GET  /api/receipts?limit=n  {total, receipts: [{id, time, tx, evmTx, assignment, wallet, who, fileHash, ...}]}: the
//                                newest hand-ins (24 by default, at most 48), newest first.
//   POST /api/drill              {kind: "forged-teacher"} -> a forged "extend the deadline" command, sent for real
//                                so the refusal lands on chain.
//
// Every route is throttled per IP. Never logs or returns key material. The teacher's key is never on the server.
import { randomBytes } from "node:crypto";
import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { readFileSync } from "node:fs";
import { hexToBytes } from "viem";
import {
  EXPLORER, HANDIN_GAS, COMMAND_GAS, TEACHER_PUB, abi, read, call, relay, deployment, contractAddress, dryRun,
  sendEvm, ensureRelayWindow, findHandIn, receiptFromLogs, recentHandIns, REST,
} from "./chain.mjs";
import { evmWindowStatus } from "@qorechain/evm/window";
import { signCommand, handInMessage, keyHash } from "./signer.mjs";

const errText = (e) => String(e?.shortMessage ?? e?.message ?? e).replace(/\s+/g, " ").slice(0, 300);
const chainDown = (e) => /took too long|timed? ?out|fetch failed|ECONN|ENOTFOUND|HTTP request failed|failed: HTTP 5/i.test(errText(e));
const DOWN = "The QoreChain testnet isn't responding right now. Try again in a minute.";
const GENERIC = "Something went wrong on the server. Try again in a minute.";
const NOT_TAKEN = { error: "Refused", gloss: "The chain didn't take the transaction. Try again in a minute." };
/** [status, body] for an error: the visitor gets a plain sentence, never a path or a stack. */
export function failure(e) {
  if (e?.name === "RelayBudget") return [503, { error: e.message }];
  if (chainDown(e)) return [502, { error: DOWN }];
  console.error(`api error: ${errText(e)}`);
  return [500, { error: GENERIC }];
}
const ctx = () => ({ chainId: deployment().evmChainId, contract: contractAddress() });

// The contract's refusals in one plain line each.
const GLOSS = {
  TooLate: "The deadline has passed. Nothing was written on either side.",
  BadStudentSignature: "This signature wasn't made by the student's post-quantum key.",
  BadTeacherSignature: "Only the teacher's post-quantum key can change a deadline.",
  NotEnrolled: "This student key isn't on the class list for that assignment.",
  KeyRevoked: "This key was revoked by the teacher.",
  TooManyHandIns: "This key has already handed in 3 times for this assignment.",
  Closed: "That assignment isn't open.",
  UnknownAssignment: "There is no assignment with that number.",
  BadDeadline: "A new deadline must be later than now and later than the old one.",
  BridgeCallFailed: "The Native receipts contract said no, so nothing was written on either side.",
  BridgeNotActive: "The cross-VM bridge is switched off right now, so nothing was written.",
};
/** {error, gloss} for a HandIn revert such as "TooLate()"; null when the reason isn't one of HandIn's errors. */
function refusal(reason) {
  const name = /^([A-Z]\w*)\(/.exec(String(reason))?.[1];
  if (!name || !abi().some((x) => x.type === "error" && x.name === name)) return null;
  return { error: name, gloss: GLOSS[name] ?? "The contract refused this request." };
}

// The chain calls, in one object so the tests can stub them.
export const deps = {
  dryRun: async (data) => dryRun((await relay()).evm, contractAddress(), data),
  /**
   * Send from the relay: budget check, a fresh HandIn-only window if needed, then the send. With no `gas`, sendEvm
   * dry-runs again first, so a request that went stale while it queued is refused for free.
   */
  send: async (data, gas) => {
    const R = await relay();
    await ensureRelayWindow(R, gas ?? HANDIN_GAS);
    return sendEvm(R, { to: contractAddress(), data, gas });
  },
  studentNonce: (key) => read("studentNonce", [key]),
  findHandIn,
  receiptFromLogs,
  recentHandIns,
  evmWindow: (address) => evmWindowStatus({ rest: REST, address }),
  /** The teacher's public key with a signature from a key made up on the spot: "extend the closed assignment by a day". */
  forgedTeacher: async () => {
    const id = BigInt(deployment().demo.closedId);
    const [[deadline], nonce] = await Promise.all([read("assignments", [id]), read("nonce")]);
    const fake = signCommand(ml_dsa87.keygen(randomBytes(32)), { ...ctx(), nonce }, "Extend", [id, deadline + 86_400n]);
    // explicit gas: no dry run, so the refusal lands on chain
    return deps.send(call("command", [fake.op, fake.args, readFileSync(TEACHER_PUB, "utf8").trim(), fake.sig]), COMMAND_GAS);
  },
  /** How long a hand-in may take before the reply becomes {pending: true}. Vercel stops a function at 60 s. */
  budgetMs: 45_000,
};

// One relay send at a time, so two requests never race on the relay's nonce or its window. Free reads and dry runs
// stay outside it.
// shortcut: per process; parallel Vercel instances can still race (the loser gets a clear refusal). Add a shared lock if that shows up.
let queue = Promise.resolve();
export const serial = (fn) => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };

// Vercel sets x-real-ip / x-forwarded-for itself; the local server only answers localhost.
const clientIp = (req) => String(req.headers["x-real-ip"] ?? req.headers["x-forwarded-for"] ?? req.socket?.remoteAddress ?? "?").split(",")[0].trim();

// shortcut: these counters are in memory, per process. The limits that protect the relay's QOR across all Vercel
// instances are read from the chain (relayBudget in chain.mjs: a 30 QOR floor and 64 relay transactions a day).
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const PER_IP_MINUTE = 30, PER_IP_HOUR = 3, PER_DAY = 40;
const calls = new Map(), byIp = new Map();
let today = [];
/** Every API request: at most PER_IP_MINUTE a minute from one address. Answers 429 and returns true when over. */
function throttled(req, res, now = Date.now()) {
  if (calls.size > 10_000) calls.clear(); // a flood of addresses can't grow this without bound
  const ip = clientIp(req), mine = (calls.get(ip) ?? []).filter((t) => t > now - MINUTE);
  calls.set(ip, mine.length >= PER_IP_MINUTE ? mine : [...mine, now]);
  if (mine.length < PER_IP_MINUTE) return false;
  json(res, 429, { error: "Too many requests from your address. Wait a minute and try again." });
  return true;
}
/**
 * A paid action (a hand-in that passed its dry run, or the drill): 3 an hour from one address, 40 a day in all.
 * Returns {why} when it must wait, else {release} to give the slot back if nothing was sent after all.
 */
function takeSlot(ip, now = Date.now()) {
  today = today.filter((t) => t > now - DAY);
  const mine = (byIp.get(ip) ?? []).filter((t) => t > now - HOUR);
  if (mine.length >= PER_IP_HOUR) return { why: `This demo allows ${PER_IP_HOUR} hand-ins an hour from one address (drills count too). Try again later, or use Verify.` };
  if (today.length >= PER_DAY) return { why: `The demo relay has paid for its ${PER_DAY} hand-ins for today. Try again tomorrow, or use Verify.` };
  byIp.set(ip, [...mine, now]);
  today.push(now);
  const drop = (list) => { const i = list.indexOf(now); if (i >= 0) list.splice(i, 1); };
  return { release: () => { drop(byIp.get(ip) ?? []); drop(today); } };
}

/**
 * Reply with what `work` resolves to ([status, body]), or with 202 `pending` once the time budget runs out. Then the
 * work goes on after the reply: `waitUntil` (Vercel's, from api/*.mjs) keeps the function alive until it settles.
 */
async function withBudget(res, work, pending, waitUntil) {
  const late = Symbol("late");
  let timer;
  const out = await Promise.race([work, new Promise((r) => { timer = setTimeout(r, deps.budgetMs, late); })]);
  clearTimeout(timer);
  if (out !== late) return json(res, ...out);
  const settled = work.catch(() => {});
  waitUntil(settled);
  json(res, 202, pending);
  await settled; // the receipt shows in Verify
}

export const json = (res, code, body) => {
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

/** The request body as an object, whether or not the platform already parsed it. */
export async function readJson(req, max = 8192) {
  if (req.body !== undefined && req.body !== null) {
    const raw = typeof req.body === "string" ? req.body : JSON.stringify(req.body);
    if (raw.length > max) throw new Error("request too large");
    return typeof req.body === "string" ? (raw ? JSON.parse(raw) : {}) : req.body;
  }
  let body = "";
  for await (const chunk of req) { body += chunk; if (body.length > max) throw new Error("request too large"); }
  return body ? JSON.parse(body) : {};
}

/** A POST must be same-origin JSON, so another website can't make the relay spend. */
export function sameOriginPost(req, scheme) {
  const origin = req.headers.origin;
  if (origin && origin !== `${scheme}://${req.headers.host}`) return false;
  return (req.headers["content-type"] ?? "").startsWith("application/json");
}

const str = (x, re) => typeof x === "string" && re.test(x);
const HASH = /^0x[0-9a-fA-F]{64}$/;
const EMPTY_FILE = "0xe3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"; // sha256 of zero bytes
const isUint64 = (s) => str(s, /^\d{1,20}$/) && BigInt(s) < 2n ** 64n;

export function handleState(req, res) {
  if (throttled(req, res)) return;
  const d = deployment();
  return json(res, 200, { contract: d.contract, chainId: d.evmChainId, demo: d.demo, explorer: EXPLORER });
}

export async function handleNonce(req, res) {
  if (throttled(req, res)) return;
  const key = new URL(req.url ?? "/", "http://x").searchParams.get("key");
  if (!str(key, HASH)) return json(res, 400, { error: "key must be a 32-byte key hash (0x + 64 hex)" });
  try { return json(res, 200, { nonce: String(await deps.studentNonce(key)) }); }
  catch (e) { return json(res, ...failure(e)); }
}

export async function handleWindow(req, res) {
  if (throttled(req, res)) return;
  const address = new URL(req.url ?? "/", "http://x").searchParams.get("address");
  if (!str(address, /^0x[0-9a-fA-F]{40}$/)) return json(res, 400, { error: "address must be an EVM address (0x + 40 hex)" });
  try {
    const w = await deps.evmWindow(address);
    const n = (k) => String(w[k]); // bigints, sent as strings
    return json(res, 200, { found: w.found, live: w.live, remainingTxs: n("remainingTxs"), remainingBlocks: n("remainingBlocks"),
      remainingValue: n("remainingValue"), allowedTargets: w.allowedTargets });
  } catch (e) { return json(res, ...failure(e)); }
}

/** Was this signature made by this key for an earlier nonce? Then the request is a repeat of one that went through. */
function signedEarlier({ id, fileHash, pubkey, sig, who }, nonce) {
  const { chainId, contract } = ctx();
  for (let n = nonce - 1n; n >= 0n && n >= nonce - 10n; n--) {
    if (ml_dsa87.verify(hexToBytes(sig), hexToBytes(handInMessage(chainId, contract, id, fileHash, who, n)), hexToBytes(pubkey))) return true;
  }
  return false;
}

/** [status, body] for a dry run's refusal, or the first receipt when the request repeats one that went through. */
async function refused(reason, h) {
  const no = refusal(reason);
  if (!no) return failure(reason);
  // A double click or a retry: the first copy went through and moved the nonce, so the signature is stale.
  if (no.error === "BadStudentSignature" && signedEarlier(h, BigInt(await deps.studentNonce(h.who)))) {
    const first = await deps.findHandIn({ fileHash: h.fileHash, id: h.id, who: h.who });
    if (first.found) return [200, { ok: true, duplicate: true, tx: first.tx, evmTx: first.evmTx, receipt: first }];
  }
  return [400, { ok: false, by: "dry run (no fee)", ...no }];
}

const noWait = () => {};

export async function handleHandIn(req, res, { waitUntil = noWait } = {}) {
  if (throttled(req, res)) return;
  // An ML-DSA-87 public key is 2,592 bytes and a signature 4,627: about 15 KB as hex.
  const { id, fileHash, pubkey, sig } = await readJson(req, 20_000);
  if (!isUint64(id)) return json(res, 400, { error: "id must be an assignment number, as a string" });
  if (!str(fileHash, HASH)) return json(res, 400, { error: "fileHash must be a sha256 (0x + 64 hex)" });
  if (fileHash.toLowerCase() === EMPTY_FILE) return json(res, 400, { error: "That file is empty. Pick the file with your work in it." });
  if (!str(pubkey, /^0x[0-9a-fA-F]{5184}$/)) return json(res, 400, { error: "pubkey must be an ML-DSA-87 public key (2,592 bytes)" });
  if (!str(sig, /^0x[0-9a-fA-F]{9254}$/)) return json(res, 400, { error: "sig must be an ML-DSA-87 signature (4,627 bytes)" });
  const ip = clientIp(req), h = { id: BigInt(id), fileHash: fileHash.toLowerCase(), pubkey, sig, who: keyHash(pubkey) };
  const data = call("handIn", [h.id, h.fileHash, pubkey, sig]);
  try {
    // Free checks first, outside the send queue, so a flood of bad requests can't hold up real hand-ins.
    const dry = await deps.dryRun(data);
    if (dry.reason) return json(res, ...(await refused(dry.reason, h)));
    const slot = takeSlot(ip);
    if (slot.why) return json(res, 429, { error: slot.why });
    const work = serial(() => deps.send(data)).then(async (r) => {
      if (r.ok) return [200, { ok: true, tx: r.tx, evmTx: r.evmTx, receipt: await deps.receiptFromLogs(r.logs, h.fileHash).catch(() => ({ found: false })) }];
      if (String(r.by).startsWith("dry run")) { slot.release(); return refused(r.reason, h); }
      return [400, { ok: false, by: r.by, tx: r.tx, ...(refusal(r.reason) ?? NOT_TAKEN) }];
    }, (e) => { if (e?.name === "RelayBudget") slot.release(); return failure(e); });
    return await withBudget(res, work, { ok: true, pending: true, fileHash: h.fileHash }, waitUntil);
  } catch (e) { return json(res, ...failure(e)); }
}

export async function handleVerify(req, res) {
  if (throttled(req, res)) return;
  const { fileHash, who } = await readJson(req);
  if (!str(fileHash, HASH)) return json(res, 400, { error: "fileHash must be a sha256 (0x + 64 hex)" });
  if (who !== undefined && !str(who, HASH)) return json(res, 400, { error: "who must be a 32-byte key hash or wallet who (0x + 64 hex)" });
  try { return json(res, 200, await deps.findHandIn({ fileHash, who })); }
  catch (e) { return json(res, ...failure(e)); }
}

export async function handleReceipts(req, res) {
  if (throttled(req, res)) return;
  const limit = new URL(req.url ?? "/", "http://x").searchParams.get("limit");
  if (limit !== null && !/^[1-9]\d{0,3}$/.test(limit)) return json(res, 400, { error: "limit must be a whole number above 0 (at most 48 are sent)" });
  try { return json(res, 200, await deps.recentHandIns(Math.min(Number(limit ?? 24), 48))); }
  catch (e) { return json(res, ...failure(e)); }
}

export async function handleDrill(req, res, { waitUntil = noWait } = {}) {
  if (throttled(req, res)) return;
  const { kind } = await readJson(req);
  if (kind !== "forged-teacher") return json(res, 400, { error: 'kind must be "forged-teacher"' });
  const slot = takeSlot(clientIp(req));
  if (slot.why) return json(res, 429, { error: slot.why });
  const work = serial(() => deps.forgedTeacher()).then(
    (r) => [200, { ok: r.ok, by: r.by, tx: r.tx, evmTx: r.evmTx, ...(r.ok ? {} : refusal(r.reason) ?? NOT_TAKEN) }],
    (e) => { if (e?.name === "RelayBudget") slot.release(); return failure(e); });
  return withBudget(res, work, { ok: false, pending: true }, waitUntil);
}
