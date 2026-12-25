# Tasks

One owner per row. Claim a task here (edit your row in your own branch's first commit, or ask in the PR) before you change
files for it; do not start a task another agent holds. Status: `todo`, `doing`, `review` (PR open), `done` (merged, with the
evidence in the Evidence column), `blocked` (name what for). A task is `done` only with evidence: a command and its result,
or a merged PR. Keep rows short; the detail belongs in the PR, `HANDOFF.md` or `ISSUES.md`.
Assignment is by `AGENTS.md` roles (owner's directive of 2026-12-03): Claude Code implements every application change; Codex reviews, audits and verifies fixes; OpenCode tests, stresses and benchmarks; the owner decides.

## Doing and in review
| Task | Owner | Status | Evidence / next |
|-|-|-|-|
| IMPEX for Windows as a download that updates itself at every start (ADR-0412, E-2110, E-2111) | Claude | review | branch `claude/project-thread-1og5wy`, draft PR 270; `pc-app` test, `scripts/check-pc-app.ts` in CI; owner's yes 2026-12-24 23:15Z; next: merge, first release, then the button on the site |
| Claude Opus 5.6 and Sonnet 5.6 on the owner's organization key, never $100 in total, asked only where the free models fail (ADR-0401, ADR-0402, E-1890..E-1895, E-1900..E-1909) | Claude | review | branch `claude/project-thread-4ky1uc`, draft PR; `paid-*` and `sync-claude` tests; mocked only; next: independent review, merge and deploy on the owner's word (egress unit on the server is a root step), then he enters the key and one small call is compared with the Console (E-1892) |
| The server fetches approved releases itself, without the PC (ADR-0409, E-2090) | Claude | doing | PR 268 merged (ff82fc41), installed on the server 2026-12-24 23:02Z; next: first deploy without the PC, then the public iMessage line as a second target |
| Small release after PR 206: files that never end, what a web page could take through the browser tool, a window that restarted itself (E-1767..E-1769, E-1754 first part, E-1940, E-1941, E-1960..E-1964) | Claude (deploy thread, security thread) | review | branch `claude/project-thread-t0uwg2`, draft PR 211; `endless-files`, `opened-files`, `browser-hands-out-e1754`, `browser-saves-e1940`, `desktop-changes` tests, `npm run check:window`; next: independent review, then the owner's word |
| IMPEX on the PC starts whatever its old process number is now, comes back by itself, and leaves a line at every end (ADR-0381, E-1550..E-1559, E-1710..E-1729, E-1740..E-1744, E-1765, E-1766); the deploy record of #10 to #15 | Claude (deploy thread) | review | PR 206 merged (1c32542) 2026-12-23; `start-and-end`, `desktop-keeper`, `desktop-address`, `relaunch`, `autostart` tests; real window on a Windows runner (`npm run check:window`); next: finish the deploy (cut off when the PC went offline), then kill IMPEX once on the PC and see it come back |
| Clear the open P1 rows and the faults of the live free-model runs (ADR-0335, E-1280..E-1299, E-1390..E-1399) | Claude | review | PR 192 merged (6912762) and deployed to the PC and the owner's server line 2026-12-22; second part PR 198 merged (04699b3) and deployed to both the same day; the website test then passed on the PC (793 s, `docs/evals/live-verify-2026-12-22.md`); next: E-320 and E-420 |
| Free model limits on the owner's and the public line; ChatGPT through the owner's sign-in (ADR-0355, 0356, E-1360..E-1370) | Claude | review | branch `claude/project-thread-c7rct8`, draft PR; `model-limits-e1360`, `public-model-limits`, `second-opinion` tests; next: owner's merge, deploy to both lines |
| The owner's features on the public iMessage line: calls, voice notes, iPhone, longer and repeating jobs, files (ADR-0345, E-1320..E-1323) | Claude | review | PR 195, contains PR 194; `test/unit/public-line-abilities.test.ts`; merged as 7f00cdb2 and live on the public line since 2026-12-22 (`HANDOFF.md`); next: the owner's test on a real phone (call, reminder, iPhone shortcuts) |
| The owner's iPhone through Shortcuts, no computer (ADR-0316, E-1203..E-1205; replaces closed PR 186) | Claude | review | branch `claude/project-thread-si791c`, draft PR; `test/unit/iphone-jobs.test.ts`; pretend iPhone only; next: merge and deploy on the owner's word, then the live check E-1204 |
| Project Omni, first part: live call from an iMessage link, voice notes on request, capability, Photon, competitor and voice documents (ADR-0320, ADR-0321, E-1220..E-1222) | Claude | review | branch `claude/project-thread-wdb1oq`, draft PR; `call-desk`, `call-words`, `photon-voice-wish`, `speak-long` tests; real browser and speech, scripted model; next: deploy on the owner's word, one real call |
| Public iMessage line: large voice notes, and the switch to main rehearsed there and back (ADR-0340, E-1170, E-1300..E-1303) | Claude | done, on the server | PR #191 merged; switched 2026-12-22 04:58Z (`HANDOFF.md`); `model-broker-media.test.ts`, `public-media-reminders.test.ts`, `node scripts/rehearse-public-line.ts`; next: a reminder and a voice note from a real phone |
| Public iMessage line under load: load test and root-cause fixes (ADR-0305, E-1160..E-1170) | Claude | review | branch `claude/project-thread-k6nxx9`, draft PR on top of PR 163; `npm run load:imessage`, `test/unit/public-line-load.test.ts`; simulated only; next: a measured run on the server (owner) |
| Texts on the owner's iMessage line that are never confirmed as delivered (ADR-0383, E-1305, E-1630..E-1637) | Claude | review | PR 208 merged (1c32542) 2026-12-23; `test/unit/photon-confirmation.test.ts`; mocked only; next: finish the deploy, then `imessage_status` shows what Photon says about the 21 old texts |
| Interrupted tasks go on by themselves after a restart, nothing outside done twice (ADR-0301, E-1140..E-1146) | Claude | review | branch `claude/project-thread-q903fk`, contains PR 182; `test/unit/resume.test.ts`, `failure-injection.test.ts` (real kills); not live, not deployed |
| Live-verification runbook for the PC after a deploy: one table, three live acceptance tests again (ADR-0288, E-1020..E-1025) | Claude | review | branch `claude/project-thread-r43f5h`, draft PR; `test/unit/live-verify.test.ts`; `npm run live:verify -- --quick` ran in a container; never run on the PC, needs the owner's deploy word |
| Business analyses on real-shaped exports: column names and map, title lines, Debit/Credit, dates, shop line items, `ledgerSign`, competitor prices and renames (plan item 8, E-850..E-852, E-854, E-970..E-973) | Claude | review | branch `claude/project-thread-9w33u6`; `test/unit/bizops-exports.test.ts`; synthetic fixtures only, no real export (E-856 stays owner-side) |
| Weak models never give the last word: record-led reply, strong-first after a tool step, goal program gate (plan item 6, ADR-0285, E-99, E-325, E-374, E-950, E-951) | Claude | review | branch `claude/project-thread-9n2kkm`; `test/unit/{weak-last-word,goal-program-check}.test.ts`, 2 `eval:reliability` scenarios; mocked only, not deployed |
| Plan item 3: a free private-safe route that fits (small-window requests, ADR-0282, E-255, E-419, E-420; E-920..E-924) | Claude | review | branch `claude/project-thread-n9bpj6`, draft PR; `test/unit/small-window.test.ts`, `prompt-size.test.ts`, `eval:playbooks --small-window`; mocked only; next: Groq live check on the PC |
| Lookups that print others' text taint the task (E-175 as E-1030), tool input help (E-327 as E-1031), vault hardening proposal (E-444, ADR-0289) | Claude | review | branch `claude/project-thread-q9lirj`, draft PR; `taint-lookups.test.ts`, `tool-input-help.test.ts`; mocked only; E-444 is words only, waits on the owner |
| Plan item 2: safety code and paths the tools may not write (E-441, E-445, E-446, E-326; E-910..E-914; ADR-0281) | Claude | review | draft PR #165, branch `claude/project-thread-b7ne6d`; `test/unit/protected-writes.test.ts`, benchmark `security.writing-tools-never-change-safety-code`; mocked only, not deployed |
| Plan item 5: MCP schemas, child env, MCP OAuth private addresses, sign-in (async scrypt, Host allow-list, proxy warning), redacted session archives (ADR-0284, E-442, E-443, E-447, E-449, E-457) | Claude | review | branch `claude/project-thread-6yfglu`; `test/unit/hardening-e442-e457.test.ts` 11 tests, red on febbc70; mocked only; next: Codex review, owner merges |
| Public iMessage line into git and hardened (plan item 4, ADR-0283, E-213, E-214, E-450..E-452, E-930..E-932) | Claude | review | branch `claude/project-thread-qn2ums`; `test/unit/public-{line-hardening,imessage-line}.test.ts`; mocked only; parity with the server folder unverified |
| Boot test for `serve.ts` with no network, start-up time and default request size (E-414) | Claude | review | branch `claude/project-thread-wi3f7z`, draft PR; `test/unit/serve-boot.test.ts`, tests only; numbers in the E-414 row |
| Invented and unbound recipients: E-256 (P1), E-131 (plan item 1 of 2026-12-16; ADR-0280, E-900..E-907) | Claude | review | branch `claude/project-thread-b2dem4`; `test/unit/recipients-e256-e131.test.ts`, reliability `invented-recipient-*`; mocked only; next: Codex review, owner merge |
| Coverage gate on four critical modules, dead files, settings rows (plan 2026-12-16 item 7: E-417, E-414, E-415) | Claude | review | branch `claude/project-thread-ukvbhc`, draft PR; four new test files, all four modules 95% or more branches; tests and deletions only |
| Memory, research engine, business review package, lessons from fixed mistakes, cross-project links (ADR-0255..0259, E-790..E-817) | Claude | review | branch `claude/project-thread-s5fvmd`; `test/unit/{memory-topics,public-memory-lifecycle,research-engine,corrections,memory-links}.test.ts`, `test/unit/business-os/review-package.test.ts`; mocked only, not deployed |
| Proactive missions, smart notifications, self-healing, standing authorizations (ADR-0240..0244, E-700..E-729) | Claude | review | branch `claude/project-thread-l0zegl`; `courier`, `missions`, `authz`, `recovery`, `proactive`, `notify-restart` tests incl. real SIGKILL; mocked, not deployed, not live-verified |
| Build the public IMPEX landing page | Codex | review | Owner requested the page. Branch `codex/public-landing-page` |
| One-shot website and app builder with a real-browser quality engine (ADR-0245..0248, E-730..E-740, closes E-490) | Claude | review | branch `claude/project-thread-plng71`; draft PR; `test/unit/sitebuilder-*.test.ts`; real headless Chrome, scripted model, nothing live or deployed |
| Acceptance tests (the owner's 15) as runnable checks, machine-readable capability inventory, multi-user and idle checks (ADR-0260..0262, E-820..E-822) | Claude | review | branch `claude/project-thread-gpxxbx`; draft PR; `npm run acceptance`, `test/unit/acceptance.test.ts`; mocked only, nothing live |
| Observers: watch-only connections, Canvas first, QR and API pairing (ADR-0186, E-384..E-387) | Claude | review | branch `claude/project-thread-ijg4p7`; `test/unit/observer*.test.ts`; mocked only, no live service |
| Downloadable Windows app controlled from iMessage (ADR-0180, E-300 to E-303) | Claude | doing | branch `claude/project-thread-cd0p62`; milestone 1 relay + pairing `test/unit/devicelink.test.ts` 14/14; next: device runtime (E-301, E-302), packaging (E-303) |
| Backlog sweep 2026-12-11: start with Windows (E-362), private memory notes (E-93 part), old opt-outs (E-79), hermetic git tests (E-132 part), iMessage status in the web chat (E-357) | Claude | review | branch `claude/project-thread-gr7n6v`, ADR-0184; five new test files, `npm run check`; next: independent review, owner runs `business import-optouts` and presses the autostart buttons |
| Tool contract, per-task cost cap, memory expiry/export, skill checks, cost report, Saunders dry-run walkthrough (ADR-0210..0214, E-520..E-544) | Claude | review | branch `claude/project-thread-x4ypqb`; draft PR; mocked only, nothing live; owner merges and deploys |
| Capability registry, reviewed adapters, specialist teams, strategy ledger, PC scopes (ADR-0250..0253, E-760..E-775) | Claude | review | branch `claude/project-thread-trfdv1`; `test/unit/acceptance-tools-routing.test.ts`; mocked only, not deployed |
| Photon Beta native iMessage | Codex | review | Owner messaging tested offline in PR #85. Public one-tap signup needs a separate unassigned-sender route. |
| Planning and execution engine overhaul: requirements, enforced plan transitions, completion controller (ADR-0125, E-190..E-193) | Claude | review | branch `claude/project-thread-o8mxap`; `npm run eval:planning` 15/15; draft PR #98 |
| Executive controller: GPT directs, Claude builds, Codex audits (ADR-0106) | Claude | done (code), deployed | PRs #49 and #51 merged and deployed 2026-12-04 (main 3721275); backlog `docs/exec/queue.json` (seed) and `data/executive/queue.json` (live) |
| Executive: use the whole ChatGPT window, plan with Fable 5.2 | Claude | done (merged, not deployed) | PR #52 |
| Fenced egress proxy and Chrome without keys (E-01, E-02) | Claude | done (code) | PR #20 merged; owner deploys the server units |
| Standing go-aheads for business playbooks (ADR-0105) | Claude | done (code) | PR #21 merged, not deployed; Codex's six findings are ISSUES E-23, E-24, awaiting verification |
| Lead engineer directive in the repo docs | Claude | review | branch `claude/project-thread-hd3dfq`: AGENTS.md, CLAUDE.md, ISSUES.md as the findings backlog |
| Answer Codex's open findings (E-18 to E-24) | Claude | done (code), draft PR | E-18..E-21 fixed with tests; E-22..E-24 already fixed on main and re-verified; Codex re-verifies |
| Fix E-25 (P0): a payment ran twice after HTTP 503 | Claude | done (code) | PR #36 merged on the owner's word 2026-12-03, not deployed; Codex and OpenCode re-verify |
| Fix OpenCode's audit findings E-26 to E-34 (PR #29 repros) | Claude | done (code) | PR #37 merged, not deployed; details in `ISSUES.md` |
| Goals durability, onboarding, security follow-ups | Claude (separate threads) | doing | no PR yet on 2026-12-03 |
| Live-test the business playbooks on real free models; fix E-37 to E-43 | Claude | review | branch `claude/project-thread-797vgo`; `npm run eval:playbooks:live`; E-44 (wait default) open |
| Stress-test free-model fallback, quota and retry handling; fix E-60 to E-65 | Claude | review | branch `claude/project-thread-pspxyd`; `test/unit/router-stress.test.ts` |
| E-43: close the remaining trial-model routing paths on Kilo and OpenRouter (executive task T-013) | Claude | done (PR #50 merged 2026-12-04, not deployed) | branch `claude/exec-t-013`; `test/unit/trial-routing.test.ts` 0 of 8 before, 8 of 8 after; next: the owner's word to push, draft PR, Codex audit |
| E-43: close the remaining trial-model routing paths on Kilo and OpenRouter (executive task T-013) | Claude | review (draft PR #50; audit findings fixed 2026-12-04, main merged in) | branch `claude/exec-t-013`; `test/unit/trial-routing.test.ts` 0 of 8 before, 8 of 8 after; next: the owner's word to push, draft PR, Codex audit |
| Token audit: what a task sends to the model (E-74 to E-77) | Claude | review | branch `claude/project-thread-p61qx1`; `test/unit/context-budget.test.ts`; `npm run check` 1747 tests, 0 fail; next: `sent` figures from a deployed week (E-77) |
| Fix E-81 (full refuses "email X that", "tell her", "add the sender to my contacts" after reading mail) and E-90 (send words read as nouns let an injected send out) | Claude | review | branch `claude/project-thread-oiabhd`, draft PR #73; `test/unit/addressed-sends.test.ts`, `eval:questions` gaps 0; next: Codex audit, merge after #65 |
| S-06: IMPEX fixes its own setup chores (.env written twice, data/ in OneDrive, old saved credentials E-10) | Claude | review (draft PR #68) | branch `claude/project-thread-f97uqu`; `npm run doctor -- --fix [--apply]` and the status page's Housekeeping buttons; next: Windows run, Codex review, then the owner presses the buttons on the PC and rotates the password |
| Security audit of main 9789906 (logs, tools, SSRF, API and dashboard auth, executive controller, mute list): E-70 to E-73 | Claude | review | branch `claude/project-thread-idvbt2`; `test/unit/executive-security.test.ts`; E-72 and E-73 open |
| Fix E-12 (sign-up email allowance, code queue and slot, hash queue), E-05 (real refusal fixtures), E-06 (Windows CI) | Claude | review | branch `claude/project-thread-shpb45`; Q1 and Q8 stay open for OpenCode's own Windows run and captured bodies |
| E-85/E-89: paid tools (ask_chatgpt) never run unless `IMPEX_PAID_SERVICES` names them, whatever the budget; one paid-service rule | Claude | review | PR #69, branch `claude/project-thread-e133je`; `test/unit/paid-services-e85.test.ts`; next: Codex review, owner merge |
| Adaptive user memory and communication (owner spec 2026-12-09; E-210 to E-212, ADR-0135) | Claude | review | branch `claude/project-thread-yf38iu`; `npm run eval:adaptive`, `test/unit/adaptive-memory.test.ts`; next: independent review, owner Merge |
| Fix the live web-UI audit findings E-115 to E-120 (owner's request) | OpenCode | review (draft PR #86) | branch `opencode-qa-live-ui-fixes`; `docs/audit/2026-12-06-webui-live-audit.md` (EXP-1); `npm run check` in the PR; next: Claude/Codex review, owner restarts the app |

## OpenCode verification backlog (priority order, each from a checked weakness)
Rules: work on `opencode-qa` or `opencode-qa/<topic>`, report with evidence, add tests, benchmarks and reports only (every
finding goes to `ISSUES.md` as a row; Claude Code implements the fix). Prompts: `docs/agents/opencode.md`. Privacy rules there apply to every task.

| # | Task | Why (evidence) | Done when |
|-|-|-|-|
| Q1 | **Windows baseline.** Run `npm run check` in a clean Windows clone; list every failure and skip; confirm the 6 Windows-only tests run and pass | E-06: nobody has run them since CI and Codex are Linux; the product's main platform is Windows | Report in `docs/audit/<date>-windows-baseline.md` with counts, each failure's file and error, re-runs; a HANDOFF entry |
| Q2 | **Prove the safety invariants are guarded.** In a throwaway copy, break each rule of `AGENTS.md` "Code Review Rules" (autonomy default `ask`, a sending tool marked `read_only`, web text no longer tainting, a bypass of `governor.ts`, a tool done without evidence) and confirm a test or evaluation fails | The rules exist; whether tests actually pin them is unmeasured. A guard that does not fail when broken is a finding | Table rule -> test that failed (or "none"); a new test for each unguarded rule on a branch |
| Q3 | **Token and latency budget of a model call.** Measure the serialized tool list and system prompt IMPEX sends for typical requests (chat, email, coding, files) with `FakeProvider`; time `npm test` per file and list the 20 slowest | E-07: only the system prompt length is guarded (`learning.test.ts:36`) while Groq's free tier allows about 8K tokens a minute; the suite takes about 90 s | Numbers per request type, the 20 slowest tests, a proposed budget test; no product change |
| Q4 | **Flaky hunt on both platforms.** Run the unit tests 5 times on Windows (and WSL if present); list tests that fail sometimes | The Telegram test flaked before (F-6); several tests use ports, timers and temp folders | Each flake with root cause, fixed in test code only, proven by 20 clean runs of that file |
| Q5 | **Untrusted-text taint edge cases (E-03).** Write failing tests showing which commands in `commandIsThirdParty` wrongly count as local (`npm install`, `npx`, `pip install`, `docker pull`, `node -e`, `python -c`, `git log` in a foreign clone) | `trust.ts:16` is a deny-list; Codex needs failing tests to fix it with proof | Tests that fail on `main` for the stated reason, in a draft PR that Claude Code merges together with its fix (never merged red, never skipped), listed in `ISSUES.md` |
| Q6 | **Claim audit of `docs/capabilities.md`.** Pick the 10 most safety- or money-relevant claims (governor allow/ask, `$0` budget, excluded domains, no replay of sends, emergency stop, directives only from the owner's own message, model gate price 0), find the test for each, and mark proven, partly or unproven | The Status paragraph asserts a great deal; "Not live-verified" lists only some gaps | A table in `docs/audit/`, new tests for the unproven ones |
| Q7 | **Stress and steering.** Using offline fakes: many concurrent sessions and `POST /v1/steer` messages, a long task cancelled mid-tool, background processes at their limits, 1000 queued scheduler jobs, `scripts/load-public.ts` on the public service (fair queue, per-account limits) | The execution engine (ADR-0095) and the multi-tenant `JobQueue` (ADR-0096) were tested one case at a time; limits under load are not recorded | Latency and failure numbers, any lost or duplicated work (a side-effect repeated is P1), in `docs/audit/` |
| Q8 | **Real quota wording fixtures (E-05).** Collect each free provider's documented rate-limit and quota error bodies (Groq, Gemini, OpenRouter, Cerebras, Mistral, NVIDIA, OVH) and feed them to `parseRateMessage`; mark each fixture "documented" or "captured" | Parsing is tested on hand-written strings only | Fixtures and tests; the ones that parse wrongly listed; captures from real runs are the owner's job, say which are missing |
| Q9 | **Docs match code.** Check `docs/` and `CLAUDE.md` numbers and commands against reality (test counts, `npm run` scripts, ADR numbers, file paths) | E-08: `ENGINEERING.md` says about 580 tests, the suite has 1544 | A list of stale statements with the true value; trivial fixes made |
| Q10 | **Offline autonomy benchmark.** Extend `evals/` with scenarios that measure completion, wrong "done" claims and duplicate side effects across the five evaluations; record a baseline | The evaluations pass 31/31 and 8/8 today; a baseline plus harder cases shows regressions | New scenarios failing for a stated reason on `main` or passing as the baseline, documented in `docs/evals/` |

Live benchmarks (real models, real accounts) are the owner's: OpenCode never needs a key for IMPEX.

## Codex verification queue (Codex reviews, audits and verifies; it does not implement)
| Task | Owner | Status | Notes |
|-|-|-|-|
| Verify the PR #21 go-ahead fixes (E-23, E-24) on main | Codex | todo | each finding's input must have a test that failed before |
| Recovery checks: goals and scheduler | Codex | review | E-112 through E-114 reproduced on `ae3f853`. Draft report and tests on `codex/deep-reliability-review` |
| Recovery checks: Telegram standby and vault sync after a kill mid-write | Codex | todo | Use the error recovery prompt in `docs/agents/codex-prompts.md` |
| Verify each merged fix of an ISSUES row (E-01, E-02 first) | Codex | todo | prompt "Verify a fix"; the row moves to `verified` only with its output |

## Claude Code implementation queue (fixes for verified findings)
| Task | Owner | Status | Notes |
|-|-|-|-|
| E-03 trust deny-list to allow-list, E-11 checked opens | Claude | review | PR #44 (merged with main 2026-12-11) |
| E-09 scrub personal identifiers from files | Claude | done in PR #53 | files scrubbed and guarded by `test/unit/no-personal-contacts.test.ts`; history scrub is the owner's call |
| E-04 pin `@playwright/mcp`, verify the Node tarball signature | Claude | todo | must keep `src/mcp/local-install.ts` working on the server |
| E-11, E-12, E-13 audit leftovers | Claude | todo | small, each with a failing test first |

## Simplification plan queue (2026-12-04, `docs/superpowers/plans/2026-12-04-simplify-impex.md`)
One row per work item; claim it (Owner, Status) in your branch's first commit. Wave 1 items own disjoint files and run in
parallel once the open PRs have landed; wave 2 waits for wave 1; S-12 runs alone. Scope, files, risk and tests are in the plan.

| Item | Wave | Owner | Status | Notes |
|-|-|-|-|-|
| S-01 Live proof pack: 20 everyday jobs and the 8 playbooks on real free models, Saunders dry-run readout | 1 | Claude | done (PR #74 merged and deployed e1852cc; readout PR #75) | Ran 2026-12-04/05: everyday 15/20 (16 after one eval check fix; 15 live-verified), playbooks 5/8; `docs/evals/live-proof-2026-12-05.md`, ISSUES E-95 to E-102. Saunders readout on the server: `docs/evals/saunders-readout-2026-12-05.md` (would email nobody today) |
| S-02 Private data never goes to a provider that may train on it (`dataUse`, `privateOutput`, `privateRouting`) | 1 | Claude | done (PR #72, merged 2026-12-05) | ADR-0109, E-92 fixed, E-93 open (paths not yet marked) |
| S-03 Count the questions: `npm run eval:questions`, zero for work in the owner's own words | 1 | Claude | review (draft PR #65) | no `src/` change; 79/79 in `check`, own-words work 0 questions on `auto` and `full`; found E-80, E-81, E-82 (baseline `docs/evals/questions-2026-12-04.md`); next: fix E-80/E-81 and lower the ceilings |
| Fix E-80: a weak model's question about work he asked for goes back to the model (ADR-0110) | Claude | done (PR #71 merged 2026-12-05; Codex audit open) | `src/brain/hesitation.ts`; `eval:questions` habits 6 to 0 (`HABITS_MAX` 0); next: Codex audit, live rate from S-01 |
| S-04 Retire the two old outreach engines (`src/business/`), keep the Business OS | 1 | Claude | done (PR #64 merged 2026-12-05, not deployed) | ADR-0108; branch `claude/project-thread-n5xq2v`; `npm run check` green; closes E-72, supersedes E-30, opens E-79 (old opt-outs, before Saunders goes live); owner confirms no `IMPEX_SALES*` is on on the server |
| S-05 One table of settings (`src/config/registry.ts`), generated `.env.example` and `docs/settings.md`, drift test | 1 | Claude | done | PR #67 merged 2026-12-05; 218 rows; `npm run check` 1807 tests, 0 fail; found E-85, E-86 |
| S-06 Doctor and Setup status fix duplicate `.env` lines, a synced `data/` folder, old saved credentials (E-10) | 1 | Claude | todo | |
| S-07 Docs and repository diet: short `CLAUDE.md` Status, archive dated reports, delete dead files and Hermes | 1 | Claude | done (merged, PR #63) | `CLAUDE.md` 29.5 KB to 11.7 KB, `docs/capabilities.md`, `docs/archive/`, `test/unit/docs-budget.test.ts` |
| S-08 Smaller always-sent tool list from real usage counts (17,163 to 13,000 characters) | 1 | Claude | todo | after PR #60 and #44 |
| S-09 One JSON state store with backup and recovery (`src/shared/json-store.ts`), first batch of stores | 1 | Claude | done | PR #66 merged on the owner's "Merge and deploy everything" (2026-12-05), not deployed: memory, contacts, lessons, lists, skills, proposals, conversation names, schedule, inbox, mutes, rules, go-aheads moved; `test/unit/state-recovery.test.ts` 15 of 16 fail on main, 16 pass; formats unchanged (`state-formats.test.ts` passes on both); E-83, E-84. S-09b (the rest) in wave 2 |
| S-10 One function decides every tool call (`src/brain/decide.ts`), layer and reason in the step record | 2 | Claude | todo | characterisation table first; Codex audit |
| S-11 Workflows fold into the scheduler | 2 | Claude | todo | |
| S-12 Split `createApp` and the HTTP server into builders and a route table | 3 | Claude | todo | alone, when no other code PR is open |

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
