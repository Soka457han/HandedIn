// handin.mjs - Handed In CLI on the QoreChain diana testnet. Never prints a mnemonic or a seed.
//
// Roles:
//   teacher  hybrid account; deploys HandIn and sends teacher commands (opening windows needs its ML-DSA-87 key).
//   relay    hybrid account; pays for hand-ins. Holds no authority: HandIn checks the students' ML-DSA-87 signatures.
//   teacher-sign.key  the teacher's ML-DSA-87 command key. HandIn knows only its hash; every command is signed by it.
//
//   node handin.mjs init                               create teacher, relay and the teacher command key
//   node handin.mjs register                           register both accounts' ML-DSA-87 keys (once)
//   node handin.mjs window open|scoped|relay|status    open: teacher, unscoped (deploy); scoped: teacher, HandIn only;
//                                                      relay: relay, HandIn only, 40 txs, 17,280 blocks (~7 h)
//   node handin.mjs deploy                             deploy HandIn (needs "window open")
//   node handin.mjs open <id> <minutes> [--self-enrol] teacher opens an assignment due in <minutes>
//   node handin.mjs extend <id> <minutes>              teacher moves the deadline <minutes> later
//   node handin.mjs student-key <name>                 make a student ML-DSA-87 key (seed saved under students/)
//   node handin.mjs enrol <name>                       teacher enrols that student's key hash
//   node handin.mjs unenrol <name>                     teacher revokes that key everywhere, self-enrol classes too
//   node handin.mjs hand-in <id> <file> --as <name>    the student signs the file's sha256, the relay sends it
//   node handin.mjs verify <file>                      find the file's receipt on the Native side
//   node handin.mjs drill forged-teacher <id>          extend with the teacher's public key but a forged signature
//   node handin.mjs drill forged-student <id> <file> --as <name>   the relay key with a forged student signature
//   node handin.mjs drill late <id> <file> --as <name> a properly signed hand-in after the deadline
//   node handin.mjs drill revoked <id> <file> --as <name>   a properly signed hand-in from an unenrolled key
//   node handin.mjs drill too-many <id> <file> --as <name>  a 4th hand-in by one key for one assignment
//   node handin.mjs drill native-refuses               the Native contract refuses, so the EVM side is undone
//   node handin.mjs status                             the deployment, its state and the accounts
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomBytes, createHash } from "node:crypto";
import { decodeEventLog, toHex, hexToString } from "viem";
import { generateMnemonic, fetchPqcStatus, buildRegisterPqcKeyMsg, signProofOfPossession } from "@qorechain/sdk";
import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import {
  CHAIN_ID, REST, RECEIPTS, DIR, TEACHER_ENV, RELAY_ENV, TEACHER_SIGN, STUDENTS, txUrl, HANDIN_GAS, COMMAND_GAS, pub, abi,
  read, call, teacher, relay, deployment, saveDeployment, contractAddress, balanceQor, broadcast,
  openWindow, windowStatus, relayWindow, sendEvm, deployHandIn, dryRun, txEvents, findHandIn,
} from "./chain.mjs";
import { keysFromSeed, keyHash, signCommand, signHandIn, OPS } from "./signer.mjs";
import { smartQuery } from "./receipts.mjs";

const writeSecret = (file, text) => {
  if (existsSync(file)) throw new Error(`${file} already exists; not overwriting`);
  writeFileSync(file, text, { mode: 0o600 });
};
const seedFile = (file) => readFileSync(file, "utf8").split("\n")[0].trim();
const teacherKeys = () => keysFromSeed(seedFile(TEACHER_SIGN));
const studentFile = (name) => {
  if (!/^[\w-]{1,32}$/.test(name ?? "")) throw new Error("a student name is 1-32 letters, digits, _ or -");
  return join(STUDENTS, `${name}.key`);
};
const studentKeys = (name) => {
  const f = studentFile(name);
  if (!existsSync(f)) throw new Error(`no key for ${name}: node handin.mjs student-key ${name}`);
  return keysFromSeed(seedFile(f));
};
const sha256 = (file) => `0x${createHash("sha256").update(readFileSync(file)).digest("hex")}`;
const asName = (args) => { const i = args.indexOf("--as"); if (i < 0 || !args[i + 1]) throw new Error("say who hands in: --as <name>"); return args[i + 1]; };
const chainNow = async () => (await pub.getBlock()).timestamp;
const ctx = async () => ({ chainId: 9800, contract: contractAddress() });

