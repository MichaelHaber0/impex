# ADR-0377: whose words a text is travels with it

Date: 2026-12-23. Status: accepted (PR #203). Issues: E-1690, E-1691, E-1692, E-1695, E-1696, E-1698, E-1699. Builds on ADR-0014, 0066, 0086, 0087,
0097, 0181, 0280.

## Context
After a task has read outside text (a web page, mail, a feed, a stranger's file) IMPEX does only what Michael's own words ask for. On `auto`
it asks, on `full` code refuses a few things (`governor-refusals.ts`). His words were "the text the task started with". That was wrong
wherever a text comes back later that he did not write:
- **A watch** (ADR-0066): the changed page, feed or mail stands in the text of the run it starts. A command written there ran without a
  question on `auto` and on `full`. So did what a quiet watch had reported itself the last time. In use since November (E-1698).
- **Work handed on**: a scheduled job, goal, workflow or helper agent that a model set up after reading a page ran as his request (E-1696).
- **The other machine**: a job for the PC or the server arrived as his message, could set or lift a standing rule there, and could use a
  tool that is for him alone (E-1690, E-1691). The mark for private data was lost on the way (E-1692).
- **A reaction**: the quote of an IMPEX message in front of it counted too. A thumbs up on "your rule is saved, undo it with lift rule 3"
  lifted that rule (E-1699).

## Decision
1. **A task that has read outside text hands its work on marked, together with what Michael wrote himself** (`marksFrom(ctx)`:
   `outside: true` and `said`, the newest 8,000 characters). A task that has not hands on nothing extra: there the text is his request.
2. **Marked work starts like a task that has read outside text.** The orchestrator's `outside` option: standing grants do not apply, no
   rule is read from it, its first message is stored as `untrusted`, and a later "continue" in that conversation does not make it his.
   Only `request` counts as his words. The instructions of a later turn never quote it.
3. **Addresses.** It opens without a question what is in his words and what stands in `opens`: the text as it was checked when it was
   handed over, the watched address, the links a feed lists. Never an address from a model's own notes or an earlier report: it could carry
   data out. At full access a link with data in it is refused already when a job, trigger or goal is written.
4. **What a watch quotes makes the run marked** (web page, feed, mail, and a quiet watch whose last run had read outside text). An uptime
   watch quotes nobody and acts as before. The watch's own objective stays his request.
5. **To the other machine the marks travel inside the text**, in the first line of the job (`execution/handover.ts`), his words as one JSON
   string. The script on the server that passes jobs on can be older than IMPEX and drops fields it does not know. If the line is damaged,
   nothing counts as his. `pc_do` sends fields; a PC that does not know them gets nothing except his own clean message.
6. **A goal's audit** goes by neither the title of such a goal nor his order: it checks, it does not do the work again.
7. **His own wording is taken without what a chat puts in front** (`withoutSteer`: the note on a message sent while a task runs, the quote
   before a reaction).
8. **A repair goal of a watched product starts marked** (ADR-0273, E-1695): it quotes the product's pages and logs. In such a run his standing
   permission covers one thing, the edits inside the product's folder, because the repair is nothing else. It never covers a command there:
   the repair could have written that file a moment ago. IMPEX's own checks after the repair run as before, confined to the folder.
9. **What a run is allowed and what it has to do are two texts** (joined with ADR-0363, E-1425). `request`, his whole message, says what is
   allowed; `brief`, the goal's or job's own text, says what the run is held to: its plan and the checks of its answer. "Read this page,
   plan the trip and text my mother" would otherwise have asked the goal for the text too. A goal IMPEX starts itself (`own`, a repair)
   has no `opens`: nobody looked at the addresses its text quotes from a page or a log.

## What still runs without a question
What he asked for: a watch's own command, a job set up after reading a page with a command he gave, an uptime watch on `auto`, a feed's
links. Each has a test in `his-own-words.test.ts`, beside one failing-first test for every fault above.

## Limits
- Jobs and goals saved before this change carry no mark. A quiet watch's first run after the update is unmarked.
- On `auto` a run that a page, feed or mail started now asks before an action beyond his words; where nobody can answer, it is left out.
- A link with a query from a changed page or mail asks, or is refused in an unattended run. Reminders with such a link are refused at `full`.
- A PC that is not updated refuses background jobs and jobs written after outside text. Update both machines together.
- A repair on `auto` asks before it runs a command, and unattended it goes on without one. IMPEX's own checks decide whether it is fixed.
- What a goal's session writes for the next one is E-1701 (pull request 200).
- Checked with simulated models and services only: no real page, mailbox or PC-server link.
