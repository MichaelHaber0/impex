# ADR-0252: Counts-only strategy ledger drives a bounded routing nudge and honest estimates

2026-12-13. Status proposed. Directive sections 19 and 20K/20O, acceptance test 12.

## Decisions
1. `src/strategy/ledger.ts` appends one row per finished task to `data/strategy.jsonl` (cap 2000 rows): category, model, outcome,
   calls, tokens, minutes, cost, team or not. Counts only, never task text.
2. The router gets `taskScore(model, category)` (-3..3, needs 8 tasks of that category on that model). It reorders free models
   only, and only among the places free models already hold (a paid model never gives way to a free one, a poor record never pulls a paid one up); stopped and restart-cut tasks do not count; privacy routing, the $0 rule and the per-task paid cap are applied first and are not affected.
   Amended 2026-12-23 (E-775): only the last 30 days count (`SCORE_DAYS`). Free models change behind their names, and a model put
   last for its record got no new tasks that could clear it; after a month without tasks it is unknown again and gets its next
   chance. No random tries: a bad guess would cost him a failed task.
3. `estimate` gives median and p80 calls, tokens, minutes and cost for a category once there are 3 finished tasks, and says "no
   history yet" otherwise. `capabilities about "how long ..."` surfaces it with the strategy report.

## Not claimed
Completion rate is the only quality signal (not correctness). Categories are keyword based.
