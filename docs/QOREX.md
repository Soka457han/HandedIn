# QoreX

The page at `/qorex/` lets a student hand in from their own QoreX wallet. It calls `HandIn.handInFromWallet(id, fileHash)`, which accepts the sender only if the chain's key registry shows a registered ML-DSA-87 key with a proof of possession. Each wallet gets one receipt per assignment: the first is final.

Source: `qorex/` (Vite, React, wagmi, RainbowKit with `@qorechain/qorex-rainbowkit` 0.1.0). The wallet setup comes from QoreChain's `workshop-1/02-qday-guestbook`. The build goes into `web/qorex/` and is committed, so the site serves it as plain files. To rebuild, run `npm ci` at the root first (the page imports `file-hash.mjs` and `abi.json` from the root, and `@noble/hashes` from the root's packages), then `cd qorex && npm ci && npm run build`.

## What the page does

1. Connect QoreX (RainbowKit's modal, which lists QoreX only).
2. Pick a file. The browser hashes it with the same code as the main page (`file-hash.mjs`), and refuses empty files and files over 200 MB.
3. "Hand in from my wallet":
   - First, a free check. The page simulates the call from the student's address, so `NoPqcKey`, `KeyNotProven`, `AlreadyHandedIn`, `TooLate` and the other refusals show up before QoreX asks for anything.
   - Next, it asks QoreX for a one-shot EVM window (see below). If the student opened one on an earlier try and it is still live (HandIn only, a transaction and one fee left, at least 20 blocks to go), the page reuses it through `GET /api/window`, so a retry asks QoreX only once.
   - Then it sends the hand-in through QoreX. The gas is 1,600,000 and the fee cap 250 gwei, which is the budget the window allows.
   - Last, it reads the receipt with `POST /api/verify` and shows the receipt card.

## Can a dApp set the EVM window's limits?

**Not through the usual wallet path.** An EVM dApp talks to QoreX through EIP-1193 (`eth_sendTransaction`), and that request has no field for a window. QoreX picks the window in its own approval screen. The guestbook README says: "QoreX offers to open the EVM window in its approval". QoreX 1.2.5 adds: "Manual EVM windows default to QOR transfers only. A dApp that needs more asks for it, and you see what you grant". Neither source says how a dApp asks.

**Through QoreX's native provider, it should work.** `window.qorex.native.signAndBroadcast({ chainId, messages })` sends any message QoreX can display. It refuses only messages that manage the account's ML-DSA-87 key, and message types it can't display. The chain's `MsgOpenEVMWindow` carries the limits we want: `max_txs`, `allowed_targets`, `blocks` and `max_value`. So the page sends:

| Field | Value |
|---|---|
| `max_txs` | 1 |
| `allowed_targets` | the HandIn contract only |
| `blocks` | 200 (about 5 minutes at 1.47 s a block) |
| `max_value` | one hand-in's maximum fee (1.6M gas × 250 gwei = 400,000 uqor) |

The student sees these limits in QoreX and approves them. The page then waits for the account's nonce to move (opening a window advances it) and sends the hand-in inside that window.

**Fallback.** QoreX may not have `signAndBroadcast`, its native account may not be the same as the EVM account, or it may refuse the message type. Reading the account (`getKey`) can also fail. In any of those cases the page skips the request and tells the student before the hand-in prompt that QoreX may now offer its own, wider default window. Then it sends the hand-in as normal. The contract's rule that the first wallet receipt is final covers this case too: a stolen classical key can't replace a real hand-in.

**If the student declines the one-shot window, nothing is handed in.** This is on purpose. Someone who refuses a narrow window shouldn't be pushed into a wider one. The page says "You declined the one-shot window, so nothing was handed in. Press again to retry."

**If the window opened but the hand-in didn't go,** the page doesn't claim "nothing was sent". This happens when the student declines the hand-in or QoreX fails. The page says the approved window stays open for up to about 5 minutes and that nothing else was sent. Pressing again within that time reuses the window.

**Not checked against a real QoreX yet.** The message bytes match the QoreChain SDK's own encoder (`test/qorex-window.test.mjs`). Whether QoreX 0.4.5 / 1.2.5 displays and signs `MsgOpenEVMWindow` from a website still has to be tested with a real wallet. QoreX signs EVM calls with its EVM (coin-60) account, so that account needs its own registered post-quantum key; QoreX 0.x has no native `signArbitrary`, and no native message calls an EVM contract as the native account in the same transaction. If the teacher unenrols a wallet, the contract refuses it everywhere, self-enrol classes included, and the page shows "This wallet was revoked by the teacher."

Sources:
- `@qorechain/qorex-rainbowkit` 0.1.0 and `@qorechain/qorex-types` 0.1.0 on npm (READMEs and `.d.ts`): the EIP-1193 methods, and `QorexNativeProvider.signAndBroadcast` and what it refuses.
- github.com/qorechain/qorex-integrations: `docs/guides/add-to-metamask-integration.md` and `docs/guides/errors-and-chain-ids.md`.
- github.com/qorechain/build-before-qday: `workshop-1/02-qday-guestbook` (README, `web/`) and `workshop-4/03-qorex-developer-mode/README.md` (QoreX 1.2.5 notes).
- `@qorechain/evm` 0.14.0 `window` module, and the `MsgOpenEVMWindow` definition in `@qorechain/sdk` 0.14.0.

## Known gaps in the QoreX docs

The qorex-integrations docs (0.1.0, 27 October 2026) say QoreX's EVM provider does not support `eth_sendTransaction` yet. The guestbook (12 November) and QoreX 1.2.5 do send EVM transactions. If an older QoreX refuses, the page says: "Update QoreX (extension 0.4.5 or app 1.2.5, or later)".

QoreX does not emit `accountsChanged` yet. The connector checks the account again when the page regains focus (`pollAccountsOnFocus`).
