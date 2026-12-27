# ADR-0384: iPhone shortcuts people ask for, as a file with one tap

Status: accepted (2026-12-24, owner: "give IMPEX the ability to make good shortcuts and shortcut descriptions"). Read as Apple's
Shortcuts app. For the owner's line and the public number (his rule of 2026-12-22). Builds on ADR-0282, ADR-0316, ADR-0345. Issues E-1650..E-1656.

## Context
IMPEX could only tell a person how to build a shortcut by hand. An iPhone takes a shortcut from outside only as a signed file, and signing
needs an Apple device. The free models that serve both lines write plans with mistakes: wrong field names, results nobody uses, a
description that promises what no step does.

## Decision
1. **One checked plan, no Apple format from a model.** `make_shortcut` takes a name, a one-sentence description, a start and steps from a
   catalogue of 112 (`src/shortcuts/steps.ts`). The code builds Apple's file from it. Every setting it writes was compared with 568
   shortcuts people really shared (`shortcut-evidence.test.ts`; what is only assumed is listed there as `ASSUMED`).
2. **The description decides.** What can be meant only one way is put right (`draft.ts`, `slips.ts`, `meant.ts`). Anything else goes back
   to the model with the steps to write. A plan that does not do what its description or name says is not built.
3. **A good name and description are rules in code**: at most 5 words and 30 letters, sayable to Siri, no two alike; one sentence of at most
   140 characters with what the person gets, spoken to them ("your", never "my").
4. **Signed for free** by `sign.shortcuty.app` (no key). It is a stranger's server, so numbers, addresses and private places in a plan become
   questions the phone asks while the shortcut is added, and a key or a code is refused (`src/shortcuts/private.ts`). Only known forms are
   found: a name, the text of a message or a password that is an ordinary word does go there, and the privacy page says so. A private account gets words only. The signed file is
   opened and compared with the plan before it is handed on. `IMPEX_SHORTCUT_SIGNER` names another signer or `off`.
5. **Without a file there are words** to paste into Apple's "Describe a Shortcut": when signing fails or is off, when they ask for text, or
   when a step can only be made on the phone.
6. **What to tap is said by the code** (`describe.ts`, a tool's `card`), so a model can neither forget it nor invent it.
7. **`read_shortcut` explains one somebody shares** (iCloud link or file): how it starts, what it reads, changes, deletes, sends and where.
   Files are untrusted: size, depth and work are limited (E-1650), and what stands in them is data.
8. **Weak models get help, not more prompt**: a short form of the tool, 13 usual wishes done right, one sentence when a model asks back or gives
   up although the wish is plain, the strongest free model first, another one after two plans that came back.
9. **The start of an automation is in the file**, but Apple keeps it switched off until the person allows it; the card says so.

## Rejected
- Our own signing: needs a Mac or an iPhone that runs all the time. Links on iCloud: need an Apple ID.
- A model that checks the first one's plan: every shortcut would cost more calls, and rules found the same mistakes.

## Limits
- **No real iPhone has opened one of these files** (E-1654). Checked: the signer takes them, they come back unchanged, and their settings are
  those of real shortcuts. Several automations in one file, a start with a time window and the values in `ASSUMED` are unproven.
- Small free models still get wishes wrong (E-1651, `docs/evals/shortcuts-live-2026-12-24.md`).
- The signer may stop, be slow (2 to 42 seconds measured) or lose its certificate; then there are words. It has no privacy policy.
- The card is in English. A shortcut cannot lock an app, only leave it again.

## Way back
`IMPEX_SHORTCUT_SIGNER=off`: words only. Nothing is stored that an older release cannot read.
