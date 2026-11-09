# ADR-0008: Planner and verifier

**Date:** 2026-11-09 · **Status:** Accepted

## Decision
- Planning is a loop-internal tool, `update_plan` (goal + up to 12 steps, each with an optional "check" and a status). The model uses it for multi-step or acting tasks and skips it for simple questions, so simple questions cost nothing extra. No separate planner model call.
- Verification is deterministic (`src/brain/verifier.ts`): if the model answers while plan steps are still pending or in progress, the loop sends it back once with an automatic verifier message (step numbers only, never model-written text). "OK" after the nudge means the earlier answer stands.
- The verifier never loses an answer: a limit or model failure during verification returns the earlier answer with a notice. Open steps that could not be checked become a `Plan not finished` notice.
- Plans are written to `data/tasks.jsonl` (`plan`, `nudged`) so completion is measurable; the CLI shows plan changes as they happen; the HTTP API returns `reply.plan`.
- `IMPEX_MAX_STEPS` default rises from 8 to 12 to leave room for planning and one verification turn; the per-task cost cap is unchanged.

## Consequences
- A model-graded verifier (an extra call per task) is deferred until the deterministic check proves too weak.
- Spec: `docs/superpowers/specs/2026-11-09-phase5-planner-verifier-design.md`.
