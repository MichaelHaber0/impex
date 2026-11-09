# IMPEX Core — Planner and Verifier (Phase 5) Design

**Date:** 2026-11-09
**Status:** Decided autonomously (Michael: "keep working on IMPEX"); see ADR-0008
**Scope:** READ.md §3 execution cycle (PLAN, VERIFY) and §10 Phase 5 (multi-step execution, result verification, task persistence). CLAUDE.md "Not yet: explicit planner/verifier".

## 1. Goal

For multi-step objectives IMPEX writes an explicit plan, keeps it current while it works, and does not
finish while plan steps are still open. Michael sees the plan as it evolves. A task that stops at a
limit says exactly which steps are left, so "continue" picks them up.

Success criteria:
- Simple questions cost nothing extra (no planner call, no verifier call).
- A model that answers with plan steps still open is sent back once to finish or close them.
- The verifier never discards a good answer: a bookkeeping-only fix, a limit, or a failure while
  verifying all still return the original answer.
- No model-written or third-party text is promoted into the system prompt or into IMPEX's own voice.

## 2. Approaches considered

| | Approach | Cost | Verdict |
|---|---|---|---|
| A | Separate planner call before the loop + model verifier call after it | +2 calls on every task, also trivial ones | Rejected: doubles cost and Groq rate-limit pressure |
| B | **Plan as a tool (`update_plan`) + deterministic completion check** | 0 extra calls unless a plan is left open | **Chosen** |
| C | B + a model-graded check of every final answer | +1 call per tool-using task | Deferred: add only if B proves too weak |

## 3. Design

### 3.1 Plan (`src/brain/plan.ts`)
- `Plan = { goal?: string; steps: PlanStep[] }`, `PlanStep = { title, check?, status, note? }`,
  `status ∈ pending | in_progress | done | skipped | failed`. Terminal: done, skipped, failed.
- Input schema (zod, strict): `goal` ≤ 300 chars (optional; kept from the previous version when
  omitted), 1–12 steps, `title` ≤ 200, `check` ≤ 200 ("how you will confirm it worked"), `note` ≤ 300.
  `done` needs a `note` (the evidence); `skipped`/`failed` need a `note` (the reason).
- The model always sends the whole plan (replace, not patch): simple and idempotent.
- The tool result is the rendered plan, plus "All steps are finished; give your final answer." when
  nothing is open.
- `update_plan` is handled inside the agent loop, not the tool registry: plan state is per task,
  registry tools are global. It touches nothing outside the task, so the governor is not consulted.
  Plan updates are not tool steps (`record.steps`, footer count, lessons): they are bookkeeping.

### 3.2 Verifier (`src/brain/verifier.ts`)
- `checkCompletion(plan)` → `{ ok: true }` or `{ ok: false, open: number[] }` (1-based step numbers).
- `nudgeText(open, plan)` builds the verifier message from step numbers and statuses only — never
  step titles — and labels it "[IMPEX verifier - automatic check, not a message from Michael]".
- `isAck(text)`: the reply is just "OK".

### 3.3 Agent loop (`src/brain/agent.ts`)
- `update_plan` spec is appended to the tool specs on every call.
- Final answer with open steps, normal stop, non-empty, at most one nudge per task, and a model call
  left under every limit → keep the answer as the **draft**, append the nudge as a user turn marked
  `internal: true`, loop. Groq's history trimming never starts at an internal turn (it would lose
  the objective), so it keeps from Michael's message instead.
- After the nudge: a reply of "OK" (or an empty one) returns the draft; anything else returns the new
  reply. An empty reply drops the trailing nudge from history so turns stay valid.
- Open steps at the end that could not be nudged → notice: `Plan not finished: step 3 (pending), …`.
- Limit hit: the message lists the open steps by title (shown to Michael, not fed back to the model)
  and says "continue" resumes; with a draft, the draft is returned with that note instead.
- Model failure after the nudge (not cancellation): return the draft, status `done`, notice
  "Verification step failed: …"; history keeps everything that ran (paired), minus a trailing nudge.
- `TaskRecord.plan` (final plan) and `TaskRecord.nudged` are written to `data/tasks.jsonl`, so plan
  completion is measurable.
- `onPlan(plan)` callback fires after each successful update.

### 3.4 Interfaces
- Orchestrator: `HandleOptions.onPlan`, `Reply.plan`. The HTTP API returns `reply.plan` for free.
- CLI: first plan prints in full; later updates print only new or changed steps:
  `  plan: [x] 1. Search for X - <note>`.
- System prompt: describe `update_plan` (use it for several steps or any action; skip it for simple
  questions; mark done only with evidence from a tool result) and ask for read-back checks after
  actions when a tool can show the result.

### 3.5 Config
- `IMPEX_MAX_STEPS` default 8 → 12: planning and one verification turn need room. The per-task cost
  cap ($0.50) remains the real spending guard.

## 4. Testing (offline, FakeProvider)
- plan: schema accepts/rejects (evidence required, 12-step cap, strict), goal carry-over, rendering.
- verifier: open steps, nudge text has no titles, `isAck`.
- agent: plan update not a step and fires `onPlan`; invalid plan → error result, plan unchanged;
  open plan → one nudge then final; "OK" returns draft; new answer replaces draft; no second nudge;
  no nudge when no call is left (notice instead); limit message lists open steps; failure after nudge
  returns draft; record has plan + nudged; empty reply after nudge drops nudge from history.
- orchestrator/CLI: `Reply.plan`, plan formatting.

## 5. Out of scope
Model-graded verification (approach C), plan-aware lessons, plan display on Telegram, resuming
plans across sessions beyond what session history already gives.
