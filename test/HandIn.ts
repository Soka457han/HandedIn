import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { network } from "hardhat";
import { encodeAbiParameters, encodePacked, keccak256, stringToHex, hexToString, type Hex } from "viem";

const PQC_VERIFY = "0x0000000000000000000000000000000000000a01";
const PQC_KEYS = "0x0000000000000000000000000000000000000a02";
const BRIDGE = "0x0000000000000000000000000000000000000901";
const KEY = "0xc0ffee" as Hex;
const Op = { Open: 0, Extend: 1, Enrol: 2, Unenrol: 3, EnrolWallet: 4, RotateTeacherKey: 5, UnenrolWallet: 6 } as const;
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

  it("logs each command's args", async () => {
    const h = keccak256("0x1234");
    const txHash = await cmd(Op.Enrol, hashArg(h));
    const [ev] = await pub.getContractEvents({ address: hand.address, abi: hand.abi, eventName: "Command", fromBlock: (await pub.getTransactionReceipt({ hash: txHash })).blockNumber });
    assert.deepEqual([ev.args.op, ev.args.nonce, ev.args.args], [Op.Enrol, 0n, hashArg(h)]);
  });

  it("refuses a zero key hash for RotateTeacherKey and Enrol", async () => {
    const zero = hashArg(`0x${"0".repeat(64)}`);
    await viem.assertions.revertWithCustomError(cmd(Op.RotateTeacherKey, zero), hand, "BadKeyHash");
    await viem.assertions.revertWithCustomError(cmd(Op.Enrol, zero), hand, "BadKeyHash");
    assert.equal(await hand.read.teacherKeyHash(), keccak256(KEY));
    assert.equal(await hand.read.nonce(), 0n);
  });

  it("MockBridge counts up and refuses the fail payload", async () => {
    const b = await viem.getContractAt("MockBridge", BRIDGE);
    await b.write.executeCrossVMCall([0, "x", "0x7b7d"]);
    assert.equal(await b.read.counter(), 1n);
    await viem.assertions.revertWithCustomError(
      b.write.executeCrossVMCall([0, "x", stringToHex('{"fail":{}}')]), b, "NativeRefused");
  });

  describe("student hand-ins", () => {
    const STUDENT = "0xabcdef01" as Hex;
    const FILE = keccak256("0x1234");
    const sHash = keccak256(STUDENT);
    const studentSig = async (id: bigint, file: Hex, key: Hex = STUDENT) =>
      mockSig(key, await hand.read.handInMessage([id, file, keccak256(key), await hand.read.studentNonce([keccak256(key)])]));
    const handIn = async (id: bigint, file: Hex = FILE, key: Hex = STUDENT) =>
      hand.write.handIn([id, file, key, await studentSig(id, file, key)]);
    // With an explicit gas limit viem skips its simulation, so Hardhat mines the transaction; it then
    // throws on the revert, and the receipt in the latest block must say "reverted".
    const minedRevert = async (send: () => Promise<Hex>) => {
      const before = await pub.getBlockNumber();
      await assert.rejects(send);
      const block = await pub.getBlock({ includeTransactions: false });
      assert.equal(block.number, before + 1n);
      assert.equal((await pub.getTransactionReceipt({ hash: block.transactions[0] })).status, "reverted");
    };
    const lastPayload = async () => (await viem.getContractAt("MockBridge", BRIDGE)).read.lastPayload();

    beforeEach(async () => {
      await cmd(Op.Open, openArgs(3n, (await now()) + 3600n));
      await cmd(Op.Enrol, hashArg(sHash));
    });

    it("an enrolled student hands in on time", async () => {
      const before = await lastPayload();
      const txHash = await handIn(3n);
      const [ev] = await pub.getContractEvents({ address: hand.address, abi: hand.abi, eventName: "HandedIn", fromBlock: (await pub.getTransactionReceipt({ hash: txHash })).blockNumber });
      assert.deepEqual([ev.args.id, ev.args.who, ev.args.fileHash, ev.args.wallet], [3n, sHash, FILE, false]);
      assert.equal(hexToString(ev.args.nativeReply!).startsWith('{"id":'), true);
      const note = `HANDIN a=3 k=${sHash.slice(2, 18)} h=${FILE.slice(2)}`;
      assert.equal(hexToString(await lastPayload()), `{"record":{"note":"${note}"}}`);
      assert.notEqual(await lastPayload(), before);
      assert.equal(await hand.read.studentNonce([sHash]), 1n);
    });

    it("the note fits the Native limit", async () => {
      const n = await hand.read.note([2n ** 64n - 1n, keccak256("0x78"), keccak256("0x79"), false]);
      assert.ok(n.length <= 140);
      assert.ok((await hand.read.note([1n, sHash, FILE, true])).includes(" w="));
    });

    it("a late hand-in changes nothing", async () => {
      await handIn(3n);
      const b = await viem.getContractAt("MockBridge", BRIDGE);
      const [payload, counter] = [await lastPayload(), await b.read.counter()];
      await test.increaseTime({ seconds: 7200 });
      await test.mine({ blocks: 1 });
      const late = keccak256("0x99"); // a different file, so a leaked receipt would change the payload
      await viem.assertions.revertWithCustomError(handIn(3n, late), hand, "TooLate");
      await minedRevert(async () => hand.write.handIn([3n, late, STUDENT, await studentSig(3n, late)], { gas: 3_000_000n }));
      assert.equal(await hand.read.studentNonce([sHash]), 1n);
      assert.equal(await lastPayload(), payload);
      assert.equal(await b.read.counter(), counter);
    });

    it("a closed (never opened) assignment refuses", async () => {
      await viem.assertions.revertWithCustomError(handIn(99n), hand, "Closed");
    });

    it("a forged student signature fails", async () => {
      // an enrolled key, so the call reaches pqcVerify; the signature is wrong
      await viem.assertions.revertWithCustomError(
        hand.write.handIn([3n, FILE, STUDENT, keccak256("0xdead")]), hand, "BadStudentSignature");
      // a signature by a different key over the right message also fails
      await viem.assertions.revertWithCustomError(
        hand.write.handIn([3n, FILE, STUDENT, await studentSig(3n, FILE, "0xbad")]), hand, "BadStudentSignature");
    });

    it("a replayed signature fails", async () => {
      const sig = await studentSig(3n, FILE);
      await hand.write.handIn([3n, FILE, STUDENT, sig]);
      await viem.assertions.revertWithCustomError(hand.write.handIn([3n, FILE, STUDENT, sig]), hand, "BadStudentSignature");
      await cmd(Op.Open, openArgs(4n, (await now()) + 3600n));
      const other = await studentSig(4n, FILE);
      await viem.assertions.revertWithCustomError(hand.write.handIn([3n, FILE, STUDENT, other]), hand, "BadStudentSignature");
      await handIn(3n); // a fresh signature (nonce 1) still works: re-hand-in before the deadline
      assert.equal(await hand.read.studentNonce([sHash]), 2n);
    });

    it("a valid signature replayed against a second HandIn fails", async () => {
      const sig = await studentSig(3n, FILE);
      hand = await deploy(); // same teacher key, assignment and roster: only the contract address differs
      await cmd(Op.Open, openArgs(3n, (await now()) + 3600n));
      await cmd(Op.Enrol, hashArg(sHash));
      await viem.assertions.revertWithCustomError(hand.write.handIn([3n, FILE, STUDENT, sig]), hand, "BadStudentSignature");
    });

    it("an unenrolled key is refused, except in a self-enrol class", async () => {
      const stranger = "0x5eed" as Hex;
      await viem.assertions.revertWithCustomError(handIn(3n, FILE, stranger), hand, "NotEnrolled");
      await cmd(Op.Open, openArgs(5n, (await now()) + 3600n, true));
      await handIn(5n, FILE, stranger);
      assert.equal(await hand.read.studentNonce([keccak256(stranger)]), 1n);
    });

    it("an unenrolled key is revoked, even in a self-enrol class, until enrolled again", async () => {
      await cmd(Op.Open, openArgs(5n, (await now()) + 3600n, true));
      await cmd(Op.Unenrol, hashArg(sHash));
      assert.equal(await hand.read.revoked([sHash]), true);
      const b = await viem.getContractAt("MockBridge", BRIDGE);
      const counter = await b.read.counter();
      await viem.assertions.revertWithCustomError(handIn(5n), hand, "KeyRevoked");
      await viem.assertions.revertWithCustomError(handIn(3n), hand, "KeyRevoked");
      await minedRevert(async () => hand.write.handIn([5n, FILE, STUDENT, await studentSig(5n, FILE)], { gas: 3_000_000n }));
      assert.equal(await hand.read.studentNonce([sHash]), 0n);
      assert.equal(await b.read.counter(), counter);
      await cmd(Op.Enrol, hashArg(sHash));
      assert.equal(await hand.read.revoked([sHash]), false);
      await handIn(5n);
    });

    it("a key hands in at most MAX_HANDINS times per assignment", async () => {
      assert.equal(await hand.read.MAX_HANDINS(), 3);
      for (let i = 0; i < 3; i++) await handIn(3n);
      assert.equal(await hand.read.handInCount([3n, sHash]), 3);
      const b = await viem.getContractAt("MockBridge", BRIDGE);
      const counter = await b.read.counter();
      await viem.assertions.revertWithCustomError(handIn(3n), hand, "TooManyHandIns");
      await minedRevert(async () => hand.write.handIn([3n, FILE, STUDENT, await studentSig(3n, FILE)], { gas: 3_000_000n }));
      assert.equal(await hand.read.studentNonce([sHash]), 3n);
      assert.equal(await b.read.counter(), counter);
      await cmd(Op.Open, openArgs(4n, (await now()) + 3600n));
      await handIn(4n); // the limit is per assignment
    });

    it("a Native refusal undoes the EVM side", async () => {
      await viem.assertions.revertWithCustomError(hand.write.drillNativeRefuses(), hand, "BridgeCallFailed");
      await minedRevert(() => hand.write.drillNativeRefuses({ gas: 3_000_000n }));
      assert.equal(await hand.read.drills(), 0n);
    });

    describe("wallet hand-ins", () => {
      const slot = (v: 0 | 1) => `0x${"0".repeat(63)}${v}` as Hex;
      const setKey = async (unregistered: 0 | 1, unproven: 0 | 1) => {
        await test.setStorageAt({ address: PQC_KEYS, index: 0, value: slot(unregistered) });
        await test.setStorageAt({ address: PQC_KEYS, index: 1, value: slot(unproven) });
      };
      let wallet: Awaited<ReturnType<typeof viem.getWalletClients>>[number];
      const fromWallet = (id = 3n, file: Hex = FILE, opts: { gas?: bigint } = {}) =>
        hand.write.handInFromWallet([id, file], { account: wallet.account, ...opts });
      const bridgeState = async () => {
        const b = await viem.getContractAt("MockBridge", BRIDGE);
        return [await b.read.counter(), await lastPayload()];
      };

      afterEach(() => setKey(0, 0));
      beforeEach(async () => {
        wallet = (await viem.getWalletClients())[1];
        await cmd(Op.EnrolWallet, encodeAbiParameters([{ type: "address" }], [wallet.account.address]));
      });

      it("a wallet with a proven key hands in", async () => {
        const txHash = await fromWallet();
        const [ev] = await pub.getContractEvents({ address: hand.address, abi: hand.abi, eventName: "HandedIn", fromBlock: (await pub.getTransactionReceipt({ hash: txHash })).blockNumber });
        const a = wallet.account.address.toLowerCase();
        assert.deepEqual([ev.args.id, ev.args.fileHash, ev.args.wallet], [3n, FILE, true]);
        assert.equal(ev.args.who!.slice(0, 42).toLowerCase(), a);
        assert.equal(hexToString(await lastPayload()), `{"record":{"note":"HANDIN a=3 w=${a.slice(2, 18)} h=${FILE.slice(2)}"}}`);
        assert.equal(await hand.read.walletHandedIn([3n, wallet.account.address]), true);
      });

      it("a wallet needs enrolment unless the class is self-enrol", async () => {
        const stranger = (await viem.getWalletClients())[2]; // never enrolled
        await viem.assertions.revertWithCustomError(
          hand.write.handInFromWallet([3n, FILE], { account: stranger.account }), hand, "NotEnrolled");
        await cmd(Op.Open, openArgs(6n, (await now()) + 3600n, true));
        await hand.write.handInFromWallet([6n, FILE], { account: stranger.account });
        assert.equal(await hand.read.walletHandedIn([6n, stranger.account.address]), true);
      });

      it("an unenrolled wallet is revoked, even in a self-enrol class, until enrolled again", async () => {
        const w = encodeAbiParameters([{ type: "address" }], [wallet.account.address]);
        await cmd(Op.Open, openArgs(6n, (await now()) + 3600n, true));
        await cmd(Op.UnenrolWallet, w);
        assert.equal(await hand.read.enrolledWallet([wallet.account.address]), false);
        assert.equal(await hand.read.revokedWallet([wallet.account.address]), true);
        const before = await bridgeState();
        await viem.assertions.revertWithCustomError(fromWallet(6n), hand, "KeyRevoked");
        await minedRevert(() => fromWallet(6n, FILE, { gas: 3_000_000n }));
        assert.equal(await hand.read.walletHandedIn([6n, wallet.account.address]), false);
        assert.deepEqual(await bridgeState(), before);
        await cmd(Op.EnrolWallet, w);
        assert.equal(await hand.read.revokedWallet([wallet.account.address]), false);
        await fromWallet(6n);
      });

      it("a wallet without a registered key is refused", async () => {
        await setKey(1, 0);
        const before = await bridgeState();
        await viem.assertions.revertWithCustomError(fromWallet(), hand, "NoPqcKey");
        assert.equal(await hand.read.walletHandedIn([3n, wallet.account.address]), false);
        assert.deepEqual(await bridgeState(), before);
      });

      it("an unproven key is refused", async () => {
        await setKey(0, 1);
        const before = await bridgeState();
        await viem.assertions.revertWithCustomError(fromWallet(), hand, "KeyNotProven");
        assert.equal(await hand.read.walletHandedIn([3n, wallet.account.address]), false);
        assert.deepEqual(await bridgeState(), before);
      });

      it("a second wallet hand-in is refused", async () => {
        await fromWallet();
        const before = await bridgeState();
        const other = keccak256("0x77");
        await viem.assertions.revertWithCustomError(fromWallet(3n, other), hand, "AlreadyHandedIn");
        await minedRevert(() => fromWallet(3n, other, { gas: 3_000_000n }));
        assert.deepEqual(await bridgeState(), before);
      });

      it("a late wallet hand-in is refused", async () => {
        const before = await bridgeState();
        await test.increaseTime({ seconds: 7200 });
        await test.mine({ blocks: 1 });
        await viem.assertions.revertWithCustomError(fromWallet(), hand, "TooLate");
        await minedRevert(() => fromWallet(3n, FILE, { gas: 3_000_000n }));
        assert.equal(await hand.read.walletHandedIn([3n, wallet.account.address]), false);
        assert.deepEqual(await bridgeState(), before);
      });
    });

    it("a forged deadline extension fails (right teacher key, wrong signature)", async () => {
      const args = extendArgs(3n, (await now()) + 99999n);
      await viem.assertions.revertWithCustomError(
        hand.write.command([Op.Extend, args, KEY, keccak256("0xdead")]), hand, "BadTeacherSignature");
    });
  });
});
