# IMPEX against Claude Code and Codex: capability matrix

Date 2026-12-02. Base: main ccec390 (PRs 1 to 4). Branch `claude/project-thread-hue8ap`. Decision record:
`docs/decisions/0095-execution-engine-gaps.md`.

Baseline on this branch before any change: `npm test` 1367 tests, 1364 pass, 0 fail, 3 skipped.

**Labels.** VERIFIED: a test in this repository exercises it and passes. PARTIAL: some of it exists, or it exists
without a test that proves the claim. MISSING: not in the code. BLOCKED: needs something outside the repository
(an account, money, hardware). The reference column names the Claude Code or Codex feature it is compared with
(Claude Code docs at code.claude.com/docs, Codex docs at developers.openai.com/codex and github.com/openai/codex).
"Built here" marks rows this branch changed; their evidence is the new test named.

## 1. One chat, task recognition, routing

| Capability | Reference | Status | Evidence |
|---|---|---|---|
| One chat for everything, no separate coding mode | Claude Code / Codex single session | VERIFIED | `orchestrator.test.ts`; code tools load by intent (`src/brain/intent.ts`) |
| Small talk answered without tools or heavy models | — | VERIFIED | `brain-guards.test.ts` (chit-chat fast lane, ADR-0036) |
| Tool groups loaded from the request's words | Codex tool discovery | VERIFIED | `upgrades.test.ts`, `capabilities.test.ts` (`load_tools`, intent groups) |
| Effort and model strength chosen by task | Claude Code model/effort | VERIFIED | `router-strength.test.ts` (`isWeakModel`, hard requests to stronger models) |
| Provider fallback without losing task state | — | VERIFIED | `router.test.ts`, `router-waits.test.ts`, `eval:reliability` C |

## 2. Threads and sessions

| Capability | Reference | Status | Evidence |
|---|---|---|---|
| Conversations persist across restarts | Claude Code `--resume` | VERIFIED | `sessions.test.ts` |
| Work continues after the browser disconnects | Codex cloud tasks | PARTIAL → tested here | existed (ADR-0047) without a test; `threads.test.ts` "closing the window while IMPEX works does not stop the work" |
| Several conversations run at once | Codex parallel tasks | PARTIAL → built here | per-session locks in `src/http/server.ts`; test `threads.test.ts` "two conversations run at the same time" |
| Rename, search, archive, delete a conversation | Claude Code sessions, Codex task list | MISSING → built here | `threads.test.ts` |
| Fork a conversation | Claude Code `--fork-session` | MISSING → built here | `threads.test.ts` |
| Parent/child link for delegated work, result back to the parent | Claude Code subagents | VERIFIED | `delegate`/`team` return into the same task (`brain-upgrades.test.ts`); a goal runs as its own named thread under the conversation that started it and reports back (`goals.test.ts`, built here) |
| New instructions while a task runs | Claude Code message queue during a turn | MISSING → built here | `steering.test.ts` |
| Compaction of long conversations | Claude Code `/compact` | VERIFIED | `compressor.test.ts`, `orchestrator.test.ts` (ADR-0017) |
| Resume an interrupted task after a restart | Codex task resume | PARTIAL → built here | before: recorded and reported only (`open-tasks.test.ts`); now resumed by itself when nothing it did changes anything: `resume.test.ts` |

## 3. Execution environment

| Capability | Reference | Status | Evidence |
|---|---|---|---|
| Sandboxed JS/TS runs with time, memory, output, disk limits | Codex sandbox | VERIFIED | `workspace-sandbox.test.ts` (Node permission sandbox, not an OS boundary) |
| OS-level fence for every process on the server | Codex Landlock/seatbelt | VERIFIED on Linux | `shell-guard.test.ts`, fence tests (ADR-0091); none on Windows |
| Commands with per-call time limits, cancel kills the process tree | Claude Code Bash tool | VERIFIED on Linux | `tools-business.test.ts` (`runProcess` timeout and cancel; skipped on Windows, where `processes.test.ts` covers taskkill /T) |
| Background processes (dev servers) started, read, stopped | Claude Code background Bash, `/bashes` | MISSING → built here | `processes.test.ts` |
| Stop a task ends the processes it started | Codex cancel | MISSING → built here | `processes.test.ts` "stopping the conversation ends its processes" |
| Durable queue and scheduled/recurring work | Codex cloud, Claude Code scheduled tasks | VERIFIED | `scheduler.test.ts`, `goals.test.ts`, `cron.test.ts` |
| Retries, circuit breaker, no replay of unknown actions | — | VERIFIED | `execution-evidence.test.ts`, `eval:reliability` (30/30) |
| Python, shell or `npm install` inside the sandbox | Codex container | BLOCKED | no Docker on the PC or the 1 GB server; `shell`/`run_command` run them outside the sandbox with approval rules |

