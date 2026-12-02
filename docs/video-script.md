# Handed In: video script

## Before you record

- Target length 2:30, hard limit 3:00. Record the live site (`https://handed-in.vercel.app`) with your voice over it.
- Fill in the two bracketed lines below. For `[STAT: …]`, a search turned up only forum threads, no survey with a number. If you find a sourced number, say the source out loud and put its URL in the video description. If not, cut that section and start the problem at 0:10.
- Spoken words are in quotes. Read it aloud once with a timer, and cut words, not steps, if it runs over 2:45.
- In the description, link the live site, the repo (https://github.com/Soka457han/HandedIn) and any stat source.

## 0:00 to 0:10 · Hook (cover image or your face)

"Steal a classical key. You still can't fake anyone's homework."

## 0:10 to 0:20 · Statistic

[STAT: one sourced number about students whose hand-ins were lost or disputed]

## 0:20 to 0:45 · The problem

[YOUR STORY: one or two sentences about a time your work was "never received" or "late", in your own words.]

"When that happens, the only record is in a portal the school runs, so the teacher's word wins. And most systems prove who you are with a classical key, which a thief, or one day a quantum computer, can take."

## 0:45 to 2:10 · So I built this (live demo)

"So I built Handed In."

| Time | On screen | Say |
|---|---|---|
| 0:50 | **Hand in** tab. Pick a file, press **Hand in**. Wait for the receipt card | "My browser signs the file's fingerprint with a post-quantum key, and one transaction checks it on QoreChain's EVM side and writes a receipt into a Native contract with no admin." |
| 1:15 | **Watch a fake fail** tab. Press **Fake a deadline change**. Open the explorer link | "Here I use the relay's classical key and the teacher's public key to try to move the deadline, and the contract refuses, because only the teacher's ML-DSA-87 key can sign that." |
| 1:35 | Same tab. Press **Fake a hand-in for a student**. Then back to **Hand in**, press **Try a late hand-in** | "A fake signature on a hand-in fails the same way, and a properly signed hand-in after the deadline is refused before anything is written." |
| 1:55 | **Verify a file** tab. Drop the same file | "Anyone can drop the file here and see when it was handed in, straight from the chain." |

If a step takes long, cut the wait in editing. Keep each refusal card on screen for about two seconds so viewers can read the error name.

## 2:10 to 2:30 · Why it matters (back to your face or the cover)

"With this, a student's proof doesn't rest on anyone's word. A stolen classical key can't fake a hand-in; the student's post-quantum key is the one to keep safe. Every refusal you saw is either a testnet transaction or a free dry run, and the repo has a checker anyone can run. The links are below."
