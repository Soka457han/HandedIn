import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { network } from "hardhat";
import { generatePqcKeypair, pqcVerify } from "@qorechain/sdk";
import { hexToBytes, keccak256, encodeAbiParameters } from "viem";
import {
  OPS, keysFromSeed, keyHash, commandMessage, encodeArgs, signCommand, handInMessage, signHandIn, noteFor, walletWho,
} from "../signer.mjs";

const seed = randomBytes(32).toString("hex");
const fileHash = keccak256("0x68656c6c6f");
const ctx = (contract, nonce = 0) => ({ chainId: 31337, contract, nonce });

test("signer messages match the contract byte for byte", async () => {
  const { viem } = await network.create();
  const teacher = keysFromSeed(seed);
  const hand = await viem.deployContract("HandIn", [keyHash(teacher.publicKey), "qor1receipts"]);
  const [wallet] = await viem.getWalletClients();
  const k = keyHash(keysFromSeed(randomBytes(32).toString("hex")).publicKey);

  assert.deepEqual(OPS, ["Open", "Extend", "Enrol", "Unenrol", "EnrolWallet", "RotateTeacherKey", "UnenrolWallet"]);
  const w = encodeArgs("UnenrolWallet", [wallet.account.address]);
  assert.equal(commandMessage(31337, hand.address, "UnenrolWallet", keccak256(w), 1), await hand.read.commandMessage([6, keccak256(w), 1n]));
  const args = encodeArgs("Open", [7n, 2000000000n, true]);
  assert.equal(commandMessage(31337, hand.address, 0, keccak256(args), 5), await hand.read.commandMessage([0, keccak256(args), 5n]));
  assert.equal(handInMessage(31337, hand.address, 7n, fileHash, k, 3), await hand.read.handInMessage([7n, fileHash, k, 3n]));

  assert.equal(noteFor(7n, k, fileHash), await hand.read.note([7n, k, fileHash, false]));
  const who = walletWho(wallet.account.address);
  assert.equal(noteFor(7n, who, fileHash, true), await hand.read.note([7n, who, fileHash, true]));
  assert.match(noteFor(7n, who, fileHash, true), /^HANDIN a=7 w=[0-9a-f]{16} h=[0-9a-f]{64}$/);
});

test("encodeArgs matches the abi each op decodes", () => {
  const addr = "0x25110325b1A70e5DA88690be1824d293E8b0e44E";
  assert.equal(encodeArgs("Extend", [7n, 9n]), encodeAbiParameters([{ type: "uint64" }, { type: "uint64" }], [7n, 9n]));
  assert.equal(encodeArgs("Enrol", [fileHash]), encodeAbiParameters([{ type: "bytes32" }], [fileHash]));
  assert.equal(encodeArgs("EnrolWallet", [addr]), encodeAbiParameters([{ type: "address" }], [addr]));
  assert.equal(encodeArgs("UnenrolWallet", [addr]), encodeAbiParameters([{ type: "address" }], [addr]));
  assert.throws(() => encodeArgs("Steal", []), /unknown op/);
  assert.throws(() => keysFromSeed("not a key"), /64 characters/);
});

test("a real ML-DSA-87 signature verifies with the SDK", () => {
  const keys = keysFromSeed(seed);
  assert.deepEqual(keys.publicKey, generatePqcKeypair(Buffer.from(seed, "hex")).publicKey);
  const contract = "0x1b6bb5b68447b5320fe647f27519777440659012";

  const h = signHandIn(keys, ctx(contract, 2), 7n, fileHash);
  const msg = handInMessage(31337, contract, 7n, fileHash, keyHash(keys.publicKey), 2);
  assert.ok(pqcVerify(hexToBytes(h.pubkey), hexToBytes(msg), hexToBytes(h.sig)));
  assert.equal(hexToBytes(h.sig).length, 4627);
  // a different nonce is a different message
  assert.ok(!pqcVerify(hexToBytes(h.pubkey), hexToBytes(handInMessage(31337, contract, 7n, fileHash, keyHash(keys.publicKey), 3)), hexToBytes(h.sig)));

  const c = signCommand(keys, ctx(contract, 1), "Open", [7n, 2000000000n, false]);
  assert.equal(c.op, 0);
  assert.ok(pqcVerify(hexToBytes(c.pubkey), hexToBytes(commandMessage(31337, contract, 0, keccak256(c.args), 1)), hexToBytes(c.sig)));
});
