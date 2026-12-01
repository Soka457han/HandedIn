# Handed In

**Steal a student's key. You still can't fake their homework.**

![Handed In: a receipt crosses from the EVM side to the Native side in one transaction](docs/cover.png)

Students hand in work and are later told "I never got it" or "it was late". The only record is in a portal the school runs, so the teacher's word wins. Handed In gives the student a public receipt that nobody can edit, backdate or forge afterwards. That includes the teacher, the school and anyone holding a stolen classical key.

A student signs the file's sha256 with a post-quantum ML-DSA-87 key. The HandIn contract on QoreChain's EVM side checks that signature on chain, checks the roster and the deadline, and in the same transaction writes a receipt into a Native (CosmWasm) contract. Both sides are written, or neither is. The file itself never leaves the student's computer.

| | |
|---|---|
| **Live demo** | **[https://&lt;vercel-url&gt;](https://<vercel-url>)**: hand in a file, verify a file, and try the stolen-key drill against the live testnet |
| **Demo video** | **[https://&lt;video-url&gt;](https://<video-url>)** |
| **Run it locally** | `npm run web`, then open http://localhost:5173 ([what works without keys](#try-it-in-two-minutes)) |
| **What it can't do yet** | [Testnet only, wallet path untested on a real wallet, and more](#what-it-cant-do-yet) |
| **HandIn contract (EVM)** | `0xb697e84a48022dcb5dff179ca9cd8e846601efa2` on `qorechain-diana` (EVM chain id 9800) |
| **Receipts contract (Native)** | `qday-receipts` `qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8` |
| **Proof** | [docs/PROOF.md](docs/PROOF.md): 19 testnet transactions. `npm run proof` checks every one against the chain |
| **Explorer** | Links open [explore.qore.network](https://explore.qore.network) on mainnet. Press **Testnet** at the top once and it remembers. A refused call shows as a success (code 0); the refusal is in its events as `ethereumTxFailed` ([why](docs/PROOF.md)) |
| **Tests** | 65 in all, `npm test`: 22 contract tests (local, with mock precompiles) and 43 checks of the signer, API, receipt reader, proof checker and QoreX window |

## Try it in two minutes

The fastest way is the [live demo](https://<vercel-url>). Every hand-in and refusal there is a real testnet transaction or a free dry run.

To check the code you need no tokens, wallet or keys, only Node.js 24 and npm.

```sh
git clone https://github.com/Soka457han/HandedIn.git && cd HandedIn
npm ci
npm test                                         # compiles HandIn and runs all 65 tests locally
npm run proof                                    # checks every transaction in docs/PROOF.md against the testnet
node handin.mjs verify docs/demo/dbms-lab-3.sql  # finds receipt #93 on the Native side from the file alone
npm run web                                      # the website: http://localhost:5173
```

npm 11 may warn that esbuild's install script was not run. The build works without it.

Without keys, the local website loads and **Verify a file** works: drop `docs/demo/dbms-lab-3.sql` on it and it finds receipt #93. **Hand in** and the drill buttons need a funded relay account, so locally they answer "This server has no relay key". Use the live demo for those, or follow [Run your own class](#run-your-own-class).

## How both VMs are used

| | EVM side | Native side |
|---|---|---|
| **Contract** | `HandIn.sol`, ours: `0xb697e84a48022dcb5dff179ca9cd8e846601efa2` | `qday-receipts`, QoreChain's workshop contract with no admin: `qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8` |
| **What it holds** | The rules: the teacher's key hash, the roster (student key hashes), each assignment's deadline, each student's nonce | The public record: one receipt per hand-in, with `sender`, `note` and block height |
| **What it checks** | The student's ML-DSA-87 signature (`pqcVerify`), the roster, the deadline. Teacher commands need the teacher's ML-DSA-87 signature | Nothing about students. It stores a short note from any caller, which is why Verify checks the sender |
| **Who writes to it** | Anyone may relay a signed hand-in or command; only the signatures count | HandIn's own account, `qor1k6t7sjjgqgkukh0lz7w2nnvws3nqrmaz4fdjwv`, through the Cross-VM bridge (`0x…0901`) in the same transaction |

A receipt note looks like this (receipt #93 in [PROOF.md](docs/PROOF.md)):

```
HANDIN a=3 k=de43b8f6fa640e02 h=21fc0ad7f73110e3be99a61cb20c9d823c5add32b406963df881462d1ed68fdb
```

`a=` is the assignment, `k=` the start of the student's key hash and `h=` the file's sha256. Student names never go on chain.

Anyone can post a look-alike note to `qday-receipts`. So Verify trusts a receipt only when the Native contract has it from HandIn's own account (`nativeSender` in `deployments.json`) and HandIn's `HandedIn` event points to it.

If the Native side refuses, the EVM side is undone too. PROOF.md step 6 shows it: `drillNativeRefuses` bumps a counter and then asks the Native contract to fail, and the counter stays at 0. Step 5 shows a late hand-in leaving the Native receipt count at 93.

## The stolen-key drill

On QoreChain an account has a classical key (ECDSA) and a post-quantum key (ML-DSA-87). The drill asks: what if a thief, or a future quantum computer, has the classical keys?

In Handed In the classical keys only pay fees. Authority sits in ML-DSA-87 keys:

- The relay's classical key sends every hand-in. It can't hand in for a student, because HandIn wants the student's ML-DSA-87 signature over the assignment, the file's sha256, the student's key hash, a nonce, the chain id and the contract address.
- The teacher's command key is an ML-DSA-87 key that stays offline. HandIn stores only its hash. A command with the teacher's real public key and any other signature fails.

The website's **Stolen-key drill** tab has two buttons:

1. **Hand in as this student, forged.** Your public key with a signature from a key made up on the spot. HandIn refuses it with `BadStudentSignature` in a free dry run.
2. **Move the deadline, forged.** The relay's account sends "extend assignment 101 by a day" with the teacher's real public key and a made-up signature. It is sent for real, so the refusal (`BadTeacherSignature`) is a transaction you can open: [12444E55…](https://explore.qore.network/tx/12444E555170A09FD96B15D0CD3D3E4E0C4AA8E5E8A5CAEBAD2A0263873EE0C8).

The CLI runs the same drills: `node handin.mjs drill forged-teacher|forged-student|late|native-refuses`. Their testnet transactions are steps 3 to 6 in [PROOF.md](docs/PROOF.md).

## The demo, step by step

All of these ran on the testnet on 2026-12-01 and are in [PROOF.md](docs/PROOF.md).

| Step | Result |
|---|---|
| 1. The teacher opens "DBMS Lab 3", due in a few minutes (ML-DSA-87 signed `Open`) | done |
| 2. Student "alice" hands in `docs/demo/dbms-lab-3.sql`; the same transaction writes Native receipt #93 | done |
| 3. A forged "extend the deadline by a day" | refused, `BadTeacherSignature` |
| 4. The relay key sends a hand-in as alice with a forged signature | refused, `BadStudentSignature` |
| 5. alice hands in after the deadline, properly signed | refused, `TooLate`; Native count stays 93 |
| 6. The Native contract refuses, so the EVM side is undone | refused, `BridgeCallFailed`; counter stays 0 |
| 7. `verify` finds receipt #93 from the file alone | done (read-only) |

The website added two more: a visitor's browser key handed in a file to the open demo assignment (receipt #94), and the forged deadline drill above.

## What Handed In does

| Feature | What you get |
|---|---|
| **Hand in** (website) | Your browser makes an ML-DSA-87 student key on the first visit and keeps it. You pick a file, the browser hashes and signs it, and a relay sends it. The server gets only the file's hash, your public key and the signature. A receipt card shows the receipt number, assignment, block, time and an explorer link |
| **Hand in late** | A properly signed hand-in to assignment 101, whose deadline has passed. Refused (`TooLate`) in a free dry run |
| **Verify a file** | Drop any file. The page hashes it and looks for a receipt from HandIn's account with that exact sha256 |
| **QoreX page** (`/qorex/`) | Hand in from your own QoreX wallet. HandIn's `handInFromWallet` accepts the sender only if the chain's key registry shows a registered, possession-proven ML-DSA-87 key. Details in [docs/QOREX.md](docs/QOREX.md) |
| **CLI** (`handin.mjs`) | Every step: keys, key registration, windows, deploy, teacher commands, hand-ins, verify, four drills, status |
| **Proof checker** (`npm run proof`) | For each PROOF.md row it reads the transaction and checks the outcome and the call: the method, the command op and the assignment id, sent to the contract in `deployments.json` |

## Built on QoreChain

| QoreChain feature | What Handed In does with it | Code |
|---|---|---|
| `pqcVerify` precompile (`0x…0a01`) | Checks every teacher command and every student hand-in on chain | [teacher](https://github.com/Soka457han/HandedIn/blob/main/contracts/HandIn.sol#L69), [student](https://github.com/Soka457han/HandedIn/blob/main/contracts/HandIn.sol#L110) |
| `pqcKeyStatus` precompile (`0x…0a02`) | A wallet hand-in needs a registered, possession-proven ML-DSA-87 key | [HandIn.sol](https://github.com/Soka457han/HandedIn/blob/main/contracts/HandIn.sol#L123-L125) |
| Cross-VM bridge (`0x…0901`, `executeCrossVMCall`) | Writes the receipt into the Native contract inside the hand-in transaction, and reverts the whole call if the Native side refuses | [`_callNative`](https://github.com/Soka457han/HandedIn/blob/main/contracts/HandIn.sol#L150-L157) |
| Native CosmWasm smart queries | Verify reads `receipt{id}` from `qday-receipts` and checks the sender | [receipts.mjs](https://github.com/Soka457han/HandedIn/blob/main/receipts.mjs#L4-L8), [sender check](https://github.com/Soka457han/HandedIn/blob/main/chain.mjs#L313-L315) |
| PQC key registration with proof of possession | The teacher and relay accounts register their ML-DSA-87 keys | [handin.mjs](https://github.com/Soka457han/HandedIn/blob/main/handin.mjs#L111-L113) |
| Hybrid ML-DSA-87 transactions | Native transactions (windows) are signed with both keys | [chain.mjs](https://github.com/Soka457han/HandedIn/blob/main/chain.mjs#L100) |
| Scoped EVM windows (`allowedTargets`) | After the deploy, the teacher's and the relay's windows admit only HandIn. The relay opens a fresh one by itself when its window runs out | [openWindow](https://github.com/Soka457han/HandedIn/blob/main/chain.mjs#L188), [relay window](https://github.com/Soka457han/HandedIn/blob/main/chain.mjs#L200) |
| One-shot window through QoreX | The QoreX page asks the wallet for a window of 1 transaction, HandIn only, 200 blocks | [window.mjs](https://github.com/Soka457han/HandedIn/blob/main/qorex/src/window.mjs#L23-L31), [signAndBroadcast](https://github.com/Soka457han/HandedIn/blob/main/qorex/src/main.jsx#L127) |
| QoreX wallet connector | `@qorechain/qorex-rainbowkit` 0.1.0 | [main.jsx](https://github.com/Soka457han/HandedIn/blob/main/qorex/src/main.jsx#L19) |
| `@qorechain/sdk` 0.14, `@qorechain/evm` 0.14 | Accounts, signing, window messages and window status | [chain.mjs](https://github.com/Soka457han/HandedIn/blob/main/chain.mjs#L10-L11), [api.mjs](https://github.com/Soka457han/HandedIn/blob/main/api.mjs#L76) |

## Judging criteria, mapped to evidence

| Criterion (weight) | Evidence |
|---|---|
| **Works as described (25%)** | Every step of the demo is a testnet transaction in [PROOF.md](docs/PROOF.md), and `npm run proof` re-checks all 19. The website handed in a real file from a visitor's browser key (receipt #94). A fresh clone was checked by following [Try it in two minutes](#try-it-in-two-minutes) as written. |
| **QoreChain tech usage (25%)** | The Cross-VM bridge from Solidity into a Native contract, `pqcVerify` and `pqcKeyStatus`, PQC key registration with proof of possession, hybrid transactions, scoped EVM windows, a one-shot window through QoreX, and Native smart queries. See [Built on QoreChain](#built-on-qorechain). |
| **Post-quantum correctness (20%)** | Every hand-in and every teacher command needs an ML-DSA-87 signature checked on chain. The signed message binds the chain id, the contract, the assignment, the file's sha256, the key hash and a nonce, so a signature works once, for one contract. The classical keys only pay fees, and the drills show them failing on chain. The browser's signing bytes match the contract's byte for byte (`test/signer.test.mjs`). |
| **Originality (15%)** | A school use of Cross-VM where the Native side matters: the receipt lands in a contract with no admin, which neither we nor the teacher control. The rules and the roster sit on the EVM side. Students need no wallet and no gas, and their names never go on chain. |
| **Clarity, UX and docs (15%)** | A three-tab website with plain-English refusals, a keyless two-minute check, a CLI that prints explorer links, this README, [PROOF.md](docs/PROOF.md) and [QOREX.md](docs/QOREX.md). |

## Security notes

- **The relay has no authority.** It pays fees and delivers what students and the teacher signed. Every hand-in is dry-run first with a free `eth_estimateGas`, so a refused one costs nothing.
- **The relay's spending is capped on the chain side.** Before any send, the server reads the relay's balance and refuses under 30 QOR, and it counts the relay's transactions over the last ~24 hours from its on-chain nonce and stops at 64 ([relayBudget](https://github.com/Soka457han/HandedIn/blob/main/chain.mjs#L203-L225)). These limits hold across every server instance.
- **Per-visitor limits** on the website: 30 requests a minute and 3 paid actions an hour from one address, 40 paid actions a day. These live in memory, per server instance.
- **The local server** answers only `localhost`, and a POST must be same-origin JSON, so another website can't make the relay spend.
- **Keys are never in the repo.** The CLI keeps them in `~/.config/handedin/` (or `HANDEDIN_DIR`). The hosted site gets the relay's mnemonic as the `RELAY_MNEMONIC` environment variable. The teacher's command key never touches the server. A student's key stays in their browser's storage.
- **Verify trusts only HandIn's own receipts**, not any note that happens to carry the right hash.

## What it can't do yet

- **Testnet only.** Cross-VM calls are off on QoreChain mainnet for now, and test QOR has no value.
- **The QoreX path is untested on a real wallet.** The one-shot window message matches the SDK's encoder in a test, and the contract's wallet rules have 6 tests. No wallet hand-in has run on the testnet yet. If QoreX can't take the window request, the page says so and QoreX may offer its own, wider window ([QOREX.md](docs/QOREX.md)).
- **On the wallet path the first receipt is final.** A student who wants to re-upload goes through the key path (the main Hand in tab).
- **Per-visitor limits are per server instance.** The chain-side floor and daily cap hold everywhere; the 3-an-hour and 40-a-day counters do not.
- **The proof checker can't tell steps 4 and 5 apart by call shape.** Both are `handIn a=3` and refused. Their error names come from replaying each call with a free `eth_estimateGas`, because the chain's events don't carry them.
- **The browser key lives in the browser.** Clearing site data loses it, and someone who copies the browser's storage has it. There is no key backup or recovery yet.
- **One teacher, one class per contract.** There are no grades, comments or file storage. Only the sha256 goes on chain.
- **Running your own class takes one manual step** (setting `nativeSender`, below), and the website's forged-teacher drill reads our `teacher.pub`.

## Run your own class

This deploys your own HandIn. You need test QOR from the [faucet](https://dashboard.qorechain.io/faucet) for the two `qor1…` addresses `init` prints: the teacher pays for the deploy and the commands, and the relay for hand-ins. A hand-in bills 800,000 gas (see the end of [PROOF.md](docs/PROOF.md)).

```sh
node handin.mjs init                       # teacher, relay and the teacher's ML-DSA-87 command key, in ~/.config/handedin
node handin.mjs status                     # after funding both addresses
node handin.mjs register                   # register both accounts' ML-DSA-87 keys (once)
mv deployments.json deployments.ours.json  # deploy refuses to overwrite our deployment
node handin.mjs window open                # the teacher's unscoped window, for the deploy
node handin.mjs deploy
node handin.mjs window scoped              # the teacher's window: HandIn only
node handin.mjs window relay               # the relay's window: HandIn only
node handin.mjs open 1 10                  # assignment 1, due in 10 minutes (add --self-enrol for an open class)
node handin.mjs student-key alice          # a student key; the seed stays in ~/.config/handedin/students
node handin.mjs enrol alice                # the teacher enrols alice's key hash
node handin.mjs hand-in 1 docs/demo/dbms-lab-3.sql --as alice
node handin.mjs verify docs/demo/dbms-lab-3.sql
node handin.mjs drill forged-teacher 1
node handin.mjs drill late 1 docs/demo/dbms-lab-3.sql --as alice   # after the deadline: TooLate
```

After the first hand-in, copy the `sender` from the printed Native reply into `deployments.json` as `"nativeSender"`. `verify` trusts only receipts from that account, so it finds nothing until you do.

`npm test` and `npm run proof` check our deployment. Run them with our `deployments.json` in place.

## Built with

Solidity 0.8.28 · Hardhat 3 · Node.js 24 · `@qorechain/sdk` and `@qorechain/evm` 0.14 · `@qorechain/qorex-rainbowkit` 0.1 · viem · CosmJS · `@noble/post-quantum` (ML-DSA-87 in the browser and the CLI) · esbuild · Vite, React, wagmi and RainbowKit for the QoreX page · plain HTML, CSS and JavaScript for the main page.

## Credits and licence

MIT, see [LICENSE](LICENSE).

From [qorechain/build-before-qday](https://github.com/qorechain/build-before-qday):

- `workshop-3/02-cross-vm` (`CrossVmCheckout.sol`, MIT): the pattern for the bridge call, its reply decoding and the note check in `HandIn.sol`. Its `qday-receipts` contract holds our receipts.
- `workshop-1/02-qday-guestbook`: the QoreX wallet setup on the QoreX page. The repository is licensed Apache-2.0.
