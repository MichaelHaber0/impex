# ADR-0106: The executive controller (GPT directs, Claude builds, Codex audits)

Status: accepted (owner's protocol, 2026-12-03). Date: 2026-12-03.

## Problem
Michael was the bridge between ChatGPT, Claude, Codex and OpenCode: he wrote the prompts, carried reports and decided
routine priorities. His protocol of 2026-12-03 asks for GPT as executive manager, Claude as chief engineer, Codex as
independent auditor and OpenCode as support, talking directly, at $0, with him as owner who can stop everything.

## Evidence that decided the channel
- No OpenAI API access: no `OPENAI_*` key on the PC; Plus plans get no API credits (help.openai.com article 20001626).
- The Codex desktop app is installed and signed in, but its bundled `codex.exe` cannot be started from outside the Store
  package ("Access is denied").
- The official Codex CLI (`@openai/codex` 0.169.1, installed in `~/impex-tools/codex` on Michael's word) reuses the same
  ChatGPT sign-in (`codex login status`: "Logged in using ChatGPT"). `codex exec` has `--json`, `--output-schema`, `-o`,
  `--sandbox read-only`, and `exec resume <id>` (read from the installed help). Its use is counted against the ChatGPT
  plan's allowance; API-key sign-ins bill the API account instead (learn.chatgpt.com/docs/auth, /docs/pricing).
- Claude Code 2.1.323 is on the PC with `-p`, `--output-format json`, `--json-schema`, `--resume`, `--session-id`,
  `--permission-mode`, `--allowedTools` (read from `claude --help`).

## Decision
`src/executive/` (internal tool, not part of the product): `protocol.ts` (validated messages and model answers),
`queue.ts` (TaskQueue), `store.ts` (state, log, checkpoints, controls, lock), `agents.ts` (adapters and the process
supervisor), `controller.ts` (the cycle and its guards), `dashboard.ts` (owner page on 127.0.0.1); `npm run executive`.
The suggested modules map onto these: ExecutiveManager/CodexAuditor/ClaudeExecutor/OpenCodeAdapter = `agents.ts`;
DecisionEngine/VerificationEngine/RecoveryManager/BudgetGuard/UsageMonitor = `controller.ts`; SessionManager/MemoryStore/
EventLogger = `store.ts`; ProcessSupervisor = `spawnRunner`; OwnerDashboard = `dashboard.ts`.

Rules built in: models answer JSON against a schema and are validated; no model text is ever run (fixed argv,
`shell: false`, checks by id); children get an allow-listed environment (no API keys, tokens or IMPEX settings); GPT and
the auditor run read-only; Claude works in a separate checkout on `claude/exec-*` with a fixed tool list and no MCP servers (no push,
install or deploy); owner-only work is parked, duplicates refused, failures bounded and paused, usage limits rested;
GPT can accept only work whose controller-run check passed.

## Not done on purpose
- No OpenAI API, no purchased credits, no browser automation of chatgpt.com, no token or cookie reuse.
- No public endpoint (a ChatGPT MCP connector would need one).
- The controller never merges, deploys or force-pushes. It pushes only a verified task's own `claude/exec-t-nnn` branch and an
  `exec-accepted/t-nnn` tag; a scheduled cloud task opens draft PRs. Merging waits for Michael (asked once, 2026-12-04).
- OpenCode is wired as an adapter but not yet a step in the cycle.

## Verification
`test/unit/executive.test.ts` (offline, scripted agents and a fake runner). Live cycles on the PC are recorded in
`docs/exec/reports/`.
