// npm run proof: checks every transaction in docs/PROOF.md against the qorechain-diana testnet.
// Adapted from our PocketQ repo. Each row says "done" or "refused: ..."; this reads the transaction from the
// chain's REST API and confirms the outcome matches. A refused EVM call lands with code 0, so a refusal is
// read from the transaction's events (ethereumTxFailed).
import { readFileSync } from "node:fs";

const REST = process.env.QORE_REST ?? "https://api-testnet.qore.host";
const proof = readFileSync(new URL("../docs/PROOF.md", import.meta.url), "utf8");

const rows = [];
for (const line of proof.split("\n")) {
  const hash = /explore\.qore\.network\/tx\/([0-9A-Fa-f]{64})/.exec(line)?.[1];
  if (!hash) continue;
  const cells = line.split("|").map((c) => c.trim());
  rows.push({ step: cells[1], claim: cells[2].startsWith("refused") ? "refused" : "done", hash });
}

async function outcome(hash) {
  const t = (await (await fetch(`${REST}/cosmos/tx/v1beta1/txs/${hash}`)).json()).tx_response;
  if (!t) return { result: "not found" };
  if (t.code !== 0) return { result: "refused", why: t.raw_log };
  const evm = (t.events ?? []).flatMap((e) => e.attributes ?? []).find((a) => a.key === "ethereumTxFailed");
  return evm ? { result: "refused", why: evm.value } : { result: "done" };
}

let bad = 0;
for (const r of rows) {
  const o = await outcome(r.hash).catch((e) => ({ result: "error", why: e.message }));
  const ok = o.result === r.claim;
  if (!ok) bad++;
  console.log(`${ok ? "ok " : "BAD"}  ${r.hash.slice(0, 8)}  ${r.claim.padEnd(7)}  ${r.step}${ok ? "" : `  (chain: ${o.result}${o.why ? ", " + o.why : ""})`}`);
}
console.log(`\n${rows.length - bad} of ${rows.length} transactions match docs/PROOF.md`);
process.exitCode = bad || !rows.length ? 1 : 0;
