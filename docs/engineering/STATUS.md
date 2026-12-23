# Engineering status

Where IMPEX stands for the three coding agents. Facts only; "verified" means a command someone ran, quoted with its result.
Keep it to one screen: history goes to `HANDOFF.md`, bugs to `ISSUES.md`, work to `TASKS.md`, decisions to `DECISIONS.md`.
Last updated 2026-12-04 against `main` f741137 (docs-only refresh; check numbers below are from a836902 and not re-run here). Update it whenever one of these facts changes.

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

## Build and checks (verified 2026-12-03, Node 24.23, Linux as root, `main` a836902 merged into this branch)
- `npm run check`: 1548 tests, 1541 pass, 0 fail, 0 cancelled, 7 skipped (about 2 min); engineering, sales, business evaluations pass;
  reliability 31/31; playbooks 8/8.
- The 7 skips: 5 Windows-only (`handy`, `coding` x2, `pc`, `vault-sync` sealer), 1 Windows-only `.cmd` shim in `mcp.test.ts`,
  1 kernel-fence test that needs a non-root Linux user. None of the 6 Windows ones has run in CI or Codex (both Linux). Node 22 cancels
  many tests: use 24.
- CI: `.github/workflows/check.yml` runs `npm run check` on every PR and push to `main` (ubuntu, Node 24). No Windows job.

## Benchmark baseline (2026-12-13, main a1ed6ad + benchmark; details `docs/benchmark/RESULTS.md`, gates `docs/benchmark/GATES.md`)
- `npm run benchmark`: 368 cases, weighted 90.8 with the live record (92.5 over measured cases; mocked only 85.3 / 95.5). Target 95, each category 90: not met.
- Live on free keyless models in a container: everyday jobs 15 of 20, playbooks 2 of 8 (E-420: no private-safe model left for business data). Gates met in suite: false completion, duplicates, unauthorised actions, cross-user, $0. Open P1: E-400, E-403.

## Acceptance tests and capability inventory (2026-12-13, draft PR, mocked only)
- `npm run acceptance`: the owner's 15 end-to-end tests: 4 passing mocked (8, 11, 13, 14), 10 partial (1, 2, 3, 4, 5, 6, 7, 9, 10, 12), 1 pending (15). None is live-verified: the first live runs on the owner's PC (2026-12-13, `docs/evals/live-pc-2026-12-13.md`) gave research PASS, site build FAIL, notification PARTIAL; the defects they showed are fixed (E-880..E-885), no second run yet. `docs/acceptance/RESULTS.md`.
- Live verification of a deploy (2026-12-18, ADR-0288, draft PR, mocked + container only): `npm run live:verify` (`docs/live-verification.md`) is the repeatable second run of the three live acceptance tests plus the setup checks; it has NOT been run on the PC, so every live column above is unchanged.
- `docs/capabilities.json`: 67 capabilities in five classes, checked by `test/unit/acceptance.test.ts`. Defect found and fixed by test 14: cancelling a goal did not stop its running session (E-820).

