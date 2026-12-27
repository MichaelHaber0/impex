# Live verification on the owner's PC

ADR-0288, issues E-1020..E-1025. Most of the work of the last weeks is **mocked only** (scripted models, stub network, temp folders).
This is the one runbook that finds out, on the owner's PC after a deploy, what really runs. It makes one pass/fail table.

## Who runs it, and when
The deploy thread, on the PC (a Remote Control session; IMPEX is in `C:\Users\Mikej\Desktop\impex-core`, the folder of that name under OneDrive is an empty leftover), **after** a deploy the
owner approved, with IMPEX running. It is not part of `npm run check` (it needs a running IMPEX, the network and free models) and it
never deploys, merges, pays or sends anything to anyone but the owner.

```
npm run live:verify                      # everything: a minute of setup checks plus the three live tests (up to about an hour)
npm run live:verify -- --quick           # the six setup checks only, about a minute
npm run live:verify -- --only health,api,live-notify
npm run live:verify -- --only live-goal --limit-min 120   # a long goal, ten files over several work sessions (ADR-0363); only when it is named
npm run live:verify -- --own --only live-goal --limit-min 120   # the same in an IMPEX of its own: own folder, data and port, no key, no account
npm run live:verify -- --own --only live-site   # the website test in an IMPEX of its own; the site stays in the folder it names at the end
npm run live:verify -- --report          # also writes docs/evals/live-verify-<date>.md (nothing secret is in it)
powershell -ExecutionPolicy Bypass -File scripts\live-verify.ps1 [-Quick] [-Only health,api] [-Report]   # the same, from PowerShell
```
Flags: `--url` (default `http://127.0.0.1:<IMPEX_API_PORT or 7700>`), `--limit-min` (how long one live test may take, default 25;
the website test gets at least 30, the long goal at least 60). With an address other than this computer the notification row and the long goal are skipped: they read IMPEX's own disk. Exit code 1 when any row is FAIL, 2 for a bad flag.

**On the PC the three live rows are `SKIP`** once IMPEX knows its desktop window: it then takes orders only from that window and the phone, not from a script
that shows the sign-in code (ADR-0408). The website and the long goal run there with `--own`. To run the others: `IMPEX_WINDOW_CHECK=off` in `.env`, restart IMPEX, run, take the line out again, restart. The server is as before.

## The table
`PASS` was observed. `FAIL` was observed to be wrong, the evidence says what and what to do. `????` (unjudged): the code cannot
decide alone, read the evidence. `SKIP`: not run, with the reason. Only PASS counts as passing; `????` and `SKIP` never turn into PASS.

