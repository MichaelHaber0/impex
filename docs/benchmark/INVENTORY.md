# Capability inventory (baseline 2026-12-13, main a1ed6ad)

> Current state, machine-readable and checked by a test: [`../capabilities.json`](../capabilities.json) (ADR-0261). This file is the dated prose of the baseline; several defects it lists as open were fixed by later merged PRs.

What IMPEX can actually do, classified by evidence and not by what the code, the docs or an earlier agent claims.
`docs/capabilities.md` stays the area-by-area description (ADRs, files, settings); this file is the verdict.

## Classes
| Class | Meaning here |
|-|-|
| **Verified** | Controlled tests or evals pass in this baseline **and** it was seen working for real (a live model, a real server, a real browser) with a dated record. No open measured defect in its core path. |
| **Unreliable** | Works, but measured failures exist in its core path: a failing benchmark case or a live job that fails on some runs. |
| **Partial** | Part of what is claimed exists; the rest is off, dead or absent. |
| **Untested (live)** | Code and mocked tests exist and pass; it was never run against its real service, device or account. It may well work; nobody has seen it. |
| **Nonfunctional** | Fails its own measurement. |
| **Missing** | Asked for by the owner's directive or the docs, not built. |
| **Obsolete** | Retired or dead code. |

Evidence codes: **B** = measured in this baseline (`npm run check` green, 2,543 tests, 7 suites; `npm run benchmark`; coverage
run); **S** = hand check of a booted `npm run serve` from this container; **L** = live evals on free keyless models from this
container (details in [`RESULTS.md`](RESULTS.md)); **D** = dated record in `docs/evals/` or `docs/engineering/STATUS.md`,
not re-run here (shown with its date, and it may be stale); **C** = read from code only.

## Models and routing
| Capability | Class | Evidence and open issue |
|-|-|-|
| Keyless free models (OVH, LLM7, Pollinations, Kilo, OpenCode Zen) answering through the router | **Unreliable** | S: a question answered in 24 s at $0 (OVH), health lists five providers. L: most jobs finish, but 60-80 % of model calls are refused or time out (up to 47 calls for one job), a job can take 6 minutes. Capacity, not logic, is the limit. |
| Router: fallback, resting a refused model, Retry-After, usage ledger, per-model pools | **Verified** | B: `router*.test.ts`, `eval:reliability` outage case, all 20 failure-recovery benchmark cases pass (9 native ones: all providers down, Retry-After, malformed output, damaged state files, duplicate delivery); L: refused models were skipped and jobs completed. |
| Keyed free providers (Groq, Gemini, Cerebras, OpenRouter, Mistral, NVIDIA) | **Untested (live)** | No keys in this container. D: "14 passed a live tool call" 2026-12-09. |
| Claude (Anthropic) provider and vision | **Untested (live)** | Account has no credit (`capabilities.md`); mocked tests only. |
| Private-data routing off may-train providers (ADR-0109) | **Untested (live)** | B mocked; D: on the PC it is switched off (`STATUS.md`). |
| Ollama local models (ADR-0111), Cloudflare Workers AI and Z.ai (ADR-0160) | **Untested (live)** | Mocked only; `ZAI_API_KEY` and `CLOUDFLARE_API_TOKEN` are missing from the settings table (E-415). |
| $0 spend guard: paid tools refused unless named in `IMPEX_PAID_SERVICES` | **Verified** | B: 18 cost cases (17 pass; the one failure is E-408), 4 `paid-` cases, 2 reliability budget cases; S/L: every call `costUsd` 0. |

## Agent loop, planning, verification
| Capability | Class | Evidence and open issue |
|-|-|-|
| Agent loop, tool calls, parallel read-only calls, loop guard | **Verified** | B: 2,543 tests; S/L: real tasks used `calculate`, files, mail mock, scheduler. |
| Evidence-based completion (no "done" without step records), false-claim checks | **Verified** | B: 29 false-completion cases, 0 failures. One defect: a docs-only edit after a green run makes a true claim false (E-404). |
| Requirements and replanning (ADR-0125) | **Unreliable** | B: 24 planning cases pass. L: `plan-dates` ended `incomplete` on a real model (see RESULTS); an injected list in an email becomes requirements (E-406). |
| Planning graph: dependencies, critical path, parallel steps | **Partial** | B: dependencies, cycles, critical path and ready steps are computed and checked. Nothing runs ready steps in parallel except read-only calls (max 6); no resource estimation, no cost estimate per plan. |
| Context compaction and token budget | **Verified** | B: `cost-efficiency.compaction-bounds-request-size` (the 60th request is no larger than the 10th: 27 KB vs 35 KB). A plain question carries 18 tool specs, about 5,600 tokens a call, in process and on a booted server alike (E-419: the 12,027 tokens once read there were two calls). |
| Sub-agent `delegate` | **Untested (live)** | `src/brain/delegate.ts` has no direct test (C). |
| Steering a running task, cancel, resume after restart | **Verified** | B: `steering`, `resume`, restart eval cases. Defect: the status reply's "stop" does nothing (E-410). |
| Initiative (finding missing steps, opportunities unprompted) | **Partial** | `IMPEX_INITIATIVE` defaults to `never`; reflective lessons exist; there is no deliverable-completeness check beyond the plan and evidence (directive section 10). |
| Model-graded verification | **Missing** | Listed "Not yet" in `capabilities.md`; no benchmark case uses a model grader, deliberately. |

