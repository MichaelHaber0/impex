# ADR-0540: Dive keeps jobs itself: saved ones, ones for later, and "tell me when"

Date: 2027-01-01. Status: accepted and built; tried with a pretend model only (see Limits).
Extends ADR-0393 (Dive), ADR-0442 (goals). The owner's ask of 2027-01-01: "find and add more features to skydive".

## Context
Dive already has every setting that ChatGPT's Skydive documents. What was missing is between two talks: the same wish had to be said
in full each time, nothing could be set for later, and "tell me when the download is done" ended when the model stopped looking.
A model on the free allowance cannot wait by itself: each look costs pictures, and it forgets the time.

## Decision
1. **IMPEX does it, not the model** (`src/dive/jobs.ts`). The user's own sentence is read by fixed rules: "save this job as X", the
   whole name of a saved job, "in 20 minutes, X", "at 5 pm X", "tell me when X is done". What is not surely one of these goes to the
   model as before.
2. **A saved job is the user's words** and nothing else: run again, they are typed anew and pass every check of `policy.ts`. A saved job never
   runs another one. At most 30, in `data/dive.json`, without anything that looks like a password.
3. **A job for later** (at most 36 hours ahead) waits without a model and without the microphone, also when Dive would close after quiet
   minutes. More than 30 minutes late (the PC slept) it is not started by itself but stands in the list as missed.
   Words that take it back ("never mind", "don't send it", "cancel the report job") drop the one they fit, or the only one, at any time and
   with a note. Where that is not sure nothing is dropped, but at its time IMPEX asks instead of starting (`callsOff`).
4. **"Tell me when"**: one thing at a time. The model is asked to look every 15 seconds at first, then more and more rarely, down to every
   five minutes; it answers with the tool `watch`. When it happened: a sound and a notification. After 12 hours it gives up and says so.
5. **The Jobs button** in the bar lists all of it: run, start now, drop, delete, save the last wish under a name.
6. The PC does not go to sleep by itself while something is set.

## Limits
- Dive must stay open and the PC on and unlocked. A restart of IMPEX keeps what is set, because the window holds it; a restart of the
  window (or the PC) loses jobs for later and the watch, never the saved jobs.
- Paying still waits for the user's click, also in a job that starts by itself.
- Every test uses a pretend model. Google's real model has not been tried with `watch`.
- English sentences only; other ways to say it go to the model, which cannot set a time.
