# Engineering status

Where IMPEX stands for the three coding agents. Facts only; "verified" means a command someone ran, quoted with its result.
Keep it to one screen: history goes to `HANDOFF.md`, bugs to `ISSUES.md`, work to `TASKS.md`, decisions to `DECISIONS.md`.
Last updated 2026-12-24 against `main` 1c32542 by the deploy thread (checks, what runs where; the open pull requests are of 2026-12-22, the
benchmark is still the one of 2026-12-13). Update it whenever one of these facts changes.

## Team
| Agent | Role | Where it runs | Branch |
|-|-|-|-|
| GPT (executive manager) | Sets priorities, issues one directive per cycle, accepts results only with a passing controller check and an independent audit; read-only (ADR-0106, `docs/exec/README.md`) | owner's PC, Codex CLI with the ChatGPT sign-in, `npm run executive` | none (reads only) |
| Claude Code Cloud | Chief engineer and lead engineer, sole owner of application-code implementation: architecture, features, bug and security fixes, optimization, integrations, ADRs, final technical decisions; evaluates and acts on the others' findings | cloud | `claude/<topic>` |
| Codex Cloud | Independent verification: code review, security audits, architecture analysis, logic errors, regression and reliability findings, verification of fixes; automatic PR review is on; tests, reproductions and reports only | cloud (Linux, no internet) | `codex/<topic>` |
| OpenCode Desktop | Independent verification: regression, stress and performance tests, benchmarks, edge cases, functional checks, resource and token analysis; tests, reproductions, benchmarks and reports only | owner's Windows PC, free hosted models | `opencode-qa` (and `opencode-qa/<topic>`) |
| Owner (Michael) | owns IMPEX; merges, deploys, spending, live accounts, `.env`, `data/`; can stop or redirect everything (`docs/exec/OWNER_RULES.md`) | | |

