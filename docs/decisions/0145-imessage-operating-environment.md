# ADR-0145: iMessage as an operating environment (foundation)

2026-12-09. Status proposed. Builds on ADR-0146 (Photon Beta owner messaging, PR 85; numbered 0111 there). Everything here is tested with
mocks only (stub `submit`, fake timers, SQLite files); no live iMessage claim is made until the owner's phone test.

## Decision

The iMessage channel stays a thin interface over the existing ChatHub and agent loop: one IMPEX, every tool, no
iMessage-only agent. Around it, five small modules in `src/photon/`:

1. **`capabilities.ts`**: the capability registry, from the installed SDK (`@photon-ai/api` 0.10.0 types) and Photon's
   Beta docs. Each feature is `verified` (live phone test only), `implemented` (mocked tests), `supported`, `restricted`,
   `other-platform`, `unavailable` or `needs-authorization`, with a `billable` flag. `photonCan` is true only for built,
   non-billable rows. `photonRequestAllowed` is a transport allow-list: number purchases, dedicated lines, billing, API
   keys, webhook settings and assignment writes are refused before a request leaves the process. `assertPhotonSendBody`
   refuses reactions, edits, polls, other-platform options and replies-to until each is built. No SMS or MMS path
   exists; an owner text sent as SMS is ignored by the webhook (platform `imessage` only).
2. **`outbox.ts`**: the outbound ledger. Each reply part is written before Photon is called, keyed
   `sha256(origin, part, content)`. A retry resends the same key, so Photon returns the first send (it keeps keyed
   outcomes 24 hours); IMPEX stops resending after 5 attempts or 12 hours and leaves the part `unknown`. States are only
   Photon's own (`dispatched`, `accepted`, `delivered`, `failed`) plus `queued`, `submitted`, `unknown`, `cancelled`;
   `dispatched`/`accepted` never count as delivered, and a state never goes back. 400/401/402/403/404/413/422 are
   `failed` (Photon did not run it); timeouts, 408, 409, 429 and 5xx are `unknown`. The ledger, not the task, is the
   unit of retry: a failed send never runs the task again. Text is dropped from the row once Photon has it.
3. **Inbox claim/ack** (`receipts.ts`): a webhook message is claimed, handed to the ChatHub (which keeps it in its own
   queue file), then deleted. A row still claimed at the next start is reported to the owner once and never run.
4. **`aggregate.ts`**: several short texts become one request. 1.2 s quiet after a finished sentence, 2.8 s after a
   fragment or a bare attachment, 8 s at most. `/stop`, commands, and anything sent while a task or approval is open go
   through at once. A whole-message "stop", "cancel that", "never mind" means `/stop` and drops what was being collected.
5. **`render.ts`** and **`attachments.ts`**: replies become plain text (no Markdown, tables or HTML shown raw); a reply
   longer than three 3,000-character messages goes as its opening plus the full text as a file. Incoming files are typed
   by their bytes; native programs are refused; archives are checked from their central directory (no extraction,
   traversal, entry and expansion limits); 10 MB cap; nothing received is run.

## Not done here, and why

Groups need a dedicated line ($250/month, Business plan): refused. Tapbacks, edits, effects and polls are Photon Stable
only. Inline replies, read-receipt and delivery webhooks, conversation history are supported by Beta and listed as
`supported` for later. A shared line cannot send first, so proactive messages reach only a person who has texted the
line. Multi-user needs one Photon assignment per person (25 on the free plan) and a tenant router (ADR-0146): not
started. Voice replies use the existing voice engine and send M4A/CAF as voice content.

## Addendum 2026-12-09: read receipts, native replies, voice replies

- **Read receipts.** IMPEX marks each of the owner's messages read when it picks it up (key `read-<message id>`, so a
  repeat never marks twice; a failure is logged with its HTTP status). Photon delivers the owner's own read receipts as
  `message.received` with content `message.read` and `parentMessageId`; they set the outbound row to `read` and are
  never answered. Only when the owner has read receipts on.
