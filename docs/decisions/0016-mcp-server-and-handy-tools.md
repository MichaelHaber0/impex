# ADR-0016: IMPEX as an MCP server; calculator, weather and a files workspace

**Date:** 2026-11-11 · **Status:** Accepted

## Decision
- **`npm run mcp`** (`src/cli/mcp.ts`, `src/mcp/server.ts`): IMPEX speaks MCP over stdio, so Claude Code, Claude Desktop or any MCP client can hand it work. Tools: `impex_ask` (a task or message, optional `session` to continue), `impex_memory`, `impex_tasks`, `impex_status`. Hand-written JSON-RPC like the client (ADR-0004): no new dependency. It is one more interface on the same engine. Like the HTTP API it cannot ask for approval, so actions that need one are refused unless `IMPEX_AUTONOMY` was raised. Tasks run one at a time. The entry point switches to the project folder, because MCP clients start it from their own.
- **`calculate`**: exact arithmetic through a small parser (never `eval`). **`get_weather`**: Open-Meteo, no key. Its output is built only from numbers, dates and our own wording, so it does not taint the task. Both are read-only.
- **`impex.mcp.json`** now ships with the official filesystem server limited to `./workspace`: reading and searching are read-only, writing asks first.
- **`/status`**, **`/find <words>`**, **`/export`** in the CLI.
- Fix: on Windows a bare command such as `npx` resolved to the extension-less shell script beside `npx.cmd`, so every npx-based MCP server failed to start. PATHEXT names now come first.

## Consequences
- Like every other entry point, `npm run mcp` must not run at the same time as `npm run agent`: they share `data/`.
- An MCP client that can reach `impex_ask` can spend IMPEX's budget; the daily and per-task limits still apply.
