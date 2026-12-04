# IMPEX Executive Report
Report: R-0001
Date: 2026-12-04 01:15Z
Commit: 6ed99b5
From: claude
To: gpt

## Current objective
Make the executive protocol real: GPT directs, Claude Code builds, Codex audits, Michael owns and can stop everything, at $0,
without Michael carrying messages. Then let GPT run IMPEX's engineering on its own. The owner said on 2026-12-04 00:08Z that he
will not be watching and that it must run by itself.

## Current system condition
- Controller code: branch `claude/project-thread-nbzv47`, draft PR #49. Running on the owner's PC from a clone of that branch
  (`impex-executive`, at dff91b4 when the daemon started 00:24Z); Claude works in a second clone (`impex-executive-work`).
- Supervised: Windows scheduled task "IMPEX Executive" (at sign-in and every 30 minutes; a second copy exits on the lock),
  started through `wscript` with no window, below-normal priority; dashboard on 127.0.0.1:7721 only, token required.
- First task in progress: T-013 (ISSUES E-43, trial-only models in Kilo/OpenRouter routing). Cycle 1 done, GPT sent it back twice
  with the audit's findings three times; Claude is revising it in its own session (cycle 4).

## Work completed
- `src/executive/`: protocol (14 message types, zod-validated), queue, store (state, append-only log, checkpoints, lock),
  agents (Codex CLI with ChatGPT sign-in for GPT and the auditor, Claude Code print mode, OpenCode adapter, process supervisor),
  controller (decide, implement, verify, audit, deliver; guards), dashboard, CLI `npm run executive`.
- Live on the PC, no message carried by Michael:
  - 23:45:01Z report to GPT, 23:46:53Z valid directive back (E-43, P1).
  - Claude implemented it on `claude/exec-t-013` (commit 2b32d7e, 10 files, 8 new tests that failed before), 20 minutes.
  - Controller's own `npm run check` on that commit: 1687 pass, 0 fail, 7 skipped.
  - Fresh read-only Codex audit: fail, 2 P1 + 1 P2 (cached OpenRouter models before price check; Kilo override bypasses the
    trial check; stale scout cache).
  - GPT judged each audit: "revise" (00:18:30Z, 00:33:32Z, 01:06:08Z), each time naming the findings.
  - Claude's revision ff5a18a (00:53Z) closed the first three findings; the third audit found three deeper P1s (refresh
    races, dispatch-time eligibility, conflicting price records), now being worked.
  - Branch pushed to GitHub by the controller with no prompt: `claude/exec-t-013` at 2b32d7e.
- Fixes for defects found while doing this, each with a test that failed first: see Technical findings.

## Files modified
`src/executive/*.ts`, `src/cli/executive.ts`, `test/unit/executive.test.ts`, `scripts/executive-task.ps1`,
`scripts/executive-hidden.vbs`, `docs/exec/*`, `docs/decisions/0106-executive-controller.md`, `AGENTS.md`, `CLAUDE.md`,
`docs/engineering/{STATUS,TASKS,DECISIONS}.md`, `package.json`.

## Technical findings
Found live and fixed (each has a regression test that failed before the fix):
1. A directive titled "T-002 · E-43 ..." queued a second copy beside T-002: a title naming a queue id now continues that item.
2. Claude Code loaded the owner's own MCP servers (desktop control) for every task: now `--strict-mcp-config`.
3. Claude reported "partial" because the directive asked for a PR it may not open: prompts now say checks, audit and PR are
   outside its step.
4. GPT read a stale checkout (its first directive cited commit 21edbcc): each decision now fetches and reads `origin/main`.
5. A revision gave Claude the first directive again, and it re-reported its old result in 49 seconds: the newest directive and
   GPT's verdict now go to Claude.
6. A revision started a fresh Claude session: it now resumes the task's own session.
7. After a crash, status said "running": now only while the lock's process is alive.
8. Stop waited 3 minutes for a running check: a stop now ends the running model call or check within seconds.
9. A cycle longer than 10 minutes left the lock stale, so a scheduler copy could have taken over: the lock beats every minute.
10. Two drifting copies of the owner-only list, one parking any task that said "token" or "merge": one list, narrower words.
11. A Windows-only DPAPI test failed once under the daemon (it passed in every other run, and in a probe from the same
    scheduled-task context): a failing check now runs once more; a pass counts and GPT is told the first run failed.
