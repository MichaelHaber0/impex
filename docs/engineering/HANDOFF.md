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

## 2026-12-13: deploy of main a00bf0a to PC and the owner server line (Claude Code, branch claude/project-thread-fm06j6)
- Changed: PC fast-forwarded from 0cbd3cd and restarted; server owner agent on a new release folder; backups and rollback taken first. Public and pilot lines left on 0cbd3cd.
- Verified (live): PC and server health 200, ask, emergency stop on and off, /v1/ops shows quiet hours (off) and the iMessage line; server NRestarts 0, loopback-only listeners, unsigned webhooks refused. New tests on the PC: 41 pass.
- Not verified: a new iMessage round trip, progress words, files after a goal, quiet hours while on, the welcome text, the unsupported-message note.
- Open: the pilot and public releases do not have PR 148 or PR 150.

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
## 2026-12-11: conversation recorder and review (Claude Code, branch claude/project-thread-mj2lkz, ADR-0185, E-380..E-383)
- Changed: `src/sessionlog/` (events, recorder, analyze, findings, facade), hub/Photon/Telegram/WhatsApp wiring, `publicLineHook` + optional `session` option in `src/public/imessage-os.ts`, `selfdirect.ts` + `controller.ts` (`sessionFindings`: `SR:` tasks, report section), `src/cli/session-review.ts`, three settings.
- Verified: `npm run check` (numbers in the PR). New tests: recorder privacy and lifecycle, 12 analyzer rules, hub end to end, findings store, public hook, controller pickup and acceptance. All mocked.
- Not verified: a real chat, a real Photon delivery, a real controller cycle; the rules' false-positive rate on real conversations (E-382).
- Follow-up (owner: merge and deploy): `app.sessionLog` was never returned from `createApp`, so no real chat was recorded; fixed with a test that failed before. Server findings go to the PC over the bridge (`ship.ts`, `POST /v1/session-findings`), the controller finds the folder by a pointer file. Open: pilot wiring of `publicLineHook`, a live bridge run. Not deployed.
## 2026-12-06: Public landing page (Codex, branch codex/public-landing-page, PR #84)
- Changed: Light paper-and-pencil landing page introducing IMPEX as free, with the IMPEX mascot and “Hand it over” enrollment link.
- Verified: Chromium at 1440 and 390 pixels, signup navigation and mocked verification email. `npm run check` passed with 1,922 passes, 0 failures, 9 skips and five offline evaluations.
- Open: Draft review and deployment. Live enrollment was not tested.
## 2026-12-09 (night): free voice calls, web call page + free Cloudflare voice (Claude Code, branch claude/project-thread-wy0ty6, draft PR)
- Why: owner asked to call IMPEX from the public number with a good free voice. A real phone call to the shared iMessage number is not possible at $0 (ADR-0176 has the table, E-332).
- Changed: `src/public/call.ts`, `/api/call/{config,turn,speak}` in `platform-api.ts`, `PlatformChat.listen/speak/callAbilities` and a `voice` turn style, `web/call*.js` + Call view in `platform.html`, `/app` may use the microphone, broker `/v1/speech/synthesize` (`speakTransports`, 40% pool share), `src/voice/cloudflare-tts.ts`, Cloudflare engine in `createVoice`, settings `IMPEX_BROKER_TTS_MODEL/_VOICE`, `npm run voice:smoke`.
- Verified: 29 new tests (`call-vad`, `voice-call`); headless Chromium + fake microphone against a local HTTPS server: worklet loads under the CSP, an utterance becomes a turn, the reply is spoken sentence by sentence, talking over it starts the next turn; npm run check below.
- Not verified: anything against live Groq or Cloudflare (no keys here): run `npm run voice:smoke`; real voice quality and latency (E-333, E-334); iPhone Safari; the public line replying by voice note.
- Open: owner decides on a separate LiveKit number or a paid line (E-332). Deploy: broker needs `IMPEX_BROKER_CLOUDFLARE_API_TOKEN` + `_ACCOUNT_ID` and a `cloudflare` row in its reviewed provider file (endUsers allowed); the public pilot already uses `brokerSpeech()`.
## 2026-12-09: Windows app controlled from iMessage, ADR-0180, E-300..E-305 (Claude Code, branch claude/project-thread-cd0p62, PR #104)
- Changed: `src/devicelink/` (relay, client, device runtime), `src/cli/device.ts`, `src/desktop/device/DeviceApp.cs` (installer +
  tray, csc.exe), `scripts/build-device-windows.ps1` (build + secret scan), `scripts/sign-device-release.ps1`, `device-relay-dev.ts`.
