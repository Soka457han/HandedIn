// npm run proof: checks every transaction in docs/PROOF.md (v2) and docs/PROOF-v1.md against the qorechain-diana testnet.
// Adapted from our PocketQ repo. Each row claims an outcome ("done" or "refused: ...") and a call (the Call
// column). This reads the transaction from the chain's REST API and confirms both: the outcome, and that the
// transaction made that call (the native message type, or for an EVM tx the HandIn method and command Op,
// sent to the HandIn contract in deployments.json; for a native MsgCrossVMCall, the HandIn method in its payload).
// A refused EVM call lands with code 0, so a refusal is read from the transaction's events (ethereumTxFailed). The error name itself is not in the events: it comes from
// replaying the call with eth_estimateGas when the row was made.
import { readFileSync } from "node:fs";
import { parseAbi, parseTransaction, decodeFunctionData, decodeAbiParameters } from "viem";
import { OPS } from "../signer.mjs";

const ABI = parseAbi([
  "function command(uint8 op, bytes args, bytes pubkey, bytes sig)",
  "function handIn(uint64 id, bytes32 fileHash, bytes pubkey, bytes sig)",
  "function handInFromWallet(uint64 id, bytes32 fileHash)",
  "function drillNativeRefuses()",
]);

/** Table rows with an explorer link: | Step | Result | Call | Transaction |. Pure. */
export function parseRows(md) {
  const rows = [];
  for (const line of md.split("\n")) {
    const hash = /explore\.qore\.network\/tx\/([0-9A-Fa-f]{64})/.exec(line)?.[1];
    if (!hash) continue;
    const cells = line.split("|").map((c) => c.trim());
    rows.push({ step: cells[1], claim: cells[2].startsWith("refused") ? "refused" : "done", call: cells[3].replace(/`/g, ""), hash });
  }
  return rows;
}

/** A HandIn calldata in the Call column's words, e.g. "handIn a=3" or "command Extend a=101". Pure. */
function handInCall(data) {
  try {
    const { functionName, args } = decodeFunctionData({ abi: ABI, data: data ?? "0x" });
    // The assignment id, so rows with the same call and outcome can't be swapped: handIn's first argument,
    // and the first word of Open's and Extend's args.
    const op = functionName === "command" ? OPS[args[0]] ?? `op ${args[0]}` : null;
    const id = op === "Open" || op === "Extend" ? decodeAbiParameters([{ type: "uint64" }], args[1])[0]
      : functionName.startsWith("handIn") ? args[0] : null;
    return `${op ? `command ${op}` : functionName}${id === null ? "" : ` a=${id}`}`;
  } catch { return "unknown call"; } // not a HandIn method
}

/** A transaction's outcome and the call it made, in the Call column's words, plus anything off about it. Pure. */
export function describeTx(j, d) {
  const t = j.tx_response, msgs = j.tx.body.messages, msg = msgs[0], problems = [];
  if (msgs.length !== 1) problems.push(`${msgs.length} messages; a proof row is one`);
  const attrs = (t.events ?? []).flatMap((e) => e.attributes ?? []);
  const result = t.code !== 0 || attrs.some((a) => a.key === "ethereumTxFailed") ? "refused" : "done";
  const type = msg["@type"].split(".").pop();
  // QoreChain's native lane: any QoreChain account calls HandIn with one PQC-signed MsgCrossVMCall, so no sender check
  if (type === "MsgCrossVMCall") {
    if (msg.target_vm !== "evm" || String(msg.target_contract).toLowerCase() !== d.contract.toLowerCase()) problems.push(`sent to ${msg.target_contract}, not HandIn ${d.contract}`);
    return { result, call: `${type} → ${handInCall(`0x${Buffer.from(msg.payload ?? "", "base64").toString("hex")}`)}`, problems };
  }
  if (type !== "MsgEthereumTx") {
    if (![d.teacher, d.relay].includes(msg.sender)) problems.push(`sent by ${msg.sender}, not the teacher or the relay`);
    const targets = (msg.allowed_targets ?? []).map((a) => a.toLowerCase());
    const scope = !targets.length ? "" : targets.length === 1 && targets[0] === d.contract.toLowerCase() ? " HandIn-only" : ` only ${targets.join(",")}`;
    return { result, call: type === "MsgOpenEVMWindow" ? `${type}${scope}` : type, problems };
  }
  const tx = parseTransaction(msg.raw);
  if (!tx.to) {
    if (t.txhash.toUpperCase() !== String(d.deployTx).toUpperCase()) problems.push("a contract creation, but not the deployTx in deployments.json");
    return { result, call: "deploy", problems };
  }
  // the ethereum_tx event's recipient; bank events (the fee) carry a "recipient" too
  const recipient = (t.events ?? []).filter((e) => e.type === "ethereum_tx").flatMap((e) => e.attributes ?? []).find((a) => a.key === "recipient")?.value ?? "";
  if (recipient.toLowerCase() !== d.contract.toLowerCase() || tx.to.toLowerCase() !== d.contract.toLowerCase()) {
    problems.push(`sent to ${recipient || tx.to}, not HandIn ${d.contract}`);
  }
  return { result, call: handInCall(tx.data), problems };
}

/** What is wrong with a row given its transaction; empty when the chain agrees with the row. Pure. */
export function checkRow(row, j, d) {
  const x = describeTx(j, d), bad = [...x.problems];
  if (x.result !== row.claim) bad.push(`chain says ${x.result}`);
  if (x.call !== row.call) bad.push(`the transaction is "${x.call}", the row says "${row.call}"`);
  return bad;
}

// v2 (the live contract) and v1 (superseded, kept so its links stay checked), each against its own deployment.
const BOOKS = [["docs/PROOF.md", "deployments.json"], ["docs/PROOF-v1.md", "deployments-v1.json"]];

async function main() {
  const REST = process.env.QORE_REST ?? "https://api-testnet.qore.host";
  const file = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  let bad = 0, total = 0;
  for (const [proofFile, deployFile] of BOOKS) {
    const d = JSON.parse(file(deployFile)), rows = parseRows(file(proofFile));
    console.log(`
${proofFile} (HandIn ${d.contract})`);
    if (!rows.length) bad++;
    total += rows.length;
    for (const r of rows) {
      let why;
      try {
        const j = await (await fetch(`${REST}/cosmos/tx/v1beta1/txs/${r.hash}`)).json();
        why = j.tx_response ? checkRow(r, j, d) : ["not found on chain"];
      } catch (e) { why = [`error: ${e.message}`]; }
      if (why.length) bad++;
      console.log(`${why.length ? "BAD" : "ok "}  ${r.hash.slice(0, 8)}  ${r.claim.padEnd(7)}  ${r.call.padEnd(28)}  ${r.step}${why.length ? `  (${why.join("; ")})` : ""}`);
    }
  }
  console.log(`
${total - bad} of ${total} transactions match ${BOOKS.map(([p]) => p).join(" and ")}`);
  process.exitCode = bad ? 1 : 0;
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/check-proof.mjs")) await main();
