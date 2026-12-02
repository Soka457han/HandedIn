# Handed In testnet proof: v1 (superseded)

This is the record of the first HandIn contract, `0xb697e84a48022dcb5dff179ca9cd8e846601efa2`. It was replaced on 2026-12-02 by v2, which revokes unenrolled keys everywhere, caps hand-ins at 3 per key per assignment and logs each command's arguments. The live contract and its proof are in [PROOF.md](PROOF.md). The rows below still check: `npm run proof` reads this file against `deployments-v1.json`.

Every step below ran as a transaction on the QoreChain `qorechain-diana` testnet (EVM chain id 9800) on 2026-12-01, using `node handin.mjs`. Run `npm run proof` to check each row against the chain. For every row it checks two things. First, the outcome: done, or refused (code 0 plus `ethereumTxFailed`). Second, the Call column: the native message type, or for an EVM transaction the HandIn method, command Op and assignment id (`a=`), sent to the v1 contract in `deployments-v1.json`. The error names in the Result column are not in the chain's events. `handin.mjs` got them by replaying each refused call with a free `eth_estimateGas`.

Every explorer link below ends in `?network=testnet`, so the QoreChain explorer opens it on the testnet (and remembers that choice).

- HandIn contract: `0xb697e84a48022dcb5dff179ca9cd8e846601efa2`, deployed at block 11097356.
- Its account on the Native side, which the receipts list as `sender`: `qor1k6t7sjjgqgkukh0lz7w2nnvws3nqrmaz4fdjwv`.
- The Native receipts contract `qday-receipts`: `qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8`.
- Teacher account `qor1ysapcwpcfn8h9967urv0d97e5t9w0gfafuaanx`. Relay account `qor1xvduy3p7e0qe7c3x9v7mr83ms8wkxg2s48mqzq`.
- Teacher command key (ML-DSA-87) hash: `0x54e39c5dce8d0780b8f0783863c731c77ce2d957e499c4aea45f88bdb331a536`. Student "alice" is known on chain only as the key hash `0xde43b8f6…41b78c`.

## Set-up

