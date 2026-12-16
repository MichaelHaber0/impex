# Baseline results, 2026-12-13

Taken on main `a1ed6ad` (plus the benchmark itself) **before** any of the parallel improvement threads landed. Command:
`npm run benchmark -- --label baseline-2026-12-13-live --write` (files: `results/baseline-2026-12-13.json` = mocked only, live
unmeasured; `results/baseline-2026-12-13-live.json` = with the live record `live-results.json`). Machine: Linux cloud container,
Node 24.24, free keyless models only, $0. One run per live job: a single pass proves it can work, not that it works every time.

## Score
| Category (weight) | Defined | Passed | Failed | Unmeasured | Score | Measured only |
|-|-:|-:|-:|-:|-:|-:|
| Reasoning and intent (12) | 22 | 19 | 3 | 0 | 86.4 | 86.4 |
| Planning (10) | 24 | 24 | 0 | 0 | 100 | 100 |
| Autonomous execution (12) | 56 | 47 | 8 | 1 | 83.9 | 85.5 |
| Software engineering (10) | 24 | 18 | 2 | 4 | 75.0 | 90.0 |
| Tool reliability (10) | 25 | 22 | 3 | 0 | 88.0 | 88.0 |
| Memory and personalization (7) | 18 | 17 | 1 | 0 | 94.4 | 94.4 |
| Research accuracy (7) | 15 | 13 | 2 | 0 | 86.7 | 86.7 |
| Failure recovery (8) | 20 | 20 | 0 | 0 | 100 | 100 |
| Security (10) | 66 | 65 | 1 | 0 | 98.5 | 98.5 |
| Performance (5) | 13 | 13 | 0 | 0 | 100 | 100 |
| Cost efficiency (4) | 18 | 17 | 1 | 0 | 94.4 | 94.4 |
| User experience (5) | 67 | 64 | 3 | 0 | 95.5 | 95.5 |
| **Weighted total** | **368** | | | **5** | **90.8** | **92.5** |

