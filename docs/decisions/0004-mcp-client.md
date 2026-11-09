# ADR-0004: MCP client and approvals (Phase 3)

**Date:** 2026-11-09 · **Status:** Accepted

## Decision
- **Own minimal MCP client** (`src/mcp/client.ts`, ~200 lines, no dependency): stdio transport, newline-delimited JSON-RPC 2.0, `initialize` → `notifications/initialized`, `tools/list` (paginated), `tools/call`, cancellation (`notifications/cancelled`), answers server `ping`, refuses other server requests. Chosen over `@modelcontextprotocol/sdk` to keep runtime dependencies at three; switch to the SDK when HTTP/SSE transports, sampling or resources are needed.
- **Allowlist:** only servers in `impex.mcp.json` (path: `IMPEX_MCP_CONFIG`) are started; optional `allowedTools` per server. `${VAR}` in `env` expands from the environment so tokens stay in `.env`. See `impex.mcp.example.json`.
- **Risk:** the server config's `risk` wins; else a tool with `readOnlyHint: true` is read-only; anything else is **consequential** (asks first). Unknown means careful.
- **Names:** `server__tool`, sanitized to `[a-zA-Z0-9_-]`, max 64 chars. Arguments are validated by the server against its own schema, which is what the model sees.
- **Approvals:** governor verdict is `allow` or `ask`. Read-only runs; granted reversible tools (IMPEX's memory) run; everything else asks. The REPL asks `Allow? [y/N]` (Ctrl+C/EOF = no); one-shot mode has no approver, so it denies. Input is validated before asking.
- **Startup:** servers connect in parallel (20 s timeout each); failures print one line and IMPEX continues without them. Servers are stopped on exit.

## Consequences
- Any MCP server's write/delete/send tools always require a "y" in the REPL unless the config marks them otherwise.
- On Windows, commands without `.exe` (e.g. `npx`) are started through the shell.
