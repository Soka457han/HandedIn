// main.jsx - the QoreX page (/qorex/): a student hands in from their own QoreX wallet, on QoreChain's native lane.
// QoreX's native side (window.qorex.native) signs one QoreChain transaction with the account's hybrid ML-DSA-87 key.
// The transaction is a MsgCrossVMCall into HandIn.handInFromWallet, so the chain checks the account's registered
// post-quantum key and writes the receipt to the Native receipts contract, all in that one transaction.
// No Ethereum-type account and no EVM window are needed.
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BaseError, ContractFunctionRevertedError, createPublicClient, defineChain, encodeFunctionData, http } from "viem";
import abi from "../../abi.json";
import { hashFile } from "../../file-hash.mjs";
import { walletWho } from "../../signer.mjs";
import { toEvmAddress } from "@qorechain/evm/window";
import { crossVmCallMessage, firstLine, isRejection } from "./native.mjs";

const TESTNET = "qorechain-diana";
const diana = defineChain({ id: 9800, name: "QoreChain diana testnet", nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 }, rpcUrls: { default: { http: ["https://evm-testnet.qore.host"] } } });
const pc = createPublicClient({ chain: diana, transport: http() });
const GAS = 1_400_000; // measured: a native hand-in uses about 851k gas
const REMEMBER = "handedin.qorex.connected"; // this tab only
const sleep = (ms) => new Promise((s) => setTimeout(s, ms));
const utc = (iso) => (iso ? `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC` : "");

async function api(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  try { return await r.json(); } catch { return { error: `The server answered ${r.status}.` }; }
}

const MAIN = <a href="/">main page</a>;
// HandIn's refusals, as the free check reports them.
const REFUSED = {
  NoPqcKey: "This QoreChain account has no post-quantum key registered yet. In QoreX, send yourself a tiny amount of QOR once; QoreX registers the key with that first send. Then try again.",
  KeyNotProven: "This account's post-quantum key is registered, but without a proof that you hold it. Repair the key in QoreX, then try again.",
  AlreadyHandedIn: <>This account already handed in for this assignment. The first wallet receipt is final; use the {MAIN} to hand in again with your browser key.</>,
  TooLate: "The deadline has passed. Nothing was written on either side.",
  NotEnrolled: "This account isn't on the class list for that assignment.",
  KeyRevoked: "This account was revoked by the teacher.",
  Closed: "That assignment isn't open.",
  UnknownAssignment: "There is no assignment with that number.",
  BridgeCallFailed: "The Native receipts contract said no, so nothing was written on either side.",
  BridgeNotActive: "The cross-VM bridge is switched off right now, so nothing was written.",
};
const revertName = (e) => (e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError)?.data?.errorName : undefined);

function Copy({ text, label }) {
  const [done, setDone] = useState(false);
  return <button type="button" className="copy" onClick={async () => { try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); } catch { /* clipboard blocked: the text is selectable */ } }} aria-label={`Copy ${label}`}>{done ? "Copied" : "Copy"}</button>;
}

function Card({ c }) {
  if (c.kind === "work") return <div className="card"><p><span className="spin" aria-hidden="true" /> {c.body}</p></div>;
  return <div className={`card ${c.kind}`}><h3>{c.title}</h3><p>{c.body}</p>{c.note && <p className="small">{c.note}</p>}</div>;
}

function Receipt({ r, explorer }) {
  return (
    <div className="card ok">
      <h3>Handed in from QoreX.</h3>
      <p className="big">Receipt #{r.id}</p>
      <dl><dt>Assignment</dt><dd>{r.assignment}</dd><dt>Block</dt><dd>{r.height}</dd><dt>Time</dt><dd>{utc(r.time)}</dd></dl>
      <p>Receipt #{r.id} is now in a Native contract nobody can edit. Your QoreChain transaction carried a post-quantum (ML-DSA-87) signature.</p>
      {r.tx && <p><a href={`${explorer}${r.tx}?network=testnet`} target="_blank" rel="noopener">See the transaction on the explorer<span aria-hidden="true"> ↗</span><span className="sr">(opens in a new tab)</span></a></p>}
      <p className="small">Note on the Native side: <code>{r.note}</code></p>
    </div>
  );
}