## What runs where (per project notes of 2026-12-09; confirm before relying on it)
Deployed 2026-12-13 about 18:12Z: `main` 61af022 (PRs 152-157) on the PC and the server OWNER agent; live-checked, details in `HANDOFF.md`. The "not deployed" draft-PR lines below that are part of those PRs are deployed with it. Since 2026-12-22 the public iMessage line and its broker run `main` 58890260 (PRs 191, 193, 195 and 196, `HANDOFF.md`; "Read" and a reminder seen on a real phone 2026-12-23); the owner's line on the server runs 04699b35 (PR 198) since 2026-12-22 23:09Z; the public website units stay on 0cbd3cd.
Not deployed yet (PR 203, 2026-12-23): until then a watched page, feed or mail can still make its job act (E-1698), "don't reply, forward or delete anything" still counts as a wish to forward and delete after outside text (E-1745), one oddly formatted answer can stop an iMessage line for half a minute (E-1749), and the public line has neither the limits of ADR-0375 nor the fair shares of ADR-0376.
Deployed 2026-12-13 (earlier): `main` 0cbd3cd on the PC and both server lines (the pilot is that commit plus its off-git files). The notes below are older.
- Not deployed, not merged (draft PR, 2026-12-13): memory topics and staleness, public per-account memory expiry, research engine (credibility, dates, evidence ledger, three tools), business review package (checked dataset, drafts, campaign preview, `business_configure`), four-part lessons from fixed mistakes, `IMPEX_CROSS_PROJECT_LINKS` (default off) (ADR-0255..0259, E-790..E-817); mocked tests only, nothing live.
- Not deployed, not merged (draft PR, 2026-12-13): capability registry, reviewed sandboxed adapters, specialist teams with a measurement rule, strategy ledger and estimates, scoped PC worker (ADR-0250..0253, E-760..E-775); mocked tests only (acceptance tests 5, 8, 12), no live model, no real PC.
- Not deployed, not merged (draft PR, 2026-12-13): private-safe route report and early stop for business data (ADR-0221, E-610..E-613); mocked tests only, no Ollama or private-provider key was reachable to check live.
- Not deployed, not merged: branch `claude/project-thread-qafnof` (ADR-0183 goal acceptance gate, independent audit, engine-folder guard; benchmark in `docs/evals/game-benchmark/`). Draft PR; the owner decides the merge.
- PC: `main` 6969f43 (PRs through #92, incl. #80, #81, #86-#91) deployed 2026-12-09 about 12:05Z on the owner's word ("Merge all six
  and deploy"): fast-forward from e8de710; start-up, health, a plain question pass, `ask_chatgpt` absent. `self_check` fails 7 of
  1,973 tests there (E-132; none is the E-111 kind). Private routing is **off** on the PC (the owner's setting), so a mail question was
  answered by a Gemini free model; the local-model path of PR #91 is not live-tested yet.
- Server (Oracle, 1 GB RAM, fence on, egress allowlist plus public web): `impex.service` no longer runs `~/impex`. A systemd drop-in
  (`impex.service.d/98-photon-release.conf`) runs a separate release folder (Photon release, PR #85 work), so copying `main` into
  `~/impex` changes nothing that runs. Server releases are staged by the Photon release thread; 6969f43 was not deployed there by the
  S-01 thread. Last `~/impex` deploy: e8de710 (2026-12-06 01:14Z, backup `pre-maine8de710-20261206T011433Z`). No browser tool on the
  server (no Chrome). Business OS in dry run: nothing sent, not live. Public AI is off. No `IMPEX_SALES*` line was on as of 2026-12-06.
- `IMPEX_SELF_IMPROVE` is on on both machines (code default off). On the PC IMPEX edits its own live checkout (nightly self-improvement
  job at 02:00, or when asked in chat); an open change set (`data/self-backups/current`) leaves uncommitted edits that stop a
  fast-forward deploy. Deploy then: save `git diff` to `~/impex-backups/`, undo the set the way `self_undo` does, then update. On
  2026-12-06 such a set (failing its own checks: E-110, E-111) was saved to `impex-backups/pc-self-edits-20261206T002901Z/`; on
  2026-12-09 IMPEX's Dec 6 edits to `src/http/server.ts` and `src/http/web/app.js` to `impex-backups/pc-self-edits-20261209T120100Z/`.
- Saunders dry-run readout on the server's data, 2026-12-05 (`docs/evals/saunders-readout-2026-12-05.md`): if activated today it would email
  nobody; past customers wait for the owner's marketing-use confirmation, most sign-ups have no email address, template 4 is not approved.
- Merged after that deploy, not deployed: PR #72 (S-02, ADR-0109: mail, contact, calendar, Drive and Business OS data go only to
  providers that do not train on it; `privateRouting` on the Models page) and PR #64 (S-04, ADR-0108: the two old Saunders outreach engines retired; E-106 time zone check,
  E-107 blank CSV lines). Before deploying it, check that no `IMPEX_SALES*` line is on in the server's `.env`: a retired switch no
  longer holds the Business OS back.
- PR #79 (E-109) fixes a PR #72 regression seen on the server and the PC: with only OVH's keyless endpoint and small local models
  allowed for private data, mail tasks failed at once when those rested or refused the length; such a request now waits for them
  (within `IMPEX_MAX_WAIT_MIN`), is fitted smaller for a model that refused its length, and a failure names the reason and the way
  out (a free Groq or Cerebras key on the Models page). Merged and deployed to both machines 2026-12-06 about 01:14Z/01:27Z: mail
  still fails, since no private-safe free model can take a mail step there (ADR-0109, measured). PR #81 makes that failure
  fast and plain (names each model and why); not deployed. Draft PR #91 (E-129, ADR-0111) lets the PC's local model take a mail step
  without an owner choice: Ollama through its own API with a context sized to each request; not merged. The server stays fail-closed.

- Merged after e8de710, not deployed: PR #81 (E-109 follow-up: a private mail step that no private-safe model can take fails at
  once, naming each model and why) and PRs #86-#88 (E-115..E-121 web-UI and code-tool fixes, E-122..E-127 filed). Mail under
  strict private routing still needs Michael's choice: private routing off, or a bigger Ollama context on the PC (ADR-0109, measured).
