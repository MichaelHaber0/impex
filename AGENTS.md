# AGENTS.md: IMPEX Core for every coding agent

Read by Claude Code, Codex (cloud and CLI), OpenCode and IMPEX itself. Shared ground, not a manual: keep it short
(IMPEX's instruction reader cuts this file at 6000 characters). `CLAUDE.md` has the full status and code conventions;
`READ.md` the vision; `docs/decisions/` one ADR per decision. GitHub is the source of truth: you cannot see another
agent's chats, machine, uncommitted work or memory.

## Team (details and queues: `docs/engineering/`)
| Agent | Role | Owns |
|-|-|-|
| Claude Code Cloud | Lead engineer | architecture, features, agent and integration work, ADRs, integrating the others' output |
| Codex Cloud | Reliability engineer | debugging and bug fixes, security audits, error recovery, backend reliability, production stability; reviews PRs |
| OpenCode Desktop (branch `opencode-qa`, Windows PC) | QA and performance | independent audits, tests, stress and performance work, edge cases, proving other agents' claims, reproducing bugs |
The owner (Michael) decides merges, deploys, spending, live accounts and anything touching `.env` or `data/`.

## Setup and checks (no secrets needed)
- `bash scripts/codex-setup.sh` on Linux: Node 24 (required, type stripping), `npm ci` without Electron. On Windows use Node 24.
- Before saying anything is done: `npm run check` (typecheck, unit tests, five offline evaluations). CI (`.github/workflows/check.yml`,
  Linux) runs the same. Windows-only tests skip on Linux and Linux-only ones on Windows; every other test must pass.
- One piece: `npm run typecheck`, `node --import ./test/temp-sandbox.ts --test test/unit/<file>.test.ts`, `npm run eval:reliability`.
- Never run: `npm run test:live`, `npm run eval -- --live-groq`, `npm start`/`agent`/`app`/`serve`/`telegram`/`email`/`business`,
  `npm run sync`, or anything needing `.env`, real keys, the owner's accounts or the network. Unit tests never touch the network.

## Permanent rules
- $0: never add, enable or call anything that costs money. Free models and services only.
- No credentials or private data (keys, tokens, passwords, emails, customer data) in code, tests, logs, commits, PRs, docs or prompts.
  Never create or edit `.env`, `data/`, `*.key`, `model-keys.json`. Free hosted models may log or train on prompts: never give any
  agent run on one (OpenCode) secrets, `.env`, `data/` or customer data.
- Fix root causes; keep working behaviour working; extend what exists, no duplicate systems or needless rewrites.
- Never claim something works without a passing check you ran: say what was verified and what was assumed.
- Safety defaults stay: `IMPEX_AUTONOMY` defaults to `ask`; consequential tools stay `consequential`; untrusted text keeps tainting.
- Runtime dependencies are `@anthropic-ai/sdk`, `groq-sdk`, `zod` only; a new one needs an ADR. Be blunt: say so when a decision is wrong.

## Code in one paragraph
TypeScript run directly by Node 24: ESM, `strict`, `erasableSyntaxOnly` (no enums, namespaces or parameter properties),
imports end in `.ts`, type-only imports use `import type`. TDD with `node:test` in `test/unit/`. Layers: interfaces ->
`src/orchestrator.ts` -> `src/brain/agent.ts` -> models, tools, memory, MCP; `src/governor.ts` gates every tool call; model
calls go through the router only. New tools: zod schema and an honest `risk`. More: `CLAUDE.md` "Conventions".

## Coordination protocol
1. Start: read `docs/engineering/STATUS.md`, the newest `HANDOFF.md` entries and `TASKS.md`; `git fetch`, branch from latest `main`.
2. Claim a task in `TASKS.md` (one owner per row) before editing; do not duplicate or overwrite another agent's unmerged work.
3. One task per branch (`claude/<topic>`, `codex/<topic>`, `opencode-qa` or `opencode-qa/<topic>`); draft PR; never push to `main`
   or force-push another's branch. Merging and deploying are the owner's call. Request review before any significant merge.
4. Record what changed, why and the checks run (PR text, `HANDOFF.md`). A task is done only with evidence: command and result.
5. Finish: one `HANDOFF.md` entry; update `STATUS.md`, `TASKS.md`, `ISSUES.md` (verified bugs only) and `CLAUDE.md` "Status" when facts change.
6. Findings: file:line, the command or input, expected vs actual. OpenCode reports; Codex fixes bugs; Claude fixes design problems.
Codex may fix test code freely and product bugs a failing test shows first; QA never changes product code except a test-proven small fix.

## Code Review Rules
Flag as P0/P1: anything that can cost money or adds a paid path; a key, token, password, email, server address or
customer data in code, logs, tests or docs; a tool call that skips `src/governor.ts`; a weaker safety default
(`IMPEX_AUTONOMY` not `ask`, a sending/deleting tool not `consequential`, web/email/MCP text no longer tainting or
reaching the system prompt); owner-only settings changeable by anything but Michael's own message; a task marked
done without evidence (ADR-0094); a test skipped, loosened or retried to pass; a new runtime dependency without an
ADR; a deploy that would copy `impex.mcp.json` or `.env` to the server; a new outbound host missing from
`deploy/impex-egress.service`; paths compared with `/` only. Not P0/P1: style, naming, wording.

## Not in this repository
Hardware (IMPEX Glasses, Energy, FEEL). Codex and OpenCode are development tools, not IMPEX backends: IMPEX runs on free models
(`src/models/free-providers.ts`) and never calls a paid plan.