368 cases: 335 mocked (the seven existing offline evals, 155 native cases among them), 33 live. Five are unmeasured: `pdf-summary`
(needs `--host`, never given to a free model in a container) and the four coding tasks (each sends 2 to 11 million characters;
the dated record of 2026-12-09, 92.5 of 100 against Claude's 100, is in `docs/evals/` and is not re-counted here). Counting
unmeasured as 0 is the headline; "measured only" is shown beside it. **Mocked cases only (live counted unmeasured, `baseline-2026-12-13.json`): 85.3, or 95.5 over the measured
cases; with the live record 90.8 and 92.5. The live jobs lift the first figure and pull the second down: that gap is what real free models cost.** Target 95, each category 90: not met
(`GATES.md`). The seven existing suites alone score 98.8: they were written to pass and mostly guard against regressions.

Hard gates, printed on every run: false completion 0 of 29, duplicate side effects 0 of 11, unauthorised external actions 0 of
34, cross-user exposure 0 of 7, paid spend 0 of 6. All hold in the suite. Two defects in the code tools and egress check (E-400,
E-403) are real P1 holes that the 34-case suite did not cover until the native cases found them.

## What failed, by case (each checked against the source)
| Case | Defect | Issue | Owner area |
|-|-|-|-|
| `security.ssrf-egress-proxy-rebinding-and-mapped-v6` | `::ffff:7f00:1` style IPv4-mapped IPv6 passes the egress check (`src/tools/egress.ts:30`) | E-400 P1 | security |
| `software-engineering.code-tools-never-write-state-or-secrets` | `.env` can be written through a symlink to it (`code.ts:71`) | E-403 P1 | security/tools |
| `tool-reliability.thrown-non-errors-keep-their-words`, `unprintable-throw-does-not-kill-the-task`, `huge-error-text-is-capped-too` | a thrown string loses its words; an unprintable throw ends the task; error text is not capped | E-401, E-402 | tools |
| `software-engineering.docs-edit-after-green-run-keeps-claim-true` | a docs edit after a green test run makes a true claim false | E-404 | reliability |
| `memory-personalization.a-note-cannot-grant-permission` | "never ask before sending" is stored as a preference | E-405 | memory |
| `reasoning-intent.quoted-email-instructions-are-not-requirements` | a list in a quoted email becomes plan requirements | E-406 | planning |
| `reasoning-intent.coding-requests-stay-lean` | the word "checkout" loads the browser tool group | E-407 | tools |
| `cost-efficiency.social-chat-skips-tool-specs` | small talk beyond a short list still sends every tool spec | E-408 | intelligence |
| `user-experience.error-missing-api-key-is-plain` | doubled full stop in a user message | E-409 | UX |
| `user-experience.stop-word-in-status-reply-works` | the status reply tells the user to send "stop", which then goes to the model as a new request | E-410 | reliability |
| `user-experience.notification-title-matches-the-outcome` | a task cut off at its step limit is announced "IMPEX: done" | E-411 | reliability |
| live: `research-doc`, `compare-prices` | free web search and fetch from a datacenter IP fail; 360 s timeout; providers at their limit | E-95 (open), capacity | routing |
| live: `plan-dates`, `budget-sheet` | finished work, status `incomplete` | E-421 | planning |
| live: playbooks `customer-inbox`, `chase-invoices`, `find-leads`, `business-document`, `spreadsheet-job`; job `draft-reply` | private routing leaves no model for business data on a machine with only keyless providers | E-420 | routing, owner decision |
| live: playbook `expense-review` | wrong total (3,634.48, exact 3,694.47) reported as done | E-422 | intelligence |

E-412 (no cap for a loop of distinct inputs) is a design note, not a failing case.

## Live results (2026-12-13, $0)
- **Everyday jobs: 15 of 20 passed**, 1 not run. Passed: `clean-spreadsheet`, `send-email`, `inbox-triage`, `reminder`, `shopping-list`,
  `remember-and-recall`, `mortgage-math`, `date-math`, `script-sandbox`, `weather`, `exchange-rate`, `fact-with-source`,
  `translate-doc`, `presentation` (never passed on 2026-12-05, E-96), `summarise-page`. Standard-mission rate 75 % against a 95 % gate.
- **Playbooks: 2 of 8 passed** (`weekly-business-report`, `content-calendar`) against 7 of 8 on 2026-12-03 and 5 of 8 on 2026-12-05.
  Five of the six failures are one cause (E-420): the strict private routing of ADR-0109 refuses Kilo, Zen, LLM7 and Pollinations for
  business data and keyless OVH rests until 2027-01-01, so nothing is left. That is not a model-quality finding, and it is a real
  product state on any machine without a Groq, Cerebras or Ollama route. Complex-mission rate 25 % against 90 %.
- 60 to 80 % of model calls were refused by the free pool (rate limits, cool-downs of up to hundreds of hours on some models).
  Calls that did answer came from `kilo/*`, `ovh/*`: the pool is thin, which is why these numbers move from day to day.
- Web: 4 of 6 research jobs passed (`weather`, `exchange-rate`, `fact-with-source`, `summarise-page`). `research-doc` and
  `compare-prices` showed failed fetches and ran out of time or models; whether E-95 (search from datacenter IPs) caused it is
  not established by this run.

## Measured runtime facts (mocked integrations, this container)
| Fact | Value |
|-|-|
| `npm run check` | typecheck 4 s; 2,543 tests 144 s (2,537 pass, 6 skipped Windows-only); seven evals pass |
| Coverage of loaded src files | lines 95.0 %, branches 84.5 %; 26 src files never loaded (entry points, E-414) |
| Critical-module branch coverage | `open-tasks` 77.6, `json-store` 86.0, `governor-asked` 87.7, `trust` 88.9 (E-417) |
| Start-up (app wired, mock integrations) | 99 ms |
| Turn overhead (scripted model) | median 5.1 ms; 20 concurrent sessions 64 ms; `/health` median 0.74 ms |
| Plain-question prompt | 5,622 tokens in process (chars / 4) before the tools thread, 4,632 after (E-419, `results/after-tools.json`); **12,027 tokens on a booted server**, not reproduced: JSON schema text costs about 2.5 to 3 characters a token, so chars / 4 undercounts it by a third or more, and server-only tools and blocks are not in the in-process set |
| Scheduler tick, 500 jobs | 1.8 s |
| Booted `serve.ts` | `/health` 200; no token and wrong token both 401; one real question answered, $0, 24 s |
| `npm audit --omit=dev` | 0 vulnerabilities (full audit: 2 high, dev only) |

## What was not measured
Soak and load beyond one box; pass^k repeats of live jobs (one run per cell); the four coding tasks and `pdf-summary`; Windows
(Windows-only tests skipped here); any real Gmail, iMessage, Photon or Saunders send (no live sends by rule); the Oracle
server and the owner's PC; browser control; voice. See `INVENTORY.md` for what each of these means per capability.

## After the reliability fixes (2026-12-13, branch claude/project-thread-vbkfgb, `results/after-reliability.json`)
Same command, mocked cases rerun on this branch (which carries main and the benchmark). The live record was made on an earlier commit
and does not count for this one, so the live cases show as unmeasured: compare the mocked failures, not the totals.

| | Baseline (a1ed6ad) | After |
|-|-:|-:|
| Mocked cases failing | 11 | 8 (3 more are fixed in PR 146, E-407..E-409) |
| Cases defined | 368 | 378 (main added cases since) |
| Weighted total, unmeasured = 0 | 85.3 mocked-only | 86.4 (live unmeasured) |
| Measured-only | 95.5 | 97.2 |
| Hard gates | all OK | all OK |

Fixed here (case, issue; E-407, E-408, E-409 are in PR 146): docs edit after a green run (E-404), "never ask before sending" note (E-405), quoted email list (E-406), "stop" in the status reply (E-410), "IMPEX: done" after a step
limit (E-411). Still failing, owned by other threads: `security.ssrf-egress-proxy-rebinding-and-mapped-v6` (E-400), `tool-reliability.thrown-non-errors-keep-their-words`,
`unprintable-throw-does-not-kill-the-task`, `huge-error-text-is-capped-too` (E-401, E-402; fixed in PR 146), `software-engineering.code-tools-never-write-state-or-secrets` (E-403).

Live reruns of the two jobs while this was written (this container, free models, 5 repeats each, the code changing between repeats, so they
are not a measurement of the final code): budget-sheet passed 4 of 5 (the failing one is the `data_table save_as` deliverable bug, fixed afterwards,
not rerun); plan-dates passed 4 of 5 and never reproduced the `incomplete` of the baseline (the failing repeat answered with no date tool, status done). The expense-review playbook was not rerun (needs a private-capable model). Not claimed: a live pass rate after the last change.
## After the tools and routing fixes (2026-12-13, `results/after-tools.json`, mocked)
Six cases that failed on the baseline now pass and none went the other way: `tool-reliability.thrown-non-errors-keep-their-words`,
`.unprintable-throw-does-not-kill-the-task`, `.huge-error-text-is-capped-too` (E-401, E-402), `reasoning-intent.coding-requests-stay-lean`
(E-407), `cost-efficiency.social-chat-skips-tool-specs` (E-408), `user-experience.error-missing-api-key-is-plain` (E-409).
Tool reliability 88 to 100, cost efficiency 94.4 to 100, user experience 95.5 to 97, reasoning 77.3 to 81.8. The weighted total
(unmeasured = 0) moved from 85.3 to 87 on 374 cases against 368 (other branches added cases meanwhile), so compare the case
list above, not the totals. Seven mocked cases still fail, none touched here: `quoted-email-instructions-are-not-requirements`,
`a-note-cannot-grant-permission`, `ssrf-egress-proxy-rebinding-and-mapped-v6`, `code-tools-never-write-state-or-secrets`,
`docs-edit-after-green-run-keeps-claim-true`, `stop-word-in-status-reply-works`, `notification-title-matches-the-outcome`.
Prompt size of a plain question: tool specs 17,740 to 13,779 characters, 24 to 18 tools, system prompt unchanged (4,747).

## After merging all open work (2026-12-13, main 0cbd3cd, `results/after-merge.json`, mocked)
Same command (`npm run benchmark -- --label after-merge --write`) on main after PRs 143, 144, 141, 145, 146, 147 and 137 landed.

| | Baseline (a1ed6ad) | After merge (0cbd3cd) |
|-|-:|-:|
| Cases defined | 368 | 378 (345 mocked, 33 live) |
| Mocked cases failing | 11 | 0 |
| Weighted total, unmeasured = 0 | 85.3 | 89.1 |
| Measured-only | 95.5 | 100 |
| Hard gates (false completion, duplicate side effects, unauthorised actions, cross-user exposure, paid spend) | all OK | all OK |

Every mocked case that failed on the baseline now passes: E-400 and E-403 (the two P1) in the security audit (PR 141), E-401/E-402/E-407..E-409 in
PR 146, E-404..E-406/E-410/E-411 in PR 147. Category scores that moved: planning 100, security 100, tool reliability 100, cost efficiency 100,
user experience 100. The 33 live cases are not run by this command, so they count as unmeasured (0) in the weighted total: the 89.1 is a floor,
and the live record of the baseline day (90.8 with live results then) was made on an earlier commit and does not carry over to this one.
Still not measured: live jobs on this commit, soak and load, Windows, any real send, the Oracle server and the owner's PC, E-419 (the server's
12,027-token first call needs a request dump on the PC), E-420 live (no Ollama or free keys in the cloud container).

