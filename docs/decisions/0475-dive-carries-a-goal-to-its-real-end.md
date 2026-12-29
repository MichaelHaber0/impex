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

## Limits
- The record knows that something was sent, not what. One answer sent in a quiz counts as a send; the model still has to see the page say so twice.
- One picture a second and a second or more of thinking: card, board, puzzle, trivia and turn-based games. Not shooters such as Fortnite.
- Dive does nothing to get around or hide from a game's protection against automatic play, and tells the model not to.
- Tested with a pretend model only.
