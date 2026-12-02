// main.jsx - the QoreX page (/qorex/): a student hands in from their own QoreX wallet (HandIn.handInFromWallet).
// The wallet setup (RainbowKit + wagmi + @qorechain/qorex-rainbowkit) is adapted from QoreChain's
// workshop-1/02-qday-guestbook web app, github.com/qorechain/build-before-qday (Apache-2.0; its files carry no other licence).
import "@rainbow-me/rainbowkit/styles.css";
import { ConnectButton, RainbowKitProvider, connectorsForWallets, darkTheme } from "@rainbow-me/rainbowkit";
import { qorechainTestnet, qorexWallet } from "@qorechain/qorex-rainbowkit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BaseError, ContractFunctionRevertedError } from "viem";
import { WagmiProvider, createConfig, createStorage, http, useAccount, usePublicClient, useWriteContract } from "wagmi";
import abi from "../../abi.json";
import { hashFile } from "../../file-hash.mjs";
import { walletWho } from "../../signer.mjs";
import { NO_PQC_KEY, WindowDeclined, firstLine, isRejection, walletError } from "./messages.mjs";
import { FEE_CAP, HANDIN_GAS, TIP, oneShotWindow, reusable } from "./window.mjs";
import { toQorAddress } from "@qorechain/evm/window";

// QoreX only: the contract wants an account whose post-quantum key the chain has registered, which QoreX sets up.
const connectors = connectorsForWallets(
  [{ groupName: "QoreChain", wallets: [() => qorexWallet({ pollAccountsOnFocus: false })] }],
  { appName: "Handed In", projectId: "unused" }, // no WalletConnect wallet, so no project id
);
const config = createConfig({
  chains: [qorechainTestnet], connectors, multiInjectedProviderDiscovery: false,
  transports: { [qorechainTestnet.id]: http() },
  // Remember the connection for as long as this tab is open (focus polling dropped it when QoreX briefly reported no accounts).
  storage: createStorage({ storage: typeof window === "undefined" ? undefined : window.sessionStorage }),
});
const TESTNET = "qorechain-diana";
const sleep = (ms) => new Promise((s) => setTimeout(s, ms));
const utc = (iso) => (iso ? `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC` : "");

async function api(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  try { return await r.json(); } catch { return { error: `The server answered ${r.status}.` }; }
}

const MAIN = <a href="/">main page</a>;
// HandIn's refusals, as the free simulation reports them.
const REFUSED = {
  NoPqcKey: NO_PQC_KEY,
  KeyNotProven: "Your QoreX account's post-quantum key is registered, but the chain has no proof that you hold it (keys registered before the proof existed lack one). Repair the key in QoreX, then try again.",
  AlreadyHandedIn: <>Your wallet already handed in for this assignment. The first wallet receipt is final; use the {MAIN} to hand in again with your browser key.</>,
  TooLate: "The deadline has passed. Nothing was written on either side.",
  NotEnrolled: "This wallet isn't on the class list for that assignment.",
  KeyRevoked: "This wallet was revoked by the teacher.",
  Closed: "That assignment isn't open.",
  UnknownAssignment: "There is no assignment with that number.",
  BridgeCallFailed: "The Native receipts contract said no, so nothing was written on either side.",
  BridgeNotActive: "The cross-VM bridge is switched off right now, so nothing was written.",
};
// The connected account in both forms, so a student can match it to the account whose key they registered.
function Copy({ text, label }) {
  const [done, setDone] = useState(false);
  return <button type="button" className="copy" onClick={async () => { try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); } catch { /* clipboard blocked: the text is selectable */ } }} aria-label={`Copy ${label}`}>{done ? "Copied" : "Copy"}</button>;
}

/** The connected account in both forms, full and copyable, so anyone can send test QOR to it. */
function Addresses({ address }) {
  const qor = toQorAddress(address);
  return (
    <div className="addr">
      <p><span className="lbl">QoreChain address</span> <code className="full">{qor}</code> <Copy text={qor} label="QoreChain address" /></p>
      <p><span className="lbl">EVM address</span> <code className="full">{address}</code> <Copy text={address} label="EVM address" /></p>
    </div>
  );
}

const Account = ({ address }) => <>Connected account: <code>{address.slice(0, 6)}…{address.slice(-4)}</code>, on the Native side <code>{toQorAddress(address)}</code>.</>;
const revertName = (e) => (e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError)?.data?.errorName : undefined);

