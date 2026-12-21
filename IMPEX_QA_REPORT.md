# IMPEX QA report, 2026-12-20

Branch `claude/project-thread-ce8hl3`, base `main` 29b519b. One engineer, one pass, **mocked and local only**: nothing was sent,
deployed, merged or spent, and no model answered (the cloud container has no network to the free model pool). Every number below
is a command's output from this session unless it is marked "recorded" (an earlier dated run, not repeated).

## 1. Executive summary
- IMPEX is a solid single-owner assistant with strong guard rails and an unusually deep offline test base. Its weak side is
  proof: nothing in the owner's 15 acceptance tests is live-verified, and live intelligence/completion numbers are one earlier
  run on free models (everyday jobs 15 of 20).
- This pass added fuzz and black-box checks the suite lacked and found **three defects, all fixed with tests that failed first**:
  E-1043 (P3), E-1044 (P2), E-1045 (P2). No cross-user exposure, unauthorized spend path or unauthorized execution path was found.
- Not ready for "millions of users": single-process design, no load test beyond 500 concurrent HTTP clients on one box, the public
  multi-tenant line is experimental, and the PC could not be reached (offline) so every PC-only check is blocked.
- **Overall production readiness: 62/100** as a one-owner assistant; **35/100** as a multi-million-user service.

## 2. What was run (reproduce with these)
| Command | Result |
|-|-|
| `npm run check` (baseline, main 29b519b) | 3,221 tests: 3,215 pass, 0 fail, 6 skipped (Windows-only/non-root); 7 evals pass |
| `npm run check` (final, with the fixes) | **3,230 tests: 3,224 pass, 0 fail, 0 cancelled, 6 skipped**; typecheck clean; reliability 25/25 scenarios, 0 false completions; planning and adaptive ceilings hold |
| `npm run qa:fuzz` (6 properties x 400 cases; seeds 1 to 6 at 1,500) | before the fixes 2 of 6 failed; after: all pass on 7 seeds |
| `npm run qa:probe` (real server, private port, no keys) | 25/25 checks |
| `npm run acceptance` | 4 passing mocked, 10 partial, 1 pending, **0 live-verified** (unchanged, recorded state) |
| Web UI, headless Chromium, 1280 and 390 px, screenshots in `/mnt/project-files/qa-2026-12-20/` | renders, no horizontal scroll, 58 controls all named, 0 targets under 24 px, one unlabeled hidden file input (not worth a row) |
Skipped: 6 tests are Windows-only or need a non-root user (existing, listed in STATUS.md). Executed here: 3,230 unit tests + 25 probe checks + 25 reliability scenarios + the 6 new fuzz properties (about 12,000 generated cases per default run).

## 3. Feature inventory and status
Source of truth: `docs/capabilities.json` (69 capabilities: 11 fully-tested, 43 partially-verified, 9 experimental, 5 planned, 1 blocked) and its areas: models, agent, tools, security, memory, missions, channels (HTTP/web/CLI, Telegram, iMessage via Photon, email, voice, observers), business, creation (site builder), operations. I did not rebuild it; I checked it exists and is test-enforced (`acceptance.test.ts`).
Interfaces exercised this pass: HTTP API and the chat web page (real server, desktop and mobile). **Not exercised: iMessage, Telegram, email, voice, the PC, the public line, real model providers, MCP servers** (no network, no PC, no keys, none are mine to send through).

## 4. Findings (this pass)
| ID | Sev | Finding | Root cause | Status |
|-|-|-|-|-|
| E-1045 | P2 | HTTP API, chat channels and schedulers down 72 s at start-up (90 s cap) when the shipped browser tool server's `npx` stalls; the self-restart helper waits 90 s for /health, so good new code could be rolled back | `boot.ts` awaited every tool server before starting anything | fixed: 15 s budget, tools join when they connect. Measured 72.3 s to 16.3 s on a real boot. Test `boot-wait.test.ts`; not re-measured on the PC |
| E-1044 | P2 | The "never goes to the phone" file guard missed Windows spellings: `data\.\x`, `data\\x`, `impex.mcp.json.`, `.env ` and `.env:stream` (7 of 96 spellings leaked) | the guard matched the path as written, Windows folds it | fixed: judged as written and as Windows folds it. Needs an injected PC reply to matter (path regex needs a known extension) |
| E-1043 | P3 | A NUL/DEL/U+0085 in an email address passed validation and went into a header | `EMAIL_ADDRESS` excluded whitespace but not control characters | fixed |
Not defects (checked): 404 for `/v1/wallpaper` when none is set is console noise (P4); `HEAD /` is 404 while `GET /` works (P4); the chat greeting says "Michael" (single-owner product; the public line is separate) (P4).

