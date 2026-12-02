// native.mjs - the one QoreChain message the QoreX page sends, and its error wording. Pure, so tests can check it.
// MsgCrossVMCall (qorechain.crossvm.v1): a QoreChain account calls a contract on the EVM lane in the same transaction.
// Field numbers from @qorechain/sdk: 1 sender, 2 source_vm, 3 target_vm, 4 target_contract, 5 payload (7 async: left false).
export const CROSS_VM_CALL_TYPE_URL = "/qorechain.crossvm.v1.MsgCrossVMCall";

const varint = (n) => { const out = []; let v = n >>> 0; while (v > 0x7f) { out.push((v & 0x7f) | 0x80); v >>>= 7; } out.push(v); return out; };
const field = (no, bytes) => [...varint((no << 3) | 2), ...varint(bytes.length), ...bytes];
const utf8 = (s) => [...new TextEncoder().encode(s)];
const hexBytes = (h) => { const s = h.replace(/^0x/, ""); const b = []; for (let i = 0; i < s.length; i += 2) b.push(parseInt(s.slice(i, i + 2), 16)); return b; };

/**
 * {typeUrl, value} for QoreX's signAndBroadcast. The chain derives the real source lane itself; source_vm must still
 * be a valid VM name, and "cosmwasm" is the one it accepts from a native account (checked on testnet 2026-12-02).
 */
export function crossVmCallMessage({ sender, contract, payload }) {
  const value = [...field(1, utf8(sender)), ...field(2, utf8("cosmwasm")), ...field(3, utf8("evm")), ...field(4, utf8(contract)), ...field(5, hexBytes(payload))];
  return { typeUrl: CROSS_VM_CALL_TYPE_URL, value: Uint8Array.from(value) };
}

/** The first line of what went wrong, preferring QoreX's own words. */
export function firstLine(e) {
  let root = e;
  for (let i = 0; root?.cause && i < 8; i++) root = root.cause;
  const qorex = /^QoreX/.test(root?.message ?? "") ? root.message : null;
  return String(qorex ?? e?.shortMessage ?? e?.message ?? e).split("\n")[0];
}
export const isRejection = (e) => /rejected|denied|declined/i.test(firstLine(e));
