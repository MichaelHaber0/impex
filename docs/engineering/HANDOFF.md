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
## 2026-12-10: game-development benchmark and goal acceptance gate, ADR-0183 (Claude Code, branch claude/project-thread-qafnof, PR #128)
- Why: owner asked for an end-to-end benchmark (IMPEX builds a sci-fi roguelike .exe). Five runs on free models; run 1 declared done after one session with a wrong Desktop, no tracking of the 25 requirements, false self-verification.
- Changed: `src/goals/{acceptance,store,worker}.ts` (acceptance gate, independent audit that can only reopen ticks, `unproven` block), `src/shared/known-folders.ts`, `src/memory/skill-library.ts` (ship-a-program skill), `src/tools/engine-folder.ts` + `app.ts` (goal shell commands with no cwd cannot write build/git history into the engine folder), tests, ADR-0183, ISSUES E-370..E-375, `docs/evals/game-benchmark/` (log, findings G-01..G-23, scores, QA shots, telemetry) and the Claude-written assisted game `assisted-game/voidline` (the Desktop VOIDLINE exe).
- Verified: 21 new Node tests, each failed before its fix; npm run check earlier green, full npm test 2291 pass / 1 fail (`public-feedback`, fails on main too); VOIDLINE exe 60 FPS at 1080p, save, crash dialog, 63 tests. IMPEX-only result: no playable game from free models (runs 4 and 5), run 5 ended blocked with 10 refuted claims.
- Not verified: engine-folder guard in a live goal run; human 20-minute playthrough; unseen-task baseline on main.
- Open: owner's merge decision (not deployed, nothing on the server); cost per goal (E-375); free models still ship software they never ran (E-374).

