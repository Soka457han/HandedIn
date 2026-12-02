// student-page.mjs - the website's script (web/index.html). npm run bundle builds it into web/student.js.
// The student's ML-DSA-87 key is made and kept in this browser; the server only relays what the browser signed.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { keysFromSeed, keyHash, signHandIn } from "./signer.mjs";
import { hashFile } from "./file-hash.mjs";

const $ = (id) => document.getElementById(id);
const STORE = "handedin.studentSeed.v1";
const esc = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const randomSeed = () => bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
const utc = (iso) => (iso ? `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC` : "");

let ST = null, keys = null, seed = null, persisted = true, myHash = null, busy = false;

// ---- The student key: one per browser, made on the first visit.
function loadKey() {
  try { seed = localStorage.getItem(STORE); } catch { /* storage blocked */ }
  if (!/^[0-9a-f]{64}$/.test(seed ?? "")) {
    seed = randomSeed();
    try { localStorage.setItem(STORE, seed); } catch { persisted = false; }
  }
  keys = keysFromSeed(seed);
  const k = keyHash(keys.publicKey);
  $("fp").textContent = `k=${k.slice(2, 18)}`;
  if (!persisted) $("fp-note").textContent = "This browser won't save it, so it lasts until you close the tab.";
}

// ---- Key backup: the 64-hex seed, copied out or pasted back in.
async function copyKey() {
  try { await navigator.clipboard.writeText(seed); $("key-out").textContent = "Copied. Keep it somewhere private."; }
  catch { $("key-out").textContent = `Copy didn't work here. Your key code: ${seed}`; }
}
function useSavedKey() {
  if (busy) return;
  const code = (prompt("Paste your 64-character key code") ?? "").trim().toLowerCase();
  if (!code) return;
  if (!/^[0-9a-f]{64}$/.test(code)) { $("key-out").textContent = "That isn't a key code: it should be 64 characters, 0-9 and a-f."; return; }
  try { localStorage.setItem(STORE, code); } catch { /* storage blocked: still use it for this tab */ }
  seed = code;
  keys = keysFromSeed(seed);
  $("fp").textContent = `k=${keyHash(keys.publicKey).slice(2, 18)}`;
  $("key-out").textContent = "Done. This browser now uses your saved key.";
}

async function api(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  let data = {};
  try { data = await r.json(); } catch { /* not JSON */ }
  return { status: r.status, ...data };
}

// ---- Result cards
const txLink = (tx) => (tx && !String(tx).startsWith("0x")
  ? `<a href="${ST.explorer}${esc(tx)}?network=testnet" target="_blank" rel="noopener">See the transaction on the explorer<span aria-hidden="true"> ↗</span><span class="sr">(opens in a new tab)</span></a>` : "");
function receiptCard(r, title) {
  return `<div class="res ok"><h3>${esc(title)}</h3>
    <p class="big">Receipt #${esc(r.id)}</p>
    ${r.later ? `<p>First hand-in of this file; ${esc(r.later)} later ${r.later === 1 ? "copy" : "copies"}.</p>` : ""}
    <dl><dt>Assignment</dt><dd>${esc(r.assignment)}</dd><dt>Block</dt><dd>${esc(r.height)}</dd><dt>Time</dt><dd>${esc(utc(r.time))}</dd></dl>
    <p>Receipt #${esc(r.id)} is now in a Native contract nobody can edit.</p>
    <p>${txLink(r.tx)}</p>
    <p class="small">Note on the Native side: <code>${esc(r.note)}</code></p></div>`;
}
function resultCard(r) {
  if (r.ok && r.receipt?.found) return receiptCard(r.receipt, r.duplicate ? "Already handed in. Here is your receipt." : "Handed in.");
  if (r.ok) return `<div class="res ok"><h3>Handed in.</h3><p>The receipt will show in Verify in a minute.</p><p>${txLink(r.tx)}</p></div>`;
  if (r.error && r.gloss) {
    return `<div class="res no"><h3>Refused: <code>${esc(r.error)}</code></h3><p>${esc(r.gloss)}</p>
      <p class="small">${r.tx ? "The transaction landed on chain and the contract refused it." : "Refused by a dry run on the chain, so no fee was paid and nothing was sent."}</p><p>${txLink(r.tx)}</p></div>`;
  }
  return `<div class="res warn"><h3>That didn't work</h3><p>${esc(r.error ?? "Something went wrong.")}</p></div>`;
}
const show = (id, html) => { $(id).innerHTML = html; };
const working = (id, text) => show(id, `<div class="res"><p><span class="spin" aria-hidden="true"></span> ${esc(text)}</p></div>`);

function setBusy(on) {
  busy = on;
  for (const b of document.querySelectorAll("button[data-needs-file], #drill-student, #drill-teacher")) b.disabled = on || (b.dataset.needsFile === "1" && !myHash);
  $("why-off").textContent = on ? "Wait for this step to finish." : myHash ? "" : "Pick a file first.";
}

