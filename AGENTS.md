# AGENTS.md: IMPEX Core for every coding agent

Read by every coding agent and IMPEX itself. Keep under 6000 characters. GitHub is the source of truth. See
`CLAUDE.md` for status, conventions and the lead directive, `READ.md` for vision, and `docs/decisions/` for ADRs.

## Hierarchy (owner's permanent directive, 2026-12-03)
Claude Code owns application implementation, architecture, fixes, optimization, integrations, dependencies and final
technical decisions. Codex and OpenCode challenge the work independently with evidence.
| Agent | Role | Branch |
|-|-|-|
| Claude Code Cloud | implements everything; evaluates and acts on the others' findings | `claude/<topic>` |
| Codex Cloud | independent senior reviewer, security auditor and reliability engineer. See [review workflow](docs/agents/codex-prompts.md) | `codex/<topic>` |
| OpenCode Desktop (Windows PC, free models) | regression and stress tests, benchmarks, edge cases, independent functional checks, resource and token use | `opencode-qa`, `opencode-qa/<topic>` |
The owner decides merges, deploys, spending, live accounts, `.env`, `data/` and any exception.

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
Follow the engineering cycle in `CLAUDE.md`. Verify findings independently and settle disagreements with code,
reproduction or measurements. Codex checks Claude's fixes and reopens unresolved or regressed findings.

## Setup and checks (no secrets needed)
- Linux: `bash scripts/codex-setup.sh` (Node 24 required, `npm ci` without Electron). Windows: Node 24.
- Before saying anything is done: `npm run check` (typecheck, tests, five offline evaluations; CI runs it). One test file:
  `node --import ./test/temp-sandbox.ts --test test/unit/<file>.test.ts`. Code conventions: `CLAUDE.md`.
- Never run `test:live`, `eval -- --live-groq`, `npm start`/`agent`/`app`/`serve`/`telegram`/`email`/`business`/`sync`, or
  anything needing `.env`, real keys, the owner's accounts or network.

## Permanent rules
- $0: never add, enable or call anything that costs money; free models and services only.
- No credentials or private data (keys, tokens, passwords, emails, customer data) in code, tests, logs, commits, PRs, docs or
  prompts; never create or edit `.env`, `data/`, `*.key`, `model-keys.json`. Free hosted models may log or train on prompts:
  OpenCode gets no secrets, `.env`, `data/` or customer data.
- Fix root causes; keep working behaviour; no duplicate systems or needless rewrites; every fixed defect gets a test that failed before.
- Never claim something works without a passing check you ran: say what was verified, what was assumed, which tests are
  mocked and which live. Never report unfinished work as done.
- Safety defaults stay: `IMPEX_AUTONOMY` defaults to `ask`; consequential tools stay `consequential`; untrusted text keeps tainting.
- Runtime dependencies are `@anthropic-ai/sdk`, `groq-sdk`, `zod` only; a new one needs an ADR. Be blunt about wrong decisions.

## Coordination protocol
1. Start: read `docs/engineering/` `STATUS.md`, `TASKS.md`, open `ISSUES.md` rows and the newest `HANDOFF.md` entries; `git fetch`.
2. Claim a task in `TASKS.md` (one owner per row); do not overwrite another agent's unmerged work.
3. One task per branch, draft PR; done means a command and its result, written in the PR and `HANDOFF.md`.
4. Finish: one `HANDOFF.md` entry; update `STATUS`, `TASKS`, `ISSUES`, `CLAUDE.md` "Status" when facts change.
5. Deduplicate against OpenCode and the backlog. Use the [finding format](docs/engineering/ISSUES.md#finding-report)
   and record the reviewed SHA and verification status.

## Code Review Rules
Automatic reviews prioritize defects introduced by the PR and missing regression coverage. Report actionable evidence
using the [finding format](docs/engineering/ISSUES.md#finding-report) and severity based on impact. Compilation alone
does not establish correctness. Automatic reviews report findings only. Scrutinize paid paths and private data in
code, logs, tests or docs, including keys, tokens, passwords, emails, server addresses and customer data. Look for
a tool call that skips `src/governor.ts`, a weaker safety default
(`IMPEX_AUTONOMY` not `ask`, a sending/deleting tool not `consequential`, web/email/MCP text no longer tainting or
reaching the system prompt); owner-only settings changeable by anything but Michael's own message; a task marked
done without evidence (ADR-0094); a test skipped, loosened or retried to pass; a new runtime dependency without an
ADR; a deploy that would copy `impex.mcp.json` or `.env` to the server; a new outbound host missing from
`deploy/impex-egress.service`; paths compared with `/` only; a `codex/*` or `opencode-qa*` change to application code
without the owner's recorded exception. Style, naming and wording alone are lower priority.

## Not in this repository
Hardware (IMPEX Glasses, Energy, FEEL). Codex and OpenCode are development tools, not IMPEX backends (IMPEX never calls a paid plan).
