# Handed In: video script

Target length: 2:30 (hard limit 3:00). Record the screen of the live site (`https://<vercel-url>`), with your voice over it. Spoken words are in quotes. Two lines are for you to fill in before recording.

## 0:00 to 0:10 · Hook (cover image or your face)

"Steal a student's key. You still can't fake their homework."

## 0:10 to 0:20 · Statistic

[STAT: one sourced number about students whose hand-ins were lost or disputed. Say the source's name out loud and put its URL in the video description. I searched and found only forum threads, no survey, so I left this open. If you don't find one, cut this section and start the problem at 0:10.]

## 0:20 to 0:45 · The problem

[YOUR STORY: one or two sentences about a time your work was "never received" or "late", in your own words.]

"When that happens, the only record is in a portal the school runs. So the teacher's word wins. And most systems prove who you are with a classical key, which a thief, or one day a quantum computer, can take."

## 0:45 to 2:10 · So I built this (live demo)

"So I built Handed In."

| Time | On screen | Say |
|---|---|---|
| 0:50 | **Hand in** tab. Pick a file, press **Hand in**. Wait for the receipt card | "My browser signs the file's fingerprint with a post-quantum key, and one transaction checks it on QoreChain's EVM side and writes a receipt into a Native contract with no admin." |
| 1:15 | **Stolen-key drill** tab. Press **Move the deadline, forged**. Open the explorer link | "Here I hold the relay's and the teacher's classical keys and try to move the deadline, and the contract refuses, because only the teacher's ML-DSA-87 key can sign that." |
| 1:35 | Same tab. Press **Hand in as this student, forged**. Then back to **Hand in**, press **Hand in late** | "Handing in as someone else fails the same way, and a properly signed hand-in after the deadline is refused, with nothing written on either side." |
| 1:55 | **Verify a file** tab. Drop the same file | "Anyone can drop the file here and see when it was handed in, straight from the chain." |

If a step takes long, cut the wait in editing. Keep each refusal card on screen for about two seconds so viewers can read the error name.

## 2:10 to 2:30 · Why it matters (back to your face or the cover)

"A receipt like this doesn't depend on the school's server, the teacher's memory or a classical key. Every step you just saw is a testnet transaction, listed in the repo with a checker anyone can run. Handed In. The chain remembers you handed it in."

## Before you upload

- Fill in or cut the `[STAT: …]` and `[YOUR STORY: …]` lines.
- Read the script aloud once with a timer. Cut words, not steps, if it runs over 2:45.
- Put the live site, the repo (https://github.com/Soka457han/HandedIn) and any stat source in the description.