const show = (r, what) => {
  console.log(r.ok ? `  ${what}: DONE` : `  ${what}: REFUSED BY ${String(r.by ?? "the chain").toUpperCase()}: ${r.reason}`);
  if (r.tx) console.log(`      ${txUrl(r.tx)}`);
  if (r.evmTx) console.log(`      EVM tx ${r.evmTx}`);
  if (!r.ok) process.exitCode = 1;
  return r;
};

/** Teacher signs a command with teacher-sign.key; the teacher account sends it through its scoped window. */
async function teacherCommand(op, values, label) {
  const cmd = signCommand(teacherKeys(), { ...(await ctx()), nonce: await read("nonce") }, op, values);
  const r = show(await sendEvm(await teacher(), { to: contractAddress(), data: call("command", [cmd.op, cmd.args, cmd.pubkey, cmd.sig]) }), label);
  for (const log of r.logs ?? []) {
    try {
      const e = decodeEventLog({ abi: abi(), ...log });
      if (e.eventName === "Command") console.log(`      Command event: op ${OPS[e.args.op]}, nonce ${e.args.nonce}, args ${e.args.args}`);
    } catch { /* another event */ }
  }
  return r;
}

/** The student's signed hand-in, sent by the relay. */
async function handIn(id, file, name, { gas = HANDIN_GAS, forged = false, preflight = false } = {}) {
  const keys = studentKeys(name), fileHash = sha256(file);
  const nonce = await read("studentNonce", [keyHash(keys.publicKey)]);
  const h = signHandIn(keys, { ...(await ctx()), nonce }, id, fileHash);
  // forged: the student's public key with a signature from a key the relay made up
  const sig = forged ? signHandIn(ml_dsa87.keygen(randomBytes(32)), { ...(await ctx()), nonce }, id, fileHash).sig : h.sig;
  const R = await relay(), data = call("handIn", [h.id, fileHash, h.pubkey, sig]);
  if (preflight) { const d = await dryRun(R.evm, contractAddress(), data); if (d.reason) return { ok: false, by: "dry run (no fee)", reason: d.reason, fileHash }; }
  const r = await sendEvm(R, { to: contractAddress(), data, gas });
  if (r.ok) {
    for (const log of r.logs ?? []) {
      try {
        const e = decodeEventLog({ abi: abi(), ...log });
        if (e.eventName === "HandedIn") r.reply = e.args.nativeReply;
      } catch { /* another event */ }
    }
  }
  return { ...r, fileHash };
}

