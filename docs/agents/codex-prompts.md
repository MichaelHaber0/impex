# Codex task prompts (reliability engineer)

Paste one into a Codex cloud task on `michaelhaber0/impex` (environment setup script: `bash scripts/codex-setup.sh`, agent
internet off). Each starts from `AGENTS.md`, so Codex works under the same rules as every other agent. Replace `<...>`.
Role: debugging and bug fixes, security audits, error recovery, backend reliability, production stability. Regression
sweeps, flaky-test hunts, stress and performance work moved to OpenCode (`docs/agents/opencode.md`); Codex fixes what
OpenCode reports. Codex's automatic PR review stays on (`AGENTS.md` "Code Review Rules").

## Fix a verified issue
```
Follow AGENTS.md (role: reliability engineer). Fix issue <ID> from docs/engineering/ISSUES.md.
1. Claim it in docs/engineering/TASKS.md. Reproduce it first: write the failing test (or evals/reliability.ts scenario,
   for a false completion) and show it fails on main for the reason the issue gives. If you cannot reproduce it, say so
   and stop; do not guess a fix.
2. Fix the root cause with the smallest change. Do not change safety defaults, add dependencies or touch other areas.
3. npm run check; report exact counts. Branch codex/<topic>, draft PR, HANDOFF.md entry, update ISSUES.md and TASKS.md.
   If the cause is architectural, stop after the failing test and describe the cause in the PR for Claude Code.
```

## Review a pull request
```
Follow AGENTS.md (role: reliability engineer). Review pull request #<number> independently; do not trust its description.
1. Read the diff and the files around it. Run npm run check on the PR branch and report the exact counts.
2. Look for: correctness bugs, error paths that lose work or hide failure, behaviour the tests do not prove, broken safety
   defaults ($0, IMPEX_AUTONOMY=ask, consequential tools, untrusted-text taint, credentials), docs that now lie.
3. For each real problem write a failing test on a branch codex/review-<number> and open a draft PR against the PR's
   branch with only those tests (and a fix only if it is small and obvious).
4. Post the findings as one list: file:line, what fails, the command or input, expected vs actual. Say plainly when you
   found nothing. HANDOFF.md entry. Never merge.
```

## Security audit of an area
```
Follow AGENTS.md (role: reliability engineer). Security audit of <area, e.g. src/public/, src/shell/, src/tools/builtin/trust.ts>.
1. Read the ADR and tests of the area first. List its trust boundaries (what an attacker or untrusted text can reach).
2. Try to break each boundary with a test: path tricks and links, injected text reaching a consequential tool, credentials in
   logs or child environments, resource exhaustion, a second account reading the first one's data.
3. Fix what is small and proven; list the rest with severity in docs/engineering/ISSUES.md. Write the report as
   docs/audit/<date>-<area>.md. Branch codex/audit-<area>, draft PR, HANDOFF.md entry. Never deploy; never touch .env or data/.
```

## Error recovery and restart behaviour
```
Follow AGENTS.md (role: reliability engineer). Check how <feature, e.g. goals, scheduled tasks, Telegram standby, vault sync>
behaves when the process is killed or a dependency fails midway: after the restart, is work lost, repeated (a second send,
a second payment) or reported as done when it is not?
Write the scenario as a test or evals/reliability.ts case that fails for that reason, then propose the smallest fix.
Branch codex/recovery-<topic>, draft PR, HANDOFF.md entry.
```

## Reliability scenario from a real failure
```
Follow AGENTS.md (role: reliability engineer). IMPEX did this wrong in real use: <what happened, what it should have done>.
Add a scenario to evals/reliability.ts (or a unit test, if it is not a false completion) that fails on main for this
reason, then propose the smallest fix. Run npm run check. Branch codex/reliability-<topic>, draft PR, HANDOFF.md entry.
```
