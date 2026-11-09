# ADR-0004: MCP client and approvals (Phase 3)

**Date:** 2026-11-09 · **Status:** Accepted

## Decision
- **Own minimal MCP client** (`src/mcp/client.ts`, ~200 lines, no dependency): stdio transport, newline-delimited JSON-RPC 2.0, `initialize` → `notifications/initialized`, `tools/list` (paginated), `tools/call`, cancellation (`notifications/cancelled`), answers server `ping`, refuses other server requests. Chosen over `@modelcontextprotocol/sdk` to keep runtime dependencies at three; switch to the SDK when HTTP/SSE transports, sampling or resources are needed.
- **Allowlist:** only servers in `impex.mcp.json` (path: `IMPEX_MCP_CONFIG`) are started; optional `allowedTools` per server. `${VAR}` in `env` expands from the environment so tokens stay in `.env`. See `impex.mcp.example.json`.
- **Risk:** server annotations are untrusted (MCP spec), so every MCP tool is **consequential** (asks first) unless the config marks it read-only by name (`readOnlyTools`), opts in to the server's `readOnlyHint` (`trustAnnotations: true`), or sets `risk` for the whole server. Pin package versions in `args` (`pkg@x.y.z`) so an update can't change behaviour silently.
- **Environment:** servers get a minimal environment (PATH, temp dirs, profile dirs, proxy settings) plus their own `env` from the config — never IMPEX's API keys or token.
- **Taint:** MCP output is third-party text; reading it suspends memory-write grants for the rest of the task (see ADR-0003).
- **Names:** `server__tool`, sanitized to `[a-zA-Z0-9_-]`, max 64 chars. Arguments are validated by the server against its own schema, which is what the model sees.
- **Approvals:** governor verdict is `allow` or `ask`. Read-only runs; granted reversible tools (IMPEX's memory) run; everything else asks. The REPL asks `Allow? [y/N]` (Ctrl+C/EOF = no); one-shot mode has no approver, so it denies. Input is validated before asking.
- **Startup:** servers connect in parallel (20 s timeout each); failures print one line and IMPEX continues without them. Servers are stopped on exit.

## Consequences
- Any MCP server's write/delete/send tools always require a "y" in the REPL unless the config marks them otherwise.
- On Windows, commands without `.exe` (e.g. `npx`) are started through the shell.