const cmds = {
  async init() {
    mkdirSync(DIR, { recursive: true, mode: 0o700 });
    for (const f of [TEACHER_ENV, RELAY_ENV, TEACHER_SIGN]) if (existsSync(f)) throw new Error(`${f} already exists; not overwriting`);
    writeSecret(TEACHER_ENV, `# Handed In teacher account. QoreChain diana TESTNET only.\nTEACHER_MNEMONIC="${generateMnemonic(256)}"\n`);
    writeSecret(RELAY_ENV, `# Handed In relay account. QoreChain diana TESTNET only. Pays for hand-ins; no authority.\nRELAY_MNEMONIC="${generateMnemonic(256)}"\n`);
    writeSecret(TEACHER_SIGN, `${randomBytes(32).toString("hex")}\n# Handed In teacher ML-DSA-87 command key (32-byte seed). Keep it offline.\n`);
    await cmds.whoami();
    console.log("\nNext: fund both qor1 addresses at https://dashboard.qorechain.io/faucet, then: node handin.mjs status");
  },
  async whoami() {
    for (const [n, acc] of [["teacher", await teacher()], ["relay", await relay()]]) console.log(`${n.padEnd(8)} ${acc.cosmos}  ${acc.evm}`);
    console.log(`teacher command key hash ${keyHash(teacherKeys().publicKey)}`);
  },
  async register() {
    for (const [n, acc] of [["teacher", await teacher()], ["relay", await relay()]]) {
      const st = await fetchPqcStatus({ rest: REST, address: acc.cosmos });
      if (st.registered) { console.log(`${n}: ML-DSA-87 key already registered`); continue; }
      const pop = signProofOfPossession({ chainId: CHAIN_ID, account: acc.cosmos, keypair: acc.pqc });
      const msg = buildRegisterPqcKeyMsg(acc.cosmos, { pqcKeypair: acc.pqc, proofOfPossession: pop });
      const res = await broadcast(acc, [msg], "register ML-DSA-87 key", "classical");
      if (!res.code) await txEvents(res.transactionHash); // throws unless it is in a block with code 0
      console.log(res.code === 0 ? `${n}: ML-DSA-87 key registered  ${txUrl(res.transactionHash)}` : `${n}: REFUSED code ${res.code}: ${res.rawLog}`);
      if (res.code) process.exitCode = 1;
    }
  },
  async window(mode = "status") {
    if (mode === "status") {
      for (const [n, acc] of [["teacher", await teacher()], ["relay", await relay()]]) {
        const w = await windowStatus(acc);
        console.log(`${n.padEnd(8)} ${w.found ? `window ${w.live ? "live" : "not usable"}: ${w.remainingBlocks} blocks, ${w.remainingTxs} txs, ${w.remainingValue} uqor left${w.allowedTargets?.length ? `, only ${w.allowedTargets.join(",")}` : ""}` : "no window"}`);
      }
      return;
    }
    const plans = {
      open: () => [teacher, { maxTxs: 2, blocks: 600, gas: 2_000_000n }],
      scoped: () => [teacher, { targets: [contractAddress()], maxTxs: 10, blocks: 1200, gas: COMMAND_GAS }],
      relay: () => [relay, relayWindow()],
    };
    if (!plans[mode]) throw new Error("window open|scoped|relay|status");
    const [who, opts] = plans[mode]();
    const res = await openWindow(await who(), opts);
    if (res.code) { console.log(`REFUSED code ${res.code}: ${res.rawLog}`); process.exitCode = 1; return; }
    console.log(`${mode} window opened${opts.targets ? ` for ${opts.targets[0]} only` : ""}: ${opts.blocks} blocks, ${opts.maxTxs} txs  ${txUrl(res.transactionHash)}`);
  },
  async deploy() {
    if (deployment()?.contract) throw new Error(`already deployed at ${deployment().contract}; move deployments.json away to redeploy`);
    const t = await teacher(), teacherKeyHash = keyHash(teacherKeys().publicKey);
    const d = await deployHandIn(t, [teacherKeyHash, RECEIPTS]);
    saveDeployment({ network: CHAIN_ID, evmChainId: 9800, ...d, teacherKeyHash, receipts: RECEIPTS, teacher: t.cosmos, relay: (await relay()).cosmos });
    console.log(`HandIn ${d.contract}  block ${d.deployBlock}  ${txUrl(d.deployTx)}`);
  },
  async open(id, minutes, flag) {
    const deadline = (await chainNow()) + BigInt(Math.round(Number(minutes) * 60));
    await teacherCommand("Open", [BigInt(id), deadline, flag === "--self-enrol"], `open assignment ${id}, due ${new Date(Number(deadline) * 1000).toISOString()}`);
  },
  async extend(id, minutes) {
    const [old] = await read("assignments", [BigInt(id)]);
    const now = await chainNow();
    const deadline = (old > now ? old : now) + BigInt(Math.round(Number(minutes) * 60));
    await teacherCommand("Extend", [BigInt(id), deadline], `extend assignment ${id} to ${new Date(Number(deadline) * 1000).toISOString()}`);
  },
  async "student-key"(name) {
    mkdirSync(STUDENTS, { recursive: true, mode: 0o700 });
    const f = studentFile(name);
    writeSecret(f, `${randomBytes(32).toString("hex")}\n# Handed In student ML-DSA-87 key (32-byte seed) for "${name}". Names stay off chain.\n`);
    console.log(`${name}: key saved to ${f}\n  key hash (the student's id on chain) ${keyHash(studentKeys(name).publicKey)}`);
  },
  async enrol(name) {
    const k = keyHash(studentKeys(name).publicKey);
    await teacherCommand("Enrol", [k], `enrol ${name} (${k.slice(0, 18)}...)`);
  },
  async unenrol(name) {
    const k = keyHash(studentKeys(name).publicKey);
    await teacherCommand("Unenrol", [k], `unenrol ${name} (${k.slice(0, 18)}...)`);
  },
  async "hand-in"(id, file, ...rest) {
    const name = asName(rest);
    const r = show(await handIn(id, file, name, { preflight: true }), `${name} hands in ${file} for assignment ${id}`);
    if (r.ok) console.log(`      sha256 ${r.fileHash.slice(2)}\n      Native reply ${r.reply ? hexToString(r.reply) : "(none)"}`);
  },
  async verify(file) {
    const fileHash = sha256(file), hit = await findHandIn({ fileHash });
    console.log(hit.found ? `Handed in: receipt #${hit.id} at block ${hit.height}: ${hit.note}` : `No receipt from Handed In for this file (sha256 ${fileHash.slice(2)})`);
    if (hit.found) console.log(`      assignment ${hit.assignment}, ${hit.time}  ${txUrl(hit.tx)}`);
    if (hit.later) console.log(`      the first hand-in of this file; ${hit.later} later ${hit.later === 1 ? "copy" : "copies"}`);
    if (!hit.found) process.exitCode = 1;
  },
  async drill(kind, ...args) {
    const R = await relay(), to = contractAddress();
    if (kind === "forged-teacher") {
      // The teacher's public key is public; the signature comes from a key the relay made up.
      const [old] = await read("assignments", [BigInt(args[0])]);
      const real = teacherKeys();
      const fake = signCommand(ml_dsa87.keygen(randomBytes(32)), { ...(await ctx()), nonce: await read("nonce") }, "Extend", [BigInt(args[0]), old + 86_400n]);
      show(await sendEvm(R, { to, data: call("command", [fake.op, fake.args, toHex(real.publicKey), fake.sig]), gas: COMMAND_GAS }), `forged "extend assignment ${args[0]} by a day"`);
    } else if (kind === "forged-student") {
      show(await handIn(args[0], args[1], asName(args), { forged: true, gas: COMMAND_GAS }), `relay hands in ${args[1]} as ${asName(args)} with a forged signature`);
    } else if (["late", "revoked", "too-many"].includes(kind)) {
      // A properly signed hand-in sent without a dry run, so the refusal lands on chain.
      const why = { late: "after the deadline", revoked: "with an unenrolled key", "too-many": "once more than the cap" }[kind];
      const count = await smartQuery(REST, RECEIPTS, { count: {} });
      show(await handIn(args[0], args[1], asName(args), { gas: 400_000n }), `${asName(args)} hands in ${args[1]} ${why}`);
      console.log(`      Native count ${count.count} -> ${(await smartQuery(REST, RECEIPTS, { count: {} })).count} (unchanged = no receipt)`);
    } else if (kind === "native-refuses") {
      const [drills, count] = await Promise.all([read("drills"), smartQuery(REST, RECEIPTS, { count: {} })]);
      show(await sendEvm(R, { to, data: call("drillNativeRefuses", []), gas: 1_200_000n }), "drillNativeRefuses (Native side refuses)");
      const [after, countAfter] = await Promise.all([read("drills"), smartQuery(REST, RECEIPTS, { count: {} })]);
      console.log(`      drills counter ${drills} -> ${after} (unchanged = EVM side undone); Native count ${count.count} -> ${countAfter.count}`);
    } else throw new Error("drill forged-teacher|forged-student|late|revoked|too-many|native-refuses");
  },
  async status() {
    const d = deployment();
    if (!d?.contract) console.log("no contract yet");
    else {
      const [nonce, drills, tkh] = await Promise.all([read("nonce"), read("drills"), read("teacherKeyHash")]);
      console.log(JSON.stringify({ ...d, onChain: { nonce: String(nonce), drills: String(drills), teacherKeyHash: tkh } }, null, 2));
    }
    if (!existsSync(TEACHER_ENV)) return;
    for (const [n, acc] of [["teacher", await teacher()], ["relay", await relay()]]) {
      const pq = await fetchPqcStatus({ rest: REST, address: acc.cosmos }).catch(() => ({}));
      console.log(`${n.padEnd(8)} ${acc.cosmos}  ${acc.evm}  ${await balanceQor(acc.cosmos)} QOR  ML-DSA-87 ${pq.registered ? "registered" : "not registered"}`);
    }
  },
};

if (process.argv[1]?.replace(/\\/g, "/").endsWith("handin.mjs")) {
  const [cmd, ...args] = process.argv.slice(2);
  if (!cmds[cmd]) {
    console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").filter((l) => l.startsWith("//")).map((l) => l.slice(3)).join("\n"));
    process.exit(cmd ? 1 : 0);
  }
  cmds[cmd](...args)
    .catch((e) => { console.error(`error: ${e?.shortMessage ?? e?.message ?? e}`); process.exitCode = 1; })
    // An RPC client left open after a failed broadcast can keep Node alive: exit once the command is done.
    .finally(() => process.exit());
}
