import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { network } from "hardhat";
import { encodeAbiParameters, encodePacked, keccak256, stringToHex, type Hex } from "viem";

const PQC_VERIFY = "0x0000000000000000000000000000000000000a01";
const PQC_KEYS = "0x0000000000000000000000000000000000000a02";
const BRIDGE = "0x0000000000000000000000000000000000000901";
const KEY = "0xc0ffee" as Hex;
const Op = { Open: 0, Extend: 1, Enrol: 2, Unenrol: 3, EnrolWallet: 4, RotateTeacherKey: 5 } as const;
// The mock precompile accepts keccak256("ok", key, message) as a signature by `key`.
const mockSig = (key: Hex, msg: Hex) => keccak256(encodePacked(["string", "bytes", "bytes"], ["ok", key, msg]));

describe("HandIn teacher commands", async () => {
  const { viem } = await network.create();
  const test = await viem.getTestClient();
  const pub = await viem.getPublicClient();

  // Mock precompile and bridge code at the QoreChain addresses (Hardhat's EVM has none).
  const mock = await viem.deployContract("MockPqc");
  const code = (await pub.getCode({ address: mock.address }))!;
  await test.setCode({ address: PQC_VERIFY, bytecode: code });
  await test.setCode({ address: PQC_KEYS, bytecode: code });
  const bridge = await viem.deployContract("MockBridge");
  await test.setCode({ address: BRIDGE, bytecode: (await pub.getCode({ address: bridge.address }))! });

  let hand: Awaited<ReturnType<typeof deploy>>;
  const deploy = () => viem.deployContract("HandIn", [keccak256(KEY), "qor1receipts"]);
  const now = async () => (await pub.getBlock()).timestamp;

  const openArgs = (id: bigint, deadline: bigint, selfEnrol = false) =>
    encodeAbiParameters([{ type: "uint64" }, { type: "uint64" }, { type: "bool" }], [id, deadline, selfEnrol]);
  const extendArgs = (id: bigint, deadline: bigint) =>
    encodeAbiParameters([{ type: "uint64" }, { type: "uint64" }], [id, deadline]);
  const hashArg = (h: Hex) => encodeAbiParameters([{ type: "bytes32" }], [h]);

  const sign = async (op: number, args: Hex, key: Hex = KEY) =>
    mockSig(key, await hand.read.commandMessage([op, keccak256(args), await hand.read.nonce()]));
  const cmd = async (op: number, args: Hex, key: Hex = KEY) =>
    hand.write.command([op, args, key, await sign(op, args, key)]);

  beforeEach(async () => { hand = await deploy(); });

  it("opens an assignment with the teacher's signature", async () => {
    const deadline = (await now()) + 3600n;
    await cmd(Op.Open, openArgs(3n, deadline));
    const [d, open, selfEnrol] = await hand.read.assignments([3n]);
    assert.deepEqual([d, open, selfEnrol], [deadline, true, false]);
    assert.equal(await hand.read.nonce(), 1n);
  });

  it("refuses a command signed by any other key", async () => {
    const args = openArgs(3n, (await now()) + 3600n);
    await viem.assertions.revertWithCustomError(cmd(Op.Open, args, "0xbad"), hand, "BadTeacherSignature");
  });

  it("refuses a replayed command", async () => {
    const args = openArgs(3n, (await now()) + 3600n);
    const sig = await sign(Op.Open, args);
    await hand.write.command([Op.Open, args, KEY, sig]);
    await viem.assertions.revertWithCustomError(hand.write.command([Op.Open, args, KEY, sig]), hand, "BadTeacherSignature");
  });

  it("extends only to a later deadline", async () => {
    const deadline = (await now()) + 3600n;
    await cmd(Op.Open, openArgs(3n, deadline));
    await viem.assertions.revertWithCustomError(cmd(Op.Extend, extendArgs(3n, deadline - 1n)), hand, "BadDeadline");
    await viem.assertions.revertWithCustomError(cmd(Op.Extend, extendArgs(99n, deadline + 10n)), hand, "UnknownAssignment");
    await cmd(Op.Extend, extendArgs(3n, deadline + 10n));
    assert.equal((await hand.read.assignments([3n]))[0], deadline + 10n);
  });

  it("rotates the teacher key", async () => {
    const newKey = "0xc0ffe2" as Hex;
    await cmd(Op.RotateTeacherKey, hashArg(keccak256(newKey)));
    const args = openArgs(3n, (await now()) + 3600n);
    await viem.assertions.revertWithCustomError(cmd(Op.Open, args), hand, "BadTeacherSignature");
    await cmd(Op.Open, args, newKey);
    assert.equal((await hand.read.assignments([3n]))[1], true);
  });

  it("guards Open and manages the roster", async () => {
    const t = await now();
    await viem.assertions.revertWithCustomError(cmd(Op.Open, openArgs(1n, t)), hand, "BadDeadline");
    await cmd(Op.Open, openArgs(1n, t + 3600n));
    await viem.assertions.revertWithCustomError(cmd(Op.Open, openArgs(1n, t + 7200n)), hand, "AlreadyOpen");
    const h = keccak256("0x1234");
    await cmd(Op.Enrol, hashArg(h));
    assert.equal(await hand.read.enrolled([h]), true);
    await cmd(Op.Unenrol, hashArg(h));
    assert.equal(await hand.read.enrolled([h]), false);
    const w = "0x00000000000000000000000000000000000000aa";
    await cmd(Op.EnrolWallet, encodeAbiParameters([{ type: "address" }], [w]));
    assert.equal(await hand.read.enrolledWallet([w]), true);
  });

  it("MockBridge counts up and refuses the fail payload", async () => {
    const b = await viem.getContractAt("MockBridge", BRIDGE);
    await b.write.executeCrossVMCall([0, "x", "0x7b7d"]);
    assert.equal(await b.read.counter(), 1n);
    await viem.assertions.revertWithCustomError(
      b.write.executeCrossVMCall([0, "x", stringToHex('{"fail":{}}')]), b, "NativeRefused");
  });
});
