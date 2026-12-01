// window.mjs - the one-shot EVM window the QoreX page asks for: 1 transaction, to the HandIn contract only, for
// about 5 minutes. QoreX's native provider (window.qorex.native.signAndBroadcast) takes protobuf-encoded messages.
import { evmWindowCost, openEvmWindowMessage, toQorAddress } from "@qorechain/evm/window";

export const HANDIN_GAS = 1_600_000n; // the relay's limit for a hand-in; testnet charges half the limit
export const FEE_CAP = 250_000_000_000n; // 250 gwei, the cap every Handed In send uses (base fee is 100 gwei)
export const TIP = 12_500_000_000n;
export const WINDOW_BLOCKS = 200n; // about 5 minutes at 1.47 s a block on diana
const WINDOW_COST = evmWindowCost({ gas: HANDIN_GAS, maxFeePerGas: FEE_CAP });

// Just enough protobuf for MsgOpenEVMWindow (fields 1 sender, 2 blocks, 3 max_txs, 4 max_value, 6 allowed_targets).
const varint = (v) => {
  const out = [];
  for (let n = BigInt(v); ; n >>= 7n) {
    if (n < 0x80n) { out.push(Number(n)); return out; }
    out.push(Number(n & 0x7fn) | 0x80);
  }
};
const text = (no, s) => { const b = new TextEncoder().encode(s); return [...varint((no << 3) | 2), ...varint(b.length), ...b]; };
const uint = (no, v) => [...varint(no << 3), ...varint(v)];

/** MsgOpenEVMWindow for `address` (0x): one HandIn call of up to HANDIN_GAS at FEE_CAP, WINDOW_BLOCKS long. */
export function oneShotWindow(address, contract) {
  const { typeUrl, value: m } = openEvmWindowMessage({
    sender: toQorAddress(address), blocks: WINDOW_BLOCKS, maxTxs: 1n,
    maxValue: WINDOW_COST, allowedTargets: [contract],
  });
  const bytes = [...text(1, m.sender), ...uint(2, m.blocks), ...uint(3, m.maxTxs), ...text(4, m.maxValue),
    ...m.allowedTargets.flatMap((t) => text(6, t))];
  return { typeUrl, value: Uint8Array.from(bytes), sender: m.sender };
}

/**
 * Can the hand-in use the window /api/window reports, instead of opening another? Only a live one-shot-style window:
 * HandIn as its only target, a transaction and one hand-in's fee left, and at least 20 blocks (about 30 s) to go.
 */
export function reusable(w, contract) {
  const big = (v) => { try { return BigInt(v ?? 0); } catch { return 0n; } };
  return w?.live === true && big(w.remainingTxs) >= 1n && big(w.remainingBlocks) >= 20n && big(w.remainingValue) >= WINDOW_COST
    && w.allowedTargets?.length === 1 && w.allowedTargets[0].toLowerCase() === contract.toLowerCase();
}
