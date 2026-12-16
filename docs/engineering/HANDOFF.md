# Agent hand-off log

Shared notes between the coding agents that work on IMPEX (Claude Code, Codex, OpenCode, IMPEX itself). Newest first.
(Moved here from `docs/agents/HANDOFF.md` on 2026-12-03.) This file keeps the newest 15 entries; when you add one, move the
oldest to the top of [`docs/archive/HANDOFF-older.md`](../archive/HANDOFF-older.md).
Read the top entries before starting; add one entry when you finish a task. Keep each entry under 12 lines.
Facts only: what changed, how it was checked, what is open. Never put keys, emails, customer data or server
addresses here. Long-lived decisions go in an ADR (`docs/decisions/`), not here; what is open goes in `ISSUES.md` / `TASKS.md`.

Format:

```
## YYYY-MM-DD: <task in a few words> (<Claude Code | Codex | OpenCode>, branch <name>, PR #<n or none>)
- Changed: <files or areas>
- Verified: <commands run and their result, e.g. npm run check: 1480 pass, 0 fail>
- Not verified / assumed: <anything not checked>
- Open: <what the next agent or the owner should do>
```

## 2026-12-16: memory cap on the server's IMPEX service after a freeze (Claude Code, branch claude/project-thread-5qey0s)
- Changed: `deploy/impex-memory.conf` (600M RAM, 256M swap, OOMPolicy=continue), installed on the server as `impex.service.d/99-memory.conf`; owner said yes. Server owner agent and PC were deployed to a6de0c2 the same day.
- Why: ffmpeg inside impex.service held about 450M RAM and 1G swap on the 956M server and froze it (~2026-12-16 01:30Z); OOM kills roughly nightly since 2026-12-13.
- Verified on the server: cgroup limits applied, health 200, plain ask answered; a throwaway unit with the same policy and a 100M cap lost only its memory hog, its shell and sibling kept running.
- Not verified: the real ffmpeg job has not run under the cap yet; which task starts that ffmpeg is unknown.
- Open: find the ffmpeg caller and bound it in code (`src/public/media.ts` already uses prlimit; `src/telegram/bot.ts` and `src/photon/channel.ts` do not).

