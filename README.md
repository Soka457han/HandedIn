# Handed In

**Steal a classical key. You still can't fake anyone's homework.**

**[Live demo](https://handed-in.vercel.app)** · **[Video](https://<video-url>)** · **[Proof: 19 testnet transactions](docs/PROOF.md)**

![Handed In: a receipt crosses from the EVM side to the Native side in one transaction](docs/cover.png)

Students hand in work and are later told "I never got it" or "it was late". The only record sits in a portal the school runs, so the teacher's word wins.

Handed In gives the student a public receipt that can't be backdated, and nobody can forge one that the site's **Verify a file** tab accepts. The student's ML-DSA-87 signature is checked on QoreChain's EVM side, and the same transaction writes the receipt to a Native contract.

![The live page: hand in a file, verify a file, or watch a fake fail](docs/screenshot.png)

**Why not email or a school database?** The school owns its database and can edit it. Email times can be disputed, and nobody else can see them. Here the receipt sits in a contract nobody controls, and the signature check still holds against a quantum computer.

**What goes public:** the file's sha256, a short id of the student's key, the assignment number and the time. The file, the student's name and any grade stay off the chain.

| | |
|---|---|
| **HandIn contract (EVM)** | `0xb697e84a48022dcb5dff179ca9cd8e846601efa2` on `qorechain-diana` (EVM chain id 9800) |
| **Receipts contract (Native)** | `qday-receipts` `qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8` |
| **Explorer** | Links end in `?network=testnet`, so they open on the testnet. A refused call shows code 0; the refusal is in its events ([why](docs/PROOF.md)) |
| **Tests** | 69: 23 contract tests (with mock precompiles) and 46 for the signer, API, verify, proof checker and QoreX window |

## Try it in two minutes

You need Node.js 24 and npm, and no keys or test QOR.

```sh
git clone https://github.com/Soka457han/HandedIn.git && cd HandedIn
npm ci
npm test                                         # compiles HandIn and runs all 69 tests locally
npm run proof                                    # checks every transaction in docs/PROOF.md against the testnet
node handin.mjs verify docs/demo/dbms-lab-3.sql  # finds receipt #93 on the Native side from the file alone
npm run web                                      # the website: http://localhost:5173
```

Locally without keys, **Verify a file** works. **Hand in** and the drills need a funded relay, so use the [live demo](https://handed-in.vercel.app). Your own class: [RUN-YOUR-OWN.md](docs/RUN-YOUR-OWN.md).

## How both VMs are used

| | EVM side | Native side |
|---|---|---|
| **Contract** | `HandIn.sol`, ours | `qday-receipts`, QoreChain's workshop contract, no admin |
| **Holds** | Teacher key hash, roster of student key hashes, deadlines, nonces | Receipts: `sender`, `note`, height |
| **Checks** | ML-DSA-87 signatures (`pqcVerify`), roster, deadline | Nothing; it stores a note from any caller |
| **Written by** | Any relay; only the signatures count | HandIn's account `qor1k6t7sjjgqgkukh0lz7w2nnvws3nqrmaz4fdjwv`, via the bridge (`0x…0901`) |

A receipt note (receipt #93 in [PROOF.md](docs/PROOF.md)):

```
HANDIN a=3 k=de43b8f6fa640e02 h=21fc0ad7f73110e3be99a61cb20c9d823c5add32b406963df881462d1ed68fdb
```

`a=` is the assignment, `k=` the start of the student's key hash, `h=` the file's sha256. Anyone can post a look-alike note to `qday-receipts`, so Verify accepts a receipt only from HandIn's own account, matched to HandIn's `HandedIn` event. It shows the first hand-in of a file and counts later copies.

If the Native side refuses, the EVM side is undone too: in PROOF.md step 6 HandIn's counter stays at 0. A second page, `/qorex/`, hands in from a QoreX wallet ([QOREX.md](docs/QOREX.md)).

## The stolen-key drill

Assume a thief, or a future quantum computer, has the classical (ECDSA) keys. HandIn wants an ML-DSA-87 signature bound to the assignment, the file's sha256, the key hash, a nonce, the chain id and the contract.

| Stolen key | What the thief can do |
|---|---|
| Relay's fee key (classical) | Pay fees. It can't hand in or change anything. |
| Teacher's account key (classical) | Nothing. Commands need the teacher's ML-DSA key. |
| Student's wallet key (classical) | Nothing without an open EVM window, which needs the post-quantum signature to open. The first wallet receipt is final. |
| Student's ML-DSA key (the website's browser key) | Hand in as that student until the deadline (see [limits](#what-it-cant-do-yet)). |
| Teacher's ML-DSA key | Open and extend assignments, and enrol students. Keep it offline. |

The website's **Watch a fake fail** tab has two buttons:

1. **Fake a hand-in for a student.** Your public key with a signature from a made-up key. Refused with `BadStudentSignature` in a free dry run.
2. **Fake a deadline change.** The relay's account sends "extend by a day" with the teacher's real public key and a made-up signature. It is sent for real and refused on chain with `BadTeacherSignature`: [12444E55…](https://explore.qore.network/tx/12444E555170A09FD96B15D0CD3D3E4E0C4AA8E5E8A5CAEBAD2A0263873EE0C8?network=testnet).

The CLI drills (`node handin.mjs drill …`) send their refusals on chain: PROOF.md steps 3 to 6.

**Words used here.** A *window* is a short permission for an account to send EVM transactions; ours reach only HandIn. The *relay* is the server account that pays fees; it can't sign for anyone. A *drill* is a safe fake attack you can run yourself.

## Built on QoreChain

| QoreChain feature | What Handed In does with it | Code |
|---|---|---|
| `pqcVerify` precompile (`0x…0a01`) | Checks every teacher command and every student hand-in | [teacher](https://github.com/Soka457han/HandedIn/blob/main/contracts/HandIn.sol#L69), [student](https://github.com/Soka457han/HandedIn/blob/main/contracts/HandIn.sol#L110) |
| `pqcKeyStatus` precompile (`0x…0a02`) | A wallet hand-in needs a registered, possession-proven ML-DSA-87 key | [HandIn.sol](https://github.com/Soka457han/HandedIn/blob/main/contracts/HandIn.sol#L123-L125) |
| Cross-VM bridge (`0x…0901`) | Writes the receipt to the Native contract inside the hand-in transaction, and reverts everything if the Native side refuses | [`_callNative`](https://github.com/Soka457han/HandedIn/blob/main/contracts/HandIn.sol#L150-L157) |
| Native CosmWasm smart queries | Verify reads `receipt{id}` and checks the sender | [receipts.mjs](https://github.com/Soka457han/HandedIn/blob/main/receipts.mjs#L4-L8), [sender check](https://github.com/Soka457han/HandedIn/blob/main/chain.mjs#L319-L321) |
| PQC key registration with proof of possession | The teacher and relay accounts register their ML-DSA-87 keys | [handin.mjs](https://github.com/Soka457han/HandedIn/blob/main/handin.mjs#L111-L113) |
| Hybrid ML-DSA-87 transactions | Native transactions (windows) are signed with both keys | [chain.mjs](https://github.com/Soka457han/HandedIn/blob/main/chain.mjs#L106) |
| Scoped EVM windows (`allowedTargets`) | After the deploy, the teacher's and the relay's windows admit only HandIn. The relay opens a new one when its window runs out | [openWindow](https://github.com/Soka457han/HandedIn/blob/main/chain.mjs#L194), [relay window](https://github.com/Soka457han/HandedIn/blob/main/chain.mjs#L206) |
| QoreX (`@qorechain/qorex-rainbowkit` 0.1.0) | The QoreX page asks the wallet for a one-shot window: 1 transaction, HandIn only, 200 blocks | [window.mjs](https://github.com/Soka457han/HandedIn/blob/main/qorex/src/window.mjs#L23-L31), [signAndBroadcast](https://github.com/Soka457han/HandedIn/blob/main/qorex/src/main.jsx#L128) |
| `@qorechain/sdk` 0.14, `@qorechain/evm` 0.14 | Accounts, signing, window messages and window status | [chain.mjs](https://github.com/Soka457han/HandedIn/blob/main/chain.mjs#L11-L12), [api.mjs](https://github.com/Soka457han/HandedIn/blob/main/api.mjs#L78) |

## Where to check each criterion

| Criterion | Where to look |
|---|---|
| Works as described | [PROOF.md](docs/PROOF.md), `npm run proof`, the [live demo](https://handed-in.vercel.app), [Try it in two minutes](#try-it-in-two-minutes) |
| QoreChain tech usage | [Built on QoreChain](#built-on-qorechain), [How both VMs are used](#how-both-vms-are-used), [QOREX.md](docs/QOREX.md) |
| Post-quantum correctness | [HandIn.sol](contracts/HandIn.sol) (`command`, `handIn`), PROOF.md steps 3 and 4, `test/signer.test.mjs` (the browser signs the contract's exact bytes), [the stolen-key drill](#the-stolen-key-drill) |
| Originality | [How both VMs are used](#how-both-vms-are-used): the receipt lands in a Native contract with no admin, and students need no wallet or gas |
| Clarity, UX and docs | The live demo, this README, [QOREX.md](docs/QOREX.md), [RUN-YOUR-OWN.md](docs/RUN-YOUR-OWN.md) |

## Security notes

The relay pays fees and delivers what students and the teacher signed. Every hand-in is dry-run first with a free `eth_estimateGas`. Before any send, the server reads the relay's balance and transaction count from the chain, refuses under 30 QOR and stops at 64 transactions a day ([relayBudget](https://github.com/Soka457han/HandedIn/blob/main/chain.mjs#L209-L231)), so the limits hold across server instances. Each visitor gets 30 requests a minute and 3 paid actions an hour, 40 a day in all.

Keys are never in the repo. The CLI keeps them in `~/.config/handedin/`, the hosted relay reads `RELAY_MNEMONIC`, the teacher's key never touches the server, and a student's key stays in their browser.

## What it can't do yet

It runs on the testnet only. As of 2026-11-29, per the [QoreChain docs](https://docs.qorechain.io/developer-guide/cross-vm-interoperability), the Cross-VM precompile is not active on mainnet (`qorechain-vladi`) and the bridge allowlist is empty.

The QoreX path has not run with a real wallet yet. The window message matches the SDK's encoder in a test, and the wallet rules have 6 contract tests ([QOREX.md](docs/QOREX.md)).

The per-visitor limits are kept per server instance. PROOF.md steps 4 and 5 share a call shape, so the checker can't tell them apart.

The student's key lives in browser storage. Clearing site data loses it, unless the student pressed **Copy my key code** and later pastes it back with **Use a saved key code**.

A stolen student ML-DSA key can hand in as that student until the deadline. There is no student-key revoke or rotate yet. The teacher can unenrol the key, which stops it only on class-list assignments.

The deployed contract has three known gaps. `RotateTeacherKey` accepts a zero hash, which would lock the teacher out. Wallet enrolment (`EnrolWallet`) has no revoke. `drillNativeRefuses` is public, but it only bumps a counter that always rolls back.

There is no LMS or LTI integration, no teacher dashboard and no key recovery beyond the key code.

## Credits and licence

MIT, see [LICENSE](LICENSE). Built with Solidity 0.8.28, Hardhat 3, Node.js 24, viem, CosmJS and `@noble/post-quantum`.

From [qorechain/build-before-qday](https://github.com/qorechain/build-before-qday):

- `workshop-3/02-cross-vm` (`CrossVmCheckout.sol`, MIT by its SPDX header): the pattern for the bridge call, its reply decoding and the note check in `HandIn.sol`. Its `qday-receipts` contract holds our receipts.
- `workshop-1/02-qday-guestbook` (web app, Apache-2.0 by the repository's licence): the QoreX wallet setup on the QoreX page.
