// messages.mjs - what the QoreX page says when QoreX or the chain refuses a step. Pure, so test/qorex-window.test.mjs
// can check it.
import { classifyEvmWindowRejection } from "@qorechain/evm/window";

export const NO_PQC_KEY = "This account has no post-quantum key registered yet. Check this is the account you registered. In QoreX, EVM signing may use a separate EVM account; send yourself a tiny amount from that account once so QoreX registers its key, or switch account.";
export const WINDOW_LEFT = "The one-shot window you approved stays open for up to about 5 minutes; nothing else was sent. Press again within that time to use it.";
const WINDOW = {
  "no-pqc-key": NO_PQC_KEY,
  "no-window": "No EVM window was open for this account. Press again to open one.",
  exhausted: "The EVM window had no room for this hand-in (used up, expired, or for another contract). Press again to open a new one.",
  invalid: "The chain refused the EVM window. Press again.",
};
/** The first line of what went wrong. viem wraps QoreX's plain errors ("An unknown RPC error occurred."), so QoreX's own words win. */
export function firstLine(e) {
  let root = e;
  for (let i = 0; root?.cause && i < 8; i++) root = root.cause;
  const qorex = /^QoreX/.test(root?.message ?? "") ? root.message : null;
  return String(qorex ?? e?.shortMessage ?? e?.message ?? e).split("\n")[0];
}
export const isRejection = (e) => /rejected|denied/i.test(firstLine(e));

/** Thrown when the student says no to the one-shot window: the flow stops instead of falling back to a wider window. */
export class WindowDeclined extends Error {
  constructor() { super("declined the one-shot window"); this.name = "WindowDeclined"; }
}

/**
 * A card {kind, title, body, note} for an error while handing in. `opened`: a one-shot window is open for this account
 * (approved in this attempt or reused), so "nothing was sent" would be untrue. `note`: what happened to the window request.
 */
export function walletError(e, { opened = false, note = null } = {}) {
  const notes = [opened && WINDOW_LEFT, note].filter(Boolean).join(" ") || undefined;
  const nothing = opened ? "Nothing was handed in." : "Nothing was sent.";
  const card = (kind, title, body) => ({ kind, title, body, note: notes });
  if (e?.name === "WindowDeclined") return { kind: "warn", title: "You declined the one-shot window", body: "You declined the one-shot window, so nothing was handed in. Press again to retry." };
  if (e?.name === "WaitForTransactionReceiptTimeoutError") return card("warn", "Still waiting for the block", "The hand-in was sent but hasn't shown up in a block after 2 minutes. It may still land; check Verify on the main page in a few minutes.");
  const kind = classifyEvmWindowRejection(e);
  if (kind) return { kind: "no", title: "Refused by the chain", body: WINDOW[kind], note: note ?? undefined }; // no usable window left
  if (isRejection(e)) return card("warn", "You said no in QoreX", nothing);
  const msg = firstLine(e);
  if (/locked/i.test(msg)) return card("warn", "QoreX is locked", `Unlock QoreX and press again. ${nothing}`);
  if (/not yet supported/i.test(msg)) return card("no", "This QoreX can't send EVM transactions", `Update QoreX (extension 0.4.5 or app 1.2.5, or later), then press again. ${nothing}`);
  return card("warn", "That didn't work", msg);
}
