// receipts.mjs - read receipts from the Native contract and refuse look-alikes. Works in Node and browsers.

/** GET a CosmWasm smart query over REST and return its `.data`. */
export async function smartQuery(rest, contract, msg) {
  const res = await fetch(`${rest}/cosmwasm/wasm/v1/contract/${contract}/smart/${btoa(JSON.stringify(msg))}`);
  if (!res.ok) throw new Error(`Query to ${contract} failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return (await res.json()).data;
}

/** The receipt array from a `latest` reply: the live contract wraps it as {receipts:[...]}. */
export const receiptList = (data) => (Array.isArray(data) ? data : data?.receipts ?? []);

/**
 * The newest receipt for this file hash recorded by `sender`, or null. Anyone can record a note containing
 * our hash, so the sender must match too.
 */
export function findReceipt(receipts, { fileHash, sender }) {
  const tag = ` h=${fileHash.replace(/^0x/, "").toLowerCase()}`;
  return receipts
    .filter((r) => r.sender === sender && `${r.note} `.includes(`${tag} `))
    .reduce((best, r) => (!best || r.id > best.id ? r : best), null);
}
