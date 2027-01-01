# Engineering status

Where IMPEX stands for the three coding agents. Facts only; "verified" means a command someone ran, quoted with its result.
Keep it to one screen: history goes to `HANDOFF.md`, bugs to `ISSUES.md`, work to `TASKS.md`, decisions to `DECISIONS.md`.
Last updated 2026-12-28 with PR 404 (the owner's PC on his iPhone, ADR-0457), which he asked for on the evening of the last release. **The owner closed
development with that release (PR 400)**: nothing else is in progress, what stays open has a
row with its reason in `ISSUES.md`, and new work starts only when the owner asks for it.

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

## Build and checks (GitHub Actions on release 100f8bcd, 2026-12-27)
- `npm run check`: 7,692 tests. Linux 7,662 pass, 0 fail, 30 skipped; Windows 7,521 pass, 0 fail, 171 skipped. Typecheck clean, the seven evals pass.
  The real window, IMPEX Dive with real hands, and the browser on a real Windows (jobs `window`, `dive`, `browser`): green. The last release has the same checks on its own commit (PR 400).
- Skipped on Linux: what needs a real Windows (`.cmd` shim, account sealer, PowerShell). Skipped on Windows: mostly tests that need symbolic links (E-11, E-403, E-432, E-437, E-441) or Linux's `/proc`.
- CI: `check.yml` (Linux) on every pull request and push to `main`; `windows.yml` on pushes to `main` and on pull requests that touch
  Windows-sensitive code; `pc-app.yml` builds and tries the downloads for Windows, Mac and Linux; `linux.yml` tries Dive's hands on a Linux screen; `store-app.yml` the package for the Microsoft Store; `opencode-review.yml` comments and never blocks.
- Since 2026-12-31 (ADR-0534) every real-window check runs Electron 45.8.2, the one all three downloads carry; `mac.yml` and `linux.yml` also run when `package-lock.json` changes.

## Benchmark baseline (2026-12-13, main a1ed6ad + benchmark; details `docs/benchmark/RESULTS.md`, gates `docs/benchmark/GATES.md`)
- `npm run benchmark`: 368 cases, weighted 90.8 with the live record (92.5 over measured cases; mocked only 85.3 / 95.5). Target 95, each category 90: not met.
- Live on free keyless models in a container: everyday jobs 15 of 20 (2026-12-22 and 12-23: 14, 11 and 13 of the 18 that can be tested without a key, `docs/evals/everyday-live-2026-12-2*.md`; 14 questions nobody had fixed for: 11, `everyday-fresh-live-2026-12-23.md`), playbooks 2 of 8 (E-420: no private-safe model left for business data). Gates met in suite: false completion, duplicates, unauthorised actions, cross-user, $0. Open P1: E-400, E-403.
- Chat questions with a checkable answer, live on keyless free models in a container (`npm run eval:smart:live`, 2026-12-31 and 2027-01-01, one run each): the 55 first
  questions 45 right and clean before E-2900..E-2903 and 52 after; 20 written after the fixes 19. Memory 2 of 5 (two of the three need a model that keeps data private,
  which a setup without a key does not have). Of the 7 gained, 4 rest on a repair, 1 on a repaired check, 2 on that run's models. After the independent review's
  patch (E-2906..E-2909) 13 of them again: 10 right and clean; two told messages were still looked up, one code question built a project. `docs/evals/smart-live-2026-12-31.md`.
  E-2911 and E-2912 repaired 2027-01-01 (PR 548, with the independent review's cures), live on the same models: the Celsius question right in 18 of 22 runs
  (before 0 of 2), seven more wish questions 7 of 7 twice; 13 small code questions five times, 64 of 65 right and no project built. `docs/evals/smart-live-2027-01-01.md`.

## Acceptance tests and capability inventory (mocked run of 2026-12-23; the live column from the PC's runs)
- `npm run acceptance`: the owner's 15 end-to-end tests: 4 passing mocked (8, 11, 13, 14), 10 partial (1, 2, 3, 4, 5, 6, 7, 9, 10, 12), 1 pending (15). None is
  live-verified; live "partial": website (1), notification (2), memory (10). `docs/acceptance/RESULTS.md`.
- Live verification of a deploy (ADR-0288): `npm run live:verify` (`docs/live-verification.md`) runs on the PC after a deploy; results in
  "Verified capabilities vs not" below and in `docs/evals/`.
- `docs/capabilities.json`: 102 capabilities in five classes, checked by `test/unit/acceptance.test.ts`.

## What runs where (2027-01-01, from the deploy reports and a look at the server and the PC)
| Where | Runs | Since (UTC) | Way back |
|-|-|-|-|
| Owner's PC (folder `impex-core` on the Desktop; Node 24.24) | main with 4b51a713 once its checkout is moved after this merge (PR 551: after a hand-in Dive says "done" when the page itself says that the work went in, E-3004; reviewed on c4914759; one real run on this PC before the merge, by the builder's report (run 76e, this head's `src`, Google's live model, simulated hands, a practice test of 80 questions): all 80 answered, handed in after 197.8 s and "done" 0.6 s later, where the two runs before the repair took 133 and 144 s; IMPEX ending the job by its own two looks was not seen live, the model's "reached" came first; no package changed). Until then and underneath: main with 9a39a94c (PR 545: Dive calculates questions in words itself, in exact fractions, E-3010, and before a hand-in waits for a slow model that only rests, E-3009; reviewed on 153d01dc; one real run on this PC before the merge, on 153d01dc with Google's live model and simulated hands, by the builder's report: 80 of 80 right, handed in after 201 s; no package changed); the checkout stands at 586aa79e (the merge of PR 545) since 2027-01-01 13:54 UTC, seen: `node_modules` left as it was, typecheck exit 0, Electron 45.8.2, IMPEX away 49 s, health 200 after 19 s, no error line in the log, the warnings of every start (`last_run_cut_off`, `connection_failed`, four `mcp_tool_skipped`). Underneath: main with 141474e9 (the joined release, PR 530, on top of PR 515. PR 527: the window and the phone answer before the tool servers have, gives memory back 30 s after work (no gain at rest measured on this machine, E-2983), Electron 45.8.2; PR 528: answers drawn in full, the window's place, right click, text size; PR 529: chat questions are answered and not turned into jobs; PR 513: Dive works test answers out ahead, 79 of 80 on the real practice test, counted from the chosen answers, one run, simulated hands. Each part reviewed on its own commit; tried on GitHub's machines and in containers, PR 528's part looked at once in the real window on this PC (2027-01-01 05:24: the palette, the shortcut list, the text size, the right-click menu, the saved place following a move), a Mac window not yet); the checkout stood at 3780dda9 then, seen: Electron 45.8.2, health 200 after 18 s, no error line in the log | 2027-01-01 (PR 551 after this merge; PR 545 since 13:54; PR 530 since 04:56) | quit the window, `git reset --hard 586aa79e` in that folder (the packages are the same), start again. Further back, before PR 545: quit the window, `git reset --hard 3780dda9` in that folder (the packages are the same), start again. Further back, before PR 530: quit the window, `git reset --hard e35b4d86` in that folder, `npm ci --include=dev` (Electron back to 33.4.11; plain `npm ci` in a shell with `NODE_ENV=production` takes Electron away, E-3020), start again. Copies of `.env` and `data/`: the `pc-predeploy-…` folders in the PC's backups folder |
| Server, owner's agent (`impex.service`) | 0199ddaa (the joined release, PR 530: PR 527 answers before the tool servers have and gives memory back 30 s after work (no gain at rest measured on this machine, E-2983); PR 529 chat questions are answered and not turned into jobs; PRs 514 and 528 ride along); seen: away 74.7 s at the move, 0 restarts, health 200, 0 error lines | 2027-01-01 05:00 | the updater: name f82b2ed8 again |
| Server, public iMessage line and its broker | fa2bc8f2 (PR 549: a text no longer waits behind a photo that no model can read, E-2976; after "forget all of that" the notes that stayed are named and asked about once, and IMPEX's own answer to a follow-up goes with what was deleted, E-2979 and E-3021; reviewed on c479bba9; scripted models and a stub Photon, live only with made-up people on keyless free models, a photo read late never seen live); seen: the updater took the merge on its first run; the broker away 18.6 s and the line 80.7 s at the move (23.9 s of it to stop and copy; the server was swapping, and the owner's agent did not answer its health check within 8 s once while the line started), 0 restarts, health 200, unsigned webhook 400, 0 error lines; no real text has gone through the new code yet (0 turns between the start and 14:37). Underneath: 0199ddaa (the joined release, PR 530: PR 514 a voice of its own for voice notes and calls and the faults seen with made-up users, never heard on a real phone; PR 528's download page, whose picture shows since `/app-window.jpg` went into the server's Caddy list by hand at 05:10, E-2954; PR 527); seen at its move: the broker away 8.4 s and the line 29.0 s at the move, 0 restarts, health 200, unsigned webhook 400, 0 error lines, one made-up sentence answered with a voice by the live broker | 2027-01-01 14:27 (PR 549; PR 530 since 05:07) | the updater: name 0199ddaa again for `line` (no stored format changed: messages kept by the old or the new code are read by the other). Before PR 530: the updater: name beed1b7d again; the voice alone: `IMPEX_BROKER_GEMINI_VOICE=off` |
| Server, public website (`impex-public.service`) | 3c2cf470 (as `deploy/live.json` names it; not moved by PRs 530, 545, 549 and 551. It shares `conversation.ts`, `forget.ts` and `limits.ts` with the line and keeps them as they were before PR 549, which changes nothing there today: the website's chat runs with its AI off on the server, no provider is among its settings, every message gets the answer that all free models are busy and the forget code is never reached; looked at by the line's builder 2027-01-01 14:54 UTC. A later move would run `npm ci` because the lock file differs, and its broker, which the updater does not move, runs 0cbd3cd and does not know the second voice the new code asks for: read, not tried) | 2026-12-31 06:57 | the updater: name 3ffa90ee again |
| Server, the updater itself (`impex-updater.timer`) | 0199ddaa (PR 527: a merge that GitHub does not list yet is "not yet" for 15 minutes and no longer a refusal for good, E-2876); it took this merge on its first run after it, so the new wait has been shown only by tests | 2027-01-01 04:53 | the updater: name 3ffa90ee again |

A second copy of IMPEX, installed from the download, also runs on the owner's PC; it follows `deploy/live-pc.json` and takes a new version when it starts. The download names 4b51a713 once this merge has built it (PR 551: Dive's "done" after a hand-in); until then 9a39a94c (pc-v1.0.292 of 2027-01-01 14:08 UTC, PR 545: Dive's questions in words and the wait for the second look; built by the second attempt of `pc-app` run 53124780555, after the first had stopped in the Mac check's own unmount step, E-3022; the install tries green on Windows, the Intel Mac, Linux x64 and Arm, the one on an Apple chip got no machine from GitHub in two tries of 15 minutes each, while the build's own check on an Apple chip was green in the same run). Before it: 141474e9 (pc-v1.0.291 of 2027-01-01 05:09 UTC, the joined release: PRs 527, 514, 528, 529 and 513; the install tries green on Windows, both Macs, Linux x64 and Arm; checked by hand: the package equals the manifest's checksum and every source file in it equals the commit), and before that f82b2ed8 (pc-v1.0.285, PR 515).