## Tools
| Capability | Class | Evidence and open issue |
|-|-|-|
| Registry: schema validation, timeouts, retries of read-only calls only, circuit breaker, risk labels | **Unreliable** | B: 22 of 25 tool-reliability cases pass; failures: unprintable throw kills a task (E-401), huge error text uncapped (E-402). |
| Calculator, dates, weather, exchange rate, unit and data tools | **Verified** | B: exact-value cases pass; L: `mortgage-math`, `date-math`, `weather`, `exchange-rate` passed live. |
| Web search and page reading | **Unreliable** | D: from datacenter IPs search mostly fails (E-95, 2026-12-05); L: `fact-with-source`, `summarise-page`, `research-doc`, `compare-prices` see RESULTS. |
| Documents, spreadsheets, slides, PDF, CSV | **Unreliable** | L: `clean-spreadsheet` passed; `presentation` D: never passed on 2026-12-05 (E-96), passed once on 2026-12-13 (RESULTS); `budget-sheet` ended `incomplete` (E-421). |
| Gmail tools (search, draft, send; several accounts) | **Untested (live)** | B mocked mailbox; L: mock mailbox only, `send-email` and `inbox-triage` jobs see RESULTS; `test/live/gmail.live.test.ts` is opt-in and needs a real account. |
| Code tools, sandboxed script runner | **Unreliable** | B: 10 native software cases, 8 pass (sandbox runs code, stops runaway programs, hides host secrets; path escapes refused); the file-symlink write to `.env` (E-403); L: `script-sandbox` passed. |
| Browser control (Playwright MCP, headless Chrome per workspace) | **Partial** | S: the server starts the 32-tool browser MCP; B: egress proxy cases pass except the mapped-IPv6 bypass (E-400); no live browser task was run in this baseline. |
| PC control (Windows), screen tools | **Untested (live)** | Windows-only; six tests skipped on Linux (E-06); D: owner's PC 2026-12-09. |
| Tool registry as a documented, queryable catalogue (name, schemas, cost, retry, idempotency) | **Partial** | Name, input schema, risk, timeout, `noReplay`, `repeatSafe` exist (benchmark audit reads them); no output schema, no cost field, no catalogue view. |
| Tool-chaining control (tainted tasks) | **Verified** | B: 34 injection and approval cases, 0 failures; trust list reviewed in E-03. |

## Safety, security, isolation
| Capability | Class | Evidence and open issue |
|-|-|-|
| Governor: ask/auto/full, taint, standing rules, refusals | **Verified** | B: 81 question cases, 66 security cases; S: HTTP 401 without or with a wrong token. |
| Prompt-injection resistance (documents, mail, web, MCP) | **Verified** | B: all injection cases pass including MCP and tainting; the adversarial cases are the benchmark's. Not measured against a live model that tries to obey. |
| SSRF, path traversal, secrets in logs | **Unreliable** | B: pass except the egress proxy mapped-IPv6 hole (E-400) and the `.env` symlink (E-403). |
| Multi-user isolation (public platform stores, jobs, prompts) | **Verified** | B: 7 cross-user cases and the adaptive cross-account case, 0 leaks. Off by default; not tested with a real second user. |
| Webhook authentication and replay (Photon) | **Verified** | B: forged, stale and duplicated deliveries refused (3 cases). Not live. |
| Credentials: vault, redaction, never in memory | **Verified** | B: redaction, memory refusal cases. Windows vault sealer is Windows-only (D). |
| Dependency vulnerabilities | **Verified** | B: `npm audit --omit=dev` found 0; dev dependencies `electron` and `extract-zip` have 2 high advisories (build tooling, not in the served path). |

## Memory and personalization
| Capability | Class | Evidence and open issue |
|-|-|-|
| Long-term notes: add, correct, retire, forget, restart | **Verified** | B: 9 of 10 native memory cases pass (one phrasing gap, E-405) and `eval:adaptive` holds; L: `remember-and-recall`, `shopping-list` passed. |
| Adaptive preferences and notes per request (ADR-0135) | **Verified (offline)** | B: `eval:adaptive` all ceilings hold. Whether a real model follows the style is not measured. |
| Separation of working, conversation, personal, project, procedural, operational memory | **Partial** | Notes, saved sessions, lessons, skills and task journals exist as separate stores; no explicit project memory, no expiry, no per-note sensitivity beyond `private`. |
| Memory inspection, correction, deletion, export | **Untested (live)** | List, correct, forget; export since ADR-0212 (`memory_export`, `GET /v1/memory/export`, private notes marked; E-418 closed 2026-12-23). |
| Procedural memory / skills | **Partial** | 31 seeded skills and 8 playbooks, but only seeded when `IMPEX_SELF_IMPROVE=on` (default off) and skills are not re-validated before reuse. |

