# Tasks

One owner per row. Claim a task here (edit your row in your own branch's first commit, or ask in the PR) before you change
files for it; do not start a task another agent holds. Status: `todo`, `doing`, `review` (PR open), `done` (merged, with the
evidence in the Evidence column), `blocked` (name what for). A task is `done` only with evidence: a command and its result,
or a merged PR. Keep rows short; the detail belongs in the PR, `HANDOFF.md` or `ISSUES.md`.
Assignment is by `AGENTS.md` roles: Claude builds, Codex fixes and secures, OpenCode proves and measures, the owner decides.

## Doing and in review
| Task | Owner | Status | Evidence / next |
|-|-|-|-|
| Fenced egress proxy and Chrome without keys (E-01, E-02) | Claude | done (code) | PR #20 merged; owner deploys the server units |
| Standing go-aheads for business playbooks (ADR-0105) | Claude | done (code) | PR #21 merged as 4f946f5; not deployed |
| Multi-agent coordination docs (this setup) | Claude | review | branch `claude/project-thread-hhq8d5` |
| Goals durability, onboarding, security follow-ups | Claude (separate threads) | doing | no PR yet on 2026-12-03 |

## OpenCode QA backlog (priority order, each from a checked weakness)
Rules: work on `opencode-qa` or `opencode-qa/<topic>`, report with evidence, change test code only (product bugs go to
`ISSUES.md` for Codex, design problems to Claude). Prompts: `docs/agents/opencode.md`. Privacy rules there apply to every task.

| # | Task | Why (evidence) | Done when |
|-|-|-|-|
| Q1 | **Windows baseline.** Run `npm run check` in a clean Windows clone; list every failure and skip; confirm the 6 Windows-only tests run and pass | E-06: nobody has run them since CI and Codex are Linux; the product's main platform is Windows | Report in `docs/audit/<date>-windows-baseline.md` with counts, each failure's file and error, re-runs; a HANDOFF entry |
| Q2 | **Prove the safety invariants are guarded.** In a throwaway copy, break each rule of `AGENTS.md` "Code Review Rules" (autonomy default `ask`, a sending tool marked `read_only`, web text no longer tainting, a bypass of `governor.ts`, a tool done without evidence) and confirm a test or evaluation fails | The rules exist; whether tests actually pin them is unmeasured. A guard that does not fail when broken is a finding | Table rule -> test that failed (or "none"); a new test for each unguarded rule on a branch |
| Q3 | **Token and latency budget of a model call.** Measure the serialized tool list and system prompt IMPEX sends for typical requests (chat, email, coding, files) with `FakeProvider`; time `npm test` per file and list the 20 slowest | E-07: only the system prompt length is guarded (`learning.test.ts:36`) while Groq's free tier allows about 8K tokens a minute; the suite takes about 90 s | Numbers per request type, the 20 slowest tests, a proposed budget test; no product change |
| Q4 | **Flaky hunt on both platforms.** Run the unit tests 5 times on Windows (and WSL if present); list tests that fail sometimes | The Telegram test flaked before (F-6); several tests use ports, timers and temp folders | Each flake with root cause, fixed in test code only, proven by 20 clean runs of that file |
| Q5 | **Untrusted-text taint edge cases (E-03).** Write failing tests showing which commands in `commandIsThirdParty` wrongly count as local (`npm install`, `npx`, `pip install`, `docker pull`, `node -e`, `python -c`, `git log` in a foreign clone) | `trust.ts:16` is a deny-list; Codex needs failing tests to fix it with proof | Tests that fail on `main` for the stated reason, in a draft PR for Codex to add the fix to (never merged red, never skipped), listed in `ISSUES.md` |
| Q6 | **Claim audit of `CLAUDE.md` "Status".** Pick the 10 most safety- or money-relevant claims (governor allow/ask, `$0` budget, excluded domains, no replay of sends, emergency stop, directives only from the owner's own message, model gate price 0), find the test for each, and mark proven, partly or unproven | The Status paragraph asserts a great deal; "Not live-verified" lists only some gaps | A table in `docs/audit/`, new tests for the unproven ones |
| Q7 | **Stress and steering.** Using offline fakes: many concurrent sessions and `POST /v1/steer` messages, a long task cancelled mid-tool, background processes at their limits, 1000 queued scheduler jobs, `scripts/load-public.ts` on the public service (fair queue, per-account limits) | The execution engine (ADR-0095) and the multi-tenant `JobQueue` (ADR-0096) were tested one case at a time; limits under load are not recorded | Latency and failure numbers, any lost or duplicated work (a side-effect repeated is P1), in `docs/audit/` |
| Q8 | **Real quota wording fixtures (E-05).** Collect each free provider's documented rate-limit and quota error bodies (Groq, Gemini, OpenRouter, Cerebras, Mistral, NVIDIA, OVH) and feed them to `parseRateMessage`; mark each fixture "documented" or "captured" | Parsing is tested on hand-written strings only | Fixtures and tests; the ones that parse wrongly listed; captures from real runs are the owner's job, say which are missing |
| Q9 | **Docs match code.** Check `docs/` and `CLAUDE.md` numbers and commands against reality (test counts, `npm run` scripts, ADR numbers, file paths) | E-08: `ENGINEERING.md` says about 580 tests, the suite has 1544 | A list of stale statements with the true value; trivial fixes made |
| Q10 | **Offline autonomy benchmark.** Extend `evals/` with scenarios that measure completion, wrong "done" claims and duplicate side effects across the five evaluations; record a baseline | The evaluations pass 31/31 and 8/8 today; a baseline plus harder cases shows regressions | New scenarios failing for a stated reason on `main` or passing as the baseline, documented in `docs/evals/` |

Live benchmarks (real models, real accounts) are the owner's: OpenCode never needs a key for IMPEX.

## Codex reliability queue (proposed 2026-12-03; Codex or the owner confirms)
| Task | Owner | Status | Notes |
|-|-|-|-|
| Review PR #21 with the Code Review Rules | Codex | done | two review rounds, 6 findings fixed and resolved; the third run hit the Codex usage limit |
| Fix E-03 once Q5's tests exist | Codex | blocked | on Q5 |
| Scrub personal identifiers from files (E-09) | Codex | todo | files only; history is the owner's call |
| Pin `@playwright/mcp` and verify the Node tarball signature (E-04) | Codex | todo | must keep `src/mcp/local-install.ts` working on the server |
| Recovery checks: goals, scheduler, Telegram standby, vault sync after a kill mid-write | Codex | todo | prompt "Error recovery" in `docs/agents/codex-prompts.md` |
| Audit leftovers E-11, E-12, E-13 | Codex | todo | small, each with a failing test first |

## Owner decisions waiting
Saunders go-live, template approval and consent; provider terms review for public AI (E-15); bigger Oracle server; merge and
deploy words for PR #21 and the PR #20 server units; close PR #9 (E-16); rotate and purge the old password (E-10); the Codex environment
(setup script `bash scripts/codex-setup.sh`, internet off).

## Done (recent, from merged PRs)
| Task | Evidence |
|-|-|
| Codex cloud setup, `npm run check`, shared AGENTS.md | PR #11 |
| CI runs `npm run check` on every PR; server browser tool survives a config overwrite | PR #12 |
| Free-model fallback and quota hardening (ADR-0102) | PR #13 |
| Code Review Rules for Codex; Windows path to local Playwright | PR #14 |
| Business playbooks (ADR-0101) | PR #16 |
| Security audit of fence, broker, public sign-in (8 fixes) | PR #17, `docs/audit/2026-12-02-security-audit-new-surfaces.md` |
| Codex's regression sweep and the 6 failures that only showed in its cloud | PR #19; `npm run check` 1522 tests, 0 fail |
| Model broker, cloud goals, Telegram standby (ADR-0100) | PR #10 |
