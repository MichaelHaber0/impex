# ADR-0475: Dive carries a goal to its real end

Date: 2026-12-28. Status: accepted (owner's order of the same day). Extends ADR-0442 and ADR-0444.

## Context
"Play Krillion" shall play all of it, "do this assignment" shall finish it and turn it in. Three things ended such a job early: schoolwork was
no goal until three steps were done, and then ended at the first "reached"; the model was never told what the end of a game or an assignment
is; and nothing checked whether the work was handed in. While it waited for a match, its pauses grew to a minute.

## Decision
- `endOf` (`src/dive/goal.ts`) reads from the user's own words what kind of goal it is. A game ends where the game shows its end, not after a
  round, a menu or a queue. Schoolwork ends when all parts are answered, read through, saved and handed in, unless they keep that for themselves.
- "Turn it in" counts as done only when IMPEX's own record holds a step that sent something. The model's word alone is not enough; after
  four such claims Dive stops and says that it has no record of it. If the page already says it is handed in, it presses nothing there.
- Something that moves on the screen while Dive waits brings the next look within 15 seconds. A still screen costs no more than before.
- After a restart a quiz or a game may send its next answer, except in a mail or chat program. For every other job, also a message about
  homework, what was sent once stays sent. With questions off, a Submit in a quiz or game is not counted down for five seconds.
- What they keep for themselves is read by its sense ("without handing it in", "but I submit it", "skip the submission"), in `endOf` and in the
  judge alike, and their last word counts: "ok, turn it in now" takes "don't turn it in yet" back.
- "Let me check it first" now holds the last press back; before, only longer sentences did.

## Changed 2026-12-29: a test stopped after three questions, and clicks landed beside the target
The owner's first real try. His PC's log held no line about it, so the causes come from the code, each shown by a test, not from his run.
- Places: a click used a place from before a scroll in the same act (now refused: "take the place from the new picture", and old control numbers are
  forgotten); a picture was taken in the middle of a smooth scroll (now it waits up to 1.2 s until the screen stands still); the helper looked for the named
  control by letters, so answer "1" fitted "12" and "A" fitted "radio", and the click went up to 44 px to the neighbour (now whole words and the signs of a formula, both helpers).
  The same holds after keys that can move a page and after a click on Next, Submit, Start and the like: the next place needs a new picture.
- Stopping: "yo do this math test" or "answer these questions" was no goal (questions that may stand in a form or survey are all answered, but never sent on those words); a job that became a goal by itself ended at the first "reached" (now only up to 5
  steps, or with a send on the record); a test nothing went out of gets one more round first (scroll to the end, unanswered questions, Submit); after steps it is
  asked to go on after 1.5 s instead of 4 to 60 s; every result of a step repeats the goal and what was said since; the live model's memory is half as large (14,000 tokens cut to 7,000),
  because three answers used up Google's free minute.
- The log now has `dive_act` (kinds of steps, how many were done, tokens a minute) and `dive_goal`, without any word of the screen or of the user.

## Changed 2026-12-30: it scrolled past questions
Seen in his PC's log: three clicks, then nine scrolls in a row, two seconds apart, and no answer. Causes: Google's live model ran in its fast mode, which does
not think; nothing but its own word said whether a question was answered; and IMPEX's text of 12-29 told it to scroll to the end.
- `src/dive/answers.ts`: the helpers now say of each radio button, box and field whether it holds an answer (yes or no, never what). While one in view is open,
  a scroll down, "Next" and "Submit" are refused with the list of open fields, three times; then it may go on (a field can be optional) and the part counts as skipped:
  "reached" sends it back at most twice. A window that names no fields is asked about once. One scroll is at most five notches; End and Page Down are refused.
- Tried and taken out again: thinking (level MEDIUM) for such a job. With Google's real model it answered nothing in five minutes; at the fast pace it took the whole test (ADR-0482).
- It opens no other program during a test unless the user named it, except a calculator.
- `scripts/probe-dive-test.ts`: Google's real model takes a made-up test in a hidden window with Dive's own session.

## Limits
- Not measured: how well Google's real model remembers with the smaller memory. The goal is repeated for that reason.
- The record knows that something was sent, not what. One answer sent in a quiz counts as a send; the model still has to see the page say so twice.
- One picture a second and a second or more of thinking: card, board, puzzle, trivia and turn-based games. Not shooters such as Fortnite.
- Dive does nothing to get around or hide from a game's protection against automatic play, and tells the model not to.
- Tested with a pretend model only, except where the probe above was run: its result is in `docs/engineering/HANDOFF.md`.
