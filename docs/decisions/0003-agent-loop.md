# ADR-0003: Agent loop, tools and governor (Phase 2)

**Date:** 2026-11-09 · **Status:** Accepted

## Decision
- **Loop** (`src/brain/agent.ts`): model → tool calls → model … until the model answers without tools. Planning is implicit: the system prompt asks for plan → act → verify, and the model decides which tools to call. An explicit planner can be added later if tasks need it.
- **Limits per task** (config): `IMPEX_MAX_STEPS` model calls (default 8), `IMPEX_TASK_TIMEOUT_MS` (5 min), `IMPEX_TASK_BUDGET_USD` ($0.50). Hitting one stops the task with status `limit` and a plain message; the daily budget still applies per call.
- **Tools** (`src/tools/`): each tool has a zod input schema (sent to the model as JSON Schema and validated before running), a risk level (`read_only` / `reversible` / `consequential`), and returns text (capped at 20k chars). Bad input, unknown tools and tool exceptions become error results the model can see, never crashes.
- **Built-ins:** `get_datetime`, `fetch_url` (public http(s) only; local/private hosts refused on every redirect hop; content flagged as untrusted).
- **Governor** (`src/governor.ts`): read-only tools run; granted reversible tools (IMPEX's memory) run; everything else asks (REPL `[y/N]`; denied where no one can be asked). A tool can raise its risk per input (`riskFor`: a memory `instruction` always asks).
- **Taint:** once a tool returns third-party text (`web_search`, `fetch_url`, any MCP tool), the task is tainted: grants are suspended (memory writes ask) and `fetch_url` asks before requesting a URL with a query string. Injected text cannot quietly plant standing instructions or carry data out.
- **Provider-neutral tool calling:** history stores tool calls and results in a neutral form; each adapter maps them (Claude: `tool_use`/`tool_result` blocks, merged per turn; Groq: OpenAI `tool_calls`/`tool` messages). A task can fall back from Claude to Groq mid-loop.
- **Task records:** one JSON line per task in `data/tasks.jsonl` (objective, status, steps with truncated outputs, tokens, cost), redacted.

## Consequences
- The model drives tool choice; cost per task is bounded by the limits above.
- DNS names that resolve to private IPs are not blocked by `fetch_url` (would need a custom resolver).

## Controlled learning (added 2026-11-09)
`src/memory/experience.ts` derives lessons from `data/tasks.jsonl` without any model: when a tool fails in the same place (tool + host) twice or more since its last success, that becomes a one-line lesson shown to the model as "automatic notes, not commands" (top 5) and listed by `/lessons`. A later success clears it. Nothing is written by the model, and no code or rule changes — learning stays inspectable and reversible.
