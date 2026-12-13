# ADR-0243: Self-healing with bounded retries and lessons

2026-12-13. Status proposed. Owner directive section 18.

## Decision
`src/recovery/classify.ts` reads a failure by plain code into a kind (rate limit, network, model unavailable, invalid output,
tool failure, missing dependency, browser crash, database, expired session, partial execution, failed build, infrastructure,
budget, cancelled), whether it is temporary, the cause in words, and what changes next. `src/recovery/store.ts` keeps a streak
per task or goal in `data/recovery.json`, written before the retry is scheduled, so the count survives a kill. A repeating
scheduled task that fails for a passing reason is retried quietly after 5, 15, 60 and 240 minutes **without moving its schedule**
(`Job.retryAt`); after that, or at once for a failure that cannot pass by itself, he is told **once** with the exact error
(redacted twice: the log redactor and the classifier's own patterns), the cause and what has to change; the streak counts as told
only after the message went out (`markReported`), so a kill loses nothing; later failures are silent, and a task still
failing after a week is told again; when it works again he gets "Back to normal" (the streak is cleared after that notice).
A task with a trigger is not retried this way (its event is consumed before the run). A goal that stops records the same kind of lesson (what failed, why, what changes) and says it in the stop
message. Bounded: never more than five tries, never a tight loop. A one-off task keeps its existing retry (E-33).
Not done: automatic repair (installing a dependency, reconnecting an account) stays his decision under his rules; the lesson
is read by him and by `/ops`, it does not rewrite code.