- **Native replies.** The hub passes which request a reply answers; the channel sends it with `parentMessageId` only when
  a newer message arrived since (otherwise plain, per the owner's 2026-11-26 wish for no quotes).
- **Voice.** A voice note is answered with a voice note when a free speech engine is set up (Piper/Kokoro local, or
  Groq): WAV to AAC `.m4a` by ffmpeg, sent as `voice` content. Long, linked or code replies stay text; any failure falls
  back to text. ElevenLabs stays behind `IMPEX_PAID_SERVICES`.
- **Public line.** The ADR-0112 public pilot's code is not in git (E-213) and holds private files, so it is not changed
  here. `src/public/imessage-os.ts` (`createPublicIMessage`) is the conversation layer the pilot calls from its
  `POST /photon/public-webhook` handler: verified events, per-sender chat key (a hash; no phone stored), read marks,
  typing during the turn, aggregation, plain stop, plain-text tracked replies in the shared outbox ledger, native reply
  when out of order. With `acceptsAttachments`, photos, files and voice notes are downloaded, byte-checked
  (`attachments.ts`; programs refused, pictures 4 MB and two per turn, audio 10 MB) and passed to `turn` as
  `{ kind: audio|image|file, mime, bytes, name }`; otherwise they get a "text only" note. Files a turn returns are uploaded
  and sent after the reply (at most 3, 5 MB). `deliver(account, text)` sends a reminder to that account's own chat only
  (false when it has none; the shared line cannot text first). `forget(account)` drops its rows when a seat is freed. Seats, the 25-seat cap, the
  "Start IMPEX" phrase, phone sealing and unknown numbers (ignored, nothing sent) stay in the pilot's `accountFor`;
  each turn is the pilot's `PlatformChat.turn`. It keeps its own SQLite file (`imessage-os.sqlite` in the pilot's
  StateDirectory) and touches none of the pilot's tables. Mocked tests only (`test/unit/public-imessage-os.test.ts`).

## Addendum 2026-12-09 (evening): Photon changed read and typing
Photon removed `POST /messages/{id}/read` and `POST /spaces/{id}/typing` (both 404), and `POST /spaces/{id}/read` answered
422 OPERATION_UNAVAILABLE on the shared line. What works live (deploy thread, 202): both signals are ordinary sends, `POST /messages`
with content `{type:"message.read"}` and `parentMessageId` = the person's message (read receipt), and `{type:"typing", active}`.
`src/photon/signals.ts` makes them for the owner line (`channel.ts`) and the public line (`src/public/imessage-os.ts`)
through the same allow-list and send-body gate; the removed routes are not on the allow-list. The installed `@photon-ai/api`
0.10.0 predates them, so they are raw requests; the SDK is not bumped here. Mocked tests (`photon-signals.test.ts`); the
read receipt was verified live by the deploy thread's test call, the typing dots and the owner-visible "Read" still need the owner's phone.