## 5. Security and privacy (what was and was not shown)
Held: unauthenticated and wrong-token requests 401, token in a query string refused, 7 traversal spellings 404, 200 KB body 413, bad JSON 400, unsigned webhook not a message (also 2,800 fuzzed forged or replayed deliveries), CSP + frame + nosniff headers, login lockout after 5 tries (429), 14 secret-shape families never survive redaction in 10 wrappers, own state unwritable through case, `..`, `//`, symlink spellings, outgoing mail never grows a header (400 fuzzed mails), damaged state files never throw (150 fuzzed corruptions). Spend: every paid fetch (SMS, ElevenLabs, OpenAI) sits behind `paidAllowed` in `app.ts`; the existing paid-service suite passes; cost report says 0 calls, $0.
**Not tested:** real prompt injection against a live model (mocked injection and cross-user suites pass); the public multi-tenant WhatsApp provider's cost gate (`src/public/providers.ts` read, not exercised); dependency audit (no `npm audit`/Semgrep/Trivy run: no network); authenticated-API fuzzing; SSRF against a real resolver.

## 6. Performance (real server, one process, 4 CPUs shared with the test runner)
| Load | `/v1/overview` |
|-|-|
| 1 concurrent | 1,005 req/s, p95 1 ms |
| 10 | 2,564 req/s, p95 9 ms |
| 100 | 3,377 req/s, p95 71 ms |
| 500 | 4,337 req/s, p95 138 ms, 0 failures |
Start-up to /health: 1 s with no tool servers, 16 s with the shipped config on a stalled network (was 72 s). Memory 221 MB to 244 MB over 3,000 requests (about 8 KB a request; no leak proof, short run). **Not measured:** model latency, token use per task, long-run growth, 1,000+ users, database contention.

## 7. Intelligence, autonomy, assignments: NOT re-measured
No model could answer from this container, so there is no new intelligence benchmark, assignment completion rate or screenshot of a finished website, spreadsheet or game. Recorded earlier results, not repeated: benchmark 90.8 weighted with live record (2026-12-13, `docs/benchmark/RESULTS.md`), everyday live jobs 15/20, playbooks 5/8, coding 92.5 vs 100 for Claude (2026-12-09, one run). The 17 user personas, the multi-day business simulation, and the real-assignment sweep are **untested** and need the PC with keys (`npm run live:verify`, ADR-0288, never run).

## 8. Scores (0 to 100; "conf" = how much of it I measured)
| Category | Score | Evidence | Conf |
|-|-:|-|-|
| Intelligence | 70 | live everyday 15/20 (recorded) | low |
| Reasoning | 78 | benchmark reasoning 86.4 mocked+live, planning 100 mocked | low |
| Coding | 80 | 92.5 vs 100 recorded single run; unmeasured coding tasks | low |
| Research | 75 | benchmark 86.7; one live PC question passed | low |
| Autonomy | 68 | acceptance 4/15 mocked pass, 0 live | low |
| Task completion | 68 | everyday 15/20, playbooks 5/8 recorded | low |
| Output quality | 65 | not inspected this pass | very low |
| Tool reliability | 85 | benchmark 88; 3,230 tests; 0 false completions in 25 scenarios | med |
| Memory | 82 | adaptive eval: 11/12 retrieval, 0 leakage across 6 accounts (mocked) | med |
| Security | 88 | 25/25 black-box checks, fuzz clean after fixes, benchmark 98.5; 2 real defects found; no external pentest | med |
| Privacy | 78 | private-routing gate exists; Gemini/PC settings are the owner's; no data-flow audit | low |
| Performance | 82 | numbers in section 6; model path unmeasured | med |
| Scalability | 40 | one process, 500 clients tested, nothing beyond; soak test is `planned` in the inventory | med |
| Resilience | 80 | real SIGKILL acceptance (mocked model), JSON repair fuzz, E-1045 fixed | med |
| User experience | 78 | screenshots good; hard-coded owner name; no onboarding walk-through done | low |
| Messaging | 65 | mocked + webhook fuzz only; no live send, no PC | low |
| Proactive assistance | 55 | inventory: partial; not exercised | low |
| Cost efficiency | 90 | every paid path gated; $0 report; not live | med |
| Multi-user reliability | 70 | 0 cross-user hits in suites; no concurrent-user load test | low |
| **Overall production readiness** | **62** | single owner yes with the PC checks done; public product no | |

## 9. Remaining bugs and blockers
Open from earlier threads and not touched: see `docs/engineering/ISSUES.md` (E-132 PC self_check timing, E-414, E-420-family routing, E-1021..E-1025 live verification gaps). Blocked here: everything needing the PC, keys or network (live evals, iMessage/Telegram/email/voice, browser control on a real site, accessibility on the authenticated pages, dependency scans).

## 10. Roadmap (by risk)
1. Run `npm run live:verify` on the PC and record the result (P1: the proof gap). 2. Deploy E-1045 and re-measure restart on the PC. 3. Soak test plus a 100-user simulated-account load test of the public line (P1 before any growth). 4. Run Semgrep/`npm audit`/Trivy where there is network. 5. Walk the 17 personas live with a keyed model and record deliverables. 6. Stop hard-coding the owner's name in the web greeting (P4).