## 4. Software engineering

| Capability | Reference | Status | Evidence |
|---|---|---|---|
| Read, search, outline, edit, write code | Claude Code Read/Grep/Edit | VERIFIED | `coding.test.ts`, `code-modes.test.ts` |
| Semantic code search | Codex/Claude Code | PARTIAL | exact search and outline only; semantic search exists for memory (`src/memory/semantic.ts`), not code |
| Run tests and checks; done only after a passing check | — | VERIFIED | `run_checks`, `eval:engineering` 5/5, ADR-0094 code gate |
| Repository instructions (CLAUDE.md / AGENTS.md) loaded before work | Claude Code memory files, Codex AGENTS.md | MISSING → built here | `project-instructions.test.ts` |
| Diffs and rollback | Claude Code checkpoints | VERIFIED | `workspace_diff`, `workspace_checkpoint`, `self_undo` (`workspace-tools.test.ts` B, `self-heal.test.ts`) |
| Browser testing of a web app, screenshots | Claude Code with Playwright MCP | VERIFIED | `workspace-browser.test.ts` C |
| Code review, security review by sub-agents | Claude Code `/review`, `/security-review` | PARTIAL | `team` roles include a checker; ultracode verifier (`code-modes.test.ts`); no dedicated review command |
| Database migrations, multi-language builds | — | PARTIAL | through `shell`/`run_command` only; no dedicated support |

## 5. Git and GitHub

| Capability | Reference | Status | Evidence |
|---|---|---|---|
| Status, diff, log, branch, commit, worktree | Claude Code git through Bash | VERIFIED | `gitKind` in `coding.test.ts` (read runs, writes ask outside the workspace, network asks) |
| Clone/import a repository | Codex | VERIFIED | `install_repo` (`github-tools.test.ts`) |
| Create and update pull requests, read issues, watch CI | Claude Code `gh`, Codex PRs | PARTIAL / BLOCKED | `github_read` is read-only; writing needs a GitHub token with write scope that Michael has not given; push asks every time |
| Never force-push or touch protected branches unasked | — | VERIFIED | network git commands always ask (`coding.test.ts`) |

## 6. Agents, memory, skills, hooks

| Capability | Reference | Status | Evidence |
|---|---|---|---|
| Sub-agents with own context, parallel specialists, checker | Claude Code subagents | VERIFIED | `delegate`/`team` (`brain-upgrades.test.ts`, ADR-0068) |
| Parallel workers with file claims | Codex parallel tasks | VERIFIED at tool level | `workspace-tools.test.ts` G |
| Long-term memory, project memory, lessons | Claude Code memory | VERIFIED | `memory.test.ts`, `learning.test.ts`, `experience.test.ts` |
| Owner rules enforced in code | Claude Code permissions | VERIFIED | `directives.test.ts` (ADR-0090), Business OS policy engine |
| Reusable skills, created from finished work, with outcomes | Claude Code skills | VERIFIED | `self-improve.test.ts` (ADR-0019) |
| Lifecycle hooks before/after tool calls, at task end and failure | Claude Code hooks | MISSING → built here | `hooks.test.ts` |
| MCP client and server | both | VERIFIED | `mcp.test.ts`, `npm run mcp` |

## 7. Safety, cost, observability

| Capability | Reference | Status | Evidence |
|---|---|---|---|
| Approvals by risk and autonomy level | Claude Code permission modes, Codex approval modes | VERIFIED | `autonomy.test.ts`, `no-asking.test.ts`, `user-directed.test.ts` |
| Prompt-injection taint tracking | — | VERIFIED | `workspace-web-agent.test.ts` I, `eval:reliability` |
| $0 budget, paid models and services held back | — | VERIFIED | `credit-policy.test.ts`, `workspace-tools.test.ts` M, `eval:reliability` F |
| Cross-tenant isolation | Codex per-task containers | VERIFIED (workspaces); PARTIAL (core stores are one owner per data folder, by decision ADR-0094) | `workspace-tools.test.ts` J, `eval:reliability` G |
| Structured logs, task records, usage | — | VERIFIED | `logger.test.ts`, `usage.test.ts` |
| Planned / attempted / done / verified / failed / blocked kept apart | — | VERIFIED | `execution-evidence.test.ts` (task status from step records) |

