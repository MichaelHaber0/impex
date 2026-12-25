# ADR-0206: What a request for a finished artifact needs, and what the record shows was made

Date: 2026-12-13. Status: built on `claude/project-thread-pxgj44` (draft PR), mocked tests and `eval:planning` only, not deployed.
Owner's directive (2026-12-13, sections 7, 10, 11, 22): understand implicit requirements, know what "complete" means for the thing
asked for, and verify the deliverable from evidence, never from the model's own claim.

## Problem
"Make me a spreadsheet / a website / a Word report / an app" is a request for an artifact. ADR-0094 held claims of actions, and the code
gate holds changed source, but a reply that described a spreadsheet, or a file with `Lorem ipsum`, or a total row that did not add up, or
a page that does not fit a phone, ended `done`.

## Decision (`src/brain/deliverables.ts`, deterministic, no model call)
1. **Kind from the request's words** (`requestedDeliverables`): spreadsheet, presentation, website, app, document. A question ("how do I
   make a spreadsheet"), "make sure", "make the site faster", "a tweet about the app", "a task to review the deck", an action on something that exists, or a chat gets none, so simple requests cost nothing.
   A "report" or "proposal" is a text answer unless a format is named (Word, PDF, docx); the other kinds always need a file or code.
2. **Acceptance criteria, said once** (`acceptanceNote`): one internal tracker line (about 70 tokens) with what finished means for that
   kind, at the start of a fresh task. Not for continuations or unattended runs (a goal session has its own gate, ADR-0183).
3. **What the record shows** (`deliverableStatus`): a file counts when a file-making tool succeeded for an extension that fits (a failed
   make, or a file of another type, does not); a tool that opens its own output (`workspace_make`, `write_document`, `create_artifact`,
   `workspace_deliver`) makes it "opened"; code counts only with the existing code gate satisfied.
4. **Inspection of what was written, independent of the model's account**: placeholder text (`Lorem ipsum`, a bracketed `[Insert ...]` field, "placeholder text"; not TODO or TBD, which are content in code and tables; not in a request for a "template"); nothing the model or a page wrote is repeated in the nudge or the note (columns are named by number, a placeholder by kind);
   a spreadsheet's total row against the sum of the rows above it (numbers and `$1,200.50` text); a page's own source (title, viewport,
   alt text, labelled fields, `href="#"`, empty body, only when written whole and not edited since); a deck of fewer than three
   slides or content slides with nothing on them.
5. **Problems** (not made, placeholder, wrong total) send the model back at most twice and, if still present, end the task
   `incomplete` (`deliverable_incomplete` in `decideCompletion`). **Fixes** (page and deck defects) are sent back with them but never
   block done. What cannot be checked is said as **not verified** in a line under the answer: a page never opened in a browser,
   totals never recomputed with a calculator, a program never launched. A setup with no file-making tool says the file was not made.

A short answer that asks Michael a question is not nudged and does not end the task incomplete. Independent review (fresh Claude
subagent, 2026-12-13) found 2 ways the closure rule could close an unfinished send and 15 false-positive phrasings; all fixed with tests.

## Amendment 2026-12-23 (E-492, E-1494)
The words are read more widely, still without a model call: the program a thing opens in ("something I can open in Excel"), what it is printed
for, a message without a verb ("slides for Monday"), "turn these into a spreadsheet". What only describes the thing ("an Excel formula", "a job
application", "a game plan") or is done in another app is no request for a file; before, the right answer to it was sent back twice and called
unfinished. A wrong reading costs more than a missed one, so the test allows 1 % wrong and 20 % missed on `evals/requests-heldout.txt`.

## Amendment 2026-12-24 (E-492, E-1495): held to it, or only perhaps
Of 201 ordinary messages 21 were still taken for an order ("My friend wants an app, how much does that cost"): a right answer went back twice and
ended as unfinished. A list of phrases always has a hole, so there are two levels now. Words that order a thing hold the answer to it, as before.
Words that may only be about one, and a bare heading with what goes in it ("expense tracker. rent, food, gas, total"), are `maybe`: the model is
told both ways in one line, and when it makes nothing, nothing is sent back, noted or called unfinished. What it makes is checked like any other.

The other side of it: an answer that hands over a file, a page or an app nobody made ("Your spreadsheet is ready: budget.xlsx", a `sandbox:` link)
goes back once and never counts as done, whatever he asked for (`src/brain/file-claims.ts`). The record decides: no artifact, no changing step but
notes and reminders, and the name stands nowhere in his words, the conversation or a tool result. The rest of the answer stays.

Measured: the 201 messages, 21 held before, 0 now (9 `maybe`). 80 requests and 140 other messages by another author, read once before any rule was
changed for them: 43 seen (28 before), none wrong. The committed list: 363 of 434 seen (249 before), 0 of 587 wrong. 177 real answers of small
free models: none taken for a made-up file; 80 written to hand one over: 77 found. A miss costs the note only.

## Not done, on purpose
- No tool opens a generated page in a real browser (the workspace browser reaches https addresses only; `localPorts` in the egress
  policy has no caller). The note says so (E-490). Adding a preview tool is the tools thread's registry, not this change.
- `eval:planning` scenarios are scripted models over the real loop; nothing here ran against a live model.
- The older business-document playbook (ADR-0101) still asks for a `.docx` on words like "invoices"; it was left alone here (E-491, fixed 2026-12-23: words that ask for a spreadsheet or slides no longer need a Word file).
