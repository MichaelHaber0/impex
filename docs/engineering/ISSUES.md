# Issues: verified bugs and unresolved weaknesses

Only things someone checked. "Checked" = read in the code or reproduced on `main` 43aa5c7 on 2026-12-03, with where.
"Reported" = taken from an audit or review document that is cited, not re-checked here. Add an item only with evidence
(file:line, command or input, expected vs actual); close it with the PR or commit that fixes it and a test that failed before.
Severity is the reporter's estimate. Older bug lists: `docs/BUGS-2026-12-01.md`, `docs/FOLLOW-UPS-2026-12-02.md`,
`docs/audit/2026-12-02-security-audit-new-surfaces.md`. Owner column: who fixes it (see `AGENTS.md` roles).

| ID | Sev | Issue | Evidence | Status | Owner |
|-|-|-|-|-|-|
| E-01 | Med | Chrome started by IMPEX inherits IMPEX's whole environment (keys), and runs `--no-sandbox` on Linux | Checked: `spawn(plan.file, plan.args, { stdio: "ignore", ... })` with no `env` at `src/browser/internal.ts:210`, `src/workspace/browser.ts:137`, `src/http/ui-check.ts:83`. No read path found by the audit | Fix in PR #20 (draft, `childEnv()`, test `chrome-env.test.ts`) | Codex reviews, Claude merges |
| E-02 | Med | Fenced shells and background processes can send what they read to any allowed host: the server allowlist holds `ntfy.sh` and `api.telegram.org`, and `IMPEX_EGRESS_PUBLIC=1` adds the public web | Checked: `deploy/impex-egress.service:7`. Reported: audit "Open" item 1 | Code in PR #20 (own proxy for fenced children, registries only); **units not installed on the server**, owner's deploy | Claude, owner deploys |
| E-03 | Med | `trust.ts` decides what counts as third-party text with a deny-list: package managers, `docker`, `node -e`, `python -c/-m`, `git log` in a foreign clone count as local, so their output does not taint the task | Checked: `FETCHES` at `src/tools/builtin/trust.ts:16` has none of them. Reported: `docs/FOLLOW-UPS-2026-12-02.md` F-4 (owner's trade-off, left in place) | Open, no test shows an exploit yet | OpenCode writes the failing tests, Codex fixes |
| E-04 | Low | `impex.mcp.json` runs `@playwright/mcp@latest`, unpinned; the Node tarball in `scripts/codex-setup.sh` is checked against a checksum file from the same host (no signature) | Checked: `impex.mcp.json:7`, `scripts/codex-setup.sh` | Open. The server avoids it with its own copy (`src/mcp/local-install.ts`) | Codex |
| E-05 | Low | Real provider "rate limit" wording is parsed from hand-written strings; no captured real refusal body is in the tests, so a changed wording silently degrades a provider to a guess | Checked: all inputs in `test/unit/limits.test.ts:61-67,107` are typed in the test (Groq, Gemini, OpenRouter shapes). Capturing real ones needs keys, so owner-run only | Open; OpenCode can build fixtures from provider docs, marked "documented, not captured" | OpenCode, owner |
| E-06 | Med | Six tests run only on Windows (the product's main platform) and are skipped in CI and Codex, both Linux; no Windows run has been recorded in `HANDOFF.md` | Checked 2026-12-03: `npm run check` on Linux: 7 skipped, 6 Windows-only (`handy`, `coding` x2, `mcp` `.cmd` shim, `pc` PowerShell, `vault-sync` sealer) + 1 non-root-only kernel fence test. `.github/workflows/check.yml` is `ubuntu-latest` only | Open; task Q1 | OpenCode |
| E-07 | Low | No test bounds the size of the always-sent tool list; CLAUDE.md says it must stay small for Groq's free ~8K tokens a minute. Only the system prompt has a guard | Checked: `test/unit/learning.test.ts:36` (`SYSTEM_PROMPT.length < 3400`); no test on serialized tool specs found by grep | Open; task Q3 measures it | OpenCode |
| E-08 | Low | Stale doc: `docs/ENGINEERING.md:8` says "about 580" unit tests; the suite has 1544 | Checked | Open, trivial | any |
| E-09 | Low | The repository (private) holds personal identifiers, against the AGENTS.md rule: a phone number in `docs/engineering-notes.md:11` and the owner's mail address in `docs/impex-status.md:20` | Checked by pattern search; values deliberately not repeated here. Matters most for OpenCode: file contents go to free hosted models | Open; owner decides whether to scrub history, files can be scrubbed now | Codex |
| E-10 | Med | A plaintext password from an old task sits in `data/tasks.jsonl` and saved sessions (outside the repo, owner's machines). Redaction cannot remove "password is X" text | Reported: `docs/BUGS-2026-12-01.md` B-11. Not checked here (agents must not read `data/`) | Waiting for the owner to rotate it and purge those lines | owner |
| E-11 | Low | In-process tools follow links after the path check; checking the opened file (`/proc/self/fd`) would close the class | Reported: security audit "Open" 3 | Open, low after PR #17 | Codex |
| E-12 | Low | Public sign-up: `/api/register` with fresh emails can use the daily Brevo allowance (no spend); the broker's `exclusive()` drops a code requested while another is being sent; a held code slot blocks reissue; password-hash queue can be kept full from many /64s | Reported: security audit "Open" 4 and 5 | Open; public AI and sign-up are not live | Codex |
| E-13 | Low | `serverKeySealer().check` reads `process.platform`, not its `platform` argument, so the Windows branch cannot be tested on Linux (harmless in production) | Checked: `src/secrets/seal.ts:59` (the function takes `platform` at line 48) | Open | Codex |
| E-14 | Info | The server has no browser, so work that must run with the PC off cannot use websites; goals made on the PC run on the server only with `where: cloud` | Reported: `docs/STATUS-done-definition.md` item 4, ADR-0100 | By design for now; bigger server and Chrome are the owner's | Claude |
| E-15 | Info | Public AI for other people cannot answer: no provider's free terms for end users are reviewed, and the model broker is off | Checked: ADR-0100 "Not done, on purpose" | Blocked on the owner | owner |
| E-16 | Low | Old side branches look mergeable: PR #9 (`codex/cloud-migration`, 12k-line archive) is still open as a draft, plus many stale `claude/project-thread-*` branches | Checked: `gh api repos/michaelhaber0/impex/pulls` | Close #9 and prune branches when the owner agrees | owner |
| E-17 | Low | Landlock ABI 5/6 features (device ioctls, signal and abstract-socket scopes) are not handled; UDP is covered only by `PrivateNetwork` | Reported: security audit "Open" 6 | Accepted risk, low | Codex |

## How to use this file
- Found something? Reproduce it, then add a row with the evidence. A guess goes to `TASKS.md` as a question, not here.
- Fixed something? Change Status to the PR and the test that failed before the fix; move the row to "Closed" below after merge.

## Closed
(none yet in this file; earlier fixes are recorded in `HANDOFF.md` and the documents above)