// ---- Hand in
async function pickFile(input, out, onHash) {
  const file = input.files?.[0];
  if (!file) return;
  onHash(null);
  try {
    const hash = await hashFile(file, (p) => { out.textContent = `Reading ${file.name}: ${p}%`; });
    out.innerHTML = `<b>${esc(file.name)}</b> · sha256 <code>${hash.slice(2, 18)}…</code>`;
    onHash(hash);
  } catch (e) { out.innerHTML = `<span class="err">${esc(e.message)}</span>`; }
}

/** Sign (id, fileHash) with this browser's key and send it; `signer` swaps in another key's signature for the drill. */
async function signAndSend(id, fileHash, signer = keys) {
  const pub = keyHash(keys.publicKey);
  const n = await api(`/api/nonce?key=${pub}`);
  if (n.nonce === undefined) return n;
  const h = signHandIn(signer, { chainId: ST.chainId, contract: ST.contract, nonce: BigInt(n.nonce) }, id, fileHash);
  const pubkey = `0x${bytesToHex(keys.publicKey)}`;
  return api("/api/handin", { id: String(id), fileHash, pubkey, sig: h.sig });
}

/** The server answered "still sending" (a slow block): ask Verify every 5 s, for up to 2 minutes, for this key's receipt. */
async function waitForReceipt(fileHash) {
  const who = keyHash(keys.publicKey);
  working("hand-result", "Sending… this can take a minute. Your receipt will appear here, or check Verify.");
  for (let i = 0; i < 24; i++) {
    await new Promise((s) => setTimeout(s, 5000));
    const r = await api("/api/verify", { fileHash, who });
    if (r.found) return { ok: true, tx: r.tx, receipt: r };
  }
  return { error: "No receipt has shown up yet. Check Verify with the same file in a few minutes." };
}

async function handIn(late) {
  if (busy || !myHash) return;
  setBusy(true);
  working("hand-result", late ? "Handing in to the closed assignment…" : "Signing with your key and handing in. This takes about 20 seconds…");
  try {
    let r = await signAndSend(late ? ST.demo.closedId : ST.demo.openId, myHash);
    if (r.pending) r = await waitForReceipt(myHash);
    show("hand-result", resultCard(r));
  }
  catch (e) { show("hand-result", resultCard({ error: e.message })); }
  finally { setBusy(false); }
}

// ---- Verify
async function verify(file) {
  const out = $("verify-file");
  try {
    const hash = await hashFile(file, (p) => { out.textContent = `Reading ${file.name}: ${p}%`; });
    out.innerHTML = `<b>${esc(file.name)}</b> · sha256 <code>${hash.slice(2, 18)}…</code>`;
    working("verify-result", "Looking for its receipt…");
    const r = await api("/api/verify", { fileHash: hash });
    if (r.found) show("verify-result", receiptCard(r, `Handed in for assignment ${r.assignment}.`));
    else if (r.found === false) show("verify-result", `<div class="res warn"><h3>No receipt for this file.</h3><p>Nobody has handed in these exact bytes through Handed In. Change one character and the fingerprint changes.</p></div>`);
    else show("verify-result", resultCard(r));
  } catch (e) { out.innerHTML = `<span class="err">${esc(e.message)}</span>`; }
}

// ---- Watch a fake fail (the stolen-key drill)
async function drillStudent() {
  if (busy || !ST) return;
  setBusy(true);
  working("drill-result", "Sending a hand-in as you, signed by a key the thief made up…");
  try {
    // The thief's file and the thief's key; only the public key is yours.
    const fileHash = myHash ?? `0x${bytesToHex(sha256(new TextEncoder().encode("homework the thief wrote")))}`;
    show("drill-result", resultCard(await signAndSend(ST.demo.openId, fileHash, keysFromSeed(randomSeed()))));
  } catch (e) { show("drill-result", resultCard({ error: e.message })); }
  finally { setBusy(false); }
}
async function drillTeacher() {
  if (busy || !ST) return;
  setBusy(true);
  working("drill-result", "Sending a forged \"extend the deadline\" from the relay's account. It lands on chain, so this takes about 20 seconds…");
  try {
    const r = await api("/api/drill", { kind: "forged-teacher" });
    show("drill-result", resultCard(r.pending ? { error: "Sending… this can take a minute. The refusal will show on the relay's account in the explorer." } : r));
  }
  catch (e) { show("drill-result", resultCard({ error: e.message })); }
  finally { setBusy(false); }
}

