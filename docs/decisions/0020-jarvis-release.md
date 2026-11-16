# ADR-0020 to ADR-0026: the 1.0 ("JARVIS") release

Date: 2026-11-15. Status: accepted. One file for seven decisions made together; code comments cite them by number.

## Context
Michael asked for IMPEX to be finished: to talk, to act on his PC, to work on its own for hours, to message him
first, to learn from its mistakes and from other agents' mistakes, to connect itself to services, and to have a
clean chat website. Two facts shaped every choice: the Anthropic account has no credit, so in practice IMPEX runs
on Groq's free models at about 8,000 tokens a minute per model; and nothing may weaken the default (`ask`) safety
model. No runtime dependency was added.

## ADR-0020: reaching Michael, background goals, runtime settings, a third provider
- **Inbox and notifier** (`src/notify/`). Everything IMPEX says unasked goes to `data/inbox.json` (the chat window
  shows it) and through the notifier: the first phone channel that accepts it (Telegram, WhatsApp, SMS, email;
  all of them when urgent) plus a Windows toast, optionally spoken, when the window is closed. Interfaces register
  their channel when they start. `notify_michael` is the one tool that speaks first; it is granted because it can
  only reach Michael's own channels, fixed in `.env`.
- **SMS** is outbound only, through Twilio's REST API (`TWILIO_*`, `IMPEX_SMS_TO`).
- **Approval desk** (`src/notify/approvals.ts`). Questions wait in the chat window; background work asks there
  (with a notification) when no phone channel can ask. "Always for this tool" and "everything in this task" are
  remembered for one task only.
- **Scheduled tasks** now run with the chat window alone. Jobs can repeat every N minutes (`every_minutes`) and
  be a watch (`quiet`): a run that replies exactly `NO_UPDATE` is not delivered, and a watch is shown its own last
  report. A due job is told plainly that its time has come (a model once answered a reminder by offering to set
  one up). Three presets (morning briefing, evening recap, weekly self-improvement) are switched on from the window.
- **Goals** (`src/goals/`). `start_goal` creates work too long for one task. A worker gives each active goal one
  work session at a time through the normal engine (same governor, limits and budget); the session ends with
  `GOAL: done | continue | blocked - ...`, its notes carry to the next one, and Michael is told on done, blocked,
  out of sessions (`IMPEX_GOAL_ROUNDS`, default 10) or out of budget (`IMPEX_GOAL_BUDGET_USD`). Starting a goal
  asks first, like a schedule.
- **Runtime settings** (`data/settings.json`): autonomy, voice and wake words, changed from the window through the
  token-protected local API. The code default stays `ask`; no tool lets the model change a setting.
- **Custom provider** (`src/models/providers/openai-compat.ts`): any OpenAI-compatible endpoint (Gemini, OpenRouter,
  a local Ollama) through `IMPEX_CUSTOM_*`, tried after Claude and before Groq.

## ADR-0021: learning from mistakes, and computational thinking
- The system prompt is now a method (understand, decompose, recognize patterns, design the algorithm, execute and
  verify, debug, report) instead of a tool list; each tool's own description does that job. It is shorter than
  before. `update_plan` accepts an `approach`.
- **Lessons** (`src/memory/insights.ts`, `data/insights.json`): a situation and what to do in it. Only the few that
  match the request by words reach the prompt. Sources: 17 hand-written starter lessons (the usual ways agents
  fail), IMPEX's own post-mortems, Michael's corrections, and research (`learn_lesson`).
- **Post-mortem** (`src/brain/postmortem.ts`): after a task that failed, hit a limit, had two failed steps, or
  that Michael corrected, one small model call with no tools writes at most one lesson. The reviewer sees
  Michael's words, tool names, inputs and outcomes; the error text of a tool whose output is third-party is
  reduced to a fixed category. A lesson from a task that read no third-party text is kept at once; from a
  tainted task it waits for Michael as a proposal (kept directly only at `full`). Lessons may not contain
  addresses, key-shaped strings or text about the system prompt.
