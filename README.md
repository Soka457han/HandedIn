# Handed In

**Steal a classical key. You still can't fake anyone's homework.**

**[Live demo](https://handed-in.vercel.app)** · **[Video (80 s)](https://youtu.be/ctRHpfvw3Qc)** · **[Proof: 23 testnet transactions](docs/PROOF.md)**

![Handed In: a receipt crosses from the EVM side to the Native side in one transaction](docs/cover.png)

Students hand in work and are later told "I never got it" or "it was late". The only record sits in a portal the school runs, so the teacher's word wins.

Handed In gives the student a public receipt that can't be backdated, and nobody can forge one that the site's **Verify a file** tab accepts. The student's ML-DSA-87 signature is checked on QoreChain's EVM side, and the same transaction writes the receipt to a Native contract.

![The live page: hand in a file, verify a file, or watch a fake fail](docs/screenshot.png)

**Why not email or a school database?** The school owns its database and can edit it. Email times can be disputed, and nobody else can see them. Here the receipt sits in a contract nobody controls, and the signature check still holds against a quantum computer.

**What goes public:** the file's sha256, a short id of the student's key, the assignment number and the time. The file, the student's name and any grade stay off the chain.

| | |
|---|---|
| **HandIn contract (EVM)** | `0xdd842cbe28470620b78e784e532549600fe38184` (v2) on `qorechain-diana` (EVM chain id 9800). The first contract, v1, is superseded; its record is in [PROOF-v1.md](docs/PROOF-v1.md) |
| **Receipts contract (Native)** | `qday-receipts` `qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8` |
| **Explorer** | Links end in `?network=testnet`, so they open on the testnet. A refused call shows code 0; the refusal is in its events ([why](docs/PROOF.md)) |
| **Tests** | 77: 28 contract tests (with mock precompiles) and 49 for the signer, API, verify, proof checker and QoreX page |

## Try it in two minutes

You need Node.js 24 and npm, and no keys or test QOR.

```sh
git clone https://github.com/Soka457han/HandedIn.git && cd HandedIn
npm ci
npm test                                         # compiles HandIn and runs all 74 tests locally
npm run proof                                    # checks every transaction in docs/PROOF.md (and PROOF-v1.md) against the testnet
node handin.mjs verify docs/demo/dbms-lab-3.sql  # finds receipt #104 on the Native side from the file alone
npm run web                                      # the website: http://localhost:5173
```

Locally without keys, **Verify a file** works. **Hand in** and the drills need a funded relay, so use the [live demo](https://handed-in.vercel.app). Your own class: [RUN-YOUR-OWN.md](docs/RUN-YOUR-OWN.md).

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Student's browser"]
    F["Homework file<br/>(never uploaded)"] -->|sha256| S["Signer<br/>ML-DSA-87 key in this browser"]
  end
  subgraph QX["QoreX wallet (optional)"]
    W["Normal QoreChain account<br/>hybrid ML-DSA-87 signature"]
  end
  subgraph Server["Relay (Vercel)"]
    R["/api/handin<br/>free dry run, then send<br/>pays fees only"]
  end
  subgraph Chain["QoreChain testnet (qorechain-diana)"]
    subgraph EVM["EVM lane"]
      H["HandIn.sol<br/>pqcVerify / pqcKeyStatus<br/>class list, deadline, nonce"]
    end
    subgraph NAT["Native lane (CosmWasm)"]
      Q["qday-receipts<br/>no admin, append only"]
    end
    H -->|"Cross-VM bridge 0x…0901<br/>same transaction"| Q
  end
  S -->|"signed hand-in"| R
  R -->|"scoped EVM window<br/>HandIn only"| H
  W -->|"MsgCrossVMCall<br/>one native transaction"| H
  V["Verify / Receipts<br/>(anyone)"] -->|"read receipts by id<br/>sender must be HandIn"| Q
```

A hand-in takes one transaction on either path. HandIn checks the post-quantum signature (or, for a QoreX hand-in, the account's registered post-quantum key), the class list and the deadline. It then writes the receipt into `qday-receipts` through the bridge. If either side refuses, neither side changes. The relay's classical key only pays fees; it can't sign for a student. Verify reads the Native contract, so a receipt shows up the same way whichever lane sent it.

## How both VMs are used

| | EVM side | Native side |
|---|---|---|
| **Contract** | `HandIn.sol`, ours | `qday-receipts`, QoreChain's workshop contract, no admin |
| **Holds** | Teacher key hash, roster of student key hashes, deadlines, nonces | Receipts: `sender`, `note`, height |
| **Checks** | ML-DSA-87 signatures (`pqcVerify`), roster, deadline | Nothing; it stores a note from any caller |
| **Written by** | Any relay; only the signatures count | HandIn's account `qor1mkzze03ggurzpduw0p89xf2fvq878qvy2el7gr`, via the bridge (`0x…0901`) |

A receipt note (receipt #104 in [PROOF.md](docs/PROOF.md)):

```
HANDIN a=3 k=de43b8f6fa640e02 h=21fc0ad7f73110e3be99a61cb20c9d823c5add32b406963df881462d1ed68fdb
```

`a=` is the assignment, `k=` the start of the student's key hash (`w=` the start of the wallet address for a QoreX hand-in), `h=` the file's sha256. Anyone can post a look-alike note to `qday-receipts`, so Verify reads the receipts by id from HandIn v2's first one (#104) and accepts one only from HandIn's own account. It shows the first hand-in of a file and counts later copies.

If the Native side refuses, the EVM side is undone too: in PROOF.md step 6 HandIn's counter stays at 0. A second page, `/qorex/`, hands in from a normal QoreX account on QoreChain's native lane, with one post-quantum-signed `MsgCrossVMCall` into HandIn. It needs no Ethereum-type account and no EVM window ([QOREX.md](docs/QOREX.md)).

## The stolen-key drill

Assume a thief, or a future quantum computer, has the classical (ECDSA) keys. HandIn wants an ML-DSA-87 signature bound to the assignment, the file's sha256, the key hash, a nonce, the chain id and the contract.

| Stolen key | What the thief can do |
|---|---|
| Relay's fee key (classical) | Pay fees. It can't hand in or change anything. |
| Teacher's account key (classical) | Nothing. Commands need the teacher's ML-DSA key. |
| Student's wallet key (classical) | Nothing without an open EVM window, which needs the post-quantum signature to open. The first wallet receipt is final. |
| Student's ML-DSA key (the website's browser key) | Hand in as that student until the teacher unenrols the key; at most 3 receipts per assignment (see [limits](#what-it-cant-do-yet)). |
| Teacher's ML-DSA key | Open and extend assignments, and enrol or unenrol students. Keep it offline. |

The website's **Watch a fake fail** tab has two buttons:

1. **Fake a hand-in for a student.** Your public key with a signature from a made-up key. Refused with `BadStudentSignature` in a free dry run.
2. **Fake a deadline change.** The relay's account sends "extend by a day" with the teacher's real public key and a made-up signature. It is sent for real and refused on chain with `BadTeacherSignature`: [9001671E…](https://explore.qore.network/tx/9001671ED0C54E6F64737B8649E6FAA6942619C3FC00C7D7A0E6F50335549A0E?network=testnet).

The CLI drills (`node handin.mjs drill …`) send their refusals on chain: PROOF.md steps 3 to 6. Two more show the v2 rules: a 4th hand-in by one key is refused with `TooManyHandIns` (step 10), and an unenrolled key is refused with `KeyRevoked`, even in a self-enrol class (step 13).

**Words used here.** A *window* is a short permission for an account to send EVM transactions; ours reach only HandIn. The *relay* is the server account that pays fees; it can't sign for anyone. A *drill* is a safe fake attack you can run yourself.

## Built on QoreChain

| QoreChain feature | What Handed In does with it | Code |
|---|---|---|
| `pqcVerify` precompile (`0x…0a01`) | Checks every teacher command and every student hand-in | [teacher](https://github.com/Soka457han/HandedIn/blob/main/contracts/HandIn.sol#L78), [student](https://github.com/Soka457han/HandedIn/blob/main/contracts/HandIn.sol#L135) |
| `pqcKeyStatus` precompile (`0x…0a02`) | A wallet hand-in needs a registered, possession-proven ML-DSA-87 key | [HandIn.sol](https://github.com/Soka457han/HandedIn/blob/main/contracts/HandIn.sol#L150-L152) |
| Cross-VM bridge (`0x…0901`) | Writes the receipt to the Native contract inside the hand-in transaction, and reverts everything if the Native side refuses | [`_callNative`](https://github.com/Soka457han/HandedIn/blob/main/contracts/HandIn.sol#L177-L184) |
| Native CosmWasm smart queries | Verify reads `receipt{id}` and checks the sender | [receipts.mjs](https://github.com/Soka457han/HandedIn/blob/main/receipts.mjs#L4-L8), [sender check](https://github.com/Soka457han/HandedIn/blob/main/chain.mjs#L323) |
| PQC key registration with proof of possession | The teacher and relay accounts register their ML-DSA-87 keys | [handin.mjs](https://github.com/Soka457han/HandedIn/blob/main/handin.mjs#L121-L123) |
| Hybrid ML-DSA-87 transactions | Native transactions (windows) are signed with both keys | [chain.mjs](https://github.com/Soka457han/HandedIn/blob/main/chain.mjs#L108) |
| Scoped EVM windows (`allowedTargets`) | After the deploy, the teacher's and the relay's windows admit only HandIn. The relay opens a new one when its window runs out | [openWindow](https://github.com/Soka457han/HandedIn/blob/main/chain.mjs#L191), [relay window](https://github.com/Soka457han/HandedIn/blob/main/chain.mjs#L208) |
| QoreX native provider and `MsgCrossVMCall` | The QoreX page hands in with one QoreChain transaction that QoreX signs with the account's hybrid ML-DSA-87 key; it calls `handInFromWallet` on the EVM lane | [native.mjs](https://github.com/Soka457han/HandedIn/blob/main/qorex/src/native.mjs), [signAndBroadcast](https://github.com/Soka457han/HandedIn/blob/main/qorex/src/main.jsx#L148) |
| `@qorechain/sdk` 0.14, `@qorechain/evm` 0.14 | Accounts, signing, window messages and window status | [chain.mjs](https://github.com/Soka457han/HandedIn/blob/main/chain.mjs#L11-L12), [api.mjs](https://github.com/Soka457han/HandedIn/blob/main/api.mjs#L80) |

## Where to check each criterion

| Criterion | Where to look |
|---|---|
| Works as described | [PROOF.md](docs/PROOF.md), `npm run proof`, the [live demo](https://handed-in.vercel.app), [Try it in two minutes](#try-it-in-two-minutes) |
| QoreChain tech usage | [Built on QoreChain](#built-on-qorechain), [How both VMs are used](#how-both-vms-are-used), [QOREX.md](docs/QOREX.md) |
| Post-quantum correctness | [HandIn.sol](contracts/HandIn.sol) (`command`, `handIn`), PROOF.md steps 3, 4, 10 and 13, `test/signer.test.mjs` (the browser signs the contract's exact bytes), [the stolen-key drill](#the-stolen-key-drill) |
| Originality | [How both VMs are used](#how-both-vms-are-used): the receipt lands in a Native contract with no admin, and students need no wallet or gas |
| Clarity, UX and docs | The live demo, this README, [QOREX.md](docs/QOREX.md), [RUN-YOUR-OWN.md](docs/RUN-YOUR-OWN.md) |

## Security notes

The relay pays fees and delivers what students and the teacher signed. Every hand-in is dry-run first with a free `eth_estimateGas`. Before any send, the server reads the relay's balance and transaction count from the chain, refuses under 30 QOR and stops at 64 transactions a day ([relayBudget](https://github.com/Soka457han/HandedIn/blob/main/chain.mjs#L220-L233)), so the limits hold across server instances. Each visitor gets 30 requests a minute and 3 paid actions an hour, 40 a day in all.

Keys are never in the repo. The CLI keeps them in `~/.config/handedin/`, the hosted relay reads `RELAY_MNEMONIC`, the teacher's key never touches the server, and a student's key stays in their browser.

## What it can't do yet

It runs on the testnet only. As of 2026-11-29, per the [QoreChain docs](https://docs.qorechain.io/developer-guide/cross-vm-interoperability), the Cross-VM precompile is not active on mainnet (`qorechain-vladi`) and the bridge allowlist is empty.

The QoreX path has run once with a real QoreX wallet (receipt #112 in [PROOF.md](docs/PROOF.md)). The wallet rules have 7 contract tests ([QOREX.md](docs/QOREX.md)). A QoreX account hands in once per assignment, and the first wallet receipt is final.

The per-visitor limits are kept per server instance. Some PROOF.md rows share a call shape and an outcome (steps 2, 8 and 9; steps 4, 5 and 10), so the checker can't tell them apart.

The student's key lives in browser storage. Clearing site data loses it, unless the student pressed **Copy my key code** and later pastes it back with **Use a saved key code**.

A stolen student ML-DSA key can hand in as that student until the teacher unenrols it, at most 3 times per assignment. The student can't rotate their own key yet: the teacher unenrols the old key and enrols a new one. A self-enrol class can't stop fresh keys, because the cap is per key: anyone can make a new key and hand in 3 more times.

`drillNativeRefuses` is public, but it only bumps a counter that always rolls back.

There is no LMS or LTI integration, no teacher dashboard and no key recovery beyond the key code.

## Credits and licence

MIT, see [LICENSE](LICENSE). Built with Solidity 0.8.28, Hardhat 3, Node.js 24, viem, CosmJS and `@noble/post-quantum`.

From [qorechain/build-before-qday](https://github.com/qorechain/build-before-qday):

- `workshop-3/02-cross-vm` (`CrossVmCheckout.sol`, MIT by its SPDX header): the pattern for the bridge call, its reply decoding and the note check in `HandIn.sol`. Its `qday-receipts` contract holds our receipts.
- `workshop-1/02-qday-guestbook` (web app, Apache-2.0 by the repository's licence): the QoreX wallet setup on the QoreX page.
