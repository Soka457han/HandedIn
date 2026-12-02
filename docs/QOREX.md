# QoreX

The page at `/qorex/` lets a student hand in from their normal QoreX account. It calls `HandIn.handInFromWallet(id, fileHash)`, which accepts the sender only if the chain's key registry shows a registered ML-DSA-87 key with a proof of possession. Each wallet gets one receipt per assignment: the first is final.

The hand-in runs on QoreChain's native lane. QoreX signs one QoreChain transaction with the account's hybrid post-quantum key. That transaction is a `MsgCrossVMCall` (source `cosmwasm`, target `evm`) into HandIn, so the chain checks the account's key and HandIn writes the receipt to the Native receipts contract, all in that one transaction. The student needs no Ethereum-type account and no EVM window.

Source: `qorex/` (Vite, React). The message is built in `qorex/src/native.mjs` and checked in `test/qorex-native.test.mjs`. The build goes into `web/qorex/` and is committed, so the site serves it as plain files. To rebuild, run `npm ci` at the root first (the page imports `file-hash.mjs`, `signer.mjs` and `abi.json` from the root, and `@noble/hashes` from the root's packages), then `cd qorex && npm ci && npm run build`.

## What the page does

1. Connect QoreX. The page reads the account from QoreX's native provider (`window.qorex.native.getKey`) and shows its QoreChain address.
2. Pick a file. The browser hashes it with the same code as the main page (`file-hash.mjs`), and refuses empty files and files over 200 MB.
3. "Hand in from my wallet":
   - First, a free check. The page simulates the call as the account's EVM address, so `NoPqcKey`, `KeyNotProven`, `AlreadyHandedIn`, `TooLate` and the other refusals show up before QoreX asks for anything.
   - Then it asks QoreX to sign and send one `MsgCrossVMCall` (`window.qorex.native.signAndBroadcast`) whose payload is the `handInFromWallet` call. The gas limit is 1,400,000; a hand-in uses about 851,000.
   - Last, it reads the receipt with `POST /api/verify` (with the wallet's `who`) and shows the receipt card.

If the student says no in QoreX, nothing is sent. If the account has no post-quantum key yet, the free check says so (`NoPqcKey`): QoreX registers the key with the account's first send, so a tiny transfer to itself fixes it. If the teacher unenrols a wallet, the contract refuses it everywhere, self-enrol classes included, and the page shows "This account was revoked by the teacher."

## How the site finds these receipts

A native-lane hand-in leaves no EVM log that `eth_getLogs` can see. So the server reads receipts from the Native contract `qday-receipts` by id, from HandIn v2's first receipt (#104, `firstReceiptId` in `deployments.json`) up to the contract's count. It keeps a receipt only when the Native contract lists HandIn's own account as its sender, since anyone can post to `qday-receipts`. It finds each receipt's transaction with a tx search on the receipt's `wasm` event. The same code covers the relay's EVM hand-ins.

Tested with a real QoreX wallet on 2026-12-02: receipt #112 in [PROOF.md](PROOF.md).

Sources:
- `@qorechain/qorex-types` 0.1.0 on npm (README and `.d.ts`): `QorexNativeProvider.getKey` and `signAndBroadcast`, and what it refuses.
- `@qorechain/sdk` 0.14.0: the `MsgCrossVMCall` definition (`qorechain.crossvm.v1`).
- github.com/qorechain/build-before-qday: `workshop-1/02-qday-guestbook` and `workshop-4/03-qorex-developer-mode/README.md` (QoreX 1.2.5 notes).
