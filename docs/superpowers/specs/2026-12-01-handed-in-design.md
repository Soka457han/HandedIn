# Handed In: design

Date: 2026-12-01. Entry for QoreChain Build Before Q-Day, **Cross-VM** track. Solo. Submissions close **2026-12-02 23:59 UTC**. Target: everything public and checked by 18:00 UTC on Dec 2.

## Why

Students hand in work and are later told "I never got it" or "it was late". The record sits in a portal the school owns, so the teacher's word wins. Handed In gives the student a receipt that neither the teacher, the school nor a future quantum computer can erase, backdate or fake.

What QoreChain wants from this fest (researched 2026-12-01): the CTO's theme, "what remains protected when a classical key is no longer secret"; EVM apps moving to post-quantum (EVM hybrid signatures become required on mainnet in Q3 2027); a safe, real use for Cross-VM, which is still off on mainnet with an empty allowlist; real users; projects that can continue on milestone grants from January 2027. Every track uses the same rubric: works as described 25, QoreChain tech 25, PQ correctness 20, originality 15, clarity/UX/docs 15.

Pitch: **"Steal a student's key. You still can't fake their homework."** Hook for the video: "My teacher said I never submitted it. The chain says 23:58."

## Goals

1. A hand-in is valid only with the student's ML-DSA-87 signature, checked on chain by `pqcVerify`. A stolen ECDSA key, or the relay key, cannot hand in, swap or backdate anything.
2. Each on-time hand-in writes a public receipt into the admin-less Native contract `qday-receipts` **in the same transaction** (Cross-VM bridge `0x…0901`). Both sides happen or neither does.
3. Teacher commands (open an assignment, extend a deadline, enrol a student) are ML-DSA-87 signed by the teacher's registered key, read with `pqcKeyStatus` and checked with `pqcVerify`. Anyone may relay them.
4. Anyone can verify a receipt from the file alone: drop the file in, and the page computes the sha256, finds the receipt on the Native side and shows the time and assignment.
5. Every claim in the README is backed by a testnet transaction in PROOF.md, checked by `npm run proof`.

## Non-goals

Storing files (only the sha256 goes on chain), grades, comments, an AI helper, SVM calls, our own Native contract (it would need two governance votes, too slow), mobile app, multiple schools/tenants.

## Anti-goals (a failure even if it works)

- Looks like the workshop's `checkout` demo with a school theme. Our contract must hold the real rules (roster, deadlines, PQ signatures); the receipt contract is only the public record.
- Student names or personal data on a public chain. On chain a student is a key hash; names stay with the teacher, off chain.
- A demo the judges can't try themselves.
- Claims the code doesn't back.

## Constraints

