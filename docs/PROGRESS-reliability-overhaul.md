# Reliability overhaul: progress (for the next agent)

Brief: "IMPEX — Intelligence, Reliability and Autonomous Execution Overhaul" (project thread, 2026-12-02).
Branch `feat/execution-engine`, worktree `Desktop/impex-core-engine` (own node_modules, not a junction), off main
61d3067. Not pushed, not deployed. Decision record: `docs/decisions/0094-execution-evidence.md`.
Report: `docs/audit/2026-12-02-reliability-overhaul-report.md`.

## How to measure

- `npm run eval:reliability` — 30 end-to-end scenarios (A software engineering, B business, C failures, D restarts,
  E prompt injection and credentials, F $0 budget, G multi-user isolation, H memory correction, I false completion).
  Real application, scripted models, mock integrations, no network. `-- <name or area>` filters; `-- --json f` saves.
  Baseline on main: `docs/evals/reliability-baseline-main-61d3067.json` (14 of 28). The file only uses interfaces
  that existed before it, so copying it into an older checkout measures that checkout.
- `npm test`, `npm run typecheck`, `npm run eval:sales`, `npm run eval:engineering`.

## Done (verified by the commands above)

1. Evaluation harness (predecessor session, commit c423f60) plus two isolation scenarios (G).
2. Tool outcomes, retries, timeouts, circuit breaker in the registry (`src/tools/outcome.ts`, `registry.ts`).
3. Evidence-based completion and the code check for every task (`src/brain/evidence.ts`, `agent.ts`).
4. No replay of unknown outcomes; MCP actions are `noReplay`; in-flight actions in the open-task journal.
5. Memory: credentials refused in the store; superseded facts hidden from prompts and search.
6. Budget: the failure message names held-back paid models; SMS and ElevenLabs off at $0 unless
   `IMPEX_PAID_SERVICES` names them.

Final numbers (2026-12-02): reliability eval 30/30, false completions 0 of 10
(`docs/evals/reliability-after-feat-execution-engine.json`); unit tests 124 files, 1135 pass, 0 fail, 2 skipped (after the independent review fixes);
typecheck clean; `eval:sales` and `eval:engineering` pass. The regressions met on the way were fixed at the root: the
ambiguous-error pattern now covers "connection ended after sending", and the per-call timeout timer is `unref`'d so a
never-settling tool does not keep the process alive.

## Not done (next steps, in order of value)

1. Reconciliation for unknown outcomes: a tool-level `verify(input)` (for example Gmail: search Sent for the
   message id) the runtime calls before reporting "unknown", so many unknowns become confirmed or failed.
2. Model-graded checks for research answers only where deterministic evidence is impossible; keep them optional.
3. Multi-user: core IMPEX is one owner per data folder. The public product (`src/public`) is the multi-user path;
   see the report for what an owner-per-process hosting model needs (per-tenant data dir, process isolation,
   quotas). Do not bolt tenancy onto the core stores.
4. Breaker state is per process; persisting it is not worth it until there are several workers.
5. The memory superseding rule is deliberately narrow: single-valued things (`SINGLE_VALUED` in
   `src/memory/store.ts`) with is/was, plus living or working in a place. Widen it only with new failing cases in
   `test/unit/execution-evidence.test.ts`.

Independent review (2026-12-02): 5 important and 6 minor findings, all fixed with one test each ("review N" tests
in `test/unit/execution-evidence.test.ts`). See ADR-0094, "Corrections after an independent review".

## Coordination

- Universal workspace thread (worktree `impex-core/.claude/worktrees/universal-workspace`, ADR-0093) adds
  `Tool.contained` to `src/tools/registry.ts`; this branch changes `Tool` (timeoutMs) and `execute`. Different
  lines; merge either order.
- Business OS (feat/business-os) owns `src/business-os`; nothing here touches it. Its tools get the outcome
  classes, the breaker and the evidence note for free through the registry and the agent loop.
- Lesson recorded again: never patch TypeScript with backslashes through a shell heredoc or python string; use
  the Edit tool (two patch scripts broke on `\n` and `\s` in this session before any harm landed).