- Verified: devicelink unit tests (mocked relay and fetch). Live on the owner's PC against the local dev relay (not the server,
  not real iMessage): consent, install, pairing + PC Confirm, a task answered by local Ollama, the PC approval box (No kept the
  file, Yes deleted it, a texted "I approve" did nothing), "disconnect" by text, update in place, uninstall with wipe.
- Not verified: the real relay on the server, real iMessage (waits for PR 95's intercept/deliver), the GitHub update path.
- Open: wire relay.handle into PR 95's intercept; owner's word for server deploy, release and the Download button; E-301, E-304.
## 2026-12-03: trust.ts allow-list (E-03) and checked opens (E-11) (Claude Code, branch claude/project-thread-6853ig)
- E-03: `commandIsThirdParty` now taints anything it does not know. Local: a list of programs (files, text, build/test/lint,
  PowerShell cmdlets), package managers only for run/test/build-type subcommands (their package.json scripts are followed),
  `npx` only for a tool in the list, `node`/`python` scripts and `-e`/`-c` code judged by whether they use the network,
  shell scripts judged line by line, `python -m` for listed modules. A repository whose remote belongs to another account
  (`inForeignRepo`; own accounts = IMPEX's own origin plus `IMPEX_OWN_GIT_OWNERS`) is third-party for shell, git, code and file tools.
- E-11: `src/shell/opened.ts` checks the file actually opened (`/proc/self/fd`) when a fence is on; pc, code, data, docs,
  office and library file tools read and write through it. Writes create inside a checked folder with `O_NOFOLLOW` and
  truncate only after the check, so a write through a symlinked final name now fails on the fenced server.
- Verified: both reproduced on `main` first (9 of 10 sampled commands wrongly local; a swapped link let `read_file` return a
  key file). Node 24 `npm run check`: 1673 tests, 0 fail, 7 skipped; all five evaluations pass.
- Behaviour change: at `auto`, commands with unknown programs (ffmpeg, docker, rsync, …) now taint the task, so later risky
  steps ask; at `full` nothing more asks (ADR-0099). Not verified on Windows; `mkdir -p` and hard links are not covered.
## 2026-12-11: land open draft PRs, flaky Photon webhook test E-376 (Claude Code, branch claude/project-thread-tze22x)
- Landing: merged main into PRs 100, 121, 104, 44, 84 (docs-only conflicts, no force push) and 97 (merged by the owner). Real fixes the merge needed: coding eval and `device.ts` still used `import.meta.main` (E-104 test), `IMPEX_OWN_GIT_OWNERS` moved into `loadConfig` and the settings table (PR 44). `npm run check` green on each head; CI green on 100, 104, 44, 84, 121. PR 122 (Brevo) is superseded by ADR-0178; PR 83 (operator restart) has 17 code conflicts: rework or close.
- E-376: `photon-webhook.test.ts` read the clock at file load; now read per call, stale offsets ±303 s. Old test fails with a 2.1 s stall, new passes.
- Open: owner's word to merge; stale docs PRs 29, 32, 40, 42 and old PR 9 are for the owner to close.

## 2026-12-09: E-87, E-91, E-104, E-88: records that parse, tighter send guard, entry points (Claude Code, branch claude/project-thread-b5fiv9, PR #97)
- Changed: `src/shared/logger.ts` (`redactValue`: each string redacted before serializing; logger, task and interrupted records,
  hook input, saved conversations, old-credentials cleaner), `src/governor-asked.ts` + `src/governor-refusals.ts` (E-91),
  `src/shared/entry.ts` (`isEntryPoint`, nine entry points), `src/cli/agent.ts` (.env before the guard), ADR-0099 addendum.
- Found: E-87 was worse than recorded: with any key configured, a chat message holding a quoted password made the
  conversation save throw `SyntaxError` (the turn failed). Raised to P1.
- Verified: `npm run check` (Node 24, Linux): 1,976 pass, 0 fail, 8 skipped; reliability 44/44, playbooks 10/10, questions 81/81.
  New tests red on 6969f43 (E-87: 2, E-91: 2). Independent adversarial review agent on E-91: 3 regressions + 2 gaps, all fixed.
- Not verified: Node 24.0 itself (E-104); E-88 test is structural; no Codex review (limit); all model calls mocked.
- Open: E-131 (send-to-self, name binding, contacts); owner's word to merge.
## 2026-12-09: Test, performance and token audit: E-170 to E-175 (Claude Code, branch claude/project-thread-pm0xpd, draft PR)
- Changed: `src/http/ui-check.ts` + last line of `src/http/web/app.js` (E-170 Windows flake), `coding.test.ts` skips (E-171),
  `src/shared/tail.ts` used by `src/memory/tasks.ts` and `experience.ts` (E-172), `web_act` taints and asks before a new tab with a
  query (E-173, P1, reproduced: an injected page made IMPEX submit a form on full), `taint-guard.test.ts` (E-174).
- Verified: `npm run check` (Node 24.24, Linux, root): 1,982 tests, 1,976 pass, 0 fail, 6 skipped; all five evaluations pass. Each new
  regression test was run against main's code and failed (web-ui x2, tail 43.3 MB read, web_act x1). Real headless Chrome; models mocked.
- Measured: every model call carries about 20,900 characters before the conversation (prompt 3,686 + 24 tool specs 17,224; load_tools
  2,775); the suite takes 84 s, slowest test 15 s (login lock-out). Not verified on Windows itself (needs the windows workflow run).
- Open: E-175 (tools without taint to decide), S-08 (smaller tool list), `tasks.jsonl` still grows without limit; Codex/OpenCode review.

## 2026-12-10: game-development benchmark and goal acceptance gate, ADR-0183 (Claude Code, branch claude/project-thread-qafnof, PR #128)
- Why: owner asked for an end-to-end benchmark (IMPEX builds a sci-fi roguelike .exe). Five runs on free models; run 1 declared done after one session with a wrong Desktop, no tracking of the 25 requirements, false self-verification.
- Changed: `src/goals/{acceptance,store,worker}.ts` (acceptance gate, independent audit that can only reopen ticks, `unproven` block), `src/shared/known-folders.ts`, `src/memory/skill-library.ts` (ship-a-program skill), `src/tools/engine-folder.ts` + `app.ts` (goal shell commands with no cwd cannot write build/git history into the engine folder), tests, ADR-0183, ISSUES E-370..E-375, `docs/evals/game-benchmark/` (log, findings G-01..G-23, scores, QA shots, telemetry) and the Claude-written assisted game `assisted-game/voidline` (the Desktop VOIDLINE exe).
- Verified: 21 new Node tests, each failed before its fix; npm run check earlier green, full npm test 2291 pass / 1 fail (`public-feedback`, fails on main too); VOIDLINE exe 60 FPS at 1080p, save, crash dialog, 63 tests. IMPEX-only result: no playable game from free models (runs 4 and 5), run 5 ended blocked with 10 refuted claims.
- Not verified: engine-folder guard in a live goal run; human 20-minute playthrough; unseen-task baseline on main.
- Open: owner's merge decision (not deployed, nothing on the server); cost per goal (E-375); free models still ship software they never ran (E-374).