- **In the loop**: the same call that failed twice is not run a third time; a tool group can appear mid-task.
- **Pattern recognition**: finished tasks whose request resembles the new one are listed with the tools that got
  them done. Tool groups the request clearly needs are loaded before the first model call (`src/brain/intent.ts`),
  which saves a whole model call on the free tier.
- Schedule, goal, learning, world and connection tools are on-demand groups; the always-sent list stayed small.

## ADR-0022: voice
- Hearing: Groq Whisper (`/v1/voice/transcribe`), also for Telegram voice notes, which are echoed back as
  "Heard: ..." so a mishearing shows. Whisper's inventions for silence are dropped.
- Speaking: the window uses the browser's voice; ElevenLabs or Groq Orpheus (`/v1/voice/speak`) when set up.
  Groq's speech model needs its terms accepted once in the Groq console; until then the fallback is used.
- The window has push-to-talk and a hands-free mode with wake words ("impex", "jarvis"); a spoken request is
  answered briefly and read aloud. The PC tool `speak` uses Windows' own voice.

## ADR-0023: seeing and operating the screen
- `screen_read` lists a window's controls (name, kind, position, text) from Windows UI Automation plus the window's
  classic Win32 child controls, which PowerShell's managed UI Automation reports only as nameless panes.
  `screen_act` clicks, toggles or fills one control by name. This works with models that cannot see.
- Pictures: messages and tool results can carry images; models without vision get a note instead. A screenshot is
  attached (scaled to 1280 px wide) only when a seeing model is available, and `mouse` accepts picture coordinates.
  Pictures are never written into a saved conversation.
- Also new in the `pc` group: `find_files`, `clipboard`, `system_info`. `open_app` resolves a bare name to the real
  program (Git for Windows ships a `notepad` script that made Windows ask what to open it with).

## ADR-0024: connections
- IMPEX is now also an MCP client over Streamable HTTP (`src/mcp/http.ts`) with the OAuth 2.1 sign-in the MCP
  spec describes (`src/mcp/oauth.ts`): discovery, dynamic client registration, PKCE, tokens in
  `data/connections.json`, refresh. Michael signs in on the service's own page; the answer returns to
  `http://127.0.0.1:<port>/oauth/callback`.
- `find_connectors`, `connect_service`, `list_connections`, `disconnect_service` let IMPEX connect itself. It can
  add hosted (https) connectors only; programs on this PC stay in `impex.mcp.json`. A built-in catalog names
  Higgsfield, Notion, Linear, Slack, Canva, Stripe (read-only tools) and Context7, each with a chosen tool list;
  anything else comes from the official MCP registry. An unknown server's tools ask first, and at most 30 are offered.

## ADR-0025: built-in skills and everyday knowledge tools
- Fifteen hand-written skills (briefing, research, watches, reminders, using an app, finding files, installing,
  web forms, email triage, long jobs, connecting a service, creating media, learning from a mistake, batch file
  work) are seeded with self-improvement on. With more skills than fit, only those matching the request are listed.
- The `world` group: `wikipedia`, `news`, `read_feed`, `exchange_rate`, all keyless and read-only.

## ADR-0026: the chat website
- `src/http/web/` (HTML, CSS, JS; no framework, nothing loaded from elsewhere, strict CSP) replaces the single
  page: conversations in a sidebar, markdown, the plan and each step live (`stream: true`, one JSON line per
  event), approvals, pictures, voice, and pages for goals, automations, connections, memory and skills, settings.
- It is served by IMPEX itself on 127.0.0.1. It was not hosted on Higgsfield: that builder does not accept an AI
  chat as a plain website, the account had 0.25 credits, and a public page that drives this PC is a risk.
  Higgsfield is instead one of IMPEX's own connections.

## What stays fixed
The default autonomy is `ask`; who may command IMPEX is unchanged; consequential tools ask; third-party text
taints a task; nothing a model wrote from third-party text reaches a prompt without Michael.

## Consequences
- Brain strength is the model's. On free Groq a long task waits out rate limits and cannot see pictures.
- Sign-in tokens and Twilio/ElevenLabs keys sit in `data/` and `.env` unencrypted, like the other keys.
- Wake-word listening sends short recordings to Groq whenever someone speaks near the microphone.

