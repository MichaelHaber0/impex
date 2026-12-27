# ADR-0444: Dive says the main point and works on long jobs without stopping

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
