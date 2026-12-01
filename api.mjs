// api.mjs - the website's API, shared by the local server (server.mjs) and the Vercel functions (api/*.mjs).
//
//   GET  /api/state              {contract, chainId, demo: {openId, closedId}}
//   GET  /api/nonce?key=<hash>   {nonce}: the student's next hand-in nonce (studentNonce on chain)
//   POST /api/handin             {id, fileHash, pubkey, sig} -> {ok, tx, receipt}. The browser signed it with the
//                                student's ML-DSA-87 key; the relay only pays. A dry run comes first, so a refusal
//                                costs no fee and returns 400 with the contract's error name.
//   POST /api/verify             {fileHash} -> {found, id, height, time, tx, assignment, wallet}
//   POST /api/drill              {kind: "forged-teacher"} -> a forged "extend the deadline" command, sent for real
//                                so the refusal lands on chain.
//
// Never logs or returns key material. The teacher's key is never on the server.
import { randomBytes } from "node:crypto";
import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { readFileSync } from "node:fs";
import { hexToBytes } from "viem";
import {
  EXPLORER, HANDIN_GAS, COMMAND_GAS, TEACHER_PUB, abi, read, call, relay, deployment, contractAddress, dryRun,
  sendEvm, ensureRelayWindow, findHandIn, receiptFromLogs,
} from "./chain.mjs";
import { signCommand, handInMessage, keyHash } from "./signer.mjs";

export const errText = (e) => String(e?.shortMessage ?? e?.message ?? e).replace(/\s+/g, " ").slice(0, 300);
const chainDown = (e) => /took too long|timed? ?out|fetch failed|ECONN|ENOTFOUND|HTTP request failed|failed: HTTP 5/i.test(errText(e));
const DOWN = "The QoreChain testnet isn't responding right now. Try again in a minute.";
const ctx = () => ({ chainId: deployment().evmChainId, contract: contractAddress() });

// The contract's refusals in one plain line each.
const GLOSS = {
  TooLate: "The deadline has passed. Nothing was written on either side.",
  BadStudentSignature: "This signature wasn't made by the student's post-quantum key.",
  BadTeacherSignature: "Only the teacher's post-quantum key can change a deadline.",
  NotEnrolled: "This student key isn't on the class list for that assignment.",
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
  /** Send from the relay, opening a fresh HandIn-only window first if the current one can't take it. */
  send: async (data, gas) => {
    const R = await relay();
    await ensureRelayWindow(R, gas);
    return sendEvm(R, { to: contractAddress(), data, gas });
  },
  studentNonce: (key) => read("studentNonce", [key]),
  findHandIn,
  receiptFromLogs,
  /** The teacher's public key with a signature from a key made up on the spot: "extend the closed assignment by a day". */
  forgedTeacher: async () => {
    const id = BigInt(deployment().demo.closedId);
    const [[deadline], nonce] = await Promise.all([read("assignments", [id]), read("nonce")]);
    const fake = signCommand(ml_dsa87.keygen(randomBytes(32)), { ...ctx(), nonce }, "Extend", [id, deadline + 86_400n]);
    return deps.send(call("command", [fake.op, fake.args, readFileSync(TEACHER_PUB, "utf8").trim(), fake.sig]), COMMAND_GAS);
  },
};

// One chain action at a time, so two requests never race on the relay's nonce or its window.
// shortcut: per process; parallel Vercel instances can still race (the loser gets a clear refusal). Add a shared lock if that shows up.
let queue = Promise.resolve();
const serial = (fn) => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };

// Limits on actions the relay pays for (hand-ins that pass the dry run, and the drill). Free refusals don't count.
// shortcut: in memory, per process; on Vercel each instance keeps its own count. Move to a shared store if strangers spam it.
const HOUR = 3_600_000, DAY = 24 * HOUR, PER_IP_HOUR = 3, PER_DAY = 40;
const byIp = new Map();
let today = [];
/** Records a paid action for `ip` and returns "", or says why it must wait. */
function takeSlot(ip, now = Date.now()) {
  today = today.filter((t) => t > now - DAY);
  const mine = (byIp.get(ip) ?? []).filter((t) => t > now - HOUR);
  if (mine.length >= PER_IP_HOUR) return `This demo allows ${PER_IP_HOUR} hand-ins an hour from one address (drills count too). Try again later, or use Verify.`;
  if (today.length >= PER_DAY) return `The demo relay has paid for its ${PER_DAY} hand-ins for today. Try again tomorrow, or use Verify.`;
  byIp.set(ip, [...mine, now]);
  today.push(now);
  return "";
}
// Vercel sets x-real-ip / x-forwarded-for itself; the local server only answers localhost.
const clientIp = (req) => String(req.headers["x-real-ip"] ?? req.headers["x-forwarded-for"] ?? req.socket?.remoteAddress ?? "?").split(",")[0].trim();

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

const HASH = /^0x[0-9a-fA-F]{64}$/;
const EMPTY_FILE = "0xe3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"; // sha256 of zero bytes
const isUint64 = (s) => /^\d{1,20}$/.test(String(s)) && BigInt(s) < 2n ** 64n;

