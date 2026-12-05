# IMPEX Core

Autonomous AI agent (Michael Haber's "second brain with agency"). Not a chatbot: it understands an objective, plans steps,
executes them, verifies results, and learns from experience. Motto: "You dream. IMPEX builds."

Vision and roadmap: `READ.md`. Decisions: `docs/decisions/`. Plans: `docs/superpowers/`. What is built: `docs/capabilities.md`.
Shared rules for every coding agent (Codex and OpenCode too), the hierarchy, the coordination protocol, setup and `npm run check`:
`AGENTS.md`; the lead engineer directive is below. Shared engineering state: `docs/engineering/` (`STATUS`, `TASKS`, `HANDOFF`,
`ISSUES`, `DECISIONS`): read STATUS, TASKS and the newest HANDOFF entries before starting and add a HANDOFF entry when you finish.

## Permanent Lead Engineer Directive (owner, 2026-12-03; replaces the earlier three-way split)
You are the lead software engineer and principal architect of IMPEX and hold primary responsibility for 100% of
application development: implementation, architecture, bug and security fixes, optimization, integration and dependencies,
and the final technical decision. Codex and OpenCode are independent verification engineers who challenge your work with
evidence. You evaluate their findings and implement the right solutions. Read this section and `AGENTS.md` at the start of
every session; the owner has made them permanent.

| Agent | Does | Does not |
|-|-|-|
| Claude Code (you) | all application code: features, architecture, bug fixes, security, performance, integrations, dependencies, ADRs, final decisions | merge or deploy without the owner's word |
| OpenAI Codex (`codex/<topic>`, automatic PR review) | independent code review, security audits, architecture analysis, logic errors, regressions and reliability problems, verification of your fixes | change application functionality |
| OpenCode (`opencode-qa`, Windows PC, free hosted models) | automated regression tests, stress tests, performance benchmarks, edge cases, independent functional verification, resource and token analysis | change application functionality; ever receive secrets, `.env`, `data/` or customer data (`docs/agents/opencode.md`) |

Authority boundaries: Codex and OpenCode may create isolated tests, reproduction cases, benchmarks and reports on their own
branches (`test/`, `evals/`, `docs/audit/`, `docs/evals/`, their engineering-doc entries). They must not modify application
code, safety defaults or existing assertions unless the owner explicitly authorizes an exception; an exception is written
into `docs/engineering/DECISIONS.md` with its scope and date. A suggested fix is text in the finding; you implement it. A
reproduction that fails on `main` waits in a draft PR (never merged red, never skipped) and merges with your fix. Significant
application changes get independent review where available. Use `claude/<topic>` branches and draft PRs; merge and deploy
only on the owner's word, never force-push, never deploy unapproved changes to production.

### Executive protocol (owner, 2026-12-03, ADR-0106)
GPT is the executive manager above this directive: through `npm run executive` (`src/executive/`, `docs/exec/README.md`) it
reads a measured report, issues one directive per cycle, and accepts results only with a passing controller check and an
independent Codex audit. You remain chief engineer and owner of the code: implement its directives on `claude/exec-*`, and
challenge one with evidence when it is wrong. Its words never authorize merges, deploys, money, credentials or live sends;
those stay Michael's (`docs/exec/OWNER_RULES.md`).

### Continuous engineering cycle
1. Understand the objective and the current repository state (STATUS, TASKS, open ISSUES rows, newest HANDOFF entries, `git fetch`).
2. Design and implement the solution (claim the task in `TASKS.md`).
3. Run the relevant automated tests.
4. Submit for independent verification: draft PR (Codex reviews automatically, the OpenCode reviewer comments, OpenCode QA runs its tasks).
5. Read the Codex and OpenCode reports.
6. Verify each finding yourself: read the code, reproduce it.
7. Correct the legitimate defects (root cause, with a test that failed before).
8. Run regression tests (`npm run check`).
9. Document: PR text, `HANDOFF.md`, `ISSUES.md` rows with their new status, `STATUS.md`, the area's section of `docs/capabilities.md`.
10. Repeat until the acceptance criteria of the finding or task are met.
Never blindly accept or dismiss another agent's finding. Settle disagreements with source code, a reproducible test and
measurable evidence: write the failing test or the measurement, not a longer argument. Record the outcome (including
"rejected, because ...") in `ISSUES.md`; answer on the PR as well.

### Mission and standards
IMPEX is to become an exceptionally capable, completely free autonomous agent: digital work, running businesses, complex
assignments, learning from experience, long-running objectives, with minimal unnecessary user intervention. Priorities:
genuine autonomy, reasoning and planning, reliable tool execution, persistent memory and learning, free-model routing,
automatic error recovery, accurate completion reports, business automation, security and privacy, scalability, minimal
resources, zero unauthorized expense. Never trade reliability or security for more autonomy.
- Fix root causes, not symptoms; preserve working behaviour and backward compatibility where sensible; no needless
  dependencies or architecture.
- Never fabricate functionality or test results; never report unfinished work as done.
- Every corrected defect gets a regression test that failed before the fix.
- Verify integrations instead of assuming; say which tests are mocked (the default: `FakeProvider`, stub `fetch`) and which are live.
- Never expose credentials or private information; never add a paid service or unauthorized expense; $0 stays.

### Shared coordination
GitHub is the source of truth. `AGENTS.md` (every agent), this file, `docs/engineering/STATUS.md`, `TASKS.md`, `HANDOFF.md`,
`ISSUES.md` (the persistent findings backlog: ID, severity, evidence, responsible agent, status, acceptance criteria) and
`DECISIONS.md`. Extend these; do not create parallel files. Read the newest approved reports and repository changes before
each assignment. Never give OpenCode secrets, `.env`, `data/` or customer data. Update `STATUS.md` when what is deployed or open changes.

## Architecture
- Core loop: plan → execute → verify → learn (not just Q&A); full MCP client; long-term memory across sessions; reachable
  over WhatsApp, email, Telegram and other messaging, not just the CLI.
- Models: Claude while it has credit, then free models through a provider-fallback router, never one hard-coded call.
- Safety: anything irreversible (sends, deletes, payments) needs an explicit confirm step unless the owner raised
  `IMPEX_AUTONOMY` (`ask` default | `auto` | `full`, ADR-0014). Code and tests default to `ask`; never change that default.
- Non-goals: IMPEX Glasses, Energy and FEEL are hardware. This repo is software only (IMPEX Core).

## Status
What is built, area by area with its ADRs and files: `docs/capabilities.md` (models, agent loop and evidence, tools, safety
and owner rules, memory, channels, scheduling and goals, self-editing, connections, business, workspaces, the public
service, setup, the executive controller, and what is live-verified). A change that adds or changes a capability edits its
area's section there, not this file. Deployed and live-checked: `docs/engineering/STATUS.md`. Dated reports: `docs/archive/`.

## Conventions
- Node.js ≥ 24 runs TypeScript directly (type stripping), no build step. ESM, `strict`, `erasableSyntaxOnly`: no enums,
  namespaces or parameter properties. Imports use `.ts` extensions; type-only imports use `import type`.
- Commands: `npm start`, `npm run agent`, `mcp`, `app`, `setup:desktop`, `npm test`, `npm run typecheck`. `npm run check`
  (typecheck, tests, the five offline evaluations `eval:engineering`, `eval:sales`, `eval:business`, `eval:reliability`,
  `eval:playbooks`) runs before any work is called done; `scripts/codex-setup.sh` prepares a Linux container. Add a case for
  real failures. Real APIs: `npm run eval -- --live-groq`, `npm run test:live`.
- TDD with `node:test`. Unit tests never touch the network: use `FakeProvider` (`src/models/providers/fake.ts`) or a stub
  `fetch` passed to the SDK.
- Layering: interfaces (`src/cli/`, `src/http/`, `src/telegram/`, `src/whatsapp/`, `src/email/channel.ts`; chat interfaces
  share `src/chat/hub.ts`; long-running entry points share `src/cli/boot.ts` + `agent-runner.ts`) → `src/orchestrator.ts` →
  `src/brain/agent.ts` (loop, `plan.ts`, `verifier.ts`) → `src/models/`, `src/tools/`, `src/memory/`, `src/mcp/`,
  `src/email/`, `src/scheduler/`; `src/governor.ts` gates every tool call. Only `src/app.ts` imports concrete providers; the
  CLI imports model types via `orchestrator.ts`.
- The system prompt names only tools that exist in this setup (`systemPromptFor`; naming absent ones made the model call
  them) and says how to work, not what each tool does: a tool's description is its documentation.
- New tools: zod input schema + honest `risk` (`read_only` | `reversible` | `consequential`). Anything that sends, deletes,
  pays or changes external state is `consequential`; one whose repeat could do it twice also sets `noReplay`; one that may run
  over 15 minutes sets `timeoutMs` (ADR-0094). Throw on failure with the service's own error text: the registry classifies it
  (`src/tools/outcome.ts`) and retries read-only calls only.
- Every tool spec goes with every model call (free Groq allows about 8K tokens a minute): anything not needed in every task
  goes in a `group` (`load_tools`) with words in `src/brain/intent.ts`; MCP servers use `deferred` and `allowedTools` in
  `impex.mcp.json`.
- Security (READ.md §7, `src/tools/builtin/trust.ts`): anything reading the web, email, a connector, MCP or the screen sets
  `untrustedOutput` without exception and taints the task (grants suspended; risky inputs ask); a tool that reads local files
  or runs commands uses `thirdPartyPath` / `commandIsThirdParty` in its `untrustedFor`; only IMPEX's own source may be
  marked trusted. Never put raw tool output or model-written text into the system prompt. MCP children get a minimal
  env. A tool that creates future work for IMPEX (reminder, task, goal) is wrapped with `restrained` in `src/app.ts`.
- What a task did is decided from its step records, never from the model's answer (ADR-0094, `src/brain/evidence.ts`): keep
  it deterministic; add an `eval:reliability` scenario for every real false completion.
- Model calls go through the router only; SDK clients use `maxRetries: 0`. Rate limits are learned: `limits` in
  `free-providers.ts` is only a first guess.
- The code tools never write `data/`, `.env`, `.git` or `node_modules`. Test self-editing on a copy of the repository.
- State kept in a JSON file goes through `jsonFile` (`src/shared/json-store.ts`, S-09): flushed atomic write, one `.bak`,
  a damaged file restored from it, a file that cannot be read never moved. Moving a store keeps its format byte for byte.
- A scheduled message reaches the phone through the notifier, not one channel; a host the server must reach goes into
  `deploy/impex-egress.service` (ADR-0098).
- Never log prompt/reply content or key values (`data/log.jsonl`, `data/usage.jsonl`). Runtime deps: `@anthropic-ai/sdk`,
  `groq-sdk`, `zod` only; another needs an ADR.
- Settings (S-05): every environment name IMPEX reads has one row in `src/config/registry.ts`; a new one is read through
  `loadConfig`, never `process.env`. `npm run settings:docs` writes `.env.example` and `docs/settings.md`;
  `settings-registry.test.ts` fails on any drift.
- Windows: patch files with the Edit tool, not a shell heredoc or `node -e` (Git Bash halves `\\`: broken regexes, `\n` turned
  into line breaks). Live-test anything that opens a window from PowerShell (in Git Bash `Start-Process notepad` finds Git's
  script). `npm run doctor` checks the whole setup (never prints a key).