## 2026-12-10: iMessage messaging bugs (Claude Code, branch claude/project-thread-nhz3im, draft PR)
- Why: owner: "fix messaging, look at previous messaging in Photon, fix bugs". A read-only look at the PC found the real history is on the server, not the PC (E-358); bugs found from code plus the PC's data are E-355, E-356, E-346.
- Changed: `src/public/tool-offer.ts` + `conversation.ts` (at most 16 tools per model call, E-355); `src/photon/outbox.ts`, `delivery.ts`, `channel.ts` (owner told once of a part Photon took but never delivered, E-356); `src/public/mail/store.ts` (answers join the sent mail's conversation by "Re:" subject plus a recipient sender, E-346).
- Verified: mocked only; new tests failed before each fix. Nothing live, nothing deployed, the live pilot was not touched.
- Review follow-up (PR 126's OpenCode review, two P2): the undelivered window counts from the hand-off to Photon (`updated_at`), and a new request after a mail exchange keeps the general tools (mail is chosen from the message itself or a short reply such as "send it"). Both have tests that failed before.
- Open: E-357 (web chat unaware of iMessage), E-358 (read the server ledger with the owner's OK for latency/duplicates). The off-git public pilot must be rebuilt from the scratch pilot tree to get E-355 and E-356.

## 2026-12-10: goals that last a day or more, E-361 (Claude Code, branch claude/project-thread-t2uhrp, draft PR)
- Changed: `src/goals/worker.ts` (wall-clock allowance, watchdog from config, progress is not a hang, 24 h outage clock), `store.ts` (`startedAt`, `maxHours`, `faultSince`), `tools.ts` (`max_hours`), `src/brain/agent.ts` (`madeProgress` on a failed task's error, 4 lines), config + 2 new settings rows (`IMPEX_GOAL_HOURS`, `IMPEX_GOAL_SESSION_MIN`), `IMPEX_GOAL_ROUNDS` default 100 / max 500, generated `.env.example` and `docs/settings.md`, ADR-0182, capabilities.
- Verified: `goals-long-run.test.ts` (5, fail on main), `goals-durable.test.ts` and `goals.test.ts` updated and green; npm run check result in the PR. Mocked only.
- Not verified: a real 24-hour goal on the PC. $0 rules, the paid-model allowance, kill word, stop and approvals untouched. Not deployed.
- Open: deploy only on the owner's word. The game-benchmark thread's goal-done checklist gate lives in other files (this change leaves `parseOutcome` and `goalPrompt` alone).

## 2026-12-10: PC control in plain words, /reset (Claude Code, branch claude/pc-plain-words, draft PR, follow-up to #124)
- Why: owner: no switch or settings commands, just say it ("go on X on my PC"); the only slash command is /reset. E-360.
- Changed: `src/pc-control.ts` (no `/pc ...`, no pause; plain-word off/on/status/log), `src/chat/hub.ts` (`/reset`, `/restart` still works), `src/orchestrator.ts` (an "on my PC" request is a pc_do job, no setup question), parity, Telegram help, ADR-0181, capabilities.
- Verified: `pc-control*.test.ts`, `imessage-parity`, `chat-hub` pass; full check below in the PR.
- Kept: kill word, one-time notice, questions to the phone for destructive steps, untrusted output. Other chat commands (`/stop`, `/approve`, `/new`) are untouched: `/stop` and `/approve` are safety controls.

## 2026-12-10: owner's PC from his iMessage line (Claude Code, branch claude/project-thread-pxbh7t, draft PR)
- Why: owner: "Allow IMPEX to use my computer from iMessages." The bridge (ADR-0057) and `pc_do` already carried jobs; missing were a switch, consent, status, audit, approvals to the phone, stop, files back and taint (ADR-0181, E-350..E-353).
- Changed: `src/pc-control.ts` (switch/consent/audit/commands), `src/pc-files.ts`, `src/bridge.ts` (`pc_do`: gate, stream, approvals relay, stop, files, `untrustedOutput`, `preAuthorized`), `src/governor.ts` + `src/tools/registry.ts` (`preAuthorized`), `src/chat/hub.ts` (`control` hook; wired in iMessage, Telegram, WhatsApp), `src/http/server.ts` (`via: "phone"`, `POST /v1/pc/file`), `src/app.ts`.
- Verified: mocked only: `pc-control.test.ts` (19 tests), `pc-control-imessage.test.ts` (2, real channel and hub; Photon and PC are stub fetches).
- Not verified: anything live (PC, tunnel, phone). Deploy order: PC first, then the server's owner release; see the PR.
- Open: owner's live check (E-353).

## 2026-12-09 (evening): keyless free endpoints as last resort on the public line (Claude Code, branch claude/project-thread-2k3iid, PR #119)
- Why: owner chose "Allow, no private data" for Kilo / AI Horde / OpenCode Zen on the public line; the gate had no way to keep them last.
- Changed: `src/public/model-gate.ts` (`ProviderPolicy.lastResort`, sorted after every other provider, refused with trainsOnPrompts false), `src/public/conversation.ts` (a last-resort provider gets only the message's own words: no memory, history, attachments, tool results or tools; skipped after a tool or with a file/picture; 110 s limit), `src/billing/model-broker.ts` (110 s for last resort, was 25 s), `src/billing/broker-relay.ts` (idle 125 s, was 35 s), `models:policy --last-resort`.
- Verified: 8 new tests in `free-model-capacity.test.ts` (6 failed before); npm run check 2258 pass, 0 fail; live keyless probe on the server (Horde 7/7, Kilo 6/8, Zen 0/3 refused by address); Kilo and Horde answered through the server's broker.
- Deployed: public pilot and its broker run this branch (Kilo + Horde lastResort, Horde text-only, Zen left out).
- Open: none in code. Feedback mail timer waits for the owner's yes.

## 2026-12-09 (night): rate IMPEX on coding work, E-320..E-330 (Claude Code, branch claude/project-thread-9w45z4)
- Changed: `evals/coding-live.ts` + `evals/coding/` (4 graded tasks, hidden suites, reference solutions; `npm run eval:coding:live`),
  `src/brain/intent.ts` (coding requests: data/lookup/goals/machines/browser/workspace only on their own words, E-322, E-324),
  `src/brain/code-modes.ts` + `evidence.ts` (`run_command` counts as a test run E-323; relative and absolute path of one file settle a
  retry E-329), `src/app.ts` (the coding prompt names the workspace folder, E-321), tests, `docs/evals/coding-rating-2026-12-09.md`.
- Verified: live on free models in a throwaway container (runs C before, D after; one run per cell): average 69 to 92.5 of 100 against
  a Claude baseline at 100; first call 71K to 39K characters; `npm run check`: 2186 tests, 2178 pass, 0 fail, 8 skipped, evals green.
  Each fix has a test that failed without it.
- Not verified: variance (one run each), t4's reminder step (private-safe models were all at their limit), any run on the PC.
- Open: E-325, E-326, E-327, E-330 (plan step never closed: `incomplete` on finished work); rerun on a machine with a free Groq key.
## 2026-12-09 (late): welcome sequence for a new person's first messages (Claude Code, branch claude/project-thread-ai0kbe)
- Why: owner wants the very first thing IMPEX sends to be a cool welcome ("Founded by Michael Haber"), then the banner picture and how to add the contact and set its poster.
- Changed: `src/public/contact-card.ts` (`welcome`/`howTo` options, `DEFAULT_WELCOME`, `defaultHowTo()`; `defaultContactCard()` now returns the welcome sequence with the portrait poster on, `welcome: false` / `poster: false` opt out), `src/public/imessage-os.ts` (`sendCard` is a resumable sequence: welcome text, poster, .vcf, steps; files uploaded before anything is sent; a `step` column records each bubble so none repeats; with `welcome` set it goes before the first answer, so it works with or without `introduce`), tests in `public-contact-card.test.ts` (+2) and `public-imessage-os.test.ts` (+5). Fixed text, no model call, $0. The owner's own line does not use this layer: no variant.
- Verified: mocked (stub Photon fetch) only. The iOS tap path in the steps text (Contacts, IMPEX, Contact Photo & Poster, or Edit then Add Photo) follows TidBITS' iOS 26 walk-through, not a phone.
- Open: deploy thread, no code change needed if the pilot already passes `defaultContactCard({ url })` and calls `pub.introduce(...)` (docs/public-impex.md); delete the `public_imessage_cards` rows of test chats first if you want a number to see the welcome again (or `pub.forget(account)`).

## 2026-12-09: Native email for every public account (Claude Code, branch claude/project-thread-hmhcag)
- Changed: `src/public/mail/` (address, mime, sanitize, attach, store, inbound, outbound, service, tools), `src/billing/mail-broker.ts` and broker routes,
  public wiring (`index.ts`, `server.ts`, `platform*.ts`, `abilities.ts`, `conversation.ts`, `web.ts`), settings rows (`IMPEX_MAIL*`, `IMPEX_BROKER_RESEND_*`),
  `docs/decisions/0171-native-email.md`, `docs/native-email.md`, `docs/cloudflare/impex-email-worker.js`, `deploy/impex-email-inbound.caddy`.
- Verified: mocked only (`test/unit/mail-*.test.ts`, stub fetch, in-memory SQLite); settings registry test passes. Nothing live: no real inbound message, no Resend send.
- Not verified / assumed: Cloudflare's retry behaviour (from its docs), the Worker contract, the Resend request shape and limits.
- Open: deploy thread deploys on the owner's word; the catch-all stays off until the test mail arrives (docs/native-email.md); E-306..E-309.

## 2026-12-09: iMessage chat background via Photon (Claude Code, branch claude/project-thread-66xqxh)
- Changed: `src/photon/background.ts` (24 Apple presets, `/background silver`), `capabilities.ts` (`space.background`, PATCH one space), `signals.ts` (`background`), `channel.ts` (owner command, no model call); ADR-0145 addendum; tests in `photon-background`, `photon-signals`, `photon-channel-os`.
- Verified: mocked only (stub fetch). Source: Photon live OpenAPI spec 2026-07-01 (UpdateSpaceRequest.background, SpaceBackgroundPresetName incl. colorSilver).
- Not verified: Photon accepting it on the shared line; Apple showing it on the owner's phone.
- Open: after deploy the owner texts `/background silver` to the IMPEX line; if Photon answers 422 the fallback is a wallpaper image the owner sets by hand.

## 2026-12-09: IMPEX contact card sent into the chat (Claude Code, branch claude/project-thread-4fyhxf)
- Changed: `src/public/contact-card.ts` (new: vCard 3.0 builder, `defaultContactCard()` with the site's 180px icon), `src/public/imessage-os.ts` (option `contactCard`; one sentence + `IMPEX.vcf` after the first answer of each chat, claimed once, 3 tries; `introduce(sender, account)` for the pilot's activation step; `forget` clears it), tests `public-contact-card.test.ts` (5) + 5 in `public-imessage-os.test.ts`.
- Verified: mocked only (stub Photon fetch). The card carries the line's number (a shared line's number differs per assignment), never the person's own.
- Not verified: how iOS shows the attachment and that "Add to Contacts" saves name, number and logo; only the owner's phone shows it. iOS never lets a sender write a contact, so it is one tap in the chat, not zero.
- Open: the off-git pilot passes `contactCard: defaultContactCard({ url })` to `createPublicIMessage` and calls `pub.introduce(...)` when the start phrase activates a seat (steps in `docs/public-impex.md`); the deploy thread deploys.

## 2026-12-09: iMessage wishlist gaps: inline replies in, status/pause/change-plan, public egress check (Claude Code, branch claude/project-thread-1nx1d7)
- Changed: `photon_outbox.preview` + `previewOf` (a reply to IMPEX's message is understood), `aggregate.ts replyContextLine`, `channel.ts`, `public/imessage-os.ts`;
  `chat/hub.ts` status / pause / continue / change-the-plan words (only while a task runs); `public/egress-check.ts`, `deploy/impex-public.service` (E-236).
- Verified: npm run check (Node 24); all mocked (stub fetch, FakeProvider). Not verified: any of it live; the owner's phone must try a reply to an old message, "status", "pause", "continue".
- Open: group chats and Stable-only effects stay out; no live-view stream.

## 2026-12-09: Photon read and typing API change (Claude Code, branch claude/photon-read-typing-api)
- Changed: `src/photon/signals.ts` (new: read receipt = message with message.read content and parentMessageId, typing = message with typing content), `channel.ts` and
  `src/public/imessage-os.ts` use it; `capabilities.ts` drops the removed routes and allows the typing content type.
- Verified: npm run check (Node 24): 2,129 pass, 0 fail, 8 skipped. All mocked (stub fetch); `photon-signals.test.ts` (4) and updated channel tests.
- Live (deploy thread): the message.read send answers 202 (the space /read route gave 422). Not verified: the owner-visible "Read" and typing dots. The SDK stays 0.10.0 (0.12.0 has markSpaceRead / SendTypingContent); bump separately when the check stays green.
- Open: owner phone test that "Read" and the typing dots show.

## 2026-12-09: E-09 personal contact details out of the files (Claude Code, branch claude/project-thread-bsposn, PR #53)
- Changed: docs and test fixtures (owner and business mailbox addresses, the owner's phone number) now use reserved domains,
  555 numbers or the setting that holds the value; new `test/unit/no-personal-contacts.test.ts` in `npm run check`.
- Verified: the test failed on the tree before the scrub; `npm run check` result is in the PR.
- Not verified / assumed: nothing. The business line in the sales facts stays: it is printed on the business website.
- Open: git history still holds the old values (owner decides on a rewrite). New tests and docs use reserved domains and
  555 numbers, or extend the allow-lists at the top of the test with a reason.

## 2026-12-09: Public assistant abilities, ADR-0170, E-270 (Claude Code, branch claude/project-thread-yyb0hp, PR #103)
- Changed: `src/public/abilities.ts`, `web.ts`, `research.ts`, `files.ts`, `media.ts`, `reminders.ts` (new);
  `conversation.ts` (tools, prompt, attachments, 6 rounds), `model-gate.ts` (`vision`, `providerAllowed`), `jobs.ts`
  (`waiting`), `platform.ts` (`speech`, `deliver`, `hooks`), `platform-api.ts` (reminder jobs).
- Verified: `public-abilities.test.ts` (11) and `public-media-reminders.test.ts` (8), mocked provider + stub fetch;
  npm run check (Node 24) passes. Real ffmpeg conversion tested here (skipped where absent).
- Not verified: anything live; no free vision model is in the owner's provider file yet; speech engine not wired.
- Open: pilot wiring (speech, `hooks.deliver = pub.deliver`, `acceptsAttachments: true`, egress proxy env).

## 2026-12-09: iMessage operating environment foundation, ADR-0145 (Claude Code, branch claude/project-thread-1nx1d7, PR #95)
- Changed: `src/photon/` capabilities, outbox, delivery, aggregate, render, attachments (new); receipts claim/ack; channel wired
  (gate on every Photon request, tracked sends, hub queue file, capability brief to the model); `src/chat/hub.ts` sendText, busy, asking.
- Verified: npm run check (Node 24, Linux): 2,012 pass, 0 fail, 8 skipped; reliability 44/44, playbooks 10/10, questions 81/81; 9 photon test files incl. the wired channel (`photon-channel-os.test.ts`). All
  Photon calls and models mocked. Independent fresh-Claude review: 4 reproduced + 8 reasoned findings, fixed with tests (render, stop mid-reply, timer errors, gate refusals, upload fallback, approval answers).
- Not verified: anything live; no phone test. Stacked on PR #85 + #99 (deploy thread).
- Open: owner's live two-way test (then mark rows "verified" in capabilities.ts); inline replies, delivery webhooks, multi-user (needs Photon assignments + tenant router), proactive first message (shared line cannot send first); E-235.

## 2026-12-09: Photon Beta iMessage deployed; public iMessage line answers with free models (Claude Code, branch claude/project-thread-2k3iid, PR #99)
- Changed: server release fd438fc (main + PR 85 + `photonMediaType` + dashboard chat-list fixes) switched in through the systemd drop-in;
  owner site on its own hostname; the ADR-0112 public pilot opened (25 seats) and given a model broker (`broker-relay.ts` takes the socket).
- Root cause of "texting works, no AI reply": the pilot had no reviewed provider file or broker; later its only provider (Groq) tripped
  the per-provider breaker because gpt-oss-20b returned 429 on the shared key. Fixed by disabling that model and adding Gemini and OpenRouter.
- Verified on the server: owner HTTPS 200, API 401 without token, Photon paired; apex serves no owner path (404), unsigned webhook 400;
  each public model answered through the broker; a throwaway public account got 3 model replies (Gemini, 1 to 5 s). `npm run check` here:
  1,983 tests, 1,973 pass, 9 skipped, 1 environmental fail (E-215); evals pass.
- Not verified: a real phone round trip on either line at the time of writing (owner asked to test).
- Open: E-213, E-214; merge PR 99 so `main` matches the server.

## 2026-12-09: ADR-0160 free-model coverage, trial hold, Cloudflare + Z.ai, E-250..E-257 (Claude Code, branch claude/project-thread-yw8muq, PR #102)
- Changed: `free-providers.ts` (Cloudflare Workers AI, Z.ai, Gemini list rules), `app.ts` (trial providers held from production,
  E-250), `config/` (CLOUDFLARE_ACCOUNT_ID), broker, `outcome.ts` NotAttempted (E-254), egress hosts, `npm run models:count`.
- Verified: `npm run check` 1,997 pass, 0 fail; eval:planning 15/15. Live (PC keys, $0): scout passed 14 models of ~60 listed;
  everyday-20 11 pass / 8 fail / 1 skip (`docs/evals/everyday-live-2026-12-09.md`); playbooks-8 2/8 (`playbooks-live-2026-12-09.md`).
- Not verified / assumed: Cloudflare and Z.ai not live-tested (no keys yet); NVIDIA trial traffic stops only once deployed.
- Open: owner adds Cloudflare token + account ID and Z.ai key; E-255 private routing capacity (only Groq is private-eligible
  on the PC); E-256 invented recipient; 100+ free models is not reachable at $0 (ADR-0160).
## 2026-12-09: Adaptive user memory: preferences from his own words, typed notes, lean retrieval (Claude Code, branch claude/project-thread-yf38iu, PR #96)
- Changed: `src/memory/learn.ts` (new), `src/memory/store.ts` (source/confidence/dim, permission refusal, ranked notes in
  1,200 chars), `src/app.ts` (style block, "like last time" recall), `src/orchestrator.ts` (session id to the owner hook),
  `src/public/conversation.ts`, Memory page Edit/Confirm, `IMPEX_MEMORY_LEARNING`, `evals/adaptive.ts`, ADR-0135.
- Verified: `npm run check` (Node 24.22, Linux): 1,995 tests, 0 fail; all six evals pass; fresh-Claude review: 1 P1 + 3 P2 fixed; `eval:adaptive` vs baseline:
  repeated mistake 2/10 vs 10/10, retrieval 11/12 vs 9/12 at ~1,470 vs ~2,000 chars, continuity 4/4 vs 0/4. All mocked.
- Not verified: real free models following the style block (E-212); paraphrase coverage of the reader (E-211).
- Open: independent review; owner Merge; deploy; then a live check. (Older entries not trimmed here, to avoid conflicts.)
## 2026-12-09: Deployed main 6969f43 to the PC (not the server); self_check on the PC (Claude Code, branch claude/project-thread-a9biqo, PR #93)
- Deployed: PC fast-forward e8de710 -> 6969f43 on the owner's "Merge all six and deploy"; IMPEX's Dec 6 self-edits saved to
  `impex-backups/pc-self-edits-20261209T120100Z` and restored. Health, a plain question, tool list pass. Server NOT deployed: it runs a
  separate Photon release through a systemd drop-in (STATUS.md); the Photon thread stages server releases.
- Changed: `test/unit/json-store.test.ts` writes `writer.mts` and puts a `"type": "commonjs"` package.json beside it (the PC's user
  folder has one; `writer.ts` then loaded as CommonJS and the kill test failed there). Fails with `writer.ts`, passes with `.mts`.
- Open: E-132 (executive git tests ten times slower on the PC; measure before fixing). Private routing is off on the PC (owner's call,
  S-02 card), so PR #91's local-model path is not live-tested.

## 2026-12-09: E-130, the code gate's last gaps from the PR #80 review (Claude Code, branch claude/project-thread-a9biqo, PR #93)
- Changed: `src/brain/code-modes.ts` (`deepCodeGate` needs a passing whole check; `isTestCommand` strips `timeout`/`time`/`exec`/
  `sudo`/`(` and counts a test command only where its failure fails the line; only `kind: test` takes a filter),
  `src/self/tools.ts` (`self_check` that ran 0 tests is an error), `src/brain/evidence.ts` (note for the narrowed case).
- Verified: the 3 new tests fail on bdb7528 and pass with the fix; an independent Claude review's findings (quotes, line
  continuations, pipefail/set -e, subshell exit, regex backtracking) each got a test; `npm run check` 1,975 tests, 0 fail.
- Not verified / assumed: mocked only. Shell-level test filters (`pytest -k`, one test file) are not parsed; `npm run check` via
  `shell` is still not recognised as a check.
- Open: PR #93 merged (ff27ea9) before the review fixes were pushed; they are in PR #101 (owner's word to merge).

## 2026-12-09: ADR-0125 planning and execution engine: requirements, enforced plan transitions, one completion controller (Claude Code, branch claude/project-thread-o8mxap, PR #98)
- Changed: new `src/brain/requirements.ts`, `src/brain/completion.ts`; `plan.ts` (`after`, `superseded`/`replacedBy`, guards,
  version/changes, readySteps/criticalPath/planLevel), `agent.ts` (decideCompletion, replan window, bounded parallel reads,
  plan journal), `evidence.ts` (`replaced`), `orchestrator.ts` (`restorePlan` seeds the objective), `open-tasks.ts` (plan line).
- Verified: `npm run check` green (Node 24, Linux); new `eval:planning` 15/15 (main 6969f43: 12/15, 2 false completions,
  4 omitted steps; 66 vs 67 model calls); `planning-engine.test.ts` 22 cases. Fresh-Claude review: 4 findings, all fixed with
  its repros as tests. All model calls scripted (mocked).
- Not verified / assumed: no live free-model run; bullet extraction is a heuristic; plan spec +315 chars per call.
- Open: E-194 (a read can back an action step); Codex/OpenCode review; live rerun after the owner merges and deploys.
## 2026-12-09: E-98 and E-102, unasked drafts and guessed or asked-for facts (Claude Code, branch claude/project-thread-wfprlw, PR #94)
- Changed: `src/memory/skill-library.ts` (email-triage drafts only when asked to answer; `FORMER_SEED_STEPS`), `src/memory/skills.ts`
  (`seedSkills` updates an installed skill still word for word an old seed text; an edited one is kept), `src/playbooks/library.ts`
  (customer-inbox: a missing fact is neither guessed nor asked mid-task; the draft says it will confirm; listed for Michael at the end).
- Verified: `npm run check` green (1,973 pass before the E-102 test; reliability 45/45, playbooks 10/10, questions 81/81); new unit tests.
- Not verified: live. `eval:playbooks:live -- customer-inbox` from the cloud container: every keyless OVH model rests until 2027-01-01
  (monthly allowance for this address) and private routing keeps the inbox off the others, so the run cannot answer. Rerun on the PC.
- Open: both are prompt changes; the acceptance is two live passes each.

## 2026-12-09: E-96, a refused input put right another way is done (Claude Code, branch claude/project-thread-wfprlw, PR #94)
- Changed: `src/tools/outcome.ts` (`NotAttempted`), `src/tools/registry.ts` (`rejected` on schema failures and `NotAttempted`),
  `src/brain/agent.ts` (`StepRecord.rejected`, never for a refusal), `src/brain/evidence.ts` (settled by a later same-kind success
  acting on everyone the refused call named; document makers one family), pre-checks of `workspace_make`, `create_artifact`, `write_document`.
- Verified: `npm run check` (Node 24.23, Linux): 1,970 pass, 0 fail; reliability 45/45 (new scenario on the real workspace tools,
  red on main); new `test/unit/evidence-corrected-input.test.ts` (2 of 5 red before). All model calls mocked.
- Not verified: live (`eval:everyday:live` presentation, research-doc; `eval:playbooks:live` customer-inbox).
- Open: other tools still throw plain `Error` for input checks (then the old same-target rule applies); convert them as found.

## 2026-12-08: E-122/E-123/E-124: checks must exercise what was built; false "tests pass"; cut-off replies (Claude Code, branch claude/project-thread-798bqf, PR #92)
- Changed: `src/brain/evidence.ts` (`hollowCheck`, `deepGate`, claim vs record), `src/brain/code-modes.ts` (workspace writes are
  changes, `workspace_run` a check, optional hollow judge), `src/brain/agent.ts` (finishing pass after max_tokens, `UNFINISHED`).
  Contains PR #80 (E-110/E-111, which rewrote the same gate): merge #80 first or with it.
- Verified: `npm run check` (Node 24.23, Linux): 1,934 pass, 0 fail; reliability 44/44 (2 new build-exercise scenarios on the
  real workspace sandbox, both red on main); questions 81/81. All model calls mocked.
- Not verified / assumed: the exercise rule is a source-text heuristic (a checker that names the page and calls `vm` passes);
  no live rerun of the three builds; no independent review yet.
- Open: Codex/OpenCode review of #92; rerun the build exercise after deploy to measure.

## 2026-12-08: E-129, the PC's local model gets a context that holds a mail step (Claude Code, branch claude/project-thread-39qbgv, PR #91)
- Changed: `src/models/providers/ollama.ts` (Ollama's own `/api/chat`, `options.num_ctx` sized to each request, 8K to 256K steps),
  `freeAdapter` in `src/app.ts`, new setting `IMPEX_OLLAMA_CONTEXT` (auto: 64K from 16 GiB, 32K from 6 GiB, none below), ADR-0111.
- Verified: `npm run check` 1938 pass, 0 fail, 8 skipped, five evaluations pass; `ollama-native.test.ts` 12/12, 2 fail with the old
  `/v1` adapter, 4 from a fresh Claude review (memory error, pictures, `truncate: false`, auto only on this computer) fail on d1534b2. Mocked only.
- Not verified: a real Ollama. On a PC without a capable graphics card the first 21K-token step may pass `IMPEX_TIMEOUT_MS`.
- Open: after deploy, ask the PC "Which of my emails need an answer today?" under strict routing. The server stays fail-closed.

## 2026-12-08: E-112 to E-114 fixed, background goals and scheduled jobs (Claude Code, branch claude/project-thread-niuoui, draft PR #90)
- Changed: `src/goals/worker.ts` (a known-wait rate limit after work keeps the session carried on), `src/scheduler/store.ts`
  (`complete`/`defer` apply only to the occurrence a pass saw and say so; `due()` returns copies), `src/scheduler/runner.ts`
  (a stale occurrence is skipped; a shutdown leaves a one-off queued, no failure message). Contains Codex's PR #82.
- Verified: Codex's 4 reproductions fail on main and pass; 5 new cases in `background-recovery.test.ts` (the audit's acceptance
  criteria; the restart and second-wait cases fail with the fixes reverted); `npm run check` exit 0: 1943 tests, 1935 pass, 0 fail, 8 skipped; reliability 41/41, playbooks 10/10, questions 81/81. Mocked only.
- OpenCode review (P2, fixed): a shutdown used up one of the five tries and moved the job on; `interrupted()` gives the try
  back. Its other P2 (third attempt starts fresh) was checked and rejected: a test shows the carry-on holds on try 3.
- Open: Codex re-verification; the owner's word to merge; then the next deploy.

## 2026-12-08: E-128 why IMPEX skipped plan steps (Claude Code, branch claude/project-thread-a2286a, PR #89)
- Root cause: one verifier turn per task (`MAX_NUDGES = 1`), shared by the plan check and the answer checks. A model that
  answered early a second time, after real progress, ended with its other steps undone. IMPEX's own self-edit of 2026-12-06
  (intent words, plan restore) was read as a hint only: the data words already match the playbook requests.
- Changed: `src/brain/agent.ts` (plan turns counted apart, repeated while progress is made, cap 12); tests `agent.test.ts` "E-128" x3.
- Verified: the three tests failed on main 490e772; `npm run check` 1937 tests, 1929 pass, 0 fail, 8 skipped; all five evaluations pass. Mocked only (`FakeProvider`).
- Not verified: no live run; the PC's task records were not read (no access in that session).
- Open: unbackedDone (E-28) still refuses "done" for a step written open after its work already ran; watch live runs for it.

## 2026-12-08: E-108 follow-up (written 12-05, main merged in 12-08), the json-store kill test cannot hang on an early writer exit (Claude Code, branch claude/project-thread-sgrgnr, PR #78)
- Changed: `test/unit/json-store.test.ts` (test only): `startWriter` makes one exit promise at spawn, races it with "ready" and awaits
  the same one after the kill; two new cases (a writer that cannot import fails fast with its stderr; one that exits after "ready" but
  before the kill still ends the wait). ISSUES E-81, E-90 (PR #73) and E-108 (PR #76) moved to `ISSUES-closed.md` as verified.
- Verified: the old pattern with a writer that exits after "ready" never settles (Node: "unsettled top-level await"); new cases pass in
  0.06 s and 0.35 s. `npm run check` on Linux: 1889 tests, 1881 pass, 0 fail, 8 skipped; eval:questions 81/81, gaps 0.
- Not verified: the Windows runner (the PR's own Windows check runs it).
- Open: none.

## 2026-12-07: build-exercise findings filed as E-122 to E-127 (OpenCode, branch opencode-qa-exercise-findings, PR #88)
- From `docs/audit/2026-12-07-impex-build-exercise.md` (three apps built through the live UI, artifacts executed in Chrome):
  E-122 the code/deep-code gates accept any `PASSED` check, including one that re-implements the logic instead of
  exercising the artifact (P2); E-123 an answer can claim tests passed above a footer that says they failed (P3);
  E-124 a max_tokens cut is shown as an unfinished sentence (P3); E-125 one observation of a scheduled job's report
  inside the open chat (Info, needs a repro); E-126 the workspace/code write-path overlap (Info, design note);
  E-127 record of the 9 defects in the three `data/` artifacts, which are not repo code (Info).
- E-121's status updated to fixed (PR #87, `7d16a9e`). Docs only; no application code changed.
- Verified: `node --import ./test/temp-sandbox.ts --test test/unit/docs-budget.test.ts` 5 pass (eight-column and link
  checks over the new rows).
- Open: Claude to pick up E-122/E-123/E-124; the owner's call on E-126.

## 2026-12-07: code tools cannot create new top-level folders in IMPEX's folder (OpenCode, branch opencode-qa-build-containment, PR #87)
- Found in the build exercise (`docs/audit/2026-12-07-impex-build-exercise.md`): in a workspace task, `write_code`
  resolved `w-5eopvafu7hcd/check-safety.cjs` against the process folder and left it in the checkout (untracked; left
  in place for the owner to delete, `C:\Users\Mikej\OneDrive\Desktop\impex-core\w-5eopvafu7hcd\`).
- Owner's exception for this branch is recorded in `docs/engineering/DECISIONS.md` (2026-12-07); scope is the containment
  defect and its test, nothing else. The exercise's other defects are in `data/` artifacts and were not edited.
- Changed: `src/tools/builtin/code.ts` — `guardWrite` refuses a new top-level folder in IMPEX's own folder with a pointer
  to `workspace_write`; `write_code`/`edit_code` descriptions say where a relative path goes.
- Verified: `npx tsc --noEmit` clean; `node --import ./test/temp-sandbox.ts --test test/unit/coding.test.ts` 22 pass
  (one new test that fails on main); full `npm run check` result recorded in the PR (the known Windows E-108 failure
  expected).
- Not verified: against the running app (it serves the other clone); the guard is unit-tested only. The stray
  `w-5eopvafu7hcd/` folder is evidence and was not deleted.
- Open: Claude to review and merge; owner deletes the stray folder when done with it.
## 2026-12-07: Photon Beta owner messaging and landing routing (Codex, PR #85)
- Changed: Paired-owner ChatHub, replies, media and notifications. Removed the Photon billing gate on the owner's request. Added a landing route and Caddy matcher.
- Verified: Nine offline cases including a signed owner event producing one reply across retries. The live site still serves the older pairing-only UI. Full check: 1,933 passed, 0 failed, 9 skipped. Five offline evaluations passed. Caddy validated the combined route snippets.
- Open: Deployment, live device tests and public enrollment. The latter requires a separate tenant router and a Photon route for unassigned senders.

## 2026-12-06: live web-UI audit fixes (OpenCode, branch opencode-qa-live-ui-fixes, draft PR #86)
- Owner's exception for this branch is recorded in `docs/engineering/DECISIONS.md` (2026-12-06); scope is the five defects
  in `docs/audit/2026-12-06-webui-live-audit.md`, nothing else.
- Changed: `src/http/server.ts` (overview and the preset dedupe use `app.schedules.jobs()`, and "Turn off" cancels through
  the schedule service so a job on the server goes); `src/http/web/app.js` (history times from the stored `at`; New chat/open
  chat say why they are ignored while busy; one request per preset click; the Scheduled form re-checks the list);
  `src/http/web/app.css` (Copy visible without hover); `src/memory/sessions.ts` (a cut title ends in "…").
- Verified: `npx tsc --noEmit` clean; `test/unit/http-api.test.ts` + `test/unit/sessions.test.ts` 29 pass (two new tests,
  one new assertion); the five offline evaluations pass; full `npm test` and `npm run check` recorded in the PR.
- Not verified: the four UI behaviours by hand from this worktree — the running app serves the other clone, which has
  uncommitted Photon work, so it was left untouched; `test/` has no DOM harness. Restart the PC app to see them.
- Open: Claude to review and merge; the owner restarts the app; the audit chats left in history can be deleted on request.

## 2026-12-06: Background goal and scheduler recovery review (Codex, branch codex/deep-reliability-review)
- Changed: added four isolated regressions and the audit report for E-112 through E-114. Findings cover goal
  replay after a known rate-limit wait, stale scheduler claims after cancellation or delivery, and a one-off lost on shutdown.
- Verified against `ae3f853`: main `npm run check` 1922 pass, 0 fail, 9 skipped and all five offline evaluations pass.
  The reproduction branch has 1922 pass, 4 expected failures, 9 skipped. All four reproduce in the isolated test file.
- Not verified: real providers or production behavior. Telegram standby and vault sync were outside this review.
- Open: Claude implements the fixes. Codex independently verifies them against the report's acceptance criteria.

## 2026-12-06: E-109 field result, mail fails closed with the real reason (Claude Code, branch claude/project-thread-39qbgv, PR #81)
- Found (deployed e8de710, evidence from the S-01 thread + one probe): no private-safe free model can take a mail step on
  either machine. OVH keyless: one request per model a year now (`x-ratelimit-limit-year: 1`, Retry-After to 1 January);
  Groq free: 8,000 tokens a minute against a ~13,500-token step (skipped in silence); Cerebras held; server local model
  350M; PC Ollama context below IMPEX's ~51,000-character prompt (no per-request `num_ctx` on Ollama's /v1 API).
- Changed: `src/models/router.ts`: no wait for a model that hung (on this request or an earlier one; a bench for hanging,
  kept across a restart, included: OpenCode review); the failure names each private-safe model that cannot take the step
  and why, leads with that, says long rests in hours; OVH note; ADR-0109 consequence.
- Verified: `npm run check` 1923 pass, 0 fail, 8 skipped, five evaluations pass; 8 new cases fail on e8de710 (the 2 review
  cases on 9569cbc). Mocked only.
- Open: owner's choice (private routing off, or a bigger Ollama context on the PC); trimming IMPEX's prompt (S-08) would let Groq fit.

## 2026-12-06: Deployed main 7bd11ab, then e8de710, to PC and server; IMPEX's self-edit "done" with failing checks (Claude Code, branch claude/project-thread-a9biqo, PR #80)
- Deployed on the owner's word: server about 00:05Z (backup `pre-main7bd11ab-20261206T000353Z`), PC about 00:30Z. No `IMPEX_SALES*`
  on. Start-up, health, warnings, `ask_chatgpt` absent, a plain question pass on both; mail fails on both (S-02 strict, PR #79).
- The PC fast-forward was blocked by uncommitted edits that IMPEX made itself (`edit_code`): the nightly self-improvement job and a
  chat request. Saved (`git diff`, files, `data/self-backups/current`) to `impex-backups/pc-self-edits-20261206T002901Z/`, undone the
  way `self_undo` does, then updated. The chat request ("fix the reason IMPEX skips steps") is left for a proper thread.
- Fixed E-110 (`deepCodeGate`: the newest run of every check after the last change must pass) and E-111 (`self_check`/`ui_check`
  run with `childEnv()`). A fresh Claude review found a narrower run (`filter`, self_check `tests`) could stand in for a failed full
  run and that never-run checks held work: fixed. Verified: new tests and reliability scenario fail on 7bd11ab and pass; `npm run check`.
- PR #79 deployed as e8de710 (server 01:14Z, PC 01:27Z): mail still fails on both (E-109 not fixed in the field).
- Open: deploy this PR once merged; then a `self_check` on the PC should pass on unchanged code (E-111 acceptance).

## 2026-12-06: E-109, private mail gets an answer from its private-safe model or a plain reason (Claude Code, branch claude/project-thread-39qbgv, PR #79)
- Changed: `src/models/router.ts`: a request held to the private-safe models (S-02) also waits out a guessed (soft) rest of
  its own models within `IMPEX_MAX_WAIT_MIN`; a model that refused it as too long is sent it again at once, fitted smaller
  (up to 4 tries; the same size sent twice ends it), one that cannot take it is not waited for, nor is a refused (bad)
  request; the failure names that model and the way out.
- Why: server (OVH keyless 429 + `lfm2:350m` timeout) and PC (Ollama `qwen3.5:4b` too long) failed every mail task at once
  after `email_search` (reported by the S-01 deploy thread). OpenCode: gate on "private", not on "a provider was held back".
  A fresh Claude review (Codex at its limit, OpenCode failed on the second push): 2 P2s fixed, with tests.
- Verified: `npm run check` 1917 pass, 0 fail, 8 skipped, five evaluations pass; `private-routing.test.ts` 34/34. Mocked only.
- Open: not deployed. A 4B local model probably cannot take IMPEX's prompt at any size; a free Groq key is the lasting fix (owner).

## 2026-12-05: S-02 private business data stays off providers that may train on it (Claude Code, branch claude/project-thread-39qbgv, PR #72)
- Terms read on each provider's own page 2026-12-04 (`PROVIDER_TERMS`, ADR-0109): Gemini's unpaid tier trains and is
  human-reviewed; Mistral, OpenRouter, LLM7 may train; Groq, Cerebras, OVHcloud, local Ollama do not; Kilo, Pollinations,
  NVIDIA, custom unknown (= may train). Not read: OVH's contract appendix, Pollinations (JavaScript page), Cerebras's ToS date.
- Changed: `privateOutput` on mail, contact, calendar, Drive, Business OS tools; mark kept on messages, summaries and the task
  scope (`src/models/private-data.ts`); router keeps such requests on no-training providers; `privateRouting` on the Models page.
- Verified after merging main 294ec61: 1914 tests, 1906 pass, 0 fail, 8 skipped; all five evaluations pass. Mocked only.
  `private-routing.test.ts` 22/22; its behaviour tests and the reliability scenario fail on main. Tests that script turns after
  a mail result now script them on Groq (stage4b, email-channel, Business OS 14, `hesitation.test.ts`), same assertions.
- Open: E-93 (memory notes, MCP connectors, business files, owner-typed text, a local custom endpoint); mail tasks have fewer
  models: measure with S-01's live runs. Codex could not review (usage limit): verify E-92.

## 2026-12-05: S-03 follow-up, the rest of PR #65 (Claude Code, branch claude/project-thread-ea54qc, PR #65)
- PR #73 carried PR #65 to main up to 5ad4007. What PR #65 adds since: main merged in, and E-103 from the OpenCode review of 8f318d1
  (`evals/questions.ts`: a filter that matches no scenario exits 1; a run the 15 s guard cuts off is aborted through its `signal` and
  waited for; the temp-folder point rejected, `test/temp-sandbox.ts` deletes the folder on exit).
- Second OpenCode review (b0cba39): the pop-up answerer and the grace timer stop before the wait, a task that does not stop within
  5 s ends the eval, and both fixes have tests (`test/unit/questions-eval.test.ts`, each fails with its fix taken out).
- Verified: `evals/questions.ts no-such-scenario` exits 1; a probe model that never answers: 2 of 2 tasks aborted, eval exits 1;
  `npm run check` with main a7b1999 (PR #64) merged in: 1892 tests, 0 fail, 8 skipped; reliability 40/40, playbooks 10/10, questions 81/81.
- Open: owner decides E-82; E-104 (entry points that need Node 24.2). E-80 is fixed by PR #71.

## 2026-12-05: S-04, the two old Saunders outreach engines retired, merged (Claude Code, branch claude/project-thread-n5xq2v, PR #64)
- Changed: `src/business/` deleted; what the Business OS used moved to `src/business-os/{csv,errors,gmail-inbox,site-check}.ts`; `/sales` page and
  routes, `sales` tools and intent words, `sales:ops`, `eval:sales`, `gmail:auth --sales`, the E-30 hold and `heldInBackground` removed; a set
  `IMPEX_SALES*` (not `off`) is one config warning by name. The nine old outreach settings (`IMPEX_SALES*`, `BREVO_API_KEY`, `BRAVE_SEARCH_API_KEY`)
  are retired rows in `src/config/registry.ts`, out of `.env.example`. ADR-0108; ISSUES E-30 superseded, E-79 new. Net -2,971 lines of `src/**/*.ts`.
- Review fixes (OpenCode on f09411a): E-106 a profile's time zone must be one the clock knows (`profileSchema`), E-107 a CSV line of only
  spaces is a blank line; both tests failed before. `npm run check` (Node 24.23, Linux) with main 8389f96 merged in: 1887 tests, 1879
  pass, 0 fail, 8 skipped; engineering, business, reliability 40/40, playbooks 10/10, questions 81/81. E-72 fixed by the removal. Merged on the owner's "Merge and deploy everything".
- Not verified: the server's `.env` (owner's approval needed); project notes say `IMPEX_SALES=off`. All tests mocked/stubbed. Not deployed.
- Open: before deploying, check no `IMPEX_SALES*` is on on the server; E-79 before Saunders goes live; `MailAccounts.byAddress` has no
  caller left.

## 2026-12-05: E-85/E-89 paid tools never run unless named (Claude Code, branch claude/project-thread-e133je, PR #69)
- Root cause: `ask_chatgpt` (OpenAI API key) was registered and granted whenever the key was set; the paid-service rule was a
  local helper in `app.ts` that only SMS and ElevenLabs called, and tools could not say that they bill.
- Changed: `src/config/paid.ts` (one list and rule: only `IMPEX_PAID_SERVICES` opens a service; owner 2026-12-05 "Nothing goes
  above $0", so a budget above $0 no longer does, E-89), `Tool.paid` refused by `src/tools/registry.ts` fail-closed, `validate`
  fails (no approval prompt), `inheritedLimits` for sub-agents; `ask_chatgpt` offered only when named; settings rows, status
  page text, ADR-0094 addendum, `docs/capabilities.md`, DECISIONS row. Merged main (PR #67) into the branch.
- Verified: `npm run check` after merging main 50c4706: 1914 tests, 1906 pass, 0 fail, 8 skipped; reliability 40/40, playbooks 10/10. Mocked only.
- Not changed: paid Claude models still follow `IMPEX_DAILY_BUDGET_USD` (metered by the router; 0 by default). The executive's
  ChatGPT subscription path (`childEnv` never passes an API key; test added).

## 2026-12-05: E-80 fixed, a model's question about asked work goes back to it (Claude Code, branch claude/project-thread-d8sy30, PR #71)
- Changed: `src/brain/hesitation.ts` (new), `src/brain/agent.ts` (answer nudge `HESITATION_NUDGE`; pop-ups declared by `Tool.asksMichael`
  are sent back once, never run in the parallel lane), `verifier.ts` (`askedActionUndone`), `notify/prompts.ts`, ADR-0110,
  `evals/questions.ts` (`HABITS_MAX` 6 to 0, pop-ups counted when shown, habits must send once), `test/unit/hesitation.test.ts`.
- Verified: `npm run check` (Node 24.23, with main 0395e08 in): 1904 tests, 0 fail, 8 skipped; questions 81/81, habits 0 of 6. 5 of
  the new tests fail without the `src/` change; removing the answer nudge or the pop-up send-back turns `eval:questions` red (throwaway copy).
- Kept with him: secrets/sign-ins, spending, deleting, `done` pop-ups, offers when he asked for no change, and after outside text a
  question naming an address or link he never gave. The governor still decides the call the model then makes.
- Not verified: live free-model rate of the habit (S-01). Open: Codex audit.

## 2026-12-05: Deployed main e1852cc to PC and server; Saunders readout (Claude Code, branch claude/project-thread-a9biqo, PR #75)
- Deployed main e1852cc (PRs through #74, with #57, #63, #67, #68) on the owner's "Deploy" and "Merge and deploy everything": PC from
  b121fd6, server from 3721275 (code by `git archive`, no npm ci: lockfile unchanged; restarted impex and impex-egress-relay; backup
  `~/impex-backups/pre-maine1852cc-20261205T224413Z/` with rollback.sh, not needed). IMPEX and Ollama were not running on the PC; started.
- Verified: PC health and page 200, doctor ok (every model service answers). Server: services active, health 200, fenced `cat .env`
  refused, web_search + fetch_url via /v1/ask, Telegram polling, Business OS in dry run with nothing sent.
- Saunders readout on the server's data: `docs/evals/saunders-readout-2026-12-05.md` (would email nobody today; E-101 fixed).
- Not verified: the Venmo mute (PR 57) is added by its own thread after this deploy. The PC's Claude Code auto mode blocks the server
  copy step: the owner switches that window to an asking mode and allows it.
- Open: a second single deploy after PRs 59, 64-66, 69-73 merge. `~/impex-backups/pre-mainf8bef96-20261204T200328Z` has no rollback.sh
  (an abandoned attempt); doctor warnings on the PC (duplicate .env settings, old saved credentials, data in OneDrive) wait for the S-06 buttons.

## 2026-12-05: E-94, the answer's "Not verified" note after a failed model call (Claude Code, branch claude/project-thread-xyjsub, PR #70)
- Main's Windows check is red since PR #56: the Windows-only test "in the app: coding requests..." (`test/unit/coding.test.ts`) expected no
  Gemini call. Reproduced on Linux by removing its skip. The test's script ran out at the code check (ADR-0094); before E-60 that failure ended the
  task through the catch exit, which returned the bare draft; since E-60 the exhausted fake goes on to Gemini. The test fix is PR #67 (#68 has an equivalent).
- The real defect (E-94): `runTask`'s two error exits returned the earlier answer without IMPEX's own note (unverified code, failed or
  unknown-outcome actions, unchecked app change). Now one `ownNote()` is added on the limit exit and both error exits.
- Verified: new test in `test/unit/agent.test.ts` fails on main (bare answer), passes with the fix. `npm run check` (Linux, Node 24): typecheck,
  all unit tests 0 fail, all five evaluations pass. The coding app test of PR #67 and of PR #68, each with this change, passes on Linux with its skip removed.
- Windows: a hand-started run on the PR before #67 merged failed only that stale test (now with the note); the new test passed there.
  Merged on the owner's "Merge and deploy everything" after main (with #67) was merged in and checked again. Not deployed by this thread.


## 2026-12-05: S-01 live proof pack (Claude Code, branch claude/project-thread-a9biqo, PR #74)
- Changed: evals only. `evals/everyday-live.ts` (20 everyday jobs), `evals/live-kit.ts` (shared harness: $0 check from the usage log, question count, in-memory Gmail client, `ask_michael` gets no answer as when Michael is away), `evals/playbooks-live.ts` on the kit, `evals/business-readout.ts` (Saunders dry-run readout, read-only), two unit tests, `docs/evals/`.
- Verified: live on e780799, keyless free models, cloud container: everyday 15/20 on `auto` (16 after one eval check fix), reruns on `auto` and `full`; playbooks 5/8 on `full`; every run $0.00. Summary `docs/evals/live-proof-2026-12-05.md`. `npm run check` green.
- Not verified: the PDF job (needs computer control), the Saunders readout on the server's real data, anything on the PC or server network (web search there may behave differently).
- Open: ISSUES E-95 to E-102 (web search from datacenter IPs, false "not done" after a corrected call, `auto` questions, email-triage drafting unasked, the 1.7B model, two playbooks, the readout run on the server, customer-inbox guessing a fact it lacks). E-81 reproduced live. The PR 60 request to rerun `eval:playbooks:live` after its change: this run is it (5/8, causes in the summary).

## 2026-12-04: Security audit of main 9789906: executive dashboard crash, unscrubbed controller records (Claude Code cloud session, branch claude/project-thread-idvbt2, PR #59)
- Scope read: credential exposure in logs and errors, tool execution, SSRF and egress, auth on the HTTP API and the executive
  dashboard, the executive controller, the mute list of draft PR #57. Findings E-70 to E-73 in `ISSUES.md`.
- Changed: `src/executive/dashboard.ts` (E-70: `tokenMatches` on digests, the listener cannot throw, `Host` check, live port for the
  Origin check, `referrer-policy`), `src/executive/store.ts` (E-71: `scrubbed` in `log`, `saveState`, `saveQueue`),
  `src/executive/controller.ts` (E-71: key shapes removed from every prompt, check results scrubbed), `test/unit/executive-security.test.ts`.
- Verified (Linux, Node 24.23, loopback server and scripted agents only, nothing live): the 5 new tests pass; with the fixes turned
  off 4 of the 5 fail (the dashboard one with `ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH`); `npm run check` exit 0: 1743 tests, 1735 pass,
  0 fail, 8 skipped; the five evaluations pass.
- Held up on reading (no defect found): bearer checks in `http/server.ts` and the public service, `fetch_url`'s address rules and
  per-hop redirect checks, `childEnv` for the controller's children, the router's redacted error details.
- Not verified: the running controller on the PC (old code until merged; its `data/executive/` was not read). Not fixed here: E-72
  (legacy sales engine, off) and E-73 (belongs to PR #57).
- Open: Codex audit of this PR; the owner's word to merge. The PC controller then updates itself; no server change.

## 2026-12-04: E-53 flaky Windows sealer test, root cause (Claude Code, branch claude/project-thread-h4fyem)
- Changed: `src/secrets/seal.ts` (the PowerShell script calls .NET only, no `Add-Type`; the error says why), `test/unit/vault-sync.test.ts`, ISSUES E-53.
- Root cause: the child has no `PSModulePath`, so the first cmdlet cost 12.5 s idle and over 45 s with four sealers at once (measured on a
  GitHub Windows runner; a temporary stress workflow, removed again, is in this branch's history).
- Verified: `npm run check` on Linux, 1726 tests, 1718 pass, 0 fail, 8 skipped, five evals pass. Windows runner: 198 real DPAPI calls under
  load, 0 failures (before: every call timed out under CPU load); real sealer test 1.1 s.
- Not verified: the owner's PC itself (the controller's next `npm run check` there runs the real test).
- Rule for PowerShell children with a cut-down environment: no cmdlets, or pass `PSModulePath`.

## 2026-12-05: E-81 and E-90, send words read as requests on `full` (Claude Code, branch claude/project-thread-oiabhd, PR #73)
- Changed: `src/governor-asked.ts` (new), `src/governor-refusals.ts`, `src/shared/address.ts` (the mail address-list parser moved
  here from `gmail.ts`, unchanged), `evals/questions.ts` (`GAPS_MAX` 0, gaps must run, two E-90 phrasings, a new must scenario),
  `test/unit/addressed-sends.test.ts`, ADR-0099 addendum, ISSUES E-81 (fixing), E-90 (new, fixing), E-91 (new, open). Contains PR #65.
- Verified: `npm run check` on Node 24.22: 1808 tests, 1800 pass, 0 fail, 8 skipped; reliability 39/39, playbooks 10/10,
  questions 81/81 (gaps 0 of 3). On the old guard 6 of 8 first tests and 2 must scenarios fail (the injected mail went out).
- Independent audit (fresh agent, adversarial, 2026-12-05): 4 bypasses in the first version (a person word in the object, quoted
  text, address forms the regex skipped, a far "don't") and 9 regressions, plus a 139 s parse of a 580 KB message: all fixed,
  each with a test. What it found that stays open is E-91.
- Not verified: live models; only `email_send` recipients are bound (other sending tools are refused for an addressed request).
- Open: Codex review on the PR; merge after #65; E-91.

## 2026-12-09 (night): everything from iMessage (Claude Code, branch claude/project-thread-1nx1d7)
- Changed: `src/manage.ts` (new; `doManage` moved out of `server.ts`), `src/tools/builtin/dashboard.ts` (new group `dashboard`,
  14 tools), `src/chat/hub.ts` (/approvals, /approve, /deny), `src/app.ts` (registers the group, describes `business`),
  `src/brain/intent.ts` (dashboard words), `src/photon/parity.ts` + `test/unit/imessage-parity.test.ts` (route and tool
  parity guard), ADR-0145 addendum. Verified: parity test and `npm run check` (see PR). Mocked only.
- Not verified: any of it from a real phone. Owner test: "show my settings", "switch on the evening recap", "what is
  waiting for me" then /approve 1.

## 2026-12-09 (night): public turns that fail (Claude Code, branch claude/project-thread-1nx1d7)
- Found live by the deploy thread: when the broker answered pool-limit, one public turn retried Gemini about 9 times instead of
  moving to Groq, and failed turns used up the user's own daily allowance (a fresh account hit user-limit after 3 failed turns).
- Changed: `src/public/conversation.ts` (a provider that failed this turn is excluded for the rest of it; a broker pool-limit
  marks the provider used up until 00:00 UTC), `src/public/model-gate.ts` (`exclude`, `exhausted()`, and a provider-side
  failure refunds the user's request and token allowance while the provider pool stays charged), `test/unit/public-turn-failures.test.ts`
  (3 of 4 fail on the old code). The pool is not raised; $0 unchanged. Mocked only.

## 2026-12-09 (night): contact card icon and banner (Claude Code, branch claude/project-thread-35ntsy)
- Why: the card's picture was the opaque dark 180 px app icon (mascot about 70% of the frame); the owner wanted a transparent,
  bigger icon and a contact background/banner.
- Changed: `scripts/make-contact-art.sh` (ImageMagick, rebuilds the art), `src/public/web/contact-{icon,photo}.png`,
  `contact-{poster,banner}.jpg` (about 310 KB together), `src/public/contact-card.ts` (default photo is `contact-photo.png`; `poster`
  option, `contactPosterFile`), `src/public/imessage-os.ts` (optional poster after the card), `src/public/server.ts` (3 routes),
  tests in `public-contact-card.test.ts` and `public-imessage-os.test.ts`, `docs/public-impex.md`.
- Verified: typecheck, the two test files (28 pass, Node 22), PNG header checks (RGBA, 512/256 px). Mocked only.
- Not verified: how iOS draws a transparent contact photo or shows the card; the site button is off git and still uses `/icon.png`.

## 2026-12-09 (night): free-model capacity for the iMessage lines (Claude Code, branch claude/project-thread-ns678q)
- Why: owner asked for 100+ free models so the lines never run out of credits. Honest result: 16 free endpoints answered keyless
  from the cloud container; 100+ at $0 does not exist (ADR-0175). The real failure was per-provider pools vs per-model allowances.
- Changed: `src/public/model-gate.ts` (per-model `pool`, rotation, `coolDown`), `src/public/conversation.ts` (`provider/model`
  exclusion, 429 rest, plain-text fallback), `src/billing/model-broker.ts` (`takeModel`, model cooldown, `IMPEX_BROKER_KEYLESS`),
  `src/models/free-providers.ts` (zen, meganova, requesty, TEXT_ONLY horde, LLM7 fallback), `src/models/probe.ts` +
  `scripts/probe-free-models.ts` (`npm run models:probe`), `src/billing/policy-builder.ts` + `scripts/build-broker-policy.ts`
  (`npm run models:policy`), `test/unit/free-model-capacity.test.ts`, `deploy/impex-egress.service` (4 hosts), settings docs.
- One existing test changed on purpose (`public-model-gate.test.ts`: rotation spreads by pool fullness); keyless-provider lists in
  four tests gained `zen`.
- Not deployed. The broker's provider file is off git: deploy steps are in ADR-0175. Mocked tests plus one keyless live probe.
## 2026-12-09 (night): feedback collector (Claude Code, branch claude/project-thread-ws697i)
- Why: owner wants wishes people text IMPEX (public line and any user) recorded and emailed to him.
- Changed: `src/public/feedback.ts` (rules, store, dedupe, limits, digest schedule, `submit_feedback` tool, `feedbackFromEnv`),
  `feedback-text.ts`, `feedback-digest.ts` (digest schema, `FeedbackMailer`, spool, owner-side drain), `src/cli/feedback-mail.ts`
  (`npm run feedback:mail`), `conversation.ts` / `platform.ts` / `abilities.ts` (permission `feedback.submit`), `src/public/index.ts`,
  settings rows (4 public, 2 owner side) + loader `config.feedback`, ADR-0172, ISSUES E-279, `test/unit/public-feedback.test.ts`.
- Verified: new test file passes; see PR for `npm run check`. Mocked only: no real Gmail send, no phone.
- Deploy steps for the deploy thread: `/mnt/project-files/public-abilities/feedback-wiring.md`.

## 2026-12-09 (night): follow-up to PR 115 review findings (Claude Code, branch claude/free-model-probe-fixes)
- Why: OpenCode reviewed merged PR 115 and found four valid P2 defects in the probe and the broker-file builder (E-331).
- Changed: `src/models/probe.ts` (pacing and call budget count every call; tool test is `null` unless the provider refused it with 400/404/422; listed context window carried), `src/billing/policy-builder.ts` (`tools: null` never overwrites; new models use the listed context), `test/unit/free-model-capacity.test.ts` (4 tests, each failed before). `npm run check` 2,259 pass, 0 fail. Mocked; not deployed.

## 2026-12-10: native email over Photon Beta (Claude Code, branch claude/project-thread-u0kt75)
- Why: owner replaced the Brevo outbound plan with Photon Beta for inbound and outbound mail on impex.dpdns.org, paid only from promotional credit.
- Changed: `src/billing/photon-credit.ts` (credit hard stop), `photon-mail.ts`, `photon-mail-api.ts` (broker, allow-listed SDK adapter), routes in `broker.ts` and `broker-index.ts`; `src/public/mail/photon.ts` (signed webhook, dedupe, broker client), `store.ts` (four tables, verdict and link), `service.ts` (thread lookup, delivery follow-up), `tools.ts` (forward, `email_status`), wiring in `index.ts`, `server.ts`, `platform.ts`, `conversation.ts`; 15 settings rows; ADR-0178; `docs/native-email.md` rewritten (billing, options, DNS runbook, credentials, checklist); issues E-341..E-345.
- Verified: three new test files (44 tests, mocked). Not verified: any live Photon call, real credit, key scope, MX, real mail.
- Not deployed, DNS not touched. Deploy thread: credentials by file path only (0600, outside OneDrive); sending stays off until `IMPEX_BROKER_PHOTON_MAIL_SEND=on` and a budget are set by the owner.