The second Oracle server (open models, ADR-0416, and IMPEX's own computer, ADR-0469) does not exist yet: it waits for the owner's one line (`docs/last-steps.md`) and for a free Arm
server at Oracle. Both are tested on GitHub's Arm machines only (workflow `model-host`).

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

## Open pull requests (2026-12-27, after the last release)
| PR | What | State |
|-|-|-|
| #135 | `codex/universal-excellence`: bounded task-specific quality review | open since 2026-12-11, not needed by anything; the owner decides |
| #83 | `codex/owner-only-restart`: an explicit operator restart | open since 2026-12-06, not needed by anything; the owner decides |
| #29, #32, #40, #42 | audit, engineering state, reviewer hand-off and directive of 2026-12-03 | outdated by later merges; close when the owner agrees (E-16) |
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
Live 2026-12-31, public iMessage line (PR 514, ADR-0531, `docs/evals/public-talk-2026-12-31.md`): in a cloud container with invented people on keyless free models, 444 of 453 checks before and 124 of 124 for the six people who had failed one after; ten new people showed E-2970, E-2976 (open), E-2977, E-2978. On the server with the line's own key and made-up sentences, Google's free voice answered five times in 2.2 to 4.5 s, and the key is on the free tier. Not heard on a phone; not with Groq or Gemini in the chat.
Live-verified 2026-12-23/24 in a cloud container, public iMessage line with invented people on four keyless free models (PR 205, `npm run eval:talk:live`, `docs/evals/public-talk-2026-12-23.md`): 570 of 578 checks in seven runs, half of the answers within 6 to 8 s (37 s in one slow hour); reminders, files, jobs, weather, forgetting and a model limit judged by what was really there. A pretend phone stood in for Photon; the server's Groq and Gemini were not part of it.
Live-verified on the owner's PC 2026-12-27, 947905ed: the website test PASS in 482 s (28 model calls, $0). On a copy of his data, with his own free models, nothing sent: a photo of a receipt read right, a mail that waits taken back with "undo that", backup and restore (43 notes back), Windows drawing a scanned page. A mail to himself "tomorrow at 9" failed there; its repair (E-2319) is tried with stand-ins only.
Never tried by anybody: the owner's PC on a real iPhone (ADR-0457: a real FaceTime call, Safari with Face ID, Apple's page after "let in"; tried with stand-ins on Linux and Windows only), the public number with "remind me tomorrow at 8am" since the repair, IMPEX Dive with a real password manager or a game played through, the Mac app and Dive in it (ADR-0463) on a person's own Mac, the features of 2026-12-27 (compare, flashcards, rehearsal, folder watch) with a real model.
Not live-verified (owner access needed): Business OS with real Brevo/Gmail/web research, the paid help from Claude in daily use (ADR-0401: on since 2026-12-27, one real call so far, $0.031421), studio voice, Twilio, ElevenLabs, a completed OAuth sign-in, a real sign-up, rollback after a failed self-restart,
real-provider quota wording (ISSUES E-06). Public AI for other people is **off** by design (ADR-0100): it waits for the owner's
review of one provider's free terms and for the model broker to be switched on.

## Agents (what we know about each; fill in with evidence)
- OpenCode models and their limits, privacy terms and quality: **unverified** (list in `docs/agents/opencode.md`). Record what you
  check here, with the date and the source.
- Codex: environment setup `bash scripts/codex-setup.sh`, internet off; reviews every ready PR with the rules in `AGENTS.md`.
