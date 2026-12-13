# ADR-0211: A task's remaining budget is enforced by the router

2026-12-13. Status proposed. Directive section 14 and 26. Builds on ADR-0040-era free-first routing and `isFree`.

## Context
`ModelRequest.taskBudgetUsd` was documented as "the router refuses a model that could cost more than this" but nothing read it,
and `taskComplexity` was an unused field. The only spend gates were the daily and session budgets.

## Decision
In `Router.attempt()` a non-free model whose worst case (input tokens estimated by the same weight the router already uses,
plus `min(maxOutputTokens, req.maxTokens)`) could cost more than the budget left is skipped, recorded as an attempt with
"could cost up to $X, over the $Y left for this task", and the final error says a paid model was not used because of the task
budget. The agent loop passes `maxCostUsd - record.costUsd`. Free models are never affected, so at $0 the rule changes
nothing; it matters when the owner funds a paid model. Removed the dead `taskComplexity` field. Private routing, `freeOnly`
and the capability filters are untouched; nothing moves data to another provider because of cost.

## Consequences
One line in `src/brain/agent.ts` `complete()` (a model-call argument, not planning or completion logic).
