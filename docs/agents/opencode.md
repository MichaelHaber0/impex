# OpenCode (independent verification: regression, stress, performance)

OpenCode Desktop runs on the owner's Windows PC, uses GitHub Desktop, and works on branch `opencode-qa`. It is the only
agent with a Windows machine, so it also covers what Linux CI and Codex cannot run. The queue is in
`docs/engineering/TASKS.md` ("OpenCode verification backlog"); known problems are in `ISSUES.md`.

## Role and boundary (owner's directive of 2026-12-03, `AGENTS.md` "Hierarchy")
OpenCode does automated regression testing, stress testing, performance benchmarking, edge-case discovery, independent
functional verification, and resource and token consumption analysis. Claude Code implements every application change.
OpenCode may add only isolated tests, reproduction cases, benchmarks and reports on `opencode-qa` branches (`test/`, `evals/`,
`docs/audit/`, `docs/evals/`, its own engineering-doc entries). It never edits `src/`, `scripts/`, `deploy/`, workflows,
`package*.json` or a safety default, and never weakens an existing assertion, unless the owner authorized that exception in
writing (`docs/engineering/DECISIONS.md`). A test-code fix (for example a flaky timing) keeps every assertion and is called out
in the PR for review. Every finding uses the `ISSUES.md` format: severity, evidence, expected vs actual, acceptance criteria.

## Read this before the first session: privacy
**Free hosted models may log your prompts and train on them.** Everything OpenCode reads or runs (file contents, command
output, error text) is sent to the model's provider. Therefore:
- Work in a **separate clean clone** (for example `C:\dev\impex-qa`, outside OneDrive), never in the owner's live IMPEX folder.
  The live folder has `.env`, `data/` (memory, conversations, customer lists), `impex.mcp.json` with local settings and keys.
- The clone must have no `.env`, no `data/`, no key files. Never create them, never paste a key, token, password, email
  address, phone number, server address or customer record into a prompt, a test or a file. Do not `cat`/print environment variables.
- Never run commands that start IMPEX or use real accounts (`npm start`, `agent`, `app`, `serve`, `telegram`, `email`,
  `business`, `sync`, `test:live`, `eval -- --live-groq`). `npm run check` is safe: offline, sandboxed (`test/temp-sandbox.ts`).
- The repository is private, but its source goes to the model provider you chose; a few committed files still hold personal
  identifiers (ISSUES E-09). If a task does not need a file, do not open it.
- Give OpenCode its **own** provider keys, never IMPEX's: IMPEX runs on the same kinds of free tiers (Gemini, NVIDIA) and its
  router learns limits from refusals, so shared keys would let QA load starve the product.

## Models (UNVERIFIED: names as given by the owner on 2026-12-03)
Nothing below was checked against the providers. Before relying on a model, check its **current** terms (data use,
logging, training), rate limits, context size, tool-calling quality and whether "free" holds. IMPEX's own scout already
treats NVIDIA-hosted free models as evaluation-only (`CLAUDE.md`, ADR-0089): read the terms before using one for real work.

| Model | Provided via | Suggested use (a hypothesis to test, not a fact) | Verify first |
|-|-|-|-|
| Kimi K3.1 Pro | NVIDIA | audit and review of hard diffs (governor, trust, fence, router) | terms (evaluation-only?), limits, tool calls |
| GLM 5.3 Free | AIHubMix | second opinion on audits; test writing | what "free" covers, limits, logging |
| Gemini 4 Hydrogen | Google Gemini API | long-context reading (docs vs code consistency) | free-tier data use, context size, limits |
| DeepSeek V4.1 Flash Free | OpenCode | bulk work: run suites, triage logs, mechanical tests | logging, limits, accuracy on TypeScript |
| built-in free OpenCode models | OpenCode | quick lookups only | which exist today, terms |

Rules for any of them: a model's statement is never evidence; run the command and quote the output. A finding that matters
(safety, security) needs a second model or the owner's agents to reproduce it. Record which model produced what in the
HANDOFF entry, and what you found out about the models themselves in `docs/engineering/STATUS.md` ("Agents").

## First task (paste into OpenCode)
```
You are an independent verification engineer for IMPEX (branch opencode-qa); Claude Code implements all application changes. Read AGENTS.md, then docs/engineering/STATUS.md,
TASKS.md (your backlog), ISSUES.md and the newest HANDOFF.md entries. Obey the privacy rules in docs/agents/opencode.md:
no secrets, no .env, no data/, no customer data; never start IMPEX; only offline commands.

Task Q1, Windows baseline.
1. Confirm the clone is clean (git status), on Node 24 (node -v), branch opencode-qa created from the latest origin/main.
2. npm ci --ignore-scripts (no Electron), then npm run check. Save the full output to a file outside the repo.
3. Report exact counts: tests, pass, fail, skipped, cancelled, todo; each evaluation's score; wall-clock time. Compare with
   the last Linux numbers in docs/engineering/HANDOFF.md (1522 tests, 1515 pass, 0 fail, 7 skipped on 2026-12-02).
4. For every failure or skip: test name and file, the error text, whether it is Windows-specific (re-run that file alone twice),
   and your best root-cause guess marked as a guess. Do not skip, loosen or retry any test to make it pass.
5. List the tests that only run on Windows (grep process.platform in test/unit) and say which ran and passed.
6. Do not change application code. Commit only your report as docs/audit/<date>-windows-baseline.md, add a HANDOFF.md
   entry and update TASKS.md Q1, then open a draft PR from opencode-qa. Never merge.
Report to the owner: counts, failures, and the three most important things you could not verify.
```

## Other prompts
Regression sweep (what the owner's agents merged lately):
```
Follow AGENTS.md (role: verification). Run npm run check on latest main and report exact counts. Read the newest 5 HANDOFF.md entries
and the last 10 commits on main. For each change, check that a test exercises the new behaviour and the old behaviour it must
keep. Where none does, write the test on branch opencode-qa/regression-<date>; if a new test fails, report it (file:line, input,
expected vs actual) and do not fix application code; file an ISSUES.md row. Draft PR, HANDOFF.md entry listing what is still untested.
```
Flaky hunt:
```
Follow AGENTS.md (role: verification). Run the unit tests 5 times (npm test, each to its own log) and list every test that failed in
some runs but not all. For each, find the root cause (time, ordering, shared temp files, ports, timers, same-millisecond names,
platform). Never skip, retry or loosen a test. Prove a fix by running that file 20 times clean. Fix test code only, keeping every
assertion; report product causes to Claude Code via ISSUES.md. Branch opencode-qa/flaky-<date>, draft PR, HANDOFF.md entry.
```
Claim check (verify what another agent says it did):
```
Follow AGENTS.md (role: verification). Take the claim "<claim from a PR, HANDOFF entry or docs/capabilities.md>". Find the code and the test
that should prove it. Check that the test fails when the behaviour is broken (change the code in a throwaway copy, never commit
it). Report: proven, not proven (what is missing), or false, each with the commands you ran. Add the missing test if you can; file false or unproven claims as ISSUES.md rows.
```
