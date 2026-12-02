# AI usage

Handed In was built by one person working with AI coding agents (Claude, in Claude Code) over two days, 1 and 2 December 2026. This file says what the AI did, what the human decided, and how the AI's work was checked.

## In the product

The product itself has no AI model in it. A hand-in is checked by the chain: an ML-DSA-87 signature, the class list and the deadline, then a receipt in a Native contract. Keeping AI out of the trust path was a choice: a receipt has to mean the same thing to everyone, so nothing in it depends on a model's judgement.

## Building it

**The human decided:** to enter a second project in the Cross-VM track, that it must be about QoreChain itself, the idea (homework receipts) out of three the AI proposed, the security fixes after testing, the dark layout, that the QoreX page must use a normal QoreChain account and not an Ethereum-type one, and every outward step (funding testnet accounts, creating the GitHub repo, Vercel, the real QoreX wallet test).

**The AI did the research, design, code and checks**, in this order:

1. **Research.** Read the fest's rules, prizes and FAQ, the QoreChain docs, roadmap and the official workshop code, and counted the 310 existing entries per track to find the least crowded one (Cross-VM had 12).
2. **Design.** Proposed ideas, then wrote a design and a plan (`docs/superpowers/specs/`, `docs/superpowers/plans/`). A separate AI reviewer read the design as a builder would and raised five questions before any code; the answers went into the design.
3. **Build, one task at a time.** Each of the 8 tasks was built by a fresh AI agent, test first, then reviewed by a second AI agent that had not written it. Reviews found real problems that were fixed before moving on, for example a test that could never fail, a proof checker that would pass a swapped row, and a public relay a visitor could drain.
4. **Whole-project review** by a stronger model, then one round of fixes.
5. **User testing with 20 AI personas** (a student, a teacher, a parent, a judge, a skeptic, a screen-reader user, a security tester and others) reading the live site. 15 of 20 said the page started with jargon, so it was rewritten. The security tester found the old tagline overclaimed what a stolen key can't do; the tagline changed and the contract was upgraded (v2: revocation works everywhere, at most 3 receipts per key per assignment, teacher commands log their arguments).
6. **Live debugging.** The AI deployed, read logs and fixed what broke: Vercel running the local dev server as the app, receipts sent through QoreChain's native lane not appearing (they emit no EVM logs, so Verify now reads the Native contract), and the QoreX page needing a native `MsgCrossVMCall` path, which the AI found in the SDK and proved with one real testnet transaction before building it.

## How the AI's work was checked

The AI's claims were not taken on trust:

- 77 automated tests (`npx hardhat test`), including byte-for-byte checks that the browser signer and the QoreX page encode exactly what the contract and the QoreChain SDK expect.
- 42 testnet transactions in `docs/PROOF.md` and `docs/PROOF-v1.md`, each re-checked against the chain by `npm run proof` (outcome, contract, method and assignment).
- A real hand-in from a real QoreX wallet by the human (receipt #112).
- Every README claim was checked against the code by a reviewer agent; claims that went too far were reworded.

## What the AI got wrong

It first proposed a tagline that overclaimed, wrote tests that passed without testing anything, gave the public relay limits that only held inside one server instance, and assumed QoreX would hand in from its EVM account. Each was caught by a review, a persona or a live test and fixed, as above. The rule we kept: nothing counts as done until a test or the chain shows it.