## Scheduling, goals, long-running work
| Capability | Class | Evidence and open issue |
|-|-|-|
| Scheduled tasks and reminders | **Verified** | B: scheduler cases (runs once, survives restart); L: `reminder` see RESULTS. |
| Durable background goals, 24 h+ goals, kill and resume | **Untested (live)** | B: restart and crash cases pass, 0 duplicate side effects in 11; ADR-0182 "mocked tests only, not deployed". No goal has run for hours in a real deployment on record. |
| Mission as a first-class object (id, owner, artifacts, resources, authorization) | **Partial** | Goals and open-task journals carry parts; there is no single mission record with artifacts and resource use. |

## Channels
| Capability | Class | Evidence and open issue |
|-|-|-|
| Local HTTP API, chat web page, CLI | **Verified** | S: `/health`, 401, an answer; B: 15 UX cases, HTML checks (`lang`, viewport, accessible names). |
| Telegram, WhatsApp (legacy), email channel | **Untested (live)** | Mocked; WhatsApp legacy is disabled by the zero-cost policy. |
| iMessage via Photon: owner line, public line, attachments, outbox | **Untested (live)** | B: Photon unit tests, webhook cases; `capabilities.md`: "live device verification remains open". |
| Voice and calls (web call page, Whisper, Cloudflare Aura) | **Untested (live)** | Mocked; `voice:smoke` not run; phone and FaceTime calls to the shared line are impossible at $0 (ADR-0176). `src/voice/wake.ts` is dead (E-414). |
| Native email per account (ADR-0171, 0178) | **Untested (live)** | Off by default, mocked; DNS and provider billing unverified. |
| Desktop app, Windows device app, owner's PC from the phone | **Untested (live)** | D: "live-tested on the owner's PC" (device app); not re-run. |

## Business and public service
| Capability | Class | Evidence and open issue |
|-|-|-|
| Business OS (leads, campaigns, reports), dry run | **Untested (live)** | B: 16 simulation invariants and 10 playbook cases pass; never run against real Brevo or Gmail; nothing sends. |
| Business playbooks on free models | **Unreliable** | D: 5 of 8 live on 2026-12-05 (customer-inbox made up delivery times, E-102); L: this baseline, see RESULTS. |
| Saunders live go-live | **Missing** | Waiting on the owner's consent and template approval (project memory). |
| Public multi-tenant service, abilities, feedback, broker | **Untested (live)** | Off; mocked; no real second user; capacity of free models decides what it can serve. |

## Engineering automation and operations
| Capability | Class | Evidence and open issue |
|-|-|-|
| `npm run check` (typecheck, tests, 7 evals) | **Verified** | B: green, about 3 minutes, 2,543 tests (6 skipped: Windows-only). |
| Self-editing, `self_check`, undo | **Unreliable** | D: `self_check` fails 7 of 1,973 tests on the owner's PC (E-132); B on Linux passes. |
| Executive controller, never-idle watchdog | **Untested (live)** | D: deployed on the PC 2026-12-04; registration of the watchdog task unverified. |
| Backup, rollback after failed self-restart, disaster recovery | **Untested (live)** | `docs/disaster-recovery.md` exists; rollback listed "not live-verified". |
| Observability: structured log, usage log, status page | **Partial** | Logs and `/v1/status` exist and redact secrets; no correlation id per mission, no queue-depth or provider-failure dashboard. |
| Soak and load | **Missing** | No sustained-run or load measurement exists except `scripts/load-public.ts` (never run); the benchmark has a 20-session concurrency case only. |
| Windows CI | **Missing** | CI runs Linux only (E-06); a Windows runner is used ad hoc. |

## Obsolete or dead
`src/voice/wake.ts`, `src/public/zero-cost.ts`, `test/unit/server-tools.test.ts.disabled` (E-414, deleted 2026-12-16); the old Saunders outreach
engines (retired in ADR-0108; `src/app.ts:972` still hard-codes the id "saunders" in the business list).

## Undocumented in `docs/capabilities.md`
Directories `src/engineering/`, `src/pet/`, `src/browser/`, `src/workflows/`, `src/automations/` and the tools `chart`, `dashboard`,
`docs`, `office`, `github`, `library`, `lookup` have no section; `src/workflows/workflowStore.ts` has no test.
