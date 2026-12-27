# AGENTS.md: IMPEX Core for every coding agent

Read by every coding agent and IMPEX itself; keep under 6000 characters (IMPEX's reader cuts it there). `CLAUDE.md`: conventions, the full directive; `docs/capabilities.md`: what is built; `READ.md`: vision; `docs/decisions/`: ADRs. GitHub is the
source of truth: you cannot see another agent's chats, machine or uncommitted work.

## Hierarchy (owner's directive and executive protocol, 2026-12-03)
Michael owns IMPEX (override, emergency stop). GPT (Codex CLI, read-only) is the executive manager: it sets
priorities and accepts results only with a passing controller check (`docs/exec/README.md`, ADR-0106). Claude Code is the chief
engineer and sole owner of application code and the final technical decision; it may challenge a directive with evidence.
Codex and OpenCode are independent verifiers; they do not build the product.
| Agent | Role | Branch |
|-|-|-|
| Claude Code | implements everything; acts on findings | `claude/<topic>`, `claude/exec-*` |
| Codex | code review, security audits, architecture, regressions, verification of fixes (auto PR review on) | `codex/<topic>` |
| OpenCode (PC, free models) | regression and stress tests, benchmarks, edge cases, resource and token use | `opencode-qa*` |
The owner decides merges, deploys, spending, live accounts, `.env`, `data/` and any exception (`docs/exec/OWNER_RULES.md`).

## Authority boundaries
- Codex and OpenCode may add only isolated tests, reproduction cases, benchmarks and reports (`test/`, `evals/`, `docs/audit/`,
  `docs/evals/`) and their own `HANDOFF`/`ISSUES`/`TASKS` entries, on their own branches. They never change application
  code (`src/`, `scripts/`, `deploy/`, workflows, `package*.json`), a safety default or an existing assertion
  unless the owner explicitly authorizes that exception in writing (record it in `docs/engineering/DECISIONS.md`).
- A fix idea goes into the finding ("Fix:"); Claude implements it. A reproduction that fails on `main` is a draft PR, never
  merged red or skipped; Claude merges it with the fix.
- Significant application changes get independent review (Codex, the OpenCode PR reviewer). No merge or deploy without the
  owner's word; never push to `main` or force-push another's branch.

## Cycle and disagreements
Claude: understand the objective and repo state, implement, run tests, submit a draft PR for independent verification, verify
each Codex and OpenCode finding yourself, fix the legitimate ones (regression test first), run `npm run check`, document, repeat
until the acceptance criteria hold. Never accept or dismiss a finding blindly: source code, a reproducible test and measurements
settle disagreements. Findings: `docs/engineering/ISSUES.md`.

## Setup and checks (no secrets needed)
- Linux: `bash scripts/codex-setup.sh` (Node 24 required, `npm ci` without Electron). Windows: Node 24.
- Before saying anything is done: `npm run check` (typecheck, tests, seven offline evaluations; CI runs it); the owner's 15
  acceptance tests: `npm run acceptance`; capability state: edit `docs/capabilities.json` (a test checks it). One test file:
  `node --import ./test/temp-sandbox.ts --test test/unit/<file>.test.ts`. Code conventions: `CLAUDE.md`.
- Never run `test:live`, `eval -- --live-groq`, `npm start`/`agent`/`app`/`serve`/`telegram`/`email`/`business`/`sync`, or
  anything needing `.env`, real keys, the owner's accounts or network.

## Permanent rules
- $0: never add, enable or call what costs money; free models and services only (but see ADR-0401).
- No credentials or private data (keys, tokens, passwords, emails, customer data) in code, tests, logs, commits, PRs, docs or
  prompts; never create or edit `.env`, `data/`, `*.key`, `model-keys.json`. Free hosted models may log or train on prompts:
  OpenCode gets no secrets, `.env`, `data/` or customer data.
- Fix root causes; keep working behaviour; no duplicate systems or needless rewrites; every fixed defect gets a test that failed before.
- Never claim something works without a passing check you ran: say what was verified, what was assumed, which tests are
  mocked and which live. Never report unfinished work as done.
- Safety defaults stay: `IMPEX_AUTONOMY` defaults to `ask`; consequential tools stay `consequential`; untrusted text keeps tainting.
- Runtime dependencies: `@anthropic-ai/sdk`, `groq-sdk`, `zod` only; a new one needs an ADR. Be blunt about wrong decisions.

## Coordination protocol
1. Start: read `docs/engineering/` `STATUS.md`, `TASKS.md`, open `ISSUES.md` rows, newest `HANDOFF.md` entries; `git fetch`.
2. Claim a task in `TASKS.md` (one owner per row); never overwrite another agent's unmerged work.
3. One task per branch, draft PR; done = a command and its result, in the PR and `HANDOFF.md`.
4. Finish: one `HANDOFF.md` entry; update `STATUS`, `TASKS`, `ISSUES`, `docs/capabilities.md` as facts change.
5. Findings: file:line, input, expected vs actual, severity, acceptance criteria (`ISSUES.md`).

## Code Review Rules
Flag as P0/P1: anything that can cost money or adds a paid path; a key, token, password, email, server address or
customer data in code, logs, tests or docs; a tool call that skips `src/governor.ts`; a weaker safety default
(`IMPEX_AUTONOMY` not `ask`, a sending/deleting tool not `consequential`, web/email/MCP text no longer tainting or
reaching the system prompt); owner-only settings changeable by anything but Michael's own message; a task marked
done without evidence (ADR-0094); a test skipped, loosened or retried to pass; a new runtime dependency without an
ADR; a deploy that would copy `impex.mcp.json` or `.env` to the server; a new outbound host missing from
`deploy/impex-egress.service`; paths compared with `/` only; a `codex/*` or `opencode-qa*` change to application code
without the owner's recorded exception. Not P0/P1: style, naming, wording.

## Not in this repository
Hardware (IMPEX Glasses, Energy, FEEL). Codex and OpenCode are dev tools, not IMPEX backends.
