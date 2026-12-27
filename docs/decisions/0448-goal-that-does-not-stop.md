# ADR-0448: "/goal": it does not stop before the whole of it is done well

Status: accepted (2026-12-27, the owner's word: "add /goal to IMPEX where it dosent stop until the full goal is completed at high standard").

Goals existed (ADR-0104, 0182, 0363, 0392), and ten different things ended one early: sessions, hours, faults in a row, refused reports, a check that found as much as the
one before, a check that could not be made, one "blocked". A short request got no final check at all, and no check looked at the quality.

1. **One mark, no second system.** `/goal <what>` in the window, the terminal and the chats makes an ordinary goal with `full: true` (`src/goals/full.ts`), with his words as they are, and
   **without a model**. `/goal` shows it, `/goal stop` holds it, `/goal resume` goes on, `/goal cancel` ends it. Words that point back ("/goal finish that") go to a model that sees the
   conversation; the goal it starts has the mark too, and so has "don't stop until it's done".
2. **What no longer ends it:** sessions, hours, a lasting fault or a long outage (he is told once, it tries on about hourly), three deaths with IMPEX (eight, with growing waits).
   Past the money one goal may cost it goes on with free models only.
3. **Its final check always runs**, on every piece of the request and on four points of quality: right facts, sums and dates (none in the past, E-2008), whole, good work of its kind, a true
   closing message. What fails is mended and checked again. No free model for the check is waited out; a check that cannot be made never counts as passed.
4. **Giving up takes two sessions in a row.** After the first "blocked" or "impossible" the next session looks for another way. Then he reads what it needs, or that it cannot be done and why.
5. **An honest end instead of an endless circle:** twelve sessions in a row that change nothing, twelve checks in a row that find no less, or twelve checks that could not be made. It then says what
   is still in doubt and hands over what there is. Waits grow to an hour, so the free models are not used up by it.
6. **The public number** has the same command (`src/public/full-goal.ts`, run by `WorkDesk`): a plan of up to five parts, the parts, the whole result, a check by a fresh turn, a second look at
   its faults, a better version, a new check. One goal for each person at a time, 24 turns a day inside the person's own allowance, one turn at a time for the whole line; it goes on
   the next day by itself. It ends honestly, with its best version, after five checks in a row that beat no earlier one, or twenty in all.

Unchanged: the confirm rules, the emergency stop, $0, only `decideCompletion` says a session is done, outside text stays marked.

## Limits
"High standard" is judged by free models. They pass weak work and doubt good work; the second look and the counts above bound the second, nothing bounds the first.
On the public number a goal makes a text (and a Word, PDF or Excel file from it), no pictures or programs. A goal on the PC rests while the PC is off.
