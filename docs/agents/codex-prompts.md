# Codex task prompts (independent verification engineer)

Paste one into a Codex cloud task on `michaelhaber0/impex` (environment setup script: `bash scripts/codex-setup.sh`, agent
internet off). Each starts from `AGENTS.md`, so Codex works under the same rules as every other agent. Replace `<...>`.

**Role** (owner's directive of 2026-12-03, `AGENTS.md` "Hierarchy"): independent code review, security audits, architecture
analysis, detection of logic errors, regressions and reliability problems, and verification of Claude Code's fixes. Claude
Code implements every application change. Codex may add only isolated tests, reproduction cases and reports on `codex/*`
branches (`test/`, `evals/`, `docs/audit/`, its own engineering-doc entries); it never edits `src/`, `scripts/`, `deploy/`,
workflows, `package*.json`, safety defaults or existing assertions unless the owner authorized that exception in writing
(`docs/engineering/DECISIONS.md`). A fix idea is written into the finding. Regression sweeps and performance work belong to
OpenCode (`docs/agents/opencode.md`). Codex's automatic PR review stays on (`AGENTS.md` "Code Review Rules").

Every finding uses the format of `docs/engineering/ISSUES.md`: severity, file:line, the command or input, expected vs actual,
a proposed acceptance criterion. A finding without evidence is a question, not a finding. Say plainly when you found nothing.

## Review a pull request
```
Follow AGENTS.md (role: independent verification engineer). Review pull request #<number>; do not trust its description.
1. Read the diff and the files around it. Run npm run check on the PR branch and report the exact counts.
2. Look for: correctness bugs, error paths that lose work or hide failure, behaviour the tests do not prove, broken safety
   defaults ($0, IMPEX_AUTONOMY=ask, consequential tools, untrusted-text taint, credentials), docs that now lie.
3. For each real problem write a failing test on a branch codex/review-<number> and open a draft PR against the PR's
   branch with only those tests. Do not change application code; put the suggested fix in the finding.
4. Post the findings as one list (ISSUES.md format). HANDOFF.md entry. Never merge.
```

## Verify a fix
```
Follow AGENTS.md (role: independent verification engineer). Verify the fix for issue <ID> in docs/engineering/ISSUES.md (PR #<n>).
1. Check the finding's acceptance criteria one by one. Run the regression test on the PR branch and again with the fix
   reverted in a throwaway copy (never committed): it must fail without the fix and pass with it.
2. Look for the same defect elsewhere (sibling code paths) and for behaviour the fix changed that no test pins.
3. Report: verified, partly verified (what is missing) or not fixed, each with the commands and output. Update the ISSUES row's
   "Verified by" note in your branch. Never merge.
```

## Security audit of an area
```
Follow AGENTS.md (role: independent verification engineer). Security audit of <area, e.g. src/public/, src/shell/, src/tools/builtin/trust.ts>.
1. Read the ADR and tests of the area first. List its trust boundaries (what an attacker or untrusted text can reach).
2. Try to break each boundary with a test: path tricks and links, injected text reaching a consequential tool, credentials in
   logs or child environments, resource exhaustion, a second account reading the first one's data.
3. Do not fix application code. Add each proven break as a failing test or reproduction, and each finding as an ISSUES.md row
   (severity, evidence, acceptance criteria). Write the report as docs/audit/<date>-<area>.md. Branch codex/audit-<area>,
   draft PR, HANDOFF.md entry. Never deploy; never touch .env or data/.
```

## Error recovery and restart behaviour
```
Follow AGENTS.md (role: independent verification engineer). Check how <feature, e.g. goals, scheduled tasks, Telegram standby,
vault sync> behaves when the process is killed or a dependency fails midway: after the restart, is work lost, repeated (a second
send, a second payment) or reported as done when it is not?
Write the scenario as a test or evals/reliability.ts case that fails for that reason. Do not fix it; file the ISSUES.md row with
the failing scenario as evidence. Branch codex/recovery-<topic>, draft PR, HANDOFF.md entry.
```

## Reliability scenario from a real failure
```
Follow AGENTS.md (role: independent verification engineer). IMPEX did this wrong in real use: <what happened, what it should
have done>. Add a scenario to evals/reliability.ts (or a unit test, if it is not a false completion) that fails on main for this
reason. Run npm run check and report the counts. Do not fix the product; file the ISSUES.md row. Branch codex/reliability-<topic>,
draft PR, HANDOFF.md entry.
```

## Architecture analysis
```
Follow AGENTS.md (role: independent verification engineer). Analyse the design of <area> against its ADR and tests: layering
breaks, duplicate systems, state that can diverge, failure modes the design cannot recover from, places where a claim in
CLAUDE.md "Status" is not backed by a test. Report as docs/audit/<date>-<area>-architecture.md with file:line evidence and a
ranked list of ISSUES.md rows. No application changes.
```

## Fix the independent audit's regressions
```
Follow AGENTS.md (role: reliability engineer). The 2026-12-02 audit's repros are in test/regressions (branch
opencode-qa, PR #29), one test per issue E-18..E-27 in docs/engineering/ISSUES.md; they are expected-red until fixed.
1. Pick one issue, claim it in TASKS.md, and run npm run test:regressions. Confirm the failure is the intended
   assertion, not a fixture error; if it is not, say so and stop.
2. Independently reproduce it with your own input before fixing. Then fix the smallest root cause.
3. The test must flip to green without any edit. Never weaken, skip, retry or delete it. If the intended behaviour
   has to change, say why in the PR and update the test with the owner's agreement.
4. Run npm run check and report exact counts. The Windows sealer failure (E-27) cannot appear on Ubuntu, so a green
   run there does not close it. Branch codex/<topic>, draft PR, HANDOFF.md entry, update ISSUES.md and TASKS.md.
   P1-5, P2-2 and P2-3 are design changes: stop after the failing test and describe the cause for Claude Code.
   E-28 is test-only: `first-run.test.ts` must not inherit the caller's provider keys.
```
