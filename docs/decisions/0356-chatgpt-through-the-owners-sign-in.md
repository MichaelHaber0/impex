# ADR-0356: asking ChatGPT through the owner's own sign-in; not Claude's or Gemini's free chats

Date: 2026-12-22. Status: accepted (draft PR). Owner's request (2026-12-22): let IMPEX use ChatGPT, Claude or Gemini on free plans.

## What the providers allow (read 2026-12-22)
| Service | A program using the free website or app | What is allowed |
|-|-|-|
| ChatGPT | No: the Terms of Use forbid to "automatically or programmatically extract data or Output" | The official Codex program signed in with ChatGPT; scripted use (`codex exec`) is listed from the Plus plan up (learn.chatgpt.com/docs/pricing, non-interactive-mode) |
| Claude | No: the Consumer Terms forbid access "through automated or non-human means" without an API key; third-party products may not use Free, Pro or Max sign-ins (code.claude.com, legal) | The API, which bills. Not at $0 |
| Gemini | No: a Google sign-in used by third-party software is a violation (geminicli.com tos-privacy) | The free API key, which IMPEX already uses, for data that is not private |

## Decision
A tool `second_opinion` on the owner's PC asks ChatGPT through the Codex program he installed and signed in to. From his phone
the server reaches it with `pc_do`.
- Text only: a read-only sandbox, an empty folder, no saved session, none of his Codex settings, and Codex's tools for files,
  commands, connected apps, memories, browsing and pictures off. A read-only sandbox alone could still read his files.
- Refused: private data, unattended work, an API-key sign-in (it bills), more than 10 questions a day, and while his ChatGPT
  allowance is used up. A question that looks like copied data asks him first after outside text was read.
- A job the server sends to the PC now says when it holds private data, and the PC's task holds it too (E-1370). A job from the server's
  scheduled or background work says that too, so "unattended work" is refused there as well (E-1690).
- Never for the public line: one person's plan must not serve others.

## Checked
Live on the PC, 2026-12-22, codex-cli 0.169.1: the tool's own code (outside the installed IMPEX) asked "17 times 23" and got 391 in
11 s; asked for the names of the files around it, ChatGPT answered that it cannot see them. Choosing the tool in a real
conversation, the daily cap and the refusals are mocked (`test/unit/second-opinion.test.ts`).
