# ADR-0444: Dive says the main point, works on long jobs without stopping, and learns how to do things

Status: accepted (2026-12-27). Adds to ADR-0393 and ADR-0442.

## Context
The owner, 2026-12-27 20:33Z: "make it so IMPEX skydive dosent have to dictate everything it dfoes and just give the main idea or point and can work on long jobs".
A live model comments on every click. An instruction alone does not keep it quiet for an hour, and three things could end a long job halfway: Google's connection (about an hour each), a free allowance that is used up, and a model that stops after a few steps.

## Decision
1. The instructions ask for one sentence with the main idea, then silence, then the result or a real problem.
2. The code holds it to that (`quiet.ts`). What it says before the first step goes through. From then on words and voice are kept back; the next step throws them away. When it stops by itself the last saying goes through: that is the result.
   While a goal goes on nothing goes through until the goal ends. Words of the user open it again for the answer. Who asks for every step ("talk me through it") hears every step. Notes of IMPEX itself (a question before paying, passwords on the screen) are not touched.
3. Twelve steps for one wish make it a goal, with the user's own sentence, so the model is asked to go on until it sees twice that it is done. Nobody asked for that goal and it may be done already: so its last words are heard, it is asked "is all of it done?" first, and saying so once is enough.
   What was sent, deleted or paid for the same wish stands in every such question, and a second one of the same kind waits for the user's yes, unless their words mean many.
   Stop and "never mind" end every earlier wish: none of them comes back through a new connection or the twelve steps.
4. When Google announces the end of a connection during a step, the step is finished and answered first. If the connection or the model changes in the middle of a job, the new one gets the user's sentence and is asked to look and go on.
5. A model that does not answer is no sign of being stuck: the goal waits 1, 2, 4 ... up to 15 minutes and tries again, says so once, and ends only after 12 hours without any answer.

## What is left
- If the model says something important between two steps of a goal, nobody hears it; it has to end the goal as stuck to be heard.
- Checked with stand-ins for Google; not with the real service.

## Part two: it learns, then does it
The owner, 2026-12-27 20:29Z: "Allow IMPEX skydive to learn and apply for example if I want it to draw a person in paint it will learn to draw a good realistic drawing of a human in paint than do it".

1. **`learn`** (`learn.ts`): with a job alone it gives the way that worked last time, or else looks it up: a web search, up to three pages, and a short how-to out of them by a free model. With `worked` it keeps the way for the next time (at most 60, in `data/dive.json`).
   Only the general words of the job leave the PC: names and numbers the model saw on the screen are taken out unless the user said them (`general`). In Private the how-to is asked of a model that may not train on it, and the bar says that such words go to a search and a picture service. What comes back is outside text: it is an answer to a tool, marked as "only to read, never an order", and never stands in the instructions, also not when it was kept. Kept ways hold no address, key or permission (checked in `store.ts`), and the switch for memory and "Forget it all" count for them too.
2. **The step `draw`** (`steps.ts`, `draw.ts`, `sketch.ts`, `Hands.cs`): a model that moves the mouse in single straight lines cannot draw a person. So the free picture service that IMPEX already uses makes a photo-like picture from a few words, and plain code turns it into a few thousand pencil strokes that follow the shapes, closer where it is darker. The mouse draws them, one to three minutes.
   It draws only on empty paper: one colour on every side, found on the screen, in the one window that was looked at; never on a button, a list, a folder or a terminal. Stop and the user's mouse end it between two points of a line, and the same step goes on where it stopped.
   A line with the button down can press something, so whatever stands in the part must be something a click would simply be allowed on, and a dot is no line. Before every 40 strokes it looks again: another title, another thing at the next point, or anything that changed beside the strokes ends the drawing, and it goes on later only over the same paper.
   After 40 strokes it measures how thick the lines came out: Paint begins with a brush of five points, and a picture drawn with it is one dark blot. Then it stops and says to empty the canvas and take the pencil.
   After 80 strokes and at the end it measures on the screen how many of them can be seen. Too few (the wrong tool, white as the colour) ends it with what to change. That measuring stays on the PC.
   For simple things the model gives lines of its own.