- Public GitHub repo, MIT, created now (fresh), README credits `qorechain/build-before-qday` workshop-3/02-cross-vm (pattern for the bridge call and note check) and reuses nothing pre-built.
- Required assets: README, cover image, video ≤ 3 min, testnet addresses on the project page.
- Testnet `qorechain-diana`, EVM chain id 9800, EVM RPC `https://evm-testnet.qore.host`, REST `https://api-testnet.qore.host`.
- Native receipts contract: `qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8` (code 865, gov proposal 40, no admin). Messages: `record{note}` (1–140 chars), `fail{}`. Queries: `count`, `receipt{id}`, `latest{limit}` (max 20).
- Notes must be printable ASCII without `"` or `\` (the template's `_checkNote`), so no "·".
- Bridge cannot carry funds; `STATICCALL` refused.
- Measured 2026-12-01 (estimateGas): `pqcVerify` 311,630 gas; cross-VM `record` 842,421 gas. A hand-in ≈ 1.25M gas ≈ 0.15–0.3 test QOR. Testnet charges at least half the gas limit, so set limits near real cost (~1.6M).
- This machine: Node 24, no Foundry, no pnpm, no Rust. Hardhat works (used in PocketQ).

## Approaches considered

| | How | Trade-off |
|---|---|---|
| A. Student sends own EVM tx | Student wallet (ECDSA) + scoped window calls the contract; identity = EVM address | Every student needs QOR, a window and a registered key; a stolen ECDSA key could at least spend their window |
| **B. Relayed, key-only students (chosen)** | Student holds only an ML-DSA-87 key (in the browser or CLI). They sign the hand-in; a relayer (our server or anyone) sends it. Identity = key hash. | Students need no wallet or gas; the ECDSA key becomes irrelevant to authority, which is the strongest stolen-key story. Relayer pays gas, so the public demo needs a rate limit. |
| C. Own Native contract with roster logic on the CosmWasm side | Rules on Native, EVM thin | Needs governance store + allowlist; impossible by the deadline |

Picked B (my call; the user said go). Same pattern as PocketQ's phone keys, which already passed on testnet.

## Design

### Contract `HandIn.sol` (Hardhat, Solidity ^0.8.24)

State: `teacherKeyHash` (keccak of the teacher's ML-DSA-87 public key, fixed at deploy; *my call after the builder check*: reading it from `pqcKeyStatus(teacher)` would make teacher authority depend on whether a stolen ECDSA key can re-register a PQC key, which we have not verified), `receipts` (bech32 string), `nonce` for teacher commands, assignments `id → {deadline (unix seconds), open}`, roster `keyHash → enrolled`, per-student `handIns` counter (for replay protection).

- `command(op, args, pubkey, sig)`: teacher command. Message = `keccak(chainid, this, op, args, nonce)`; requires `keccak(pubkey) == teacherKeyHash` and `pqcVerify`. Ops: `Open(id, deadline, selfEnrol)`, `Extend(id, newDeadline)` (only later than now and than the old deadline), `Enrol(keyHash)`, `Unenrol(keyHash)`, `EnrolWallet(address)`, `RotateTeacherKey(newKeyHash)`.
- `selfEnrol` (*my call*): a per-assignment flag for the public **demo class** only. On such an assignment any key may hand in; the hand-in signature itself proves the key is held, so no separate join step is needed. A judge's browser makes a fresh key and tries it; no seed sits on the server or in the page. Real classes keep `selfEnrol = false`.
- `handIn(id, fileHash, pubkey, sig)`: requires `keccak(pubkey)` enrolled, assignment open, `block.timestamp <= deadline`, and `pqcVerify(pubkey, sig, keccak(chainid, this, id, fileHash, keyHash, studentNonce))`. Then increments the nonce, calls the bridge with `record{note}`, emits `HandedIn(id, keyHash, fileHash, nativeReply)`. Re-handing before the deadline is allowed; each makes a new receipt; the latest on-time one counts.
- Note format (≤ 140, ASCII): `HANDIN a=<id> k=<first 16 hex of keyHash> h=<64 hex sha256>` (about 105 chars).
- `drillNativeRefuses()`: calls `fail{}` after bumping a counter, to show on testnet that a Native refusal undoes the EVM side. Labelled as the atomicity drill in the README.
- Bridge call and reply decoding copied in pattern from the template's `_callNative` (credited).

Errors: `NotEnrolled`, `Closed`, `TooLate`, `BadStudentSignature`, `BadTeacherSignature`, `TeacherKeyNotRegistered`, `BadNote`, `BridgeCallFailed`, `BridgeNotActive`.

### QoreX path (the user asked for it on 2026-12-01: "we can do it in time")

A second way to hand in, from the student's own QoreX wallet, following workshop-1/02-qday-guestbook: Vite + React + wagmi + RainbowKit with `@qorechain/qorex-rainbowkit`. QoreX signs only from a coin-60 account with a registered ML-DSA-87 key, and offers to open the EVM window during approval.

- `enrolWallet(address)` teacher op (PQ-signed) next to `Enrol(keyHash)`.
- `handInFromWallet(id, fileHash)`: requires `msg.sender` enrolled and `pqcKeyStatus(msg.sender)` registered and possession-proven, then the same deadline check and cross-VM receipt. Note uses `k=<first 16 hex of msg.sender>`.
- Stolen-key story for this path, following the fest's Q-Day Drill: the EVM lane is classically signed inside a scoped window. A stolen ECDSA key can't open a window (that needs the hybrid native-lane signature), so without an open window it is refused by the chain. The window the student opens allows only the HandIn contract, a few transactions, a short time.
- Gap and fix: while a student's own window is open, a thief holding the ECDSA key could hand in a different file inside it. Fixed with a one-shot window (1 transaction, HandIn only, a few minutes); fallback "first wallet receipt is final" (see "Open with the user", decided).
- QoreX also connects for the teacher's dashboard view (read-only) if time allows.

The public REST endpoint sends no CORS headers (workshop-1 README), so the browser reads Native receipts and windows through our server (`/lcd` proxy), not directly.

### Relayer

A small Node server (pattern from PocketQ `server.mjs` + Vercel `api/`): `POST /api/handin` takes `{id, fileHash, pubkey, sig}`, dry-runs with `eth_estimateGas` (an invalid one costs us nothing), then sends from a relay account whose scoped EVM window allows only the HandIn contract. Rate limit per IP. The relay key holds no authority: it can only deliver hand-ins that students signed.

### CLI (`handin.mjs`)

`teacher-key`, `open <id> <minutes>`, `extend <id> <minutes>`, `enrol <keyHash>`, `student-key <name>` (writes the seed to `~/.config/handin/students/`), `hand-in <id> <file> --as <name>`, `verify <file>`, `drill stolen-key`, `drill late`, `drill native-refuses`, `status`.

### Web page (one page, two tabs)

- **Hand in**: pick a file → sha256 in the browser → sign with the demo student's key → relay → show the receipt and explorer link. A second button "Hand in late" targets a closed demo assignment and shows the refusal.
- **Verify**: drop any file → sha256 → read `latest` / `receipt{id}` from the Native contract via REST (through our server if CORS blocks it) → "Handed in for assignment 3 at block N, 23:58 UTC" or "No receipt for this file".
- **Stolen-key drill** panel: "Pretend you stole the classical (ECDSA) keys: the relayer's and the teacher's. Try to hand in as someone else, or move a deadline." Prefilled forged requests fail with `BadStudentSignature` and `BadTeacherSignature`. In design B the classical keys only pay gas; authority sits in the ML-DSA-87 keys.

Public demo keys (*my call after the builder check*): the browser makes and keeps the student key, so the relayer never signs for a student. Two demo assignments: one `selfEnrol` and open far into the future, one already closed. The teacher key stays offline.

Verify trusts a receipt only if the Native `receipt{id}` sender is the HandIn contract's own account (the receipt stores `sender`, `note`, `height`; anyone can post to `qday-receipts` directly, so an unchecked note proves nothing). It also cross-checks the EVM `HandedIn` event.

Budget (*my call*): the PocketQ accounts hold about 70 test QOR and the faucet tops up. About 20 proof transactions at about 0.3 QOR each come to about 6 QOR. The public relayer is capped at 3 hand-ins per IP per hour and 40 per day.

Bridge caller (*answered*): the workshop README says participants may call `qday-receipts` from their own contracts. The 842k estimate came from a random, non-allowlisted EOA, so only the target is allowlisted, not the caller. The first deploy re-checks this from HandIn.

### Demo (video ≤ 3 min, also PROOF.md rows)

1. Teacher opens "DBMS Lab 3", due in 5 minutes (PQ-signed command).
2. Student hands in → receipt on both sides, one transaction.
3. Forged "extend deadline" without the teacher key → `BadTeacherSignature`.
4. Stolen-key drill: relay key plus a forged student signature → `BadStudentSignature`.
5. Late hand-in → `TooLate`, nothing on either side.
6. Native refuses → EVM side undone too.
7. Verify page finds the receipt from the file alone.

## Plan of the day (rough)

Contract + tests (local, mocked precompiles like PocketQ's `MockPqc`) → deploy + teacher key + demo assignments on testnet → CLI drills + PROOF.md → relayer + web page → Vercel → README, cover, video → project page. Pitch script written alongside from the start.

## Left to the builder

Exact ABI encoding of command args; whether Verify reads REST directly or via the server; rate-limit numbers; cover image design; README layout (PocketQ style).

## Open with the user

- Their real "never received" story for the hook (asked, not answered yet).
- The Cross-VM prize amount is still "to be announced".
- ~~QoreX path gap~~ **Decided 2026-12-01** (user: "choose one that is more secure and easy"): one-shot window. The app asks QoreX for a window of exactly 1 transaction, target HandIn only, a few minutes. The hand-in uses it up, so a stolen ECDSA key has nothing left. Fallback if QoreX won't let the app set those limits: for wallet hand-ins the first on-time receipt is final (a thief can't replace a real one), and students who need to re-upload use the key-only path.