- Executive controller (ADR-0106, PR #49 plus #51, merged): a separate checkout on the PC (`impex-executive`, Claude's work in
  `impex-executive-work`), run by the scheduled task "IMPEX Executive" and watched by "IMPEX Executive Watchdog" (every 10 minutes;
  restarts a dead, hung or silent daemon, never overrides the owner's stop or pause). Never idle: when GPT cannot direct, Claude takes
  authorized work itself (`src/executive/selfdirect.ts`). Not part of the deployed app; live cycles are in `docs/exec/reports/`.
  Whether the watchdog task is registered on the PC is a PC-side fact this repo cannot show: check `scripts/executive-task.ps1` was run.
- Unconfirmed: whether the PR #20 egress units are installed on the server (steps in `docs/zero-cost-egress.md`) and whether E-34 passes on Windows; neither is recorded as checked.
- Deploys are the owner's call and are done with a backup and rollback script; never copy `.env` or `impex.mcp.json` to the server.

## Open pull requests (2026-12-04, all drafts)
| PR | What | State |
|-|-|-|
| #53 | E-09: personal contact details removed from tracked files, with a guard test | the git-history scrub (force-push) is the owner's decision |
| #59 | Security audit: dashboard crash and unscrubbed controller records (E-70, E-71) | open |
| #60 | Token audit: send less with every model call (E-74 to E-77) | open |
| #69 | E-85/E-89: paid tools (`ask_chatgpt`) and per-use services run only when named, whatever the budget | open |
| #9 | `codex/cloud-migration`: 12k-line archive from an early Codex run | **do not merge**; close when the owner agrees |

## Verified capabilities vs not
Verified by offline tests and evaluations only (no real accounts): everything in `docs/capabilities.md`.
Live-verified 2026-12-03 on keyless free models (no key, mock mailbox): the eight business playbooks, 7/8 with PR #46 (`npm run eval:playbooks:live`, `docs/evals/playbooks-live-2026-12-03.md`).
Live-verified 2026-12-04/05 on keyless free models (S-01, `docs/evals/live-proof-2026-12-05.md`): 15 of 20 everyday jobs passed every run (clean a CSV into .xlsx, draft a reply, reminder, shopping list, remember and recall, mortgage, date math, plan dates, sandbox script, weather, exchange rate, fact with source, translate to Word, budget sheet, summarise a page); flaky: send-email, research-doc, inbox-triage, compare-prices; not passed: presentation (E-96); not run: PDF summary (needs the PC). Playbooks 5/8 on 2026-12-05. Web search from a datacenter IP mostly fails (E-95).
Not live-verified (owner access needed): Business OS with real Brevo/Gmail/web research, Claude and vision (the account has no
credit), studio voice, Twilio, ElevenLabs, a completed OAuth sign-in, a real sign-up, rollback after a failed self-restart,
real-provider quota wording (ISSUES E-06). Public AI for other people is **off** by design (ADR-0100): it waits for the owner's
review of one provider's free terms and for the model broker to be switched on.

## Agents (what we know about each; fill in with evidence)
- OpenCode models and their limits, privacy terms and quality: **unverified** (list in `docs/agents/opencode.md`). Record what you
  check here, with the date and the source.
- Codex: environment setup `bash scripts/codex-setup.sh`, internet off; reviews every ready PR with the rules in `AGENTS.md`.
