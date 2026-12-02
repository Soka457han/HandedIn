# Handed In testnet proof

Every step below ran as a transaction on the QoreChain `qorechain-diana` testnet (EVM chain id 9800) on 2026-12-02, against HandIn v2, using `node handin.mjs` and the website. Run `npm run proof` to check each row against the chain. For every row it checks two things. First, the outcome: done, or refused (code 0 plus `ethereumTxFailed`). Second, the Call column: the native message type, or for an EVM transaction the HandIn method, command Op and assignment id (`a=`), sent to the contract in `deployments.json`. For a native `MsgCrossVMCall` it reads the same method and `a=` from the call's payload. The error names in the Result column are not in the chain's events. `handin.mjs` and the website got them by replaying each refused call with a free `eth_estimateGas`.

Every explorer link below ends in `?network=testnet`, so the QoreChain explorer opens it on the testnet (and remembers that choice).

- HandIn contract (v2): `0xdd842cbe28470620b78e784e532549600fe38184`, deployed at block 11125135.
- Its account on the Native side, which the receipts list as `sender`: `qor1mkzze03ggurzpduw0p89xf2fvq878qvy2el7gr`. The CLI works it out from the contract address, and the first hand-in's reply (receipt #104) shows the same account.
- The Native receipts contract `qday-receipts`: `qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8`.
- Teacher account `qor1ysapcwpcfn8h9967urv0d97e5t9w0gfafuaanx`. Relay account `qor1xvduy3p7e0qe7c3x9v7mr83ms8wkxg2s48mqzq`. Both registered their ML-DSA-87 keys once, for v1 (see [PROOF-v1.md](PROOF-v1.md)).
- Teacher command key (ML-DSA-87) hash: `0x54e39c5dce8d0780b8f0783863c731c77ce2d957e499c4aea45f88bdb331a536`. Student "alice" is known on chain only as the key hash `0xde43b8f6…41b78c`, and "bob" as `0x07793346…d010ba`.

v2 replaced the first contract (v1, `0xb697e84a48022dcb5dff179ca9cd8e846601efa2`) on 2026-12-02. It adds three rules: an unenrolled key is refused everywhere, self-enrol classes included (`KeyRevoked`); one key gets at most 3 receipts per assignment (`TooManyHandIns`); and each teacher command's `Command` event carries its arguments. v1's 19 transactions stay in [PROOF-v1.md](PROOF-v1.md), and `npm run proof` checks those too.

## Set-up

