# ADR-0080: smarter model routing, agent guards, reminders by Telegram

Date: 2026-11-25. Status: accepted. Michael: "Work on making the AI better in all aspects", then "Add Telegram pings so
if I ask it when I'm on telegram to remind me it can text me on its own and remind me and also allow it to text me on
its own whenever and remove reminders for my calendar".

An audit of three days of server logs, sessions and task records found the causes below; each fix has tests.

## Models (src/models)
- Groq got requests it could never take (71 refusals for 16 answers), and each refusal shrank its stored budget to
  4,000 characters for good. Routing now counts the part of a request that cannot be cut (system prompt, tools, last
  turn), learns the real limit from the 413 text, and ignores stored budgets under 12,000 characters.
- One broken tool-call argument in history made every NVIDIA model fail and get benched. History always sends valid
  JSON objects, model JSON is repaired before use, and the same 400 from two models ends the request instead of
  benching the whole pool.
- Non-chat models (PII, safety, CLIP, calibration, StarCoder, translate) are kept out; NVIDIA keeps 12 models; a
  404 model stays off for 7 days across restarts.
- Known-slow models go to the back for every request; big prompts get more time.
- Free models get at least 4,096 output tokens (reasoning models used the whole cap thinking); an empty cut-off reply
  moves to the next model.
- Anthropic out of credit is remembered for 6 to 24 hours, so it is not tried first on every request.

## Agent (src/brain, src/orchestrator.ts, src/tools/registry.ts)
- A progress guard notes repeated reads, asks for a plan, and stops a task that goes nowhere, with a real report.
- A limit ends with a summary of what was found and what is left, not boilerplate.
- "continue", "yes" and similar keep the previous plan, results and context.
- "ok" or "great" after an offer keeps the tools; a reply that claims an action no tool took is sent back once.
- Cut-off replies continue; unknown tool names get suggestions; near-miss inputs to read-only tools are repaired.
- Short chit-chat uses the fast models.

## Reminders, Telegram and tools
- schedule_task takes `in_seconds` and `message` (sent as written, no model run); times are shown in Michael's zone.
- A reminder or task set up from Telegram carries its chat and is texted there when due; one set up in the app stays
  in the app (IMPEX_SCHEDULE_TO_TELEGRAM=on sends all). The chat is passed to tools with AsyncLocalStorage
  (src/scheduler/origin.ts), so parallel chat requests cannot mix it up.
- IMPEX may text Michael on its own whenever it is useful (notify_michael reaches Telegram first).
- Calendar "Starting soon" reminders are off (IMPEX_MEETING_ALERTS=on brings them back). The important-mail alerts,
  which had been switched off with them by accident, run on their own again.
- Telegram reactions work; a single-instance lock stops two IMPEX copies polling Telegram.
- web_search queues and retries DuckDuckGo; Overpass uses one light query, a mirror and a 7-day cache; shell
  timeouts kill the whole process group; sales drafts get enough tokens and a cut-off draft is never sent.