function Card({ c }) {
  if (c.kind === "work") return <div className="card"><p><span className="spin" aria-hidden="true" /> {c.body}</p>{c.note && <p className="small">{c.note}</p>}</div>;
  return <div className={`card ${c.kind}`}><h3>{c.title}</h3><p>{c.body}</p>{c.note && <p className="small">{c.note}</p>}{c.action && <p><button type="button" className="act" onClick={c.action.onClick}>{c.action.label}</button></p>}{c.action?.hint && <p className="small">{c.action.hint}</p>}</div>;
}

function Receipt({ r, explorer }) {
  return (
    <div className="card ok">
      <h3>Handed in from your wallet.</h3>
      <p className="big">Receipt #{r.id}</p>
      <dl>
        <dt>Assignment</dt><dd>{r.assignment}</dd><dt>Block</dt><dd>{r.height}</dd><dt>Time</dt><dd>{utc(r.time)}</dd>
      </dl>
      <p>Receipt #{r.id} is now in a Native contract nobody can edit.</p>
      {r.tx && <p><a href={`${explorer}${r.tx}?network=testnet`} target="_blank" rel="noopener">See the transaction on the explorer<span aria-hidden="true"> ↗</span><span className="sr">(opens in a new tab)</span></a></p>}
      <p className="small">Note on the Native side: <code>{r.note}</code></p>
    </div>
  );
}

