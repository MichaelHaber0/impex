# ADR-0170: Real abilities for the public assistant, in a per-account sandbox

2026-12-09. Status proposed. Builds on ADR-0096 (multi-tenant platform), ADR-0145 (public iMessage line), ADR-0125
(planning). Tested with mocks only (scripted provider, stub `fetch`); no live claim until the pilot runs it.

## Context

The public line (website and iMessage) is what everyone uses, but `PlatformChat` offered only arithmetic and memory,
and its system prompt told the model "you cannot browse the web". Asked to "research 5 competitors and write a report"
it said it could not browse (E-270).

## Decision

1. **Declared abilities** (`src/public/abilities.ts`). Every public tool is an `Ability`: the tool, its permissions
   from a closed list (`tenant.memory.read|write`, `tenant.reminders`, `net.public.read`, `model.gate`, `turn.files`),
   `cost: "$0"`, a daily allowance per account (counted atomically in the accounts database) and an optional
   process-wide concurrency cap. `abilityRegistry` refuses any other permission, a paid tool or a host tool. A test
   fails if `src/public/` imports the owner's agent, vault, shell, memory, MCP or host tools.
2. **Web** (`web.ts`): `web_search` (the keyless search) and `read_page` (the SSRF-checked `fetchPublic`, through the
   server's egress proxy when `NODE_USE_ENV_PROXY=1`). Rules: `read_page` opens only URLs the user typed in this
   message or a search returned in this turn; once web text is in the turn, a search may not carry a word from the
   user's saved memory (recalled context, earlier messages or a `search_memory` result) that is not in the message;
   web text is wrapped in a per-turn random marker a page cannot forge; after web text, `remember` saves only the
   user's own words.
3. **Research** (`research.ts`): one gate call with the question alone (no memory, no tools) plans at most 4 queries;
   code runs them, reads at most 6 pages from distinct sites (2 per query, 120 s), and hands the model one wrapped
   source pack to cite from. Steps are fixed by code, so a free model cannot skip or loop them.
4. **Files** (`files.ts`): `make_document` (.docx from Markdown) and `make_spreadsheet` (.xlsx), built in memory; at
   most 3 files and 5 MB a turn, safe names. `TurnResult.files` carries them to the channel; history keeps only a note.
5. The turn allows 6 model rounds and 2,000 output tokens (a report is a tool argument).
6. **Attachments** (`media.ts`): `turn(..., { attachments })` takes `{ kind: audio|image|file, mime, bytes, name? }`.
   A voice note is written down by `PlatformConfig.speech` (provider `local`, or a provider the gate's
   `providerAllowed` passes: terms reviewed for end users, and no training for a private account); its words count as
   the user's message. A picture (max 2, 4 MB; HEIC converted) goes only to a free model with `vision` through the gate
   (`needsVision`); without one the user is told. Plain-text files are wrapped like web text; other files get a note.
   Pictures and files taint the turn like web text. Conversions run ffmpeg on a temp file, fixed arguments, 30 s,
   one at a time (at most 5 waiting). Nothing but a `[picture]`/`[file]` mark is stored.
7. **Reminders** (`reminders.ts`): `set_reminder` / `list_reminders` / `cancel_reminder` over the account's own job
   queue (kind `reminder`, at most a year ahead); after web text, a picture or a file only in the user's own words. The
   worker writes a due reminder into the account's newest conversation and calls `deliver(account, text)` (the
   iMessage line's own-chat send, `platform.hooks.deliver`); no tool takes a recipient.

Allowances per account per day: research 8, web_search 40, read_page 60, documents 15, spreadsheets 15, voice notes
20, pictures 20, new reminders 10. Global caps:
research 2, search 3, page reads 4 at once.

## Consequences

- Search and page reads leave the server (to the search engine and the site), also for a "private" account; that flag
  governs model providers that train on prompts, not the open web. Queries are model-written text and are never logged.
- The pilot wires `speech` (and passes `acceptsAttachments: true` + `input.attachments` on the iMessage line) and sets
  `platform.hooks.deliver` to the line's `deliver`. Until a free vision model is listed with `vision: true` in the
  owner's provider file, pictures get a plain "can't look at pictures" note.

## Addendum (2026-12-09, after the pilot's first live tests)

- The public process has no provider keys (ADR-0100), so pictures and voice notes go through the model broker: a
  completion message may carry `images` (at most 2, png/jpeg/webp/gif, 12 MB body), accepted only for a model listed
  with `"vision": true` in the broker's own provider file; `POST /v1/speech/transcribe` (`{ provider, mime, audio
  (base64), private? }`, 15 MB body) uses the broker's speech transport (Groq Whisper, since E-1512 `whisper-large-v3-turbo`, with
  `IMPEX_BROKER_GROQ_API_KEY`, fixed URL), only for a provider reviewed for end users and, for a private account, one
  that does not train. A daily count of its own (E-1512), two at a time. `src/public/index.ts` wires
  `brokerSpeech()` when `IMPEX_PUBLIC_MODEL_BROKER=1`.
- A model re-ran an earlier turn's `set_reminder` from the history (E-277): the same words within two hours of a
  waiting reminder are that reminder, and the prompt says earlier requests were already handled.