## The 22 acceptance tests of the spec

Each is mapped to the test or evaluation that demonstrates it. "Scripted" means the models are `FakeProvider`
scripts; tools, files, processes, HTTP and stores are real.

| # | Acceptance test | Status | Evidence |
|---|---|---|---|
| 1 | Answer an ordinary question without launching execution | VERIFIED | `brain-guards.test.ts` (small talk: no tool list, fast lane) |
| 2 | Build an application from a chat message | VERIFIED (scripted) | `eval:engineering` "build-a-word-count-module" |
| 3 | Clone a repository and fix a real bug | PARTIAL | `install_repo` (`github-tools.test.ts`) and `eval:engineering` "repair-regression…" are separate; no single test clones and fixes |
| 4 | Run tests and report verified results | VERIFIED | `run_checks`, code gate (`execution-evidence.test.ts`, `eval:engineering`) |
| 5 | Create a separate thread for independent work | VERIFIED | `goals.test.ts` "a goal is its own named thread…" |
| 6 | Run several assignments at once | VERIFIED | `threads.test.ts` "two conversations run at the same time" |
| 7 | Delegate to several agents and consolidate | VERIFIED (scripted) | `brain-upgrades.test.ts` (`team`) |
| 8 | Continue after the user disconnects | VERIFIED | `threads.test.ts` "closing the window while IMPEX works…" |
| 9 | Recover an interrupted task after a restart | VERIFIED | `resume.test.ts` (read-only tasks carried on; others reported, never replayed: `open-tasks.test.ts`, `eval:reliability` restart 3/3) |
| 10 | Resume a conversation with correct project context | VERIFIED | `sessions.test.ts`, `project-instructions.test.ts` |
| 11 | Accept new instructions during execution | VERIFIED | `steering.test.ts` (7 tests) |
| 12 | Create a branch and an authorized pull request | BLOCKED | branch and commit: `coding.test.ts` (`git`); a PR needs a GitHub token with write scope that is not configured |
| 13 | Test a web application with browser tools | VERIFIED | `workspace-browser.test.ts` |
| 14 | Generate and deliver working files | VERIFIED | `documents.test.ts`, `workspace-tools.test.ts` (DOCX/XLSX/PPTX/PDF validated) |
| 15 | Create and reuse a validated skill | VERIFIED (scripted) | `brain-upgrades.test.ts` (`save_skill` asks, `use_skill`), `self-improve.test.ts` (outcomes) |
| 16 | Execute a scheduled business workflow | VERIFIED (mocks) | `eval:business` (14 simulated days), `goals.test.ts` schedules |
| 17 | Recover from an unavailable AI provider | VERIFIED | `router.test.ts`, `eval:reliability` C, `eval:engineering` "recover-from-provider-failure…" |
| 18 | Cancel a running task and end its processes | VERIFIED | `processes.test.ts` (Stop, delete), `resume.test.ts` (Stop on a carried-on task) |
| 19 | Prevent unauthorized external actions | VERIFIED | `autonomy.test.ts`, `eval:reliability` (injection 2/2), `hooks.test.ts` (block) |
| 20 | Prevent cross-user leakage | VERIFIED for workspaces | `workspace-tools.test.ts` J, `eval:reliability` G; core stores are one owner per data folder (ADR-0094) |
| 21 | Prevent uncontrolled resource use | VERIFIED | `workspace-sandbox.test.ts` limits, `processes.test.ts` limits, step, cost and time limits (`agent.test.ts` "cost limit stops the loop") |
| 22 | Enforce budgets and the $0 rule | VERIFIED | `credit-policy.test.ts`, `eval:reliability` F |

Test runs on this branch at the end: `npm test` 1403 tests, 1400 pass, 0 fail, 3 skipped (Windows-only or POSIX-only); `npm run typecheck` clean; `eval:reliability` 30/30; `eval:engineering` 5/5; `eval:business` all invariants over 14 days; `eval:sales` exit 0.

## What is not claimed

- No parity claim with Claude Code or Codex is made beyond the rows marked VERIFIED.
- Live behaviour with real free models was not measured on this branch: the tests use scripted models.
- Pull requests from IMPEX need a GitHub token with write access; until Michael adds one, IMPEX can prepare a branch
  and a commit but not open the pull request.
