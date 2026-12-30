# ADR-0482: Dive checks what each step did, and keeps a list of all questions

Status: accepted (2026-12-30, owner's specification "Complete autonomous screen intelligence, interaction & reliability overhaul"). Builds on ADR-0393,
ADR-0472 and ADR-0475. E-2643..2647.

## Context
Dive believed itself: a click that did nothing, a scroll that moved nothing and a question above the edge of the picture were not noticed. The owner
asked for proof after every step, a list of questions that survives scrolling, no endless repeats, pause and resume, and a sign when a picture is old.

## Decision
1. **Each step is looked at** (`src/dive/checks.ts`). A grey picture of 96 by 54 points before and after a click, scroll, key press or typing, compared on this
   computer; it goes to no model. If nothing changed, the model is told so. After a scroll it waits until the page stands still, at most about two seconds.
   The same step on the same picture with the same outcome is refused after three times. Not in games (their picture never stands still) and not with the eye closed.
2. **The list of questions** (`createSheet` in `src/dive/answers.ts`). The helpers name each field by the id the computer itself gives it, so a question seen twice counts
   once and an answer out of sight is still known. The list holds ids and yes or no, never a word of a question. It travels with the job, so it outlives a restart of IMPEX.
   Next, Submit and "reached" are held back at most twice while a question on the list is open; the end tells the user how many stayed open.
3. **Typing** is read back where the field says what stands in it. That the keyboard must be in a field was checked before (ADR-0393).
4. **Pause** is a button and the word "pause": running steps stop, the job stays. "Go on" takes a new picture first.
5. **The bar says what it does** ("Clicking. 3 of 5 questions found so far have an answer"), without percentages.
6. **An old picture is not taken for now.** One from before the last step that changed the screen is not sent; a new film is asked for, and until it comes the eye is orange.
   A film that never gives a first picture is begun anew after 15 seconds.
7. A live model that says nothing for 60 seconds in the middle of a job is asked to go on (before: 5 minutes; on the owner's PC 70 seconds of silence were seen).

## Changed by the review of PR 431
- Which radio buttons belong together is asked of the computer ("2 of 4": UI Automation's position in set, on the Mac the page's own or the linked buttons). Distances alone never count as "without an answer".
- The refusal of a repeated step holds only inside a job, never for media and volume keys, begins anew with each wish, and compares 384 by 216 points instead of 96 by 54 (a digit that goes up is seen).
- "Pause" without a job goes to the model ("pause it" means their video). A paused job stays paused after a restart.
- A single empty field to write in holds Submit back once; comments, chat boxes and fields without a name never do.

## Changed after the first run with Google's real model (E-2648)
Google refuses to resume a talk with another thinking level (1007). Dive kept the old handle, asked five times and closed itself after 14 seconds; the pretend Google of the tests
had taken any handle. Now a handle is used only with the model and thinking it was given for, one that is refused is dropped at once, and a new talk is told first, in one message, what the
user wants, what they said since and said no to, what is done, the open questions and whether it is paused. Words typed or spoken during the change (15 seconds of sound) follow it.

## Known limits
- The list needs a window that names its fields. A test drawn as one picture, or answers that are plain boxes without a role, are known only by the picture.
- "Nothing changed" is certain, "something changed" is not: a clock or a blinking cursor counts as a change.
- A page drawn anew in place is known again by its choices (names and positions); one loaded anew after scrolling can count a question twice.
- Where neither the browser nor the program says which radio buttons belong together, the distances are a guess and are told as one.
- A login or a "prove you are human" page is left to the user by the instructions to the model, not by code.
- The scenarios (`dive-session.test.ts`) and `scripts/probe-dive-test.ts --dry` (a real browser page) use a pretend model.