// ---- Receipts: the newest hand-ins as cards. The pictures are drawn from the key hash and the file hash.
const bytes = (hex) => hex.slice(2).match(/../g).map((b) => parseInt(b, 16));
/** A 5×5 mirrored identicon from a key hash. */
function identicon(hex, size = 22) {
  const b = bytes(hex), fill = `hsl(${(b[0] * 360) / 256} 70% 60%)`;
  let cells = "";
  for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) {
    if (b[(1 + y * 3 + x) % b.length] & 1) for (const xx of new Set([x, 4 - x])) cells += `<rect x="${xx + 1}" y="${y + 1}" width="1" height="1"/>`;
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 7 7" aria-hidden="true"><g fill="${fill}">${cells}</g></svg>`;
}
/** A 4×4 colour grid from a file hash. */
function fileTile(hex) {
  const b = bytes(hex);
  let cells = "";
  for (let i = 0; i < 16; i++) cells += `<rect x="${(i % 4) * 12}" y="${Math.floor(i / 4) * 12}" width="12" height="12" fill="hsl(${(b[i * 2] * 360) / 256} ${45 + (b[i * 2 + 1] % 30)}% ${35 + (b[i * 2 + 1] % 25)}%)"/>`;
  return `<svg width="48" height="48" viewBox="0 0 48 48" aria-hidden="true">${cells}</svg>`;
}
function receiptTile(r) {
  const tx = r.tx && !String(r.tx).startsWith("0x")
    ? `<a href="${ST.explorer}${esc(r.tx)}?network=testnet" target="_blank" rel="noopener">TX<span aria-hidden="true"> ↗</span><span class="sr">for receipt ${esc(r.id)} (opens in a new tab)</span></a>` : "";
  return `<li class="rc">
    <div class="rc-h">${identicon(r.who)}<code>${r.wallet ? "w" : "k"}=${esc(r.who.slice(2, 6))}…</code></div>
    <div class="rc-b">${fileTile(r.fileHash)}<div><h3>Assignment ${esc(r.assignment)} · Receipt #${esc(r.id)}</h3>
      <p class="small">Handed in ${esc(utc(r.time).replace(/:\d\d UTC$/, " UTC"))}</p></div></div>
    <ul class="pills"><li class="pill grey">${r.wallet ? "QoreX wallet" : "browser key"}</li><li class="pill live">on time</li></ul>
    <div class="rc-f"><span>block ${esc(r.height)}</span>${tx}</div></li>`;
}
async function loadReceipts() {
  const r = await api("/api/receipts").catch((e) => ({ error: e.message }));
  if (!Array.isArray(r.receipts)) { show("receipts-out", resultCard(r)); $("receipts-n").textContent = "?"; $("count-n").textContent = "?"; return; }
  $("receipts-n").textContent = r.total;
  $("count-n").textContent = r.total;
  show("receipts-out", r.receipts.length ? `<ul class="grid">${r.receipts.map(receiptTile).join("")}</ul>`
    : `<p class="small">No receipts yet. Be the first to hand in.</p>`);
}

// ---- Tabs (WAI-ARIA tabs pattern: arrow keys move between tabs)
function tabs() {
  const list = [...document.querySelectorAll('[role="tab"]')];
  const select = (t) => {
    for (const x of list) {
      const on = x === t;
      x.setAttribute("aria-selected", on); x.tabIndex = on ? 0 : -1;
      $(x.getAttribute("aria-controls")).hidden = !on;
    }
  };
  // Links in the top bar, the hero and the text open a tab too.
  for (const a of document.querySelectorAll("a[data-tab]")) {
    a.addEventListener("click", (e) => { e.preventDefault(); const t = $(a.dataset.tab); select(t); t.focus(); t.scrollIntoView({ block: "start" }); history.replaceState(null, "", `#${t.id}`); });
  }
  const start = list.find((t) => `#${t.id}` === location.hash);
  if (start) select(start);
  for (const t of list) {
    t.addEventListener("click", () => select(t));
    t.addEventListener("keydown", (e) => {
      const i = list.indexOf(t), next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: list.length - 1 }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      const to = list[(next + list.length) % list.length];
      select(to); to.focus();
    });
  }
}

async function main() {
  tabs();
  loadKey();
  const st = await api("/api/state");
  if (!st.contract) { show("hand-result", resultCard(st)); return; }
  ST = st;
  $("open-id").textContent = ST.demo.openId;
  $("closed-id").textContent = ST.demo.closedId;
  for (const e of document.querySelectorAll(".open-id")) e.textContent = ST.demo.openId;
  for (const e of document.querySelectorAll(".closed-id")) e.textContent = ST.demo.closedId;
  for (const id of ["contract", "side-contract"]) {
    $(id).firstChild.textContent = ST.contract;
    $(id).href = `https://explore.qore.network/address/${ST.contract}?network=testnet`;
  }
  loadReceipts();
  $("hand-file").addEventListener("change", (e) => pickFile(e.target, $("hand-file-out"), (h) => { myHash = h; setBusy(busy); }));
  $("hand-in").addEventListener("click", () => handIn(false));
  $("hand-late").addEventListener("click", () => handIn(true));
  $("verify-input").addEventListener("change", (e) => e.target.files?.[0] && verify(e.target.files[0]));
  const drop = $("drop");
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); const f = e.dataTransfer.files?.[0]; if (f) verify(f); });
  $("drill-student").addEventListener("click", drillStudent);
  $("drill-teacher").addEventListener("click", drillTeacher);
  setBusy(false);
}
$("key-copy").addEventListener("click", copyKey);
$("key-load").addEventListener("click", useSavedKey);
main().catch((e) => show("hand-result", resultCard({ error: e.message })));
