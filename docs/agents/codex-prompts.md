# Codex task prompts (tester and QA)

Paste one into a Codex cloud task on `michaelhaber0/impex` (environment setup script: `bash scripts/codex-setup.sh`).
Each one starts from `AGENTS.md`, so Codex works under the same rules as every other agent. Replace `<...>`.

## Review the latest pull request
```
Follow AGENTS.md (role: tester and QA). Review pull request #<number> independently; do not trust its description.
1. Read the diff and the files around it. Run npm run check on the PR branch and report the exact counts.
2. Look for: behaviour the tests do not prove, missed edge cases, broken safety defaults ($0, IMPEX_AUTONOMY=ask,
   consequential tools, untrusted-text taint, credentials), regressions in code the PR touches, docs that now lie.
3. For each real problem write a failing test that shows it, on a branch codex/review-<number>, and open a draft PR
   against the PR's branch with only those tests (and a fix only if it is small and obvious).
4. Post the findings as one list: file:line, what fails, the command or input, expected vs actual. Say plainly when
   you found nothing. Add a HANDOFF.md entry. Never merge.
```

## Regression sweep
```
Follow AGENTS.md (role: tester and QA). Regression sweep of main.
1. Run npm run check and report counts. Any failure: find the commit that caused it (git bisect with the single
   failing test file) and report the commit and the cause.
2. Read the newest 5 entries of docs/agents/HANDOFF.md and the last 10 commits on main. For each change, check that
   a test exercises the new behaviour and the old behaviour it must keep. Where none does, add the test.
3. Work on branch codex/regression-sweep-<date>, open one draft PR with the new tests, add a HANDOFF.md entry with
   what you covered and what is still untested. Do not change product code unless a new test fails; then report it
   and fix only if the fix is small.
```

## Flaky test hunt
```
Follow AGENTS.md (role: tester and QA). Find flaky tests.
1. Run the unit tests 5 times: for i in 1 2 3 4 5; do npm test > run-$i.log 2>&1; done, then list every test that
   failed in some runs but not all.
2. For each one, find the root cause (time, ordering, shared temp files, ports, timers, same-millisecond names,
   platform differences). Never skip, retry or loosen a test to make it pass; fix the cause in the test or the code.
3. Prove each fix by running that test file 20 times without a failure.
4. Branch codex/flaky-<date>, one draft PR, a HANDOFF.md entry listing each flaky test, its cause and the fix.
```

## Reliability scenario from a real failure
```
Follow AGENTS.md (role: tester and QA). IMPEX did this wrong in real use: <what happened, what it should have done>.
Add a scenario to evals/reliability.ts (or a unit test, if it is not a false completion) that fails on main for
this reason, then propose the smallest fix. Run npm run check. Branch codex/reliability-<topic>, draft PR,
HANDOFF.md entry. If the cause is architectural, stop after the failing test and describe the cause in the PR.
```