function App() {
  const { address, chainId, isConnected } = useAccount();
  const pc = usePublicClient({ chainId: qorechainTestnet.id });
  const { writeContractAsync } = useWriteContract();
  const [st, setSt] = useState(null);
  const [file, setFile] = useState({ text: "", hash: null });
  const [out, setOut] = useState(null);
  const [busy, setBusy] = useState(false);
  const work = (body) => setOut({ kind: "work", body });

  useEffect(() => { api("/api/state").then(setSt, (e) => setSt({ error: e.message })); }, []);
  if (!st) return <p className="small">Loading…</p>;
  if (!st.contract) return <Card c={{ kind: "warn", title: "That didn't work", body: st.error ?? "The site's API isn't answering." }} />;
  const args = (hash) => [BigInt(st.demo.openId), hash];
  const call = { address: st.contract, abi, functionName: "handInFromWallet" };

  async function pick(e) {
    const f = e.target.files?.[0];
    setFile({ text: "", hash: null });
    setOut(null);
    if (!f) return;
    try {
      const hash = await hashFile(f, (p) => setFile({ text: `Reading ${f.name}: ${p}%`, hash: null }));
      setFile({ text: <><b>{f.name}</b> · sha256 <code>{hash.slice(2, 18)}…</code></>, hash });
    } catch (err) { setFile({ text: <span className="err">{err.message}</span>, hash: null }); }
  }

  /** The free check: the chain runs the call as this account and names HandIn's refusal, before any signature. */
  async function refusal(hash) {
    try { await pc.simulateContract({ ...call, args: args(hash), account: address }); return null; }
    catch (e) {
      const name = revertName(e);
      if (!name) throw e;
      const body = REFUSED[name] ?? "The contract refused this hand-in.";
      const keyIssue = name === "NoPqcKey" || name === "KeyNotProven";
      return {
        kind: "no", title: <>Refused: <code>{name}</code></>, body: keyIssue ? <>{body}<br /><Account address={address} /></> : body, note: "Found in a free dry run, so nothing was signed or sent.",
        // QoreX can set up its EVM account (key and window) in its own approval; this lets it try instead of stopping here.
        action: keyIssue ? { label: "Let QoreX set up this account and continue", onClick: () => handIn(true), hint: "QoreX shows its own prompts. If it doesn't register the key, the chain refuses the hand-in and only the fee is spent." } : null,
      };
    }
  }

  /**
   * Make sure a one-shot EVM window is open: 1 transaction, to HandIn only, about 5 minutes. Reuses one still open from
   * an earlier try. Returns {opened, note}. When QoreX can't take the request, opened is false and the note says QoreX
   * will offer its own window. Only the student saying no to the window throws (WindowDeclined): then nothing is sent.
   */
  async function openWindow() {
    try {
      if (reusable(await api(`/api/window?address=${address}`), st.contract)) {
        return { opened: true, note: "Using the one-shot window you approved a moment ago, so QoreX asks only once." };
      }
    } catch { /* can't read it: ask for a new one */ }
    const fallback = (why) => ({ opened: false, note: `${why}, so QoreX may offer its own, wider EVM window when you approve the hand-in. The first wallet receipt is final either way.` });
    let before;
    try {
      const native = window.qorex?.native;
      if (!native?.capabilities?.includes("signAndBroadcast")) return fallback("This QoreX can't take a window request from a website");
      const msg = oneShotWindow(address, st.contract);
      if ((await native.getKey(TESTNET)).bech32Address !== msg.sender) return fallback("QoreX's native account isn't this EVM account");
      before = await pc.getTransactionCount({ address });
      let res;
      try { res = await native.signAndBroadcast({ chainId: TESTNET, messages: [{ typeUrl: msg.typeUrl, value: msg.value }], memo: "Handed In: a one-shot window for one hand-in" }); }
      catch (e) { if (isRejection(e)) throw new WindowDeclined(); throw e; }
      if (res.code !== 0) return fallback(`The chain refused the window request (code ${res.code})`);
    } catch (e) {
      if (e instanceof WindowDeclined) throw e;
      return fallback(`QoreX didn't take the window request (${firstLine(e)})`);
    }
    // Opening a window advances the account's nonce; wait for that block so the hand-in lands inside the window.
    try { for (let i = 0; i < 20 && (await pc.getTransactionCount({ address })) <= before; i++) await sleep(1500); }
    catch { /* the send below still goes; the chain says so if the window isn't there yet */ }
    return { opened: true, note: null };
  }

  /** This wallet's receipt from /api/verify; the log search can trail the chain by a few seconds. */
  async function receipt(hash, tx) {
    for (let i = 0; i < 12; i++) {
      const r = await api("/api/verify", { fileHash: hash, who: walletWho(address) });
      if (r.found && r.evmTx?.toLowerCase() === tx.toLowerCase()) return r;
      await sleep(5000);
    }
    return null;
  }

  async function handIn(letQorexSetUp = false) {
    const hash = file.hash;
    let w = { opened: false, note: null };
    setBusy(true);
    try {
      work("Checking with the chain first. Free, nothing to sign…");
      const no = await refusal(hash);
      if (no && !(letQorexSetUp && no.action)) return setOut(no);
      work("Approve the window in QoreX: 1 hand-in, to the HandIn contract only, for about 5 minutes…");
      w = await openWindow();
      setOut({ kind: "work", body: "Approve the hand-in in QoreX…", note: w.note });
      const tx = await writeContractAsync({ ...call, args: args(hash), chainId: qorechainTestnet.id, gas: HANDIN_GAS, maxFeePerGas: FEE_CAP, maxPriorityFeePerGas: TIP });
      w = { opened: false, note: w.note }; // the window's one transaction is spent
      work("Sent. Waiting for its block…");
      const r = await pc.waitForTransactionReceipt({ hash: tx, timeout: 120_000 });
      if (r.status !== "success") return setOut((await refusal(hash)) ?? { kind: "no", title: "Refused by the chain", body: "The hand-in landed, but the contract refused it." });
      work("In a block. Reading your receipt…");
      const rec = await receipt(hash, tx);
      setOut(rec ? { kind: "receipt", r: rec, note: w.note } : { kind: "ok", title: "Handed in.", body: "The receipt will show in Verify on the main page in a minute.", note: w.note });
    } catch (e) { setOut(walletError(e, w)); }
    finally { setBusy(false); }
  }

  const wrongChain = isConnected && chainId !== qorechainTestnet.id;
  return (
    <>
      <section className="panel" aria-labelledby="s1">
        <h2 id="s1"><span className="n" aria-hidden="true">1</span>Connect QoreX</h2>
        <ConnectButton chainStatus="none" showBalance={false} />
        {isConnected && address && <Addresses address={address} />}
        {wrongChain && <p className="err">QoreX is on another network. In QoreX, open Developer mode and press "Switch to testnet (diana)".</p>}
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
          <button className="act" onClick={() => handIn()} disabled={busy || !file.hash || !isConnected || wrongChain}>Hand in from my wallet</button>
        </div>
        <p className="small">
          Goes to demo assignment {st.demo.openId}, open to anyone. First a free check, then QoreX asks you twice: once to open a
          one-shot EVM window (1 transaction, to the HandIn contract <code>{st.contract}</code> only, a few minutes), once to send the hand-in.
          {!isConnected && " Connect QoreX and pick a file to start."}
        </p>
        <div aria-live="polite">{out && (out.kind === "receipt" ? <><Receipt r={out.r} explorer={st.explorer} />{out.note && <p className="small">{out.note}</p>}</> : <Card c={out} />)}</div>
      </section>
    </>
  );
}

const queryClient = new QueryClient();
createRoot(document.getElementById("root")).render(
  <StrictMode>
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider theme={darkTheme({ accentColor: "#f26b1d", accentColorForeground: "#0d0d0f" })}>
          <App />
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  </StrictMode>,
);