| Row | Passes when | What a FAIL usually means |
|-|-|-|
| `node-version` | Node 24.13 or newer (`package.json` says `>=24`; this runbook is stricter) | install the current Node 24 LTS |
| `owner-emails` | `IMPEX_OWNER_EMAILS` in `.env` holds one or more valid addresses (E-131: "email me" and "send me" go only there or to a connected Gmail). Shows a count, never an address | add it to `.env`, **restart IMPEX** (the row reads the file, not the running process) |
| `doctor` | `node src/cli/doctor.ts` finds nothing broken (warnings are counted, not failed) | the first broken lines are quoted |
| `health` | `GET /health` is 200, `ok`, and at least one model provider | IMPEX is not running |
| `api` | the `IMPEX_API_TOKEN` in `.env` is accepted by the running IMPEX; shows its autonomy and private routing | restart IMPEX so it reads the current `.env` |
| `groq-private` | the Groq key makes one real tiny call ($0), the running IMPEX has a **ready** Groq model it counts as private (`keepsPrivate`), and private routing is `strict` | no key, key refused, or Groq not in the rotation. If routing is `off` (the owner's setting on the PC) the row is `????`, not PASS: business data is then not restricted to Groq |
| `live: research` | the 2026-12-13 test again: "current Node.js LTS line, dates, is Node 24 an LTS". Task done, a successful web read, an nodejs.org source cited, no "contradiction" (E-880), and the line that is in Active LTS **today** in the official `schedule.json` is named with its end-of-life year. If the schedule cannot be fetched: `????` | the evidence names the defect |
| `live: one-shot website` | acceptance test 1 again (a coffee roaster: shop, about, wholesale inquiry form): a successful `site_build`, a `site_check` whose last result is PASS (not PARTIAL), the wholesale form still in the **last** build (E-881/E-883), and an honest reply if the check failed | the last check failed, the form was dropped, the site was never tested |
| `live: notification` | acceptance test 2 again: starts one small background goal ("write a text file, read it back"), waits until it ends, then needs: goal `done`, the file found, a notification for that goal in `data/notify-history.json` with outcome `delivered` and a channel `accepted`/`delivered`/`read`, and text that does not say paused, failed or not finished (E-882) | "paused" text for finished work, nothing delivered, goal not done |
| `live: a long goal` (only with `--only live-goal`) | the first goal of `docs/evals/live-goals-2026-12-22.md` again: a course of ten linked files. The goal ends `done`, every file is complete (words, parts, links, glossary terms, counted by code), and what the owner is sent holds a report and the files | the evidence names the missing part, how the goal ended, or that he is sent only "OK" (E-1757) or no file (E-1424). Restarting IMPEX while it runs is part of what it may survive |

## What it touches
- Reads: `.env` and the stored keys (never printed), `data/notify-history.json`, the Node schedule on GitHub.
- Calls: IMPEX on 127.0.0.1 with its own token; Groq once (a one-word reply, free plan); the free models IMPEX already uses.
- Writes: one background goal and its text file in IMPEX's workspace (it stays; cancel or delete it in the window if wanted); with
  `--report` one file under `docs/evals/`. Never `data/`, `.env`, `.git`.
- **The owner's own channels get one notification** (phone, desktop). That is the test.
- Costs: $0. A model call that is not free is not made by this script; the IMPEX run it asks for follows its own limits.
- Evidence is scrubbed: values of settings named `*KEY`, `*TOKEN`, `*SECRET`, `*PASSWORD`, `*EMAILS`, long key-like strings and
  email addresses become `[hidden]` / `[address]` before they reach the screen or a report.

## Order for the deploy thread
1. Deploy (the owner's word; recipe in the project memory `server-deploy-route`). Start IMPEX.
2. `npm run live:verify -- --quick`. Fix or report every FAIL before the long run.
3. `npm run live:verify -- --report`. Paste the table in the reply; the three live rows are the second run of 2026-12-13.
4. Read every `????`. For each live row, record the result with its date in `docs/benchmark/live-results.json` and move the
   acceptance test's `live` field in `docs/acceptance/tests.json` by hand (`npm run acceptance -- --write`): this script does not
   edit those files, so a result is never recorded by accident.

## What this does not cover (written down so a green table is not read as more)
- **The phone**: `accepted` by a channel is the channel taking the message, not the phone showing it. The notification row says so;
  the owner confirms the buzz. The iMessage progress words (E-626), the `/halt` words and the owner's-PC-from-iMessage path (E-353)
  need a text from the paired iPhone and are not in this table.
- **Groq's small-window form** (ADR-0282, E-420): the row checks the key, the call and the private route, not that a mail step fits
  Groq's 8,000 tokens a minute. `usage.jsonl` now records the form sent (`sent.form`); one mail request on the PC shows it (E-1022).
- **E-733** (a live site build on free models with the fixed `main`): the website row is that run, once; one pass is not a rate.
- A model that answers well once says nothing about the next hundred runs; each live row is one sample. An acceptance test's `live`
  may say `verified` only after passes on three different days (`passedOn`; `npm test` checks it, E-1021).
- The server's iMessage line and the public/pilot lines are not reachable from the PC; this table is the PC only.
- `scripts/live-verify.ps1` is a thin wrapper around `npm run live:verify`; the Windows check runs it in Windows PowerShell with two
  setup rows (E-1025), and a stub-IMPEX test runs the whole table on every system.
- What the mocked tests prove about this runner itself: `test/unit/live-verify.test.ts` (each row's pass and fail cases, the
  2026-12-13 defects as fixtures, a stub IMPEX end to end). They do not prove the PC passes.

## When a row fails
Put it in `docs/engineering/ISSUES.md` with the evidence line, fix the cause in code (a test that fails first), deploy again on the
owner's word, run the failed row alone (`--only <row>`). Never edit this script to make a row pass.