## Addendum 2026-12-09 (night): the owner's wishlist, mapped
Owner's list (Photon Beta features and ideas) against what exists. Built earlier (ADR-0145, PRs 95, 106): typing, read receipts,
native replies when an answer comes out of order, voice in and out, attachments both ways, long reply as a file, plain
"stop", several messages read as one, tracked sends, restart recovery. Already in IMPEX and reachable by text: live task
progress ("still working" after 60 s, then every 2 min, hub), several tasks at once (up to three side tasks), file generation,
background tasks and daily briefings and monitors (`schedule_task`, goals, the notifier at priority 5), personal memory,
remote PC control (the owner agent's own tools), screenshots (`screenshot` tool, sent as files). New here:
- **Inline replies from the person.** A reply to one of IMPEX's messages tells the model which one ("make it darker").
  The ledger keeps a short note of each sent message (`photon_outbox.preview`, kept after the content is dropped).
  Owner line and public line.
- **Plain-word controls while a task runs** (`src/chat/hub.ts`): "status" / "how's it going" answers at once with no
  model call; "pause" stops the task and keeps the request, "continue" starts it again from its conversation;
  "change the plan" stops it, and the words after it (if any) run instead. Idle, these words are ordinary messages.
- Public line: a missing `NODE_USE_ENV_PROXY=1` silently broke web search (E-236); the unit sets it and the service warns.
Not built, by Photon's plan: tapbacks, effects, polls (Stable only); group chats (need a dedicated $250/month line). Not
built, and not claimed: "show me what you're doing right now" as a live stream (a screenshot on request works); proactive
first contact (a shared line cannot text first; reminders and briefings reach people who have already texted).
Photon's MCP server is not installed: the owner does not run commands.

## Addendum 2026-12-09 (night): everything the window does, from iMessage
Owner: "make sure all tools and EVERYTHING that can be done with IMPEX can be done from imessages". Audit result: the agent's
tools already reached the owner line (it runs the same hub and tool registry as Telegram; 110 tools in the default setup);
the gaps were the window's own pages. Closed:
- `src/manage.ts`: the window's Manage buttons (goal, schedule preset, workflow, memory, skill, lesson, connection, vault)
  as one function; `/v1/manage` and the chat tools call it, so they cannot drift apart.
- `src/tools/builtin/dashboard.ts`, group `dashboard`: `settings_show`, `settings_change` (autonomy, private routing and
  execution mode are consequential and always ask), `setup_status`, `setup_fix` (only `apply` changes anything),
  `log_tail`, `workflow_manage`, `automation_preset`, `connection_reconnect`, `vault_status`, `memory_correct`,
  `memory_confirm`, `proposals_show`, `proposal_decide`, `approvals_show`. The `business` group was never described, so the
  model could not see it in `load_tools`: fixed.
- Hub commands `/approvals`, `/approve [n|all]`, `/deny [n|all]` answer what background work put on the approval desk. They
  are commands, not a tool, on purpose: a model that could approve would let an injected page approve itself.
- `src/photon/parity.ts` maps every `/v1` route of the window to its phone path (tools, commands, "the chat itself") or a
  stated reason it stays in the window. `imessage-parity.test.ts` fails when a route has no line, a named tool or command
  does not exist, or the owner line narrows the tool list. A new window feature now cannot ship without a phone path.
Stays in the window, by the hard limits: typing the vault password, pasting a Photon or service key into a setup form (a
credential never travels over text; IMPEX sends a link instead), pairing the phone widget. Mocked tests only; the phone
check is the owner's: "show my settings", "turn on the morning briefing", "what is waiting for me", then /approve.

## Addendum 2026-12-09 (night): chat background
Owner asked for the chat's background to be one of Apple's animated colour backgrounds (silver). Photon's live API
spec (version 2026-07-01, `api.photon.codes/openapi.json`) has `PATCH /v1/projects/{id}/spaces/{spaceId}` with
`{background: {type:"preset", preset}}`; the preset list includes `colorSilver` (also colorCarbon, colorStone, the sky,
water and aurora ones). It answers 202 and the outcome arrives as `space.updated` or `space.update.failed`. The Beta docs
never mention it (the Stable Spectrum docs list "chat backgrounds" under iMessage), and the 0.10.0 SDK predates it, so
IMPEX uses a raw request through the same allow-list (`space.background`, PATCH on one space only). Apple syncs a
conversation background to the other participant on iOS 26 and later, so the owner's phone shows it.
Built: `src/photon/background.ts`, `signals.background(...)`, and the owner's exact command `/background silver`
(`/background clear` removes it; anything else prints the list). Only presets and a clear are ever sent: no image
uploads, names or avatars. Not proven live: the shared line may answer 422 OPERATION_UNAVAILABLE as it did for the old
read route; the failure is reported to the owner in the chat and logged. Not wired for the public line.