## 2026-12-10: outbound mail through Brevo instead of Resend, ADR-0177 (Claude Code, branch claude/project-thread-55eogb, draft PR)
- Changed: `src/billing/mail-broker.ts` (Brevo `v3/smtp/email`, one pool with the sign-up codes capped at 280 a day, headroom for codes, free-plan and domain checks against Brevo itself, sender registration, per-account address binding, idempotency records), `mail-store.ts` (SQLite), `broker-index.ts`, `src/public/mail/send-limits.ts` (attachment types, safe names), `tools.ts` (`forward_id`), `store.ts` (a sent message takes Brevo's Message-ID so replies thread), caps 180/day 5,400/month, settings rows (Resend rows removed), `docs/native-email.md`, ADR-0177, issues E-335..E-340.
- Verified: `mail-broker-brevo.test.ts` (10, request shape, 401/402/403/429/5xx/lost, quota pool, impersonation, injection, idempotency, registration) and `mail-service.test.ts` (forward, threading, guard) pass; typecheck clean; `npm test` 2,284 pass, all pass after merging main (E-340 was already fixed there); the offline evals ran green. All mocked.
- Not verified / assumed: every Brevo behaviour (E-338), that `impex.dpdns.org` is authenticated in the account the broker holds (E-336: the connector's account lists only another domain), the "Sent with Brevo" sticker (E-337). **No email was sent to anyone.**
- Open: public sending needs Brevo's written confirmation (E-335) in `IMPEX_BROKER_BREVO_TERMS_REF`; owner gives the key by file path (docs/native-email.md); deploy thread adds the shared-pool evidence (E-339) and deploys only on the owner's word.

## 2026-12-13: deploy of main a00bf0a to PC and the owner server line (Claude Code, branch claude/project-thread-fm06j6)
- Changed: PC fast-forwarded from 0cbd3cd and restarted; server owner agent on a new release folder; backups and rollback taken first. Public and pilot lines left on 0cbd3cd.
- Verified (live): PC and server health 200, ask, emergency stop on and off, /v1/ops shows quiet hours (off) and the iMessage line; server NRestarts 0, loopback-only listeners, unsigned webhooks refused. New tests on the PC: 41 pass.
- Not verified: a new iMessage round trip, progress words, files after a goal, quiet hours while on, the welcome text, the unsupported-message note.
- Open: the pilot and public releases do not have PR 148 or PR 150.

## 2026-12-13 (later): follow-ups on PR 159 (Claude Code, branch claude/project-thread-o4zcft, draft PR 159)
- Changed: check sandbox network fence (E-890: `unshare -rn` on Linux + `src/maintenance/no-net.cjs` preload everywhere); sealed `site_image` credits (E-894); screen-reader style readout and link-purpose finding in `site_check` (E-739); acceptance test 15 harness `npm run acceptance:t15` (`evals/acceptance-t15.ts`, 3 broad objectives, 9 automatic checks, human checklist; verdict is never PASS).
- Verified: targeted tests (maintenance, images, crawl with real Chrome, t15, acceptance manifest) pass; full `npm run check` result in the PR. Second review's six findings fixed earlier (symlink/glob grants, dark-mode tokens, intent words, margin floor). A third review of this delta found 8 more, fixed with tests: two network doors (UDP constructor, `_listen2`), a dropped credit and an alt change not flagged, a space in the folder name, link-purpose false positives, the runner printing PASS for test 15 (now UNJUDGED), gameable t15 checks (exact read tools, cited sites must have been touched, a real limits section).
- Not verified: test 15 has not run live (needs a free model and a person to read the files); the network fence on Windows/macOS is the preload only; a real screen reader.
- Open: second live run on the PC needs the fixed main deployed (owner's word); test 15 stays pending until a person judges a live run.

## 2026-12-13: close the next-gen gaps with live checks (Claude Code, branch claude/project-thread-o4zcft, draft PR; ADR-0270..0273, E-850..E-895)
- Live (owner's PC, free model, `docs/evals/live-pc-2026-12-13.md`): research PASS (one bug), one-shot site FAIL (18 min, 68 calls, form dropped while claimed, dark-mode text invisible, six spec-as-string rejections), notification PARTIAL (a true finish reported "paused"). Fixed with tests: E-880 date values, E-881/E-883 lost or untested forms, E-882 verified goal not "paused", E-884 undefined colour names, E-885 spec string.
- Built (three parallel agents, mocked): `src/bizops/` six read-only analyses (ADR-0270); site follow-ups: crawl, accessibility tree, E-741 leftovers, `site_image` from Wikimedia Commons (ADR-0271/0272); `src/maintenance/` detect-repair-retest loop (ADR-0273, settings `IMPEX_MAINTENANCE`, `IMPEX_MAINTENANCE_MIN`); repair goals run under the product's own grant and only inside its folder (E-870, E-871).
- Acceptance tests 1, 5, 6, 9 are now partial-mocked (were pending); none is live-verified; test 15 still pending. `docs/capabilities.json` brought up to date (five entries, two new).
- Verified: see the PR for the `npm run check` result. Not verified: a second live run (needs the fixed main on the PC), real exports for the analyses, a live Commons call (rate-limited), a screen reader.
- Two independent fresh-agent reviews of the first commit found 6 P1 that the tests missed (repair grant not really confined, unsandboxed check commands, popup outside the port fence, a flow that only looked cleared the form check, `run_command` always counted as repeatable); all fixed with tests (E-871, E-882, E-889, E-893, E-895; `src/maintenance/grant.ts`). `npm run check` after the fixes: 3,117 tests, 3,111 pass, 0 fail, evals pass.
- Follow-up on the same PR: E-890 (npm checks mapped to fenced node commands), E-891, E-892, E-894 fixed with tests; a real-Chrome dark-mode regression (`sitebuilder-darkmode.test.ts`, red without the palette fix) and the missing-form regressions are in place.
- Open: E-850..E-856, E-862..E-864, E-872..E-874, E-886..E-888, credit hash of E-894. Next free: E-896 (block E-850..E-899), ADR 0274 (block 0270..0279).

## 2026-12-13: deploy of main 61af022 to the PC and the server owner agent (Claude Code, branch claude/project-thread-8pv7dy)
- Changed: PC fast-forwarded a00bf0a -> 61af022 and restarted (`/v1/restart`). Server: new release `~/impex-release-main-61af022/owner` (git archive plus the previous `node_modules`; lock file unchanged); only `ExecStart` in `98-photon-release.conf` changed.
- Verified live on both: health 200, a plain `/v1/ask` answered "Ready.", `/v1/halt` on then off, no `JsonFileUnreadable`. Server: NRestarts 0, loopback listeners 7700/7701/7710/7723/17700 as before, unsigned webhooks 400/400/400 (and 404 on 7700 public-webhook) as before; `IMPEX_SALES=off`. `ask_chatgpt` is off by configuration (no `OPENAI_API_KEY`, no `IMPEX_PAID_SERVICES`).
- Not verified / assumed: plain-word "emergency stop" / "all clear" were only run as the deployed `plainOpsCommand` function, not sent over iMessage.
- Rollback: PC `git reset --hard a00bf0a` then restart; server `~/impex-backups/pre-main-61af022-20261213T181136Z/rollback.sh`.
- Open: the public line, pilot and brokers were left on 0cbd3cd.

## 2026-12-13: one-shot website and app builder (Claude Code, branch claude/project-thread-plng71, ADR-0245..0248, E-730..E-740, closes E-490)
- Changed: new `src/sitebuilder/` (design system, spec, renderer, preview server, file checks, real-Chrome audit, flows, five tools in group `site`), `src/app.ts` (tools, shared `previewPorts` into the workspace browser's `localPorts`, group prompt, shutdown), `src/brain/intent.ts` (`site` words), `src/brain/deliverables.ts` (`siteBuilderStatus`), `src/browser/internal.ts` (`Cdp.on`).
- Verified: `npm run check`; 6 test files `test/unit/sitebuilder-*.test.ts`; a generated 3-page site passes in headless Chrome 158 at 360/768/1280/1920, dark mode and keyboard; `web_go` opens a running preview and refuses another local port. Real Chrome, local pages only; the model is scripted.
- Not verified: any live model writing a spec (E-733), the server (no Chrome, E-735), any deployment (E-737), screen readers (E-739).
- Independent review (fresh subagent): 5 P1 and 8 P2 findings, all reproduced; fixed with tests that fail without the fix (download escape, other-local-port reach, partial or other-folder check accepted by `site_package` and the gate, `untrustedOutput`, `_headers` crash, load hang, page cap, vacuous `expect`, spec errors); Lighthouse removed (E-734); the rest is E-741.
- Open: E-733..E-741; merge and deploy are the owner's. Next free: E-742 (this block runs to E-759), ADR 0249.

## 2026-12-13: proactive missions, smart notifications, self-healing, standing authorizations (Claude Code, branch claude/project-thread-l0zegl, draft PR)
- Changed: `src/notify/courier.ts` (priority, dedupe, rate limit, retry with one timer, history, summaries, follow-up note; ADR-0240); `src/missions/state.ts` + goals store/worker/tools (twelve derived states, pause, cancel while running, `IMPEX_GOAL_CONCURRENCY`; ADR-0241); `src/proactive/` (scored opportunities, deadline timer, `improvements` tool; ADR-0242); `src/recovery/` + `Job.retryAt` + runner (classify, quiet bounded retries, one report, lessons; ADR-0243); `src/authz/` + `agent.ts`/`governor.ts` (scoped, limited, revocable permissions, never spend/delete/bulk, suspended when tainted; ADR-0244); `TaskOrigin.mission/job`; `/ops` lines; settings registry (five new settings).
- Verified: `npm run check` result is in the PR. New suites: `courier`, `missions`, `authz`, `recovery`, `proactive`, `notify-restart`; real SIGKILL child processes in `notify-restart` (2), `authz` (1), `recovery` (1), `proactive` (1). All with a fake provider and fake phone.
- Not verified: any live phone (retried notice, summary, "Continue." follow-up, deadline notice), a real day-long run, Photon read receipts into the courier (delivery stays "accepted"), rollback (section 21: not built; git and data backups are the rollback), automatic repair of dependencies or sign-ins (stays his decision).
- Open: block E-700..E-729 is used up (next thread takes E-850+ or what the coordinator assigns); owner merge and deploy decision; deploy needs `IMPEX_NOTIFY_RATE` etc. nothing (all default off or safe).

## 2026-12-13: capability registry, adapters, teams, strategy, PC scopes (Claude Code, branch claude/project-thread-trfdv1, ADR-0250..0253, E-760..E-775)
- Changed: `src/capabilities/` (registry view + routes, reviewed sandboxed adapters), `src/orchestration/team.ts` + `team` tool in `src/brain/delegate.ts` (waves, owns, board, budget split, measurement line), `src/strategy/ledger.ts` (+ router `taskScore`, `capabilities about` estimates), `src/pc-scopes.ts` + `pc-control.ts`/`bridge.ts`/`http/server.ts` (six revocable, time-limited scopes), `IMPEX_ALLOWED_HOSTS` internal setting row.
- Verified: `npm run check` (typecheck, tests, evals); new `capability-registry`, `adapters` (real Node permission-model child), `strategy-ledger`, `team-orchestration`, `pc-scopes`, `acceptance-tools-routing` (acceptance tests 5, 8, 12). All mocked: stub models, no live provider, no real PC.
- Not verified: live team-versus-single-agent quality (verdict stays "unproven"); the PC scope limit on a real PC (older PC refused when narrowed); adapter network limit is a wrapper plus static review, not a kernel boundary (E-762).
- Independent review (fresh reviewer) found adapter-sandbox, unscoped-tool, router and team-prompt defects: fixed with tests (E-762, E-772..E-775). Open: E-762 remainder, E-763, E-765, E-767, E-770, E-771. Not merged, not deployed; merge only on the owner's word.

## 2026-12-13: acceptance tests and capability inventory (Claude Code, branch claude/project-thread-gpxxbx, ADR-0260..0262, E-820..E-822)
- Changed: `docs/acceptance/` (manifest `tests.json`, README, generated RESULTS), `docs/capabilities.json`, `evals/acceptance.ts` (`npm run acceptance`), `evals/acceptance-manifest.ts`, `evals/acceptance-worker.ts`, `evals/benchmark/cases/acceptance.ts` (9 cases), `test/unit/acceptance.test.ts`, `src/goals/worker.ts` (E-820: cancel ends the running session), CLAUDE.md and AGENTS.md rules (done definition, inventory, acceptance).
- Verified: new cases pass; the t14 case failed before the fix (46 sends after cancel) and passes after; t13 fails with the acceptance gate disabled. `npm run acceptance`: 4 passing mocked, 6 partial, 5 pending, 0 live. `npm run check` result is in the PR.
- Not verified: nothing here ran on a live model, phone or account; the model is scripted. Tests 1, 5, 6, 9 are pending (features not on main), 15 needs a live run.
- Open: feature threads must add their case and move their test's status in `tests.json`; the full benchmark was not re-baselined (INVENTORY and GATES are dated 2026-12-13 a1ed6ad).

## 2026-12-13: deploy of main 0cbd3cd to PC and server (Claude Code, branch claude/project-thread-foix6e)
- Changed: PC fast-forwarded and restarted; server owner, public, pilot and both brokers on new release folders; backups and rollback scripts taken first. IMPEX_SALES stays off.
- Verified (live): health 200, loopback-only listeners, unsigned webhooks refused, ask, /v1/ops, emergency stop on and off, NRestarts 0. Merged pilot tree on the PC: 2740 pass, 2 fail (E-104 also fails on main there; settings docs drift from pilot-only settings), 2 known TS errors in off-git sales files.
- Not verified: a real iMessage or email round-trip, the status card by eye, any Windows-app path.
- Open: the pilot tree had carried an older router.ts and sessions.ts; both now equal main. Off-git pilot files still live only on the server.

## 2026-12-13: security audit and fixes (Claude Code, branch claude/project-thread-86zvc9, ADR-0195, E-430..E-457)
- Changed: `fetch-url.ts` (`fetchPublicFollowing`), new `exfil.ts`, `pc.ts`/`code.ts` secret reads, `github.ts`, `world.ts`, `triggers.ts`, `image.ts`, `lookup.ts` + `qr-png.ts` (local QR; `src/observer/qr.ts` copied byte-identical from PR 137), public mail tools/store/conversation, `bridge.ts`, `http/server.ts` (Siri log), `http/sites.ts`, `email/channel.ts`.
- Verified: new suites `security-*` (SSRF, URL exfil, secret reads, public mail, cross-user 6 tests, injection 19 attacks x 3 levels) plus edited existing tests; `npm run check` result is in the PR. All mocked: no live Photon, mailbox, server or model.
- Not verified: the live Cloudflare Worker's `Authentication-Results` handling (E-434), real redirects/DNS, Telegram/WhatsApp forwards (E-456).
- Also fixed here (rows are in PR 144's ISSUES.md; set them to `fixed` when both merge): E-400 (`isPrivateAddress` in `src/workspace/egress.ts` now expands every IPv6 spelling of an IPv4 address) and E-403 (`isOwnState`/`isProtectedControl` follow symlinks). Test: `security-symlink-egress.test.ts`.
- Open: E-441..E-457 (unfixed audit items, reported by read-only review and not reproduced). PR 137 keeps E-384..E-387; its E-385 (`qr_code` sends text to a third party) is fixed here by the local PNG, so close it when both merge. Not deployed.

## 2026-12-13: baseline inventory and benchmark (Claude Code, branch claude/project-thread-d0fdcm, ADR-0190, E-400..E-422)
- Changed: `evals/benchmark/` (runner, 12 weighted categories, adapters for the 7 offline evals, 155 native cases, 33 live definitions), `npm run benchmark`, `docs/benchmark/` (README, RESULTS, GATES, INVENTORY, RESEARCH, CHECKPOINT, results/, live-results.json), `test/unit/benchmark-registry.test.ts`, CLAUDE.md status section, `docs/capabilities.md`. No `src/` change.
- Verified: `npm run check` on main a1ed6ad (2,543 tests, 7 evals pass); benchmark baseline 85.3 mocked-only, 90.8 with the live record (5 unmeasured); coverage 95.0 % lines / 84.5 % branches; `npm audit --omit=dev` 0; booted `serve.ts` smoke. Live (Linux container, free keyless models, $0): everyday 15 of 20, playbooks 2 of 8, one run each.
- Not verified: soak/load, Windows, coding tasks and `pdf-summary` live, any real send, Oracle server, repeat runs (pass^k).
- Open: 13 failing native cases are product defects for other threads (E-400..E-412; E-400 and E-403 are P1); E-420 (no private-safe model for business data) needs an owner decision; E-421, E-422, E-417, E-419. After other threads merge: `npm run benchmark -- --label after-<topic> --write` and compare by case id.

## 2026-12-13: red Windows check on main, E-462/E-467 (Claude Code, branch claude/project-thread-hpsvng, E-560)
- Changed: `test/unit/failure-injection.test.ts` (`assertKilledItself`), `test/fixtures/inject-child.ts` (`dieHere` writes a marker), `windows.yml` PR paths, ISSUES E-560.
- Root cause (measured on a Windows runner): a child that kills itself is reported as `code=1 signal=null`; only a kill by the parent reports `SIGKILL`. The tests asserted the POSIX signal.
- Verified: Linux `failure-injection.test.ts` 8/8; Windows result in the PR (workflow `windows`). Mocked, no live service.
- Open: nothing. Do not merge or deploy without the owner.
## 2026-12-13: tools, routing, memory, skills, cost (Claude Code, branch claude/project-thread-x4ypqb, ADR-0210..0214, E-520..E-544)
- Changed: `src/tools/manifest.ts` + registry (output check, manifest, alternatives), router per-task cost cap, memory expiry and export, skill checks (`skill-check.ts`), `src/models/cost-report.ts`, `docs/cost-architecture.md`, tools `memory_export` and `cost_report`, routes `/v1/memory/export` and `/v1/costs`.
- Verified: new tests tool-contract (22), router-task-budget (4), memory-lifecycle (7), skill-validation (9), cost-report (8), Saunders walkthrough (8); `npm run check` result in the PR. All MOCKED; nothing live, nothing sent.
- Not verified: any live provider or customer send; paid-model cap on a real paid call; multi-agent was not added (no measurement).
- Test changes (deliberate): `agent.test.ts` "hitting a limit while verifying" now triggers on the step limit (a paid call can no longer overshoot the cost limit); new E-524 test covers the cost stop. `learning.test.ts` knows the real `browser__` names; `senses.test.ts` expects the "(the tool returned no output)" text.
- Open: E-532 (model notes rank confirmed), sensitivity field, skill availability per machine. Do not merge or deploy without the owner.
