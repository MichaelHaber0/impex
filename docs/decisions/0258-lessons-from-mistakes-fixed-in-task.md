# ADR-0258: Learn from a mistake that was fixed in the same task, from the step records only

2026-12-13. Status accepted (mocked tests only; not deployed). Directive section 20E.

## Context
The post-mortem (ADR-0021) asks a model to write one lesson after a task that went badly. A model's account of what went
wrong is not evidence, and a task that ended well after a failure taught nothing.

## Decision
`src/memory/corrections.ts` `deriveRecoveries(record, isTool)`: a failed call followed, in the same finished task, by a
working call. The lesson has four parts kept apart in `Insight.learned`: what failed (tool), why (fixed category from
`category()`), how it was corrected (another tool, or the same tool with different input), what changes next time.
Wording is fixed templates over tool names that exist: no tool output and no model text reaches a lesson.
Not learned: unfinished tasks; tainted tasks (they wait for the owner as before); unattended and sub-task work; refusals and
blocked addresses (never learn to get around a block); consequential or "may have happened" calls; an identical repeat unless
the failure was a timeout, rate limit or 5xx. At most two lessons per task; the existing store de-duplicates.

A different tool counts as the fix only when what it was given shares a value (a name, a query, an address host) with the
failed call (E-819): "web_search failed, then get_weather worked" teaches nothing, and a failed read never teaches "use run_command".

## Not done
A lesson is advice in the prompt, not a rule: nothing enforces it. Whether it changes behaviour on real models is unmeasured.