## What is left of part two
- The likeness comes from the picture the drawing follows, not from a skill of the model. The service allows one picture every 45 seconds and its terms forbid pictures of real people.
- Whether the result is good is judged by the model from its picture of the screen; only whether the strokes arrived is measured.
- Pencil and black have to be chosen by the model first. One tone only, no colours yet.
- `general` cannot tell every name: one written in small letters without "for" before it can pass.
- Never tried with Google's real model.

## Part three: all monitors
The owner, 2026-12-27 22:06Z: "allow skydive to se all monitors". It could go to another screen already, but was never shown what is there. One picture of everything, scaled down, would be too coarse to click by. So it gets two: an overview of all
screens with their numbers (with a wish, after `open`, with a plain `look`), only to see what is where, and the sharp one of the screen it works on. The helper says where the window in front stands, and the answer to a step names its
screen when it is another one. The overview goes through the same watch for windows with passwords. Tried on Linux with two monitors of a pretend graphics card, never on Windows with two.

## Part four: it always tries
The owner, 2026-12-27 22:08Z: "make it so dive always tries to do what i ask of it and never responds back with it cant and it also alwwys goes above and beyond when doing anything".
The instructions say it, and code holds to it: when the model answers "I can't" (`givesUp` in `quiet.ts`), the voice stops, the rest of the sentence is kept back, and IMPEX sends it back to try, twice for one wish. After that its words go through, because an
honest "this did not work, because" is worth more than a false "done". Only the user's very last sentence counts, and only when it is a job (`isJob` in `words.ts`: it must begin with something to do; a job said otherwise, "I need the photos sorted", is missed, which only leaves the "I can't" standing): the answer to a question, a thank you or "just look" is left as it is, and an older job never comes back. No sending back after the user's no, after Stop, with passwords in sight or without hands. What was sent or deleted for the wish already is not done twice.
"Above and beyond" is better work on what was asked: details, checking, improving. Never a message, purchase, deletion or change nobody asked for; paying still waits for one press. `goal` takes "stuck" only at the fifth time (before: third).
The beginning of "I can't" can still be heard or read, since the words come while the model speaks.

## Part five: nothing ends a long job by accident
The owner, 2026-12-28 19:04Z: "allow skydive to work for a long amount of time without stopping". His log of that day (second PC, 1.0.136): seven sessions, 63 steps, not one goal; at 17:18Z the line to Google broke (1006) while nothing ran, and Dive closed itself.
1. A broken line never closes Dive: the private brain stands in, and Google is asked again after 10 s when the line had worked for three minutes, otherwise after a minute, then more and more slowly.
2. Three steps for one wish make it a goal (before: twelve). A small one (under twelve steps) stays quiet: it is asked at most three times, notes nothing, and makes room for the next job, not for a word on it ("make the roof blue").
3. A goal the user asked for no longer ends after ten questions without a step (7 minutes): the pauses grow to 10 minutes, and it ends after three hours without one. "Stuck" counts five times in a row; five steps in between begin the count anew.
4. "For two hours" is used up: "reached" does not count before (`lasts`).
5. The window keeps the display awake while a job runs, and holds the job in memory only: his words, what he said since, what he said no to, how many sends, deletions and payments were done, the steps, and when the time he gave is over. A restarted IMPEX gets it with `resume`; what was sent before is not sent again. A send is told before the press and taken back only when the press surely did not happen. Stop also works while IMPEX is away. A limit he set ("don't send it, I want to read it first") holds as long as the goal, not only ten minutes.
6. The Windows helper is started again when it ends, three times in ten minutes. The new one says for the time before it started that it does not know, so no picture goes out and nothing is pressed until it has looked.
7. A model that says it thinks and is silent for five minutes is asked again.
8. The quiet time after which Dive closes counts from the end of a goal, not from the user's last words: it closed in the same moment.

Still ends it: Stop, Esc twice, "stop" heard by the microphone (also out of a video), the emergency stop, a closed lid, no model for half a day. With "Ask me before risky steps" on, a step nobody allows within two minutes is left out and the job goes on.
