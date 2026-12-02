// signer.mjs - the exact bytes HandIn.sol checks, plus ML-DSA-87 signing. Browser-safe: viem and @noble/post-quantum only.
import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { encodePacked, encodeAbiParameters, toHex, hexToBytes, keccak256 } from "viem";

/** Same order as HandIn.Op. */
export const OPS = ["Open", "Extend", "Enrol", "Unenrol", "EnrolWallet", "RotateTeacherKey", "UnenrolWallet"];
const ARG_TYPES = {
  Open: ["uint64", "uint64", "bool"], Extend: ["uint64", "uint64"], Enrol: ["bytes32"], Unenrol: ["bytes32"],
  EnrolWallet: ["address"], RotateTeacherKey: ["bytes32"], UnenrolWallet: ["address"],
};
const opName = (op) => {
  const name = typeof op === "number" ? OPS[op] : op;
  if (!ARG_TYPES[name]) throw new Error(`unknown op ${op}`);
  return name;
};

/** The ML-DSA-87 keypair for a 32-byte seed in hex. */
export function keysFromSeed(seedHex) {
  const h = String(seedHex ?? "").trim().replace(/^0x/, "");
  if (!/^[0-9a-fA-F]{64}$/.test(h)) throw new Error("The seed must be 64 characters (0-9, a-f).");
  return ml_dsa87.keygen(hexToBytes(`0x${h}`));
}

/** keccak256 of the public key: the teacher key hash and a student's id on chain. */
export const keyHash = (publicKey) => keccak256(publicKey);

const sign = (msg, secretKey) => toHex(ml_dsa87.sign(hexToBytes(msg), secretKey, { extraEntropy: false }));

/** HandIn.commandMessage; `op` is the index or the name. */
export const commandMessage = (chainId, contract, op, argsHash, nonce) => encodePacked(
  ["string", "uint256", "address", "uint8", "bytes32", "uint256"],
  ["HandedIn:command:v1", BigInt(chainId), contract, OPS.indexOf(opName(op)), argsHash, BigInt(nonce)]);

/** The abi encoding command() decodes for each op. */
export const encodeArgs = (op, values) => {
  const name = opName(op);
  return encodeAbiParameters(ARG_TYPES[name].map((type) => ({ type })), values);
};

/** Sign a teacher command. `nonce` is HandIn.nonce(); a wrong one just makes the signature useless. */
export function signCommand(keys, { chainId, contract, nonce }, op, values) {
  const args = encodeArgs(op, values);
  const index = OPS.indexOf(opName(op));
  return { op: index, args, pubkey: toHex(keys.publicKey), sig: sign(commandMessage(chainId, contract, index, keccak256(args), nonce), keys.secretKey) };
}

/** HandIn.handInMessage; `n` is studentNonce[keyHash]. */
export const handInMessage = (chainId, contract, id, fileHash, keyHash_, n) => encodePacked(
  ["string", "uint256", "address", "uint64", "bytes32", "bytes32", "uint256"],
  ["HandedIn:handin:v1", BigInt(chainId), contract, BigInt(id), fileHash, keyHash_, BigInt(n)]);

/** Sign a hand-in with a student key. */
export function signHandIn(keys, { chainId, contract, nonce }, id, fileHash) {
  const msg = handInMessage(chainId, contract, id, fileHash, keyHash(keys.publicKey), nonce);
  return { id: BigInt(id), fileHash, pubkey: toHex(keys.publicKey), sig: sign(msg, keys.secretKey) };
}

/** A wallet's `who` in the note: the address left-aligned in 32 bytes, like bytes32(bytes20(addr)). */
export const walletWho = (address) => `0x${address.slice(2).toLowerCase().padEnd(64, "0")}`;

/** HandIn.note: the receipt text the contract writes to the Native side. */
export const noteFor = (id, who, fileHash, wallet = false) =>
  `HANDIN a=${BigInt(id)} ${wallet ? "w" : "k"}=${who.slice(2, 18).toLowerCase()} h=${fileHash.slice(2).toLowerCase()}`;