## Verified
519 offline tests and typecheck. Live on 2026-11-14/15 with Groq: chat, tools, approvals and a self-sent reminder
through the website; Whisper transcription; Context7 connected over HTTP; Higgsfield accepted IMPEX's registration
and redirected to its sign-in page; `screen_read`/`screen_act` on Notepad. Not verified live: Claude (no credit),
vision, the studio voice (terms not accepted), Twilio, ElevenLabs, a completed Higgsfield sign-in, Telegram voice.

---

# ADR-0027: fitting small models, free and open providers, parallel tools, the glass window

Date: 2026-11-15. Status: accepted.

## Context
A live run on the free tier failed: a research task's own tool results passed one model's 7,000-token request
limit, the provider answered 413, and the router stopped the task. A scheduled reminder was delivered twice.
Michael asked for more free and open-source models, a glass window in Claude's colours, and for current agent
practice to be applied (Anthropic's "Effective context engineering for AI agents" and similar, read 2026-11-15).

## Decision
- **Fit the request to the model** (`src/models/providers/fit.ts`). Older tool results inside a task are shortened
  first, the newest last and never to nothing; Groq requests stay under 24,000 characters. A 413 is the new error
  kind `TOO_LARGE`: the next model is tried, nobody rests.
- **Tool result clearing.** For the model's view, results from before Michael's latest message keep only their
  first 400 characters (`clearOldResults`). The saved conversation is unchanged.
- **Parallel read-only tools.** A turn made only of allowed read-only calls runs them concurrently (several pages,
  or several `delegate` sub-agents, at once). Every call in a turn was written before any result was seen, so
  judging them all against the task's state at the start of the turn loses nothing.
- **Memory by relevance.** With more than 24 notes the prompt carries the instructions, the notes matching the
  request and the newest, not all of them.
- **Free and open-model providers** (`src/models/free-providers.ts`): Gemini, Cerebras, Mistral, OpenRouter (free
  models only), NVIDIA and a local Ollama. A key in `.env` switches one on; all use the OpenAI-compatible adapter.
  Model ids are not trusted from the table: at start-up each provider is asked for its list and the best match is
  chosen (`IMPEX_<ID>_MODEL` fixes one). Order after Claude: `IMPEX_MODEL_ORDER`, default Gemini, Cerebras, custom,
  Groq, Mistral, OpenRouter, NVIDIA, Ollama. `npm run doctor` lists what is on and how to add the others.
- **Scheduled runs** are told not to call `notify_michael`; when one does, its reply is not sent as well.
- **The window** uses warm paper and a clay accent, with translucent blurred surfaces over the desktop wallpaper
  (`GET /v1/wallpaper`), drawn where the real wallpaper is behind the window. A browser window cannot be truly
  transparent, so other windows behind it do not show; that would need a native shell, which was not added.
  Settings > Look switches the glass off.

## Consequences
- A long task on a small model forgets the detail of early results; the tool can be called again.
- Free limits and model lists are the providers' own and change; only Groq was exercised live (no other keys).
- This PC (16 GB RAM, a 2 GB graphics card) is too small for a useful local model; Ollama is supported, not advised here.

- **Small models get a slim tool list** (`slimTools`): first sentence of each description, short parameter
  notes; `load_tools` keeps its group list. Groq counts about one token per 2.6 to 3 characters of a request,
  so the Groq budget is 15,000 characters, and when shortening results is not enough the earliest steps of a
  long task are dropped whole (the request then says so). A model that answers 413 sits out a minute while the
  router waits for the others.

## Verified
529 offline tests. Live with Groq on 2026-11-15: the OpenAI-compatible adapter completed a tool call through
Groq's OpenAI endpoint; model discovery chose from a real model list; a six-step web research task finished in
the chat API; a reminder was delivered once; a background goal ran a thirteen-step work session. Requests in
that run measured 4,700 to 5,200 input tokens, with peaks near 7,000 that still failed on the smallest model;
the last two changes above (the lower floor and waiting past a 413) answer those peaks and are covered by unit
tests, but were not run live again.
