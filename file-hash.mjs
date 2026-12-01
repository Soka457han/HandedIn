// file-hash.mjs - a file's sha256 in the browser, shared by the main page (student-page.mjs) and the QoreX page (qorex/).
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

const MAX = 200 * 1024 * 1024, CHUNK = 4 * 1024 * 1024;

/** sha256 in 4 MB pieces, so a big file never sits in memory at once. Refuses empty files and files over 200 MB. */
export async function hashFile(file, progress) {
  if (file.size === 0) throw new Error("That file is empty. Pick the file with your work in it.");
  if (file.size > MAX) throw new Error(`That file is ${(file.size / 1048576).toFixed(0)} MB. This demo takes files up to 200 MB.`);
  const h = sha256.create();
  for (let at = 0; at < file.size; at += CHUNK) {
    h.update(new Uint8Array(await file.slice(at, at + CHUNK).arrayBuffer()));
    progress(Math.min(100, Math.round(((at + CHUNK) / file.size) * 100)));
  }
  return `0x${bytesToHex(h.digest())}`;
}