function App() {
  const [st, setSt] = useState(null);
  const [acct, setAcct] = useState(null); // qor1… of QoreX's active account
  const [file, setFile] = useState({ text: "", hash: null });
  const [out, setOut] = useState(null);
  const [busy, setBusy] = useState(false);
  const native = () => window.qorex?.native;
  const evm = acct ? toEvmAddress(acct) : null;

  useEffect(() => { api("/api/state").then(setSt); }, []);
  // Stay connected for as long as this tab is open: reconnect quietly after a reload.
  useEffect(() => {
    let stop = false;
    (async () => {
      try { if (sessionStorage.getItem(REMEMBER) && native()) { const k = await native().getKey(TESTNET); if (!stop) setAcct(k.bech32Address); } } catch { /* stays disconnected */ }
    })();
    // QoreX tells pages when the active account changes; follow it instead of dropping the connection.
    const changed = async () => { try { if (sessionStorage.getItem(REMEMBER)) setAcct((await native().getKey(TESTNET)).bech32Address); } catch { /* keep the last one */ } };
    window.addEventListener("qorex_keystorechange", changed);
    window.addEventListener("keplr_keystorechange", changed);
    return () => { stop = true; window.removeEventListener("qorex_keystorechange", changed); window.removeEventListener("keplr_keystorechange", changed); };
  }, []);

  async function connect() {
    setOut(null);
    const n = native();
    if (!n) return setOut({ kind: "warn", title: "QoreX not found", body: "Install the QoreX extension (0.4.5 or newer), open it, then reload this page." });
    try {
      await n.enable(TESTNET);
      const k = await n.getKey(TESTNET);
      setAcct(k.bech32Address);
      try { sessionStorage.setItem(REMEMBER, "1"); } catch { /* fine */ }
    } catch (e) {
      setOut({ kind: "warn", title: isRejection(e) ? "Not connected" : "That didn't work", body: isRejection(e) ? "You said no in QoreX. Press Connect again when you're ready." : `${firstLine(e)}. In QoreX, turn on Developer mode and press "Switch to testnet (diana)".` });
    }
  }
  function disconnect() { setAcct(null); setOut(null); try { sessionStorage.removeItem(REMEMBER); } catch { /* fine */ } }

  async function pick(e) {
    const f = e.target.files?.[0];
    setOut(null);
    if (!f) return setFile({ text: "", hash: null });
    try {
      const hash = await hashFile(f, (p) => setFile({ text: `Reading ${f.name}: ${p}%`, hash: null }));
      setFile({ text: <><b>{f.name}</b> · sha256 <code>{hash.slice(2, 18)}…</code></>, hash });
    } catch (err) { setFile({ text: <span className="err">{err.message}</span>, hash: null }); }
  }

  const args = (hash) => [BigInt(st.demo.openId), hash];

  /** The free check: the chain runs the call as this account and names HandIn's refusal before anything is signed. */
  async function refusal(hash) {
    try { await pc.simulateContract({ address: st.contract, abi, functionName: "handInFromWallet", args: args(hash), account: evm }); return null; }
    catch (e) {
      const name = revertName(e);
      if (!name) throw e;
      return { kind: "no", title: <>Refused: <code>{name}</code></>, body: REFUSED[name] ?? "The contract refused this hand-in.", note: "Found in a free check, so nothing was signed or sent." };
    }
  }

  /** This account's receipt from /api/verify, which reads the Native receipts contract; ask again for up to a minute. */
  async function receipt(hash) {
    for (let i = 0; i < 12; i++) {
      const r = await api("/api/verify", { fileHash: hash, who: walletWho(evm) });
      if (r.found) return r;
      await sleep(5000);
    }
    return null;
  }

  async function handIn() {
    const hash = file.hash;
    setBusy(true);
    try {
      setOut({ kind: "work", body: "Checking with the chain first. Free, nothing to sign…" });
      const no = await refusal(hash);
      if (no) return setOut(no);
      setOut({ kind: "work", body: "Approve the hand-in in QoreX. It's one QoreChain transaction with your post-quantum signature…" });
      const payload = encodeFunctionData({ abi, functionName: "handInFromWallet", args: args(hash) });
      const msg = crossVmCallMessage({ sender: acct, contract: st.contract, payload });
      let res;
      try { res = await native().signAndBroadcast({ chainId: TESTNET, messages: [msg], memo: "Handed In: hand-in", gasLimit: GAS }); }
      catch (e) { return setOut(isRejection(e) ? { kind: "warn", title: "Not sent", body: "You said no in QoreX, so nothing was sent." } : { kind: "warn", title: "That didn't work", body: firstLine(e) }); }
      if (res.code !== 0) return setOut((await refusal(hash)) ?? { kind: "no", title: "Refused by the chain", body: `The transaction was refused (code ${res.code}). Nothing was written.` });
      setOut({ kind: "work", body: "In a block. Reading your receipt…" });
      const rec = await receipt(hash);
      setOut(rec ? { kind: "receipt", r: rec } : { kind: "ok", title: "Handed in.", body: <>The receipt will show in Verify on the {MAIN} in a minute. Transaction <code>{res.txHash}</code>.</> });
    } catch (e) { setOut({ kind: "warn", title: "That didn't work", body: firstLine(e) }); }
    finally { setBusy(false); }
  }

  if (!st) return <Card c={{ kind: "work", body: "Loading…" }} />;
  if (!st.contract) return <Card c={{ kind: "warn", title: "That didn't work", body: st.error ?? "The site's API isn't answering." }} />;
  return (
    <>
      <section className="panel" aria-labelledby="s1">
        <h2 id="s1"><span className="n" aria-hidden="true">1</span>Connect QoreX</h2>
        {acct
          ? <>
              <div className="addr">
                <p><span className="lbl">QoreChain address</span> <code className="full">{acct}</code> <Copy text={acct} label="QoreChain address" /></p>
              </div>
              <p className="small">This is your QoreX account. Anyone can send test QOR to it. <button type="button" className="copy" onClick={disconnect}>Disconnect</button></p>
            </>
          : <button type="button" className="act" onClick={connect}>Connect QoreX</button>}
      </section>
      <section className="panel" aria-labelledby="s2">
        <h2 id="s2"><span className="n" aria-hidden="true">2</span>Pick your homework</h2>
        <label className="file" htmlFor="file">Your homework file (up to 200 MB)</label>
        <input type="file" id="file" onChange={pick} disabled={busy} />
        <p className="small" aria-live="polite">{file.text}</p>
      </section>
      <section className="panel" aria-labelledby="s3">
        <h2 id="s3"><span className="n" aria-hidden="true">3</span>Hand in</h2>
        <div className="row">
          <button className="act" onClick={() => handIn()} disabled={busy || !file.hash || !acct}>Hand in from QoreX</button>
        </div>
        <p className="small">
          Goes to demo assignment {st.demo.openId}, open to anyone. First a free check, then QoreX asks you once: one QoreChain
          transaction, signed with your post-quantum key, that calls the HandIn contract <code>{st.contract}</code> and writes
          your receipt to the Native receipts contract in the same step.
          {!acct && " Connect QoreX and pick a file to start."}
        </p>
        <div aria-live="polite">{out && (out.kind === "receipt" ? <Receipt r={out.r} explorer={st.explorer} /> : <Card c={out} />)}</div>
      </section>
    </>
  );
}

createRoot(document.getElementById("root")).render(<StrictMode><App /></StrictMode>);
