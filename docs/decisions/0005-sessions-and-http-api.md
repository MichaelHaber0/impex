# ADR-0005: Persistent sessions and the local HTTP API

**Date:** 2026-11-09 · **Status:** Accepted

## Sessions
Each conversation is saved after every successful turn to `data/sessions/<id>.json` (atomic write), including tool calls/results and Claude's native content blocks so a resumed conversation replays exactly. `/sessions` lists them; `/resume [id-prefix]` continues one. This stores conversation content on disk. `data/log.jsonl` never contains content, but `data/tasks.jsonl` does (each task's objective and the first 500 characters of each tool input/output) — it is the task history READ.md asks for. Both stay under `data/`, which is gitignored and local.

## HTTP API (`npm run serve`)
- One engine, many interfaces (READ.md §8): the API calls the same orchestrator as the CLI.
- `GET /health` (no auth) and `POST /v1/messages {text, session?}` → `{session, reply}`. Bearer token `IMPEX_API_TOKEN` (24+ chars, compared in constant time, redacted from logs). Port `IMPEX_API_PORT` (7700).
- Binds to 127.0.0.1 only. Expose it to the internet only through something that adds TLS and its own auth (e.g. a tunnel) — that is a later decision.
- Requests for the same session run one at a time; a client that disconnects cancels its task.
- No approval channel yet: consequential tool calls are denied over the API. Messaging interfaces (WhatsApp/email) will add an approval round-trip ("reply YES to send").
- Errors: 400 bad body, 401 auth, 404 unknown session/route, 429 daily budget, 502 model failure (with attempts).