export function handleState(res) {
  const d = deployment();
  return json(res, 200, { contract: d.contract, chainId: d.evmChainId, demo: d.demo, explorer: EXPLORER });
}

export async function handleNonce(res, key) {
  if (!HASH.test(String(key))) return json(res, 400, { error: "key must be a 32-byte key hash (0x + 64 hex)" });
  try { return json(res, 200, { nonce: String(await deps.studentNonce(key)) }); }
  catch (e) { return json(res, 502, { error: chainDown(e) ? DOWN : errText(e) }); }
}

/** Was this signature made by this key for an earlier nonce? Then the request is a repeat of one that went through. */
function signedEarlier({ id, fileHash, pubkey, sig }, nonce) {
  const { chainId, contract } = ctx(), k = keyHash(pubkey);
  for (let n = nonce - 1n; n >= 0n && n >= nonce - 10n; n--) {
    if (ml_dsa87.verify(hexToBytes(sig), hexToBytes(handInMessage(chainId, contract, id, fileHash, k, n)), hexToBytes(pubkey))) return true;
  }
  return false;
}

export async function handleHandIn(req, res) {
  // An ML-DSA-87 public key is 2,592 bytes and a signature 4,627: about 15 KB as hex.
  const { id, fileHash, pubkey, sig } = await readJson(req, 20_000);
  if (!isUint64(id)) return json(res, 400, { error: "id must be an assignment number" });
  if (!HASH.test(String(fileHash))) return json(res, 400, { error: "fileHash must be a sha256 (0x + 64 hex)" });
  if (fileHash.toLowerCase() === EMPTY_FILE) return json(res, 400, { error: "That file is empty. Pick the file with your work in it." });
  if (!/^0x[0-9a-fA-F]{5184}$/.test(String(pubkey))) return json(res, 400, { error: "pubkey must be an ML-DSA-87 public key (2,592 bytes)" });
  if (!/^0x[0-9a-fA-F]{9254}$/.test(String(sig))) return json(res, 400, { error: "sig must be an ML-DSA-87 signature (4,627 bytes)" });
  const ip = clientIp(req), h = { id: BigInt(id), fileHash: fileHash.toLowerCase(), pubkey, sig };
  try {
    return await serial(async () => {
      const data = call("handIn", [h.id, h.fileHash, pubkey, sig]);
      const dry = await deps.dryRun(data);
      if (dry.reason) {
        const no = refusal(dry.reason);
        if (!no) return json(res, 502, { error: chainDown(dry.reason) ? DOWN : errText(dry.reason) });
        // A double click or a retry: the first copy went through and moved the nonce, so the signature is stale.
        if (no.error === "BadStudentSignature" && signedEarlier(h, BigInt(await deps.studentNonce(keyHash(pubkey))))) {
          const first = await deps.findHandIn({ fileHash: h.fileHash, id: h.id, who: keyHash(pubkey) });
          if (first.found) return json(res, 200, { ok: true, duplicate: true, tx: first.tx, evmTx: first.evmTx, receipt: first });
        }
        return json(res, 400, { ok: false, by: "dry run (no fee)", ...no });
      }
      const wait = takeSlot(ip);
      if (wait) return json(res, 429, { error: wait });
      const r = await deps.send(data, HANDIN_GAS);
      if (!r.ok) return json(res, 400, { ok: false, by: r.by, tx: r.tx, ...(refusal(r.reason) ?? { error: "Refused", gloss: errText(r.reason) }) });
      const receipt = await deps.receiptFromLogs(r.logs, h.fileHash).catch(() => ({ found: false }));
      return json(res, 200, { ok: true, tx: r.tx, evmTx: r.evmTx, receipt });
    });
  } catch (e) { return json(res, 502, { error: chainDown(e) ? DOWN : errText(e) }); }
}

export async function handleVerify(req, res) {
  const { fileHash } = await readJson(req);
  if (!HASH.test(String(fileHash))) return json(res, 400, { error: "fileHash must be a sha256 (0x + 64 hex)" });
  try { return json(res, 200, await deps.findHandIn({ fileHash })); }
  catch (e) { return json(res, 502, { error: chainDown(e) ? DOWN : errText(e) }); }
}

export async function handleDrill(req, res) {
  const { kind } = await readJson(req);
  if (kind !== "forged-teacher") return json(res, 400, { error: 'kind must be "forged-teacher"' });
  const ip = clientIp(req);
  try {
    return await serial(async () => {
      const wait = takeSlot(ip);
      if (wait) return json(res, 429, { error: wait });
      const r = await deps.forgedTeacher();
      return json(res, 200, { ok: r.ok, by: r.by, tx: r.tx, evmTx: r.evmTx, ...(r.ok ? {} : refusal(r.reason) ?? { error: "Refused", gloss: errText(r.reason) }) });
    });
  } catch (e) { return json(res, 502, { error: chainDown(e) ? DOWN : errText(e) }); }
}
