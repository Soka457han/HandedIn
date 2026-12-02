# Handed In

**Steal a student's key. You still can't fake their homework.**

**[Live demo](https://handed-in.vercel.app)** · **[Video](https://<video-url>)** · **[Proof: 19 testnet transactions](docs/PROOF.md)**

![Handed In: a receipt crosses from the EVM side to the Native side in one transaction](docs/cover.png)

Students hand in work and are later told "I never got it" or "it was late". The only record sits in a portal the school runs, so the teacher's word wins.

Handed In gives the student a public receipt that can't be backdated, and nobody can forge one that the site's **Verify a file** tab accepts. The student's ML-DSA-87 signature is checked on QoreChain's EVM side, and the same transaction writes the receipt to a Native contract.

| | |
|---|---|
| **HandIn contract (EVM)** | `0xb697e84a48022dcb5dff179ca9cd8e846601efa2` on `qorechain-diana` (EVM chain id 9800) |
| **Receipts contract (Native)** | `qday-receipts` `qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8` |
| **Explorer** | Links open on mainnet: press **Testnet** at the top once. A refused call shows code 0; the refusal is in its events ([why](docs/PROOF.md)) |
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

Locally without keys, **Verify a file** works. **Hand in** and the drills need a funded relay, so use the [live demo](https://handed-in.vercel.app) for those. To deploy your own class, see [docs/RUN-YOUR-OWN.md](docs/RUN-YOUR-OWN.md).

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

`a=` is the assignment, `k=` the start of the student's key hash, `h=` the file's sha256. Anyone can post a look-alike note to `qday-receipts`, so Verify accepts a receipt only from HandIn's own account, matched to HandIn's `HandedIn` event. Verify shows the first hand-in of a file, so a later copy of the same bytes can't hide it, and it says how many copies came later.

If the Native side refuses, the EVM side is undone too: in PROOF.md step 6 HandIn's counter stays at 0. A second page, `/qorex/`, hands in from a QoreX wallet ([QOREX.md](docs/QOREX.md)).

## The stolen-key drill

Assume a thief, or a future quantum computer, has the classical (ECDSA) keys. Here they only pay fees. HandIn wants an ML-DSA-87 signature bound to the assignment, the file's sha256, the key hash, a nonce, the chain id and the contract. The teacher's ML-DSA-87 command key stays offline; HandIn stores only its hash.

The website's **Stolen-key drill** tab has two buttons:

1. **Hand in as this student, forged.** Your public key with a signature from a made-up key. Refused with `BadStudentSignature` in a free dry run.
2. **Move the deadline, forged.** The relay's account sends "extend by a day" with the teacher's real public key and a made-up signature. It is sent for real and refused on chain with `BadTeacherSignature`: [12444E55…](https://explore.qore.network/tx/12444E555170A09FD96B15D0CD3D3E4E0C4AA8E5E8A5CAEBAD2A0263873EE0C8).

The CLI drills (`node handin.mjs drill …`) send their refusals on chain: PROOF.md steps 3 to 6.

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
| One-shot window through QoreX | The QoreX page asks the wallet for a window of 1 transaction, HandIn only, 200 blocks | [window.mjs](https://github.com/Soka457han/HandedIn/blob/main/qorex/src/window.mjs#L23-L31), [signAndBroadcast](https://github.com/Soka457han/HandedIn/blob/main/qorex/src/main.jsx#L128) |
| QoreX wallet connector | `@qorechain/qorex-rainbowkit` 0.1.0 | [main.jsx](https://github.com/Soka457han/HandedIn/blob/main/qorex/src/main.jsx#L20) |
| `@qorechain/sdk` 0.14, `@qorechain/evm` 0.14 | Accounts, signing, window messages and window status | [chain.mjs](https://github.com/Soka457han/HandedIn/blob/main/chain.mjs#L11-L12), [api.mjs](https://github.com/Soka457han/HandedIn/blob/main/api.mjs#L78) |

## Judging criteria, mapped to evidence

| Criterion (weight) | Evidence |
|---|---|
| **Works as described (25%)** | 19 testnet transactions in [PROOF.md](docs/PROOF.md), re-checked by `npm run proof`. Every refusal is a testnet transaction or a free dry run. The website handed in a visitor's file (receipt #94). A fresh clone passed [Try it in two minutes](#try-it-in-two-minutes). |
| **QoreChain tech usage (25%)** | See [Built on QoreChain](#built-on-qorechain): Cross-VM into a Native contract, both PQC precompiles, key registration, hybrid transactions, scoped and one-shot windows. |
| **Post-quantum correctness (20%)** | Every hand-in and command needs an ML-DSA-87 signature checked on chain, bound to chain id, contract and nonce. Forged teacher and student signatures were refused on chain (PROOF.md steps 3 and 4, and the website's deadline drill). The browser signs the contract's exact bytes (`test/signer.test.mjs`). |
| **Originality (15%)** | The receipt lands in a Native contract with no admin, which neither we nor the teacher control. Students need no wallet or gas, and their names stay off chain. |
| **Clarity, UX and docs (15%)** | A three-tab website with plain-English refusals, a keyless two-minute check, a CLI with explorer links, [PROOF.md](docs/PROOF.md) and [QOREX.md](docs/QOREX.md). |

## Security notes

The relay has no authority. It pays fees and delivers what students and the teacher signed, and every hand-in is dry-run first with a free `eth_estimateGas`.

Before any send, the server reads the relay's balance and refuses under 30 QOR. It also counts the relay's transactions over the last ~24 hours from its on-chain nonce and stops at 64 ([relayBudget](https://github.com/Soka457han/HandedIn/blob/main/chain.mjs#L209-L231)). Because both numbers come from the chain, the limits hold across server instances.

Each visitor gets 30 requests a minute and 3 paid actions an hour, 40 a day in all. The local server answers only on `localhost`, and its POSTs must be same-origin JSON.

Keys are never in the repo. The CLI keeps them in `~/.config/handedin/`, the hosted relay reads `RELAY_MNEMONIC`, the teacher's key never touches the server, and a student's key stays in their browser.

## What it can't do yet

It runs on the testnet only. As of 2026-11-29, per the [QoreChain docs](https://docs.qorechain.io/developer-guide/cross-vm-interoperability), the Cross-VM precompile is not active on mainnet (`qorechain-vladi`) and the bridge allowlist is empty.

The QoreX path has not run with a real wallet yet. The window message matches the SDK's encoder in a test, and the wallet rules have 6 contract tests. If QoreX can't take the window request, it may offer its own, wider window ([QOREX.md](docs/QOREX.md)). On that path the first receipt is final, so a re-upload goes through the key path.

The per-visitor limits are kept per server instance. The chain-side floor and cap hold everywhere.

PROOF.md steps 4 and 5 share a call shape (a refused `handIn a=3`), so the checker can't tell them apart. Their error names come from a free replay, because the chain's events don't carry them.

The student's key lives in browser storage, with no backup yet. Clearing site data loses it.

## Credits and licence

MIT, see [LICENSE](LICENSE). Built with Solidity 0.8.28, Hardhat 3, Node.js 24, viem, CosmJS and `@noble/post-quantum`.

From [qorechain/build-before-qday](https://github.com/qorechain/build-before-qday):

- `workshop-3/02-cross-vm` (`CrossVmCheckout.sol`, MIT by its SPDX header): the pattern for the bridge call, its reply decoding and the note check in `HandIn.sol`. Its `qday-receipts` contract holds our receipts.
- `workshop-1/02-qday-guestbook` (web app, Apache-2.0: its files carry no licence header, so the repository's Apache-2.0 licence applies): the QoreX wallet setup on the QoreX page.
