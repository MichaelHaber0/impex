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

## Changed after the first runs with Google's real model (E-2648, E-2649)
Runs on the owner's PC, 2026-12-30, made-up test of 12 questions (`scripts/probe-dive-test.ts`). With thinking switched on: 0 answered, twice. At the fast pace: 12 answered, 11 right, handed in, 145 s.
- Google refuses to resume a talk with another thinking level (1007), and a new talk with thinking did nothing. The switch is gone; "careful" in the settings stays as it was and was not tried.
- A handle is used only with the model it was given for; one that is refused is dropped at once. A new talk is told first what the user wants, what they said since and said no to, what is
  done, the open questions and whether it is paused, but only for unfinished work. Words typed or spoken meanwhile (15 seconds of sound) follow it.
- A model that gives no sign for 20 seconds after it was told to go on gets such a new talk (not while paused, and after a longer wait each time). A job whose first step never came is a goal all the same after 20 seconds.
- IMPEX's own look at the fields renumbered the list: "Submit test", number 1, clicked an answer and was reported as done. Only what the model is shown changes numbers now,
  and a name that belongs to another control is refused.
- A press on Submit after which nothing on the screen is different handed nothing in, and is no longer recorded as sent.
- A second short answer in a field with one line replaces the first. A control number 0 means none.
- The 60 seconds of silence were IMPEX's own brake (50,000 tokens a minute; Google counted 540,000 in that run). The brake stays: Google's page gives 65,000 a minute for free, so the number
  can also mean that the key belongs to a project with billing. That is the owner's to look up.

## Known limits
- The list needs a window that names its fields. A test drawn as one picture, or answers that are plain boxes without a role, are known only by the picture.
- "Nothing changed" is certain, "something changed" is not: a clock or a blinking cursor counts as a change.
- A page drawn anew in place is known again by its choices (names and positions); one loaded anew after scrolling can count a question twice.
- Where neither the browser nor the program says which radio buttons belong together, the distances are a guess and are told as one.
- A login or a "prove you are human" page is left to the user by the instructions to the model, not by code.
- The scenarios (`dive-session.test.ts`) and `scripts/probe-dive-test.ts --dry` (a real browser page) use a pretend model.
