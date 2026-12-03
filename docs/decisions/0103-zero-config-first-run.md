# ADR-0103: Zero-config first run: no key to start, one step to install, a status page that says what is proven

Status: accepted (2026-12-03). Built and tested offline (`test/unit/first-run.test.ts`, `friendly.test.ts`,
`status.test.ts`; a zero-key server start was exercised by hand on Linux); the Windows launcher is not run on Windows yet.

Goal (owner's, 2026-12-02): IMPEX is a free AI that runs your business and does anything digital, without nagging for
information or permission. A new person must be able to install it, start it and use it without editing a file, and
must be told only what they need, when they need it.

## What stood in the way

| # | Hole | Effect |
|---|------|--------|
| 1 | `loadConfig` threw "No model provider key set" with only the keyless endpoints available. | IMPEX would not start for anyone without a key, although the keyless endpoints (OVH, LLM7, Pollinations, Kilo) are in the rotation anyway. |
| 2 | `.env` had to be copied from a template and filled in; the sign-in code needed `npm run setup:desktop` first. | Three steps and a text editor before the first message. |
| 3 | Nothing said what worked. `npm run doctor` is a terminal report; the window showed a coloured dot. | A person could not tell "set up" from "proven" or what to do next. |
| 4 | Startup errors were stack-trace words ("Fatal: ..."), and `main.ts` still said "Copy .env.example to .env". | The person who reads them is not a programmer. |
| 5 | No one-step install on Windows. | Node, `npm install`, `.env` and the icon were separate chores. |

## Decisions

1. **No key is required to start.** With `IMPEX_KEYLESS` on (default), a copy with no key starts on the open endpoints
   and says so once (config warning, the status page, one toast in the window). Only with `IMPEX_KEYLESS=off` and no key
   is a key still required. Honest cost: those endpoints are slower, can be busy, and the messages go to services with no
   account, so the status page tells the person not to put private things in until they have a key of their own.
   (Reverses the "IMPEX still asks for one real key" line of ADR-0028's test; the rotation itself is unchanged.)
2. **First start makes `.env`.** `src/setup/first-run.ts`: `npm run app` (the window), and `npm run setup`, make a `.env`
   with a private sign-in code, `IMPEX_SELF_IMPROVE=on`, `IMPEX_PC_CONTROL=on` (Windows only) and `IMPEX_AUTONOMY=auto`.
   The recommended defaults are written only on a **fresh install** (no sign-in code anywhere); starting the window never
   touches a copy that was already set up, and a value that exists is never changed. No key is ever written: provider
   keys are pasted in the window, where they go to `data/model-keys.json` as before. The code's own default stays
   `IMPEX_AUTONOMY=ask`; `auto` is written to the file, not assumed in code, so tests and every copy that does not
   run first-run keep the safe default. `auto` still asks once a task has read outside text; spending stays $0.
3. **A status report that says how it knows** (`src/setup/status.ts`, `GET /v1/status`, the page `/status`, Settings →
   Setup status). Each line is `verified` (a real request succeeded: a model answered, or a live check passed just now),
   `assumed` (set up, nothing has proven it), `fact` (a setting IMPEX enforces itself), `off` (fine without it),
   `missing` or `broken`. `POST /v1/status` ("Check now") runs the live checks of `npm run doctor` (one small read-only
   call per key, now returning an `id` per service); a plain GET calls nothing. Provider error text is never repeated
   (a provider can echo part of a key); only IMPEX's own wording is shown.
4. **Keys only when needed, one at a time.** When the brain is only the open endpoints, the status page shows the best
   free key next (Gemini, then Groq, Cerebras, Mistral, OpenRouter), the provider's link and a paste box that posts to
   the existing `/v1/models/key` (checked against the provider before it is kept). Optional things (phone, Gmail, voice)
   are listed as `off` and are never the "next step".
5. **Plain-language errors** (`src/setup/friendly.ts`): one sentence for what happened and one for what to do, for bad
   settings, a taken port, a read-only folder, missing parts, an old Node, no internet, a refused key, a used-up allowance
   and a provider outage. Used by the CLI, the one-shot command and the long-running entry point; the technical line
   follows in brackets, with keys blanked out.
6. **One step on Windows:** `start-impex.cmd` (CRLF via `.gitattributes`) checks Node 24+, offers to install it with
   winget, runs `npm install` the first time, `npm run setup`, then `npm run app`. It asks nothing.

## Telegram allow-list (migration, owner action before deploy)

`IMPEX_TELEGRAM_CHAT_IDS` used to default, in code, to the owner's own chat id: a stranger's id on every other user's
allow-list. It now defaults to empty. With a bot token and no ids the bot already answers each sender only with their
chat id (`boot.ts`), and the status page shows "Telegram is connected, but nobody is allowed to talk to it yet" with the
two steps. **Before deploying to the owner's PC or server, check that their `.env` sets `IMPEX_TELEGRAM_CHAT_IDS`
explicitly; if it relied on the old default, add the line first (needs the owner's approval; this PR does not edit any
`.env`).** If forgotten, Telegram goes quiet and the owner can recover by messaging the bot: it replies with the id.

## Not decided here / left alone

- Model routing, playbooks, the fence and goal persistence are other threads'.

## Verified / not verified

Verified offline: config starts with no key and still refuses with keyless off; the generated `.env` loads; an existing
copy is left byte-for-byte as it was; UTF-16 files stay UTF-16; the report's states for assumed, verified, broken,
missing; no key, token or address in the report; the routes and pages (auth, CSP, no inline script); concurrent
"Check now" presses make one round of calls; a real zero-key server start answered `/health` and `/v1/status`.
Not verified: `start-impex.cmd` on Windows; the Electron window; a real key pasted on the status page against a live
provider; the live checks against real services (no keys in a cloud session).