| Step | Result | Call | Transaction |
|---|---|---|---|
| Teacher opens an EVM window for the deploy (hybrid-signed) | done | `MsgOpenEVMWindow` | [104D9E6A…](https://explore.qore.network/tx/104D9E6A397E17E5C033FB02C8538D101E0A5371BA5A851CF0C4942A2FE639B9?network=testnet) |
| Deploy HandIn v2 | done | `deploy` | [18ACBDAA…](https://explore.qore.network/tx/18ACBDAA55E7253D02BFFF5BBDF9D90D1393F1C75C2D2FF53915DBDB9C93D7A4?network=testnet) |
| Teacher opens a scoped window (HandIn only, 10 txs, 1,200 blocks) | done | `MsgOpenEVMWindow HandIn-only` | [050E6D79…](https://explore.qore.network/tx/050E6D7900D5DAEE8E294FD926FB06FD097BC870716023FC000EE99E10DD05CF?network=testnet) |
| Relay opens a scoped window (HandIn only, 40 txs, 17,280 blocks), which the website also uses | done | `MsgOpenEVMWindow HandIn-only` | [A6D303DF…](https://explore.qore.network/tx/A6D303DF05B9C83223E233DAC7025184C4D758AD6F7503B5E2D08923823A7F4D?network=testnet) |
| Teacher enrols alice's key hash (ML-DSA-87 signed `Enrol`) | done | `command Enrol` | [87D2BF78…](https://explore.qore.network/tx/87D2BF788B10A74A6C3CC878E07E61AC3CC3C074FFF8E5A15218AE1DD36B3627?network=testnet) |

## The demo

| Step | Result | Call | Transaction |
|---|---|---|---|
| 1. Teacher opens "DBMS Lab 3" (assignment 3), due 04:09:55 UTC (ML-DSA-87 signed `Open`) | done | `command Open a=3` | [5D868370…](https://explore.qore.network/tx/5D868370D04F25DF14ED69021CBFA4E0BC45C1FE90ACDE5F3AA357D43F70C499?network=testnet) |
| 2. alice hands in `docs/demo/dbms-lab-3.sql`, and the same transaction writes Native receipt #104 | done | `handIn a=3` | [227C4F1B…](https://explore.qore.network/tx/227C4F1BB6E80EB3DECFF22BC1DC21D56BAF067280A6045E2E4CC5A0E31715D9?network=testnet) |
| 3. Forged "extend assignment 3 by a day": the teacher's public key with a signature from another key | refused: `BadTeacherSignature` (error name from the dry-run replay) | `command Extend a=3` | [6C895755…](https://explore.qore.network/tx/6C89575537B87F53DB23626366E960F9218EC582FE61CC8ABB1943A457EC55BE?network=testnet) |
| 4. Stolen-key drill: the relay key sends a hand-in as alice with a forged ML-DSA-87 signature | refused: `BadStudentSignature` (error name from the dry-run replay) | `handIn a=3` | [8795DCE2…](https://explore.qore.network/tx/8795DCE225DD728DF25102EF820C4EE65213C1BE6C46CF59E4A48A4143E06C26?network=testnet) |
| 5. alice hands in after the deadline, properly signed | refused: `TooLate` (error name from the dry-run replay; the Native count stayed at 109 at the time of the run) | `handIn a=3` | [8B54EBA0…](https://explore.qore.network/tx/8B54EBA0B158B6CE28D4809CE0CE24CD220A9BB76A57FE3B35FA42C46AD3A601?network=testnet) |
| 6. Atomicity drill: the Native contract refuses (`fail{}`), so HandIn's `drills` counter rolls back too (0 → 0) | refused: `BridgeCallFailed` ("refused on purpose by the Native contract", from the dry-run replay) | `drillNativeRefuses` | [5F5E0E06…](https://explore.qore.network/tx/5F5E0E0632AA183B0C9ACBD43A83FC09A8E6DFE2A783D1635CEFBDB302AFA5BF?network=testnet) |
| 7. `node handin.mjs verify docs/demo/dbms-lab-3.sql` finds receipt #104 from the file alone, and counts 2 later copies (steps 8 and 9) | done (read-only, no transaction) | | |

The Native reply from step 2, as HandIn's `HandedIn` event carries it:

```
{"id":104,"sender":"qor1mkzze03ggurzpduw0p89xf2fvq878qvy2el7gr","note":"HANDIN a=3 k=de43b8f6fa640e02 h=21fc0ad7f73110e3be99a61cb20c9d823c5add32b406963df881462d1ed68fdb","height":11125190}
```

`h=` is the sha256 of the file and `k=` the start of alice's key hash. The `sender` is HandIn's own account. Anyone can post a look-alike note to `qday-receipts`, so `verify` trusts only receipts from this sender.

## New in v2: the hand-in cap and revoked keys

| Step | Result | Call | Transaction |
|---|---|---|---|
| 8. alice hands in the same file again: receipt #105 (her 2nd for assignment 3) | done | `handIn a=3` | [B7D56020…](https://explore.qore.network/tx/B7D56020140324B1BE47FB0007927B87C9D745587E30751661509E3CF8C09550?network=testnet) |
| 9. alice's 3rd hand-in: receipt #106 | done | `handIn a=3` | [29352895…](https://explore.qore.network/tx/29352895F8078C0D3573D7D022FF2EAB6B8822C801EB345175BEB4DE85106830?network=testnet) |
| 10. alice's 4th hand-in for assignment 3, properly signed (`drill too-many`) | refused: `TooManyHandIns` (error name from the dry-run replay; the Native count stayed at 106) | `handIn a=3` | [F20946BE…](https://explore.qore.network/tx/F20946BEB39B0F1E8E231E932370792CB649DCCBBB601BD25E483814104FE755?network=testnet) |
| 11. bob, never enrolled, hands in `docs/demo/essay-bob.txt` to the self-enrol assignment 100: receipt #107 | done | `handIn a=100` | [FAA32975…](https://explore.qore.network/tx/FAA3297528F589150CDD21F359E95A0D9AA8DA0F27B528E9E93B228B27D30CBD?network=testnet) |
| 12. Teacher unenrols bob's key (ML-DSA-87 signed `Unenrol`). Its `Command` event carries the args, shown below | done | `command Unenrol` | [8D09FD0E…](https://explore.qore.network/tx/8D09FD0E244EB73A3F39049E508ED7098F34242DD7FC6250193E024D870FDB91?network=testnet) |
| 13. bob hands in again to the self-enrol assignment 100, properly signed (`drill revoked`) | refused: `KeyRevoked` (error name from the dry-run replay; the Native count stayed at 107) | `handIn a=100` | [AABE5C6D…](https://explore.qore.network/tx/AABE5C6DC9604AA7A4C3225E5F7EEFE3D8AAE0635ABA59BBA62CF1587D7D8D98?network=testnet) |

The `Command` event from step 12, as `handin.mjs` decoded it from the transaction's log:

```
Command event: op Unenrol, nonce 4, args 0x0779334662f3e14470fb87c3f9c80d2776fc569ba3bb170ee12cce51dcd010ba
```

The args are bob's key hash, so anyone reading the contract's log sees which key the teacher revoked. After step 13, `revoked(bob's key hash)` reads `true` and `handInCount(3, alice's key hash)` reads `3`.

## Demo assignments for the website

| Step | Result | Call | Transaction |
|---|---|---|---|
| Open assignment 100: self-enrol, due 2027-01-31 03:50 UTC | done | `command Open a=100` | [D8D50D70…](https://explore.qore.network/tx/D8D50D707717974D447D68CCC794797640F626CA35759ED9E4E7F807D5CD1689?network=testnet) |
| Open assignment 101, due 2026-12-02 03:53:05 UTC (since passed, so hand-ins get `TooLate`) | done | `command Open a=101` | [4D68DDC4…](https://explore.qore.network/tx/4D68DDC476A791CD3736BBB48EA96F69AC9B3DE82137150A57A45B3A7CC5CD12?network=testnet) |

## The website

Made by a headless Chrome clicking through the page (`PORT=5199 node server.mjs`, the same API the hosted site runs). The student key was made in that browser and never left it; the server only relayed what the browser signed.

| Step | Result | Call | Transaction |
|---|---|---|---|
| A browser key (`k=c7999106631ff9c4`) hands in a file to the self-enrol assignment 100: Native receipt #108. **Verify a file** then found #108 from the same file | done | `handIn a=100` | [2EC133F1…](https://explore.qore.network/tx/2EC133F1E8912D5E8A8724319C25FE8ED9A8A28024251E48FCB02044F62EDBEA?network=testnet) |
| The "Fake a deadline change" button (Watch a fake fail tab): the relay's account sends "extend assignment 101 by a day" with the teacher's public key and a made-up signature | refused: `BadTeacherSignature` (error name from the dry-run replay) | `command Extend a=101` | [9001671E…](https://explore.qore.network/tx/9001671ED0C54E6F64737B8649E6FAA6942619C3FC00C7D7A0E6F50335549A0E?network=testnet) |

The "Fake a hand-in for a student" button was refused by a free dry run (`BadStudentSignature`), so it has no transaction.

## QoreChain's native lane (QoreX)

A QoreChain account can hand in without any EVM account or EVM window. It sends one post-quantum-signed `MsgCrossVMCall` (source `cosmwasm`, target `evm`) that calls `handInFromWallet` on HandIn. HandIn then writes the receipt to `qday-receipts` from its own account, the same as on the relay lane. These calls leave no EVM log, so the website reads receipts from the Native contract by id.

| Step | Result | Call | Transaction |
|---|---|---|---|
| The relay's account tests the native lane on assignment 100 (`w=331bc2443ecbc19f`): Native receipt #111 | done | `MsgCrossVMCall → handInFromWallet a=100` | [C33292B2…](https://explore.qore.network/tx/C33292B228F5890AC21BA5B318FD2ED9BAE04B667EE745D085CC7C6DAF611ACD?network=testnet) |
| A real QoreX wallet (`qor1xp45c87pm8a5he462jgd96jyzvhss2dtw3q7zd`, `w=306b4c1fc1d9fb4b`) hands in from the QoreX page: Native receipt #112. **Verify a file** with that wallet then found #112 | done | `MsgCrossVMCall → handInFromWallet a=100` | [8C73939E…](https://explore.qore.network/tx/8C73939E8460B93348995BD02639FF295376C70FDF8DD0C006FB46C97C2D003E?network=testnet) |

A refused call still lands in a block with code 0, because the transaction itself was valid and only the execution inside it failed. The explorer shows such a call as a success. The refusal is in the transaction's events as `ethereumTxFailed`. `handin.mjs` replays the call with a free `eth_estimateGas` to name HandIn's error, and `npm run proof` reads the events.

Each EVM transaction links to the native transaction that carried it, because the explorer looks transactions up by native hash. The EVM hash is in that transaction's `ethereum_tx` event.

Gas: a v2 hand-in estimates at 1,190,735 gas and is sent with a 1.6M limit. The testnet charges at least half the limit, so it bills 800,000. A teacher command uses about 265,000 to 285,000.