Structure since 2026-12-03 (owner's Permanent Lead Engineer Directive, `CLAUDE.md`, `AGENTS.md`): one implementation owner,
two independent verifiers. It replaced the earlier split where Codex was tester and then reliability engineer who fixed bugs.
Neither verifier changes application code without the owner's written exception (none granted so far; see `DECISIONS.md`).
Not covered by anyone: live-provider checks and anything needing real keys or accounts (owner only).

## Build and checks (GitHub Actions on `main` 1c32542, 2026-12-23)
- `npm run check`: 3,705 tests. Linux 3,697 pass, 0 fail, 8 skipped (10 min with the evals); Windows 3,681 pass, 0 fail, 24 skipped (15 min).
  The real window with a real IMPEX on Windows (`npm run check:window`, job `window`): 11 of 11 steps.
  Typecheck clean; the seven evals pass (reliability 50/50, questions 81/81, planning 25/25).
- Skipped on Linux: what needs a real Windows (`.cmd` shim, account sealer, PowerShell). Skipped on Windows: mostly tests that need symbolic links (E-11, E-403, E-432, E-437, E-441).
- CI: `check.yml` (Linux) on every pull request and push to `main`; `windows.yml` on pushes to `main` and on pull requests that touch
  Windows-sensitive code; `opencode-review.yml` comments on ready pull requests and never blocks. Node 24.13 or newer (Node 22 cancels many tests).

## Benchmark baseline (2026-12-13, main a1ed6ad + benchmark; details `docs/benchmark/RESULTS.md`, gates `docs/benchmark/GATES.md`)
- `npm run benchmark`: 368 cases, weighted 90.8 with the live record (92.5 over measured cases; mocked only 85.3 / 95.5). Target 95, each category 90: not met.
- Live on free keyless models in a container: everyday jobs 15 of 20 (2026-12-22 and 12-23: 14, 11 and 13 of the 18 that can be tested without a key, `docs/evals/everyday-live-2026-12-2*.md`; 14 questions nobody had fixed for: 11, `everyday-fresh-live-2026-12-23.md`), playbooks 2 of 8 (E-420: no private-safe model left for business data). Gates met in suite: false completion, duplicates, unauthorised actions, cross-user, $0. Open P1: E-400, E-403.

## Acceptance tests and capability inventory (mocked run of 2026-12-23; the live column from the PC's runs)
- `npm run acceptance`: the owner's 15 end-to-end tests: 4 passing mocked (8, 11, 13, 14), 10 partial (1, 2, 3, 4, 5, 6, 7, 9, 10, 12), 1 pending (15). None is
  live-verified; live "partial": website (1), notification (2), memory (10). `docs/acceptance/RESULTS.md`.
- Live verification of a deploy (ADR-0288): `npm run live:verify` (`docs/live-verification.md`) runs on the PC after a deploy; results in
  "Verified capabilities vs not" below and in `docs/evals/`.
- `docs/capabilities.json`: 75 capabilities in five classes, checked by `test/unit/acceptance.test.ts`.

## What runs where (2026-12-27 03:40 UTC, from the deploy reports; `HANDOFF.md`)
| Where | Runs `main` | Since (UTC) | Way back |
|-|-|-|-|
| Owner's PC (folder `impex-core` on the Desktop, no longer under OneDrive; Node 24.24) | bef5c59 | 2026-12-27 01:24 | quit the window, `git reset --hard 4c88a41c` in that folder, move `data\self-heal` aside, start again. Copy of `.env` and `data/`: `pc-predeploy-20261227T012333Z` in the PC's backups folder |
| Server, owner's agent (`impex.service`) | 94507ab | 2026-12-27 09:53 | by itself (updater), or the release folder `owner-82e54c0cb19d` before it; `.env` stays as it is |
| Server, public iMessage line and its broker | 273d91a | 2026-12-26 22:52 | `"line"` on df7c4370 in `deploy/live.json`, by the updater |
| Server, public website (`impex-public.service`) | 94507ab | 2026-12-27 09:54 | by itself (updater); public AI is off there, its broker is still 0cbd3cd |

- **"Not deployed" in an older row, entry or pull request is out of date when its change is on `main` before these commits.** Check:
  `git merge-base --is-ancestor <commit> <what runs there>`. Deployed is not live-verified: see "Verified capabilities vs not".
- **Deploys to the owner's agent on the server without the PC (ADR-0409): works since 2026-12-25** (first one: PR 282, df7c4370, live 07:39Z, away about 50 s). A pull request with `[live]` in its title that names a green commit in
  `deploy/live.json`, merged on the owner's yes. That file says what the server runs, not the table above. Releases made that way lie in `/opt/impex-releases`.
- The owner's private iMessage number is shut off for good (owner, 2026-12-26; disconnected 23:09 UTC, on the server and the PC). Only the public number runs.
  On the owner's agent `GET /v1/photon` says "disconnected" and an unsigned `POST /photon/webhook` answers 404: that is right. Never reconnect it; after a
  restore of an older data backup, disconnect it again.
- Server (956 MB of RAM): each release is a new folder, chosen by the systemd drop-in `impex.service.d/98-photon-release.conf`. `~/impex` holds
  only the shared `.env` and `data/`; copying code there changes nothing that runs. IMPEX is capped at 600 MB plus 256 MB of swap
  (`deploy/impex-memory.conf`). No Chrome, so `site_check` reads files only (E-735). One change at a time: a second one can run it out of memory.
- `IMPEX_HTTP_HOSTS` on the server must name both public hosts, or the iMessage webhook is refused with 421 and the line goes silent.
- Calls: the server says it has no voice of its own (Piper takes about five times as long as the speech lasts there), so the phone speaks.
- PC: neither IMPEX nor Ollama starts with Windows (both switched off in Task Manager, IMPEX since 2026-12-03; E-1555). Start them with the Desktop
  shortcut, not from a remote session's shell. The window brings IMPEX back when it ends (ADR-0381; tried there twice on 2026-12-24).
- `IMPEX_SELF_IMPROVE` is on on both machines (code default off). On the PC IMPEX edits its own live checkout (02:00, or when asked); an open
  change set (`data/self-backups/current`) stops a fast-forward. Save its `git diff` to the backups folder, undo the set the way `self_undo`
  does, then update.
- Business OS in dry run: nothing sent, not live; no `IMPEX_SALES*` line is on (checked at each deploy). Readout of 2026-12-05
  (`docs/evals/saunders-readout-2026-12-05.md`): switched on that day it would have emailed nobody; past customers wait for the owner's
  marketing-use confirmation, template 4 is not approved.
- Executive controller (ADR-0106): a separate checkout on the PC (`impex-executive`, Claude's work in `impex-executive-work`), run by the
  scheduled task "IMPEX Executive" and watched by "IMPEX Executive Watchdog" (every 10 minutes; never overrides the owner's stop or pause).
  Not part of the deployed app; cycles are in `docs/exec/reports/`. Whether the tasks are registered is not checked here.
- Deploys are the owner's call and are done with a backup and rollback script; never copy `.env` or `impex.mcp.json` to the server.

## Open pull requests (2026-12-22; drafts of threads that are working now are not listed)
| PR | What | State |
|-|-|-|
| #135 | `codex/universal-excellence`: bounded task-specific quality review | open since 2026-12-11, changes application code, needs a decision |
| #83 | `codex/owner-only-restart`: an explicit operator restart | open since 2026-12-06, changes application code, needs a decision |
| #29 | `opencode-qa`: audit, benchmarks and findings, no product code | open since 2026-12-03 |
| #32, #40, #42 | documents of 2026-12-03 (engineering state, reviewer hand-off, reviewer directive) | outdated by later merges; close when the owner agrees |
| #9 | `codex/cloud-migration`: 12k-line archive from an early Codex run | **do not merge**; close when the owner agrees |

## Verified capabilities vs not
Verified by offline tests and evaluations only (no real accounts): everything in `docs/capabilities.md`.
Live-verified 2026-12-03 on keyless free models (no key, mock mailbox): the eight business playbooks, 7/8 with PR #46 (`npm run eval:playbooks:live`, `docs/evals/playbooks-live-2026-12-03.md`).
Live-verified 2026-12-04/05 on keyless free models (S-01, `docs/evals/live-proof-2026-12-05.md`): 15 of 20 everyday jobs passed every run (clean a CSV into .xlsx, draft a reply, reminder, shopping list, remember and recall, mortgage, date math, plan dates, sandbox script, weather, exchange rate, fact with source, translate to Word, budget sheet, summarise a page); flaky: send-email, research-doc, inbox-triage, compare-prices; not passed: presentation (E-96); not run: PDF summary (needs the PC). Playbooks 5/8 on 2026-12-05. Web search from a datacenter IP mostly fails (E-95).
Live-verified on the PC 2026-12-22 with its own free keys (`npm run live:verify`, `docs/evals/live-verify-2026-12-22.md`): on 04699b3 the website test PASS in 793 s (2 builds, 2 site checks, $0) after three FAILs on older commits; on 5889026 the research test PASS (314 s); on c52ee8c node, doctor, health, sign-in and the notification row PASS, `owner-emails` FAIL (not set there), Groq's private form FAIL (empty reply). Each once: a pass, not a rate.
Live in a cloud container 2026-12-24 on keyless free models, branch of PR 210 (`docs/evals/live-site-2026-12-24.md`): the website request PASS in 840 s and, on the newest code, 216 s; of eight small apps the newest is a full pass (27 min), two more worked but fell short. Not the PC, no rate.
Live-verified on a real phone 2026-12-23 04:13-04:22Z, public iMessage line (`HANDOFF.md`, E-1304): "Read" shows (8 of 8 marks taken) and a reminder arrived 1.5 s after it was due. On the owner's line the mark is unproven, and some replies are never confirmed as delivered (E-1305).
Live-verified 2026-12-24 in a cloud container on keyless free models with invented people, both lines (ADR-0387, `docs/evals/recall-2026-12-23.md`): what was said weeks ago comes up by itself. Not on the server, the PC or a phone, and not with Groq or Gemini.

Live on the server 2026-12-25, public iMessage line on 8815500c and then df7c4370: made-up voice notes (15 s and 300 s), a 12-megapixel picture and a PDF went through its own ffmpeg and pdftotext under the 180 MB limit; three real answers delivered on the first of the two (3.3, 3.5 and 23.5 s). Not seen there with a real message yet: a voice note, a picture, a PDF, a call, the weather.
Live-verified 2026-12-23/24 in a cloud container, public iMessage line with invented people on four keyless free models (PR 205, `npm run eval:talk:live`, `docs/evals/public-talk-2026-12-23.md`): 570 of 578 checks in seven runs, half of the answers within 6 to 8 s (37 s in one slow hour); reminders, files, jobs, weather, forgetting and a model limit judged by what was really there. A pretend phone stood in for Photon; the server's Groq and Gemini were not part of it.
Not live-verified (owner access needed): Business OS with real Brevo/Gmail/web research, the paid help from Claude (ADR-0401: built, never
used, waits for the owner's key; E-1892), studio voice, Twilio, ElevenLabs, a completed OAuth sign-in, a real sign-up, rollback after a failed self-restart,
real-provider quota wording (ISSUES E-06). Public AI for other people is **off** by design (ADR-0100): it waits for the owner's
review of one provider's free terms and for the model broker to be switched on.

## Agents (what we know about each; fill in with evidence)
- OpenCode models and their limits, privacy terms and quality: **unverified** (list in `docs/agents/opencode.md`). Record what you
  check here, with the date and the source.
- Codex: environment setup `bash scripts/codex-setup.sh`, internet off; reviews every ready PR with the rules in `AGENTS.md`.
