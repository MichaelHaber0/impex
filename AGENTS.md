# AGENTS.md: IMPEX Core for every coding agent

Read by Codex (cloud and CLI), Claude Code and IMPEX itself. Keep it short; it is shared ground, not a manual.
`CLAUDE.md` holds the full status and the code conventions: read it before changing code. Vision: `READ.md`.
Decisions: `docs/decisions/` (one ADR per decision). Where work stands: `docs/agents/HANDOFF.md`.

## Setup and checks (Linux container, no secrets needed)
- Setup and maintenance script: `bash scripts/codex-setup.sh`. It installs Node.js 24 if the image has an older
  Node, runs `npm ci` without the Electron binary, and needs no keys. Node 24 is required (type stripping).
- Before saying anything is done: `npm run check` (typecheck, all unit tests, the four offline evaluations).
  It is offline and free. On Linux the Windows-only tests are skipped by design; every other test must pass.
  GitHub runs the same check on every pull request and push to `main` (`.github/workflows/check.yml`).
- Single pieces: `npm run typecheck`, `npm test`, `node --import ./test/temp-sandbox.ts --test test/unit/<file>.test.ts`,
  `npm run eval:reliability` (add a scenario for every real false completion).
- Never run in a cloud container: `npm run test:live`, `npm run eval -- --live-groq`, `npm start`/`agent`/`app`/
  `serve`/`telegram`/`email`/`business`/`sales:ops`, `npm run sync`, `gmail:auth`, or anything that needs `.env`,
  real keys, the owner's accounts or the network. Unit tests never touch the network (`FakeProvider`, stub `fetch`).

## Permanent rules (the owner's, for every agent)
- $0: never add, enable or call anything that costs money. Free models and services only. No paid fallback.
- Never expose credentials or private data: no keys, tokens, passwords, emails or customer data in code, tests,
  logs, commits, PR text or docs. Never create or edit `.env`, `data/`, `*.key`, `model-keys.json`.
- Reliability first. Fix root causes, not symptoms. Keep working behaviour working. No duplicate systems and no
  rewrites without need: extend what exists.
- Never claim something works without a passing check you ran. Say what was verified and what was assumed.
- Safety defaults stay: `IMPEX_AUTONOMY` defaults to `ask` in code and tests; consequential tools stay
  `consequential`; untrusted text (web, email, MCP, screen) keeps tainting the task (`src/tools/builtin/trust.ts`).
- Runtime dependencies are `@anthropic-ai/sdk`, `groq-sdk`, `zod` only; a new one needs an ADR.
- Reusable systems, not business-specific hard-coding. Keep token use and the always-sent tool list small.
- Be blunt: if a request or an earlier decision is wrong, say so in the PR with the reason.

## Code in one paragraph
TypeScript run directly by Node 24: ESM, `strict`, `erasableSyntaxOnly` (no enums, namespaces or parameter
properties), imports end in `.ts`, type-only imports use `import type`. TDD with `node:test` in `test/unit/`.
Layers: interfaces (`src/cli`, `src/http`, `src/telegram`, ...) -> `src/orchestrator.ts` -> `src/brain/agent.ts`
-> models, tools, memory, MCP. `src/governor.ts` gates every tool call; model calls go through the router only.
New tools: zod schema and an honest `risk`. Details and the rest: `CLAUDE.md` "Conventions".

## Roles
- **Codex: tester and quality assurance.** Write and strengthen tests (unit tests, `evals/reliability.ts` scenarios
  for real false completions), run `npm run check`, review other agents' PRs independently and adversarially, hunt
  regressions, flaky tests and claims a test does not prove. Fix test code freely; fix a product bug only when it is
  small and shown by a failing test first. No architecture changes, new features, deploys or dependency changes
  unless the owner assigns them. Report findings as a PR review or in `docs/agents/HANDOFF.md`, each with the
  file, the failing command or input, and what was expected.
- **Claude Code: architecture, features, security, deploys** (deploys only on the owner's word). It answers Codex's
  findings on the PR: fixes them or says why not.
- Ready-to-paste Codex tasks: `docs/agents/codex-prompts.md`.

## Git and hand-off between agents
- Work on your own branch (`codex/<topic>` or `claude/<topic>`), one task per branch, and open a draft PR.
  Never push to `main`, never force-push someone else's branch, never merge old side branches into `main`.
  Merging and deploying are the owner's call.
- Commit messages and PR text describe the change and the checks run; no secrets, no model names.
- Start: read the newest entries of `docs/agents/HANDOFF.md`, and the ADR or progress file of the area you touch.
- Finish: add one entry at the top of `docs/agents/HANDOFF.md` (format in that file), and update `CLAUDE.md`
  "Status", the ADR, or the progress doc when what IMPEX can do has changed.
- Two agents may work at once: keep PRs small, rebase on `main` before asking for review, and resolve conflicts
  by keeping both sides' intent; ask in the PR when they truly conflict.

## Code Review Rules
Read by Codex's automatic PR review and by any agent reviewing a PR. Flag only what breaks one of these; leave style
and lint to CI.

### Money and secrets
- Anything that can spend money: a paid model, SMS, voice or payment API reachable without the $0 budget check, or a
  paid model used as a fallback. Safe path: free providers only; paid paths held at a $0 budget (ADR-0094).
- A key, token, password, email address, server address or customer data in code, tests, logs, fixtures, docs or PR
  text, or prompt/reply text written to a log. Safe path: names of settings only; logs go through the redacting logger.

### Safety gates
- A tool call that can skip `src/governor.ts`, a tool that sends, deletes, pays or changes outside state without
  `risk: "consequential"` (and `noReplay` where a repeat would do it twice), or a default autonomy other than `ask`.
- Text from the web, email, MCP, a connector or the screen that no longer taints the task, or that reaches the system
  prompt. Safe path: `untrustedOutput` / `untrustedFor` in `src/tools/builtin/trust.ts`.
- Owner-only settings (directives, business constitution, autonomy, Business OS go-live) changeable by anything but
  Michael's own message.

### Honest results
- A task, plan step or goal marked done from the model's words instead of step records, or a failed, refused or
  unknown-outcome action not listed after the answer (ADR-0094, `src/brain/evidence.ts`).
- A test that cannot fail, a test that touches the network, or a claim in the PR that no check shows.

### Deploy and server
- Server-owned files overwritten by a deploy (`.env`, `data/`, `impex.mcp.json`), or a new outbound host not added to
  `deploy/impex-egress.service`.
- Code that assumes one OS: paths compared with `/` only, or Windows-only commands outside the PC tools.

## Not in this repository
Hardware (IMPEX Glasses, Energy, FEEL). Codex itself is not an IMPEX model or execution backend: it needs a paid
plan, which the $0 rule rules out; IMPEX runs on free models (`src/models/free-providers.ts`).
