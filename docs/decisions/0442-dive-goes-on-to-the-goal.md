# ADR-0442: Dive goes on until the goal is reached

Status: accepted (2026-12-27). Builds on ADR-0393 and ADR-0394. The long goals of IMPEX itself (`src/goals`, `/goal` in the chat) are something else and stay as they are.

## Context
The owner, 2026-12-27: "giove skydive a goal and it does everything to get to it lets say i ask it to play unrecorded it opens it on my dekstop and plays the entrie game without
stopping" (18:30Z) and "removce all limits from skydive" (18:31Z). A live model stops after a few steps and waits for its user.

## Decision
1. `src/dive/goal.ts` keeps one goal for one open talk, in memory. It begins with `/goal`, with words that ask for it ("until you win", "the whole form"), or when the model calls the tool `goal`.
   The goal is always the user's own sentence; words of the model or of a page never become one.
2. When nothing runs for 4 seconds the model gets a new picture and is asked to go on. Without a step done the pause doubles up to a minute; after ten such rounds it ends and says so.
3. "Reached" counts when it is said twice with a look and no step in between; "stuck" the third time. That is the model's own judgement: code cannot see whether a game is won. The bar
   says "Done" with the number of steps, not that it was proven.
4. Stop, Esc twice, the emergency stop, closing Dive and words that take it back ("never mind", "forget it", "that's enough now") end it. Whatever else the user says goes along with the next "go on", and the
   model ends the goal (`dropped`) when they want something else: code cannot tell a question about the game from a new wish. A no to a question holds for that button as long as the goal does. The user's own mouse and keys pause it.
5. For games: `hold` (keys down up to 60 s, let go on Stop, when the user takes over, or when another window comes up), `turn` (the mouse from where it is), a click without a place. They pass
   the same rules as keys and clicks. Programs that are only on the desktop open by their name; a `.url` only when it starts a game of Steam or Epic.
6. Limits lifted: 50 steps at once (12), waits of 60 s (10), 100 keys (20). It closes after an hour without words where there are no questions (15 minutes otherwise), never during a goal. Not none: an open
   microphone goes to Google. After a refusal of Google's model Dive goes on privately and asks Google again after 1, 2, 4 … 15 minutes.

## What it cannot do
About one picture a second goes out and an answer takes a second or more, so nothing that needs quick reactions. Free tokens: 65,000 a minute; a long goal runs at the speed they allow. Unrecord was not
released on 2026-12-07 (Steam). No game was played through by anybody here: there is no Google key in the test places.

## Rejected
- `src/goals` for this: it works without a screen, over days and restarts. A goal on the screen ends with the talk.
- Playing by quick local reflexes (reading the screen in code): a program for each game, and cheating in online ones.