| Step | Result | Call | Transaction |
|---|---|---|---|
| Register the teacher account's ML-DSA-87 key | done | `MsgRegisterPQCKeyV2` | [2DC75246…](https://explore.qore.network/tx/2DC75246273BE1C200F2E19307B6BB8E036207775C475F0D69B19CED3D3FC639?network=testnet) |
| Register the relay account's ML-DSA-87 key | done | `MsgRegisterPQCKeyV2` | [8C9D5DE7…](https://explore.qore.network/tx/8C9D5DE7513A5388FABD13674EF8D9729980071044935298244C3A69CB7BE2FD?network=testnet) |
| Teacher opens an EVM window for the deploy (hybrid-signed) | done | `MsgOpenEVMWindow` | [03855AC9…](https://explore.qore.network/tx/03855AC9827482EFBD899FCE452317D55DB59614E8A23EB03EF511480155E6BC?network=testnet) |
| Deploy HandIn | done | `deploy` | [6DB143E0…](https://explore.qore.network/tx/6DB143E0911BE102265882646899C0A2666A47FB1DCBDDAEE1D9BB0AD23CFFBC?network=testnet) |
| Teacher opens a scoped window (HandIn only, 10 txs, 1,200 blocks) | done | `MsgOpenEVMWindow HandIn-only` | [63E70759…](https://explore.qore.network/tx/63E70759C026AA1EB09366D68550F1F729894B8F90B23A07B719B64747F393AA?network=testnet) |
| Relay opens a scoped window (HandIn only, 16 txs, 1,200 blocks) | done | `MsgOpenEVMWindow HandIn-only` | [1EAA0704…](https://explore.qore.network/tx/1EAA07044D8C5B890E294F2D5252AE4684092A2322AD77ED52556E5744116EE7?network=testnet) |
| Teacher enrols alice's key hash (ML-DSA-87 signed `Enrol`) | done | `command Enrol` | [4C5B0875…](https://explore.qore.network/tx/4C5B0875A4E79964DE1CF63424D65ED9CBD5AC93CD22770D014EEB9936A1D718?network=testnet) |

## The demo

| Step | Result | Call | Transaction |
|---|---|---|---|
| 1. Teacher opens "DBMS Lab 3" (assignment 3), due 16:41:52 UTC (ML-DSA-87 signed `Open`) | done | `command Open a=3` | [DCAF9FD8…](https://explore.qore.network/tx/DCAF9FD817592634D763BF91782BDFBB76627C604565D1A446A8F41A6FC9CE79?network=testnet) |
| 2. alice hands in `docs/demo/dbms-lab-3.sql`, and the same transaction writes Native receipt #93 | done | `handIn a=3` | [62176FF9…](https://explore.qore.network/tx/62176FF966D0366F6B1BEAF92FD73618CFDAC2C8DDBF0A0FEDBA7823C58A2EE1?network=testnet) |
| 3. Forged "extend assignment 3 by a day": the teacher's public key with a signature from another key | refused: `BadTeacherSignature` (error name from the dry-run replay) | `command Extend a=3` | [EE0D719D…](https://explore.qore.network/tx/EE0D719D3B8A1B898C1494CF8012875A878B06C19E43C3E0D86F24BAF0FAAC5C?network=testnet) |
| 4. Stolen-key drill: the relay key sends a hand-in as alice with a forged ML-DSA-87 signature | refused: `BadStudentSignature` (error name from the dry-run replay) | `handIn a=3` | [AF92D95F…](https://explore.qore.network/tx/AF92D95FF266F4D62A3A822B0ECC5CCB8907E7013B20A3B5AD193C32B0BB8E38?network=testnet) |
| 5. alice hands in after the deadline, properly signed | refused: `TooLate` (error name from the dry-run replay; the Native count stayed at 93 at the time of the run) | `handIn a=3` | [A1C5CC55…](https://explore.qore.network/tx/A1C5CC55FB5C967623F886824CF35DBD7E409FEF175749A94C77050E4A73789F?network=testnet) |
| 6. Atomicity drill: the Native contract refuses (`fail{}`), so HandIn's `drills` counter rolls back too (0 → 0) | refused: `BridgeCallFailed` ("refused on purpose by the Native contract", from the dry-run replay) | `drillNativeRefuses` | [B5BAD671…](https://explore.qore.network/tx/B5BAD671F8C0B7940CEE659E177B1C60F1148C43FE9A7BE55F092763FAC0649C?network=testnet) |
| 7. `node handin.mjs verify docs/demo/dbms-lab-3.sql` finds receipt #93 from the file alone | done (read-only, no transaction) | | |

The Native reply from step 2, as HandIn's `HandedIn` event carries it:

```
{"id":93,"sender":"qor1k6t7sjjgqgkukh0lz7w2nnvws3nqrmaz4fdjwv","note":"HANDIN a=3 k=de43b8f6fa640e02 h=21fc0ad7f73110e3be99a61cb20c9d823c5add32b406963df881462d1ed68fdb","height":11097405}
```

`h=` is the sha256 of the file and `k=` the start of alice's key hash. The `sender` is HandIn's own account. Anyone can post a look-alike note to `qday-receipts`, so `verify` trusts only receipts from this sender.

## Demo assignments for the website

| Step | Result | Call | Transaction |
|---|---|---|---|
| Open assignment 100: self-enrol, due 2027-01-30 | done | `command Open a=100` | [DA34ABAF…](https://explore.qore.network/tx/DA34ABAFCD8535C9066F34B08C50EB957DC623A6B4998D99AE5F1F321926B50C?network=testnet) |
| Open assignment 101, due 2026-12-01 16:37:15 UTC (since passed, so hand-ins get `TooLate`) | done | `command Open a=101` | [C80DF03C…](https://explore.qore.network/tx/C80DF03CBBE12A8B7447B9C6C13A2EF8B6BE8CF9F6FFA9E9379ED3925E1B21D0?network=testnet) |

## The website (`npm run web`)

Made by clicking through the page in a browser. The student key was made in that browser and never left it; the server only relayed what the browser signed.

| Step | Result | Call | Transaction |
|---|---|---|---|
| The relay's window had run out, so the server opened a fresh one by itself before sending (HandIn only, 16 txs, 1,200 blocks) | done | `MsgOpenEVMWindow HandIn-only` | [1C5D78C5…](https://explore.qore.network/tx/1C5D78C539D109123D8A6C2A48CE856B1D6FB4AC12212BBE1FD44E96A99483A6?network=testnet) |
| A visitor's browser key (`k=bae2d52a9d34841e`) hands in a file to the self-enrol assignment 100: Native receipt #94 | done | `handIn a=100` | [99A25A8A…](https://explore.qore.network/tx/99A25A8A68E431EF6CAEE14D21ABAF5BE46FCDA200620B469BCDEF99085CEDEF?network=testnet) |
| The "Fake a deadline change" button (Watch a fake fail tab): the relay's account sends "extend assignment 101 by a day" with the teacher's public key and a made-up signature | refused: `BadTeacherSignature` (error name from the dry-run replay) | `command Extend a=101` | [12444E55…](https://explore.qore.network/tx/12444E555170A09FD96B15D0CD3D3E4E0C4AA8E5E8A5CAEBAD2A0263873EE0C8?network=testnet) |
| The relay opens the longest window the chain allows (17,280 blocks, about 7 hours, 40 txs, HandIn only), which the website now uses, so visitors rarely wait for a window | done | `MsgOpenEVMWindow HandIn-only` | [B00BF804…](https://explore.qore.network/tx/B00BF804E0BBDB4211DC82B141CDE61004438DCB0E8CC723FCD73A7C14F5BACD?network=testnet) |

Re-posting the same signed request, as a network retry would, returned receipt #94 and sent nothing. "Try a late hand-in" (then named "Hand in late") and the forged student signature were refused by free dry runs (`TooLate`, `BadStudentSignature`), so they have no transaction.

A refused call still lands in a block with code 0, because the transaction itself was valid and only the execution inside it failed. The explorer shows such a call as a success. The refusal is in the transaction's events as `ethereumTxFailed`. `handin.mjs` replays the call with a free `eth_estimateGas` to name HandIn's error, and `npm run proof` reads the events.

Each EVM transaction links to the native transaction that carried it, because the explorer looks transactions up by native hash. The EVM hash is in that transaction's `ethereum_tx` event.

Gas: a hand-in estimates at 1,143,784 gas and is sent with a 1.6M limit. The testnet charges at least half the limit, so it bills 800,000. A teacher command uses about 265,000 to 280,000.