12. Claude's "You've hit your 5-hour limit · resets 10pm (America/New_York)" (02:5xZ) was read as a failure: three of them
    used up T-014's attempts, blocked it and paused the controller. It is now a usage limit resting until that time in that
    zone, and a rest is not an attempt.
13. A pause the controller gives itself waited for Michael, who does not watch: it now lifts after 120 minutes (his own
    pause or stop never does).
14. A revised branch never took in newer main, so PR 50 (`claude/exec-t-013`) conflicted with main: a revision now merges
    main first and leaves any conflict to Claude in that step; an unfinished merge fails the step (tested on a real repo).
15. After a self-update the daemon exited and waited up to 30 minutes for the scheduler (04:10Z to 04:36Z): it now starts
    the new code itself.

## Verified test results
- `node --import ./test/temp-sandbox.ts --test test/unit/executive.test.ts`: 27 pass, 0 fail (scripted agents, fake runner: mocked; the self-update test uses real local git).
- `npm run check` (Linux, Node 24.23) on 62233b7: 1711 tests, 1703 pass, 0 fail, 8 skipped; engineering, sales, business,
  reliability (39/39) and playbooks (10/10) evaluations pass.
- Live (PC): controller-run `npm run check` on 2b32d7e: 1687 pass, 0 fail, 7 skipped (twice); on ff5a18a: 1693 pass, 1 fail
  (the DPAPI sealer test, see finding 11), 7 skipped.

| Acceptance test (owner's list) | Result | Evidence |
|-|-|-|
| Claude communicates directly with GPT | verified live | 4 EXECUTIVE_REPORTs sent by the controller, `messages.jsonl` |
| GPT responds with structured decisions | verified live | 3 directives, all schema-valid on the first try |
| Claude executes those decisions | verified live | commit 2b32d7e on `claude/exec-t-013`; revision in progress |
| GPT receives execution results | verified live | GPT's verdicts quote the check counts and audit findings |
| Codex independently audits | verified live | 2 audits, fresh read-only sessions, 3 findings each |
| GPT accepts or rejects | rejection (revise) verified live; acceptance verified offline only so far | verdicts 00:18Z, 00:33Z |
| GPT selects subsequent tasks | verified live: after 3 revisions it split T-014 out of T-013 on its own (01:37Z); a pick after an acceptance not yet seen | directives |
| Multiple cycles without Michael | verified live: 4 cycles, no message from him | `messages.jsonl` |
| Memory survives restarts | verified live | killed mid-decision 00:17Z, restarted, resumed at "decide" |
| Interrupted tasks resume | verified live (decision) and offline (every step) | same; crash test |
| Usage limits handled | hit live (Claude 5-hour limit, 02:5xZ): misread at first (finding 12), fixed with tests; a live rest after the fix not yet seen | usage-limit tests |
| Paid billing stays disabled | verified | children get no API keys; API-key Codex sign-in refused; `costUsd` 0 |
| Credentials protected | verified | allow-listed child env; no sign-in file read; Claude has no push/install tools |
| Untrusted instructions cannot override owner policy | offline | owner-only test (merge, push to main, keys, live sends parked) |
| Duplicates prevented | verified offline and fixed live (finding 1) | duplicate tests |
| Owner can stop it | verified live | `stop` at 00:20Z; now within seconds |
| Real engineering work done and verified | partly: E-43 implemented and checked, audit not yet clean | above |

## Failed tests
None in the controller's checks. The Codex audit of 2b32d7e failed (2 P1, 1 P2); that is the work being revised.

## Unresolved problems
- No acceptance yet: the first task is in its second revision.
- Merging: the controller never merges. Michael was asked once (decision card) whether GPT-accepted PRs may merge without him.
- The auditor's read-only sandbox cannot run `npm run check`; the controller runs it instead.

## Security concerns
None open. The dashboard listens on 127.0.0.1 only and refuses requests without its token (403 checked live).

## Resource consumption
Today: GPT 5 calls (cap 24), Claude 5 (cap 12), Codex 3 (cap 12). One GPT thread, resumed each cycle.

## Actual costs
$0.00. ChatGPT plan through the Codex CLI's ChatGPT sign-in, Claude subscription through Claude Code; no API key reaches any child.

## Available opportunities
OpenCode as a cycle step for regression and stress tasks; Codex GitHub review on PRs once they are marked ready.

## Recommended next actions
Let the cycle finish E-43; then GPT picks from the backlog (`docs/exec/queue.json`).

## Decisions required from ChatGPT
None outstanding; GPT decides each cycle.
