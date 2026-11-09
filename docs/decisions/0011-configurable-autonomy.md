# ADR-0011: Configurable autonomy

**Date:** 2026-11-09 · **Status:** Accepted

## Context
READ.md §7: reversible actions run "within granted permissions", and autonomy should be configurable. Grants were hard-coded in `src/app.ts` (memory writes, schedule list/cancel, email drafts).

## Decision
- `IMPEX_GRANTS` (comma-separated tool names) adds reversible tools that may run without asking; `IMPEX_ASK` removes tools from the grants (including defaults), so they always ask.
- Grants never cover consequential tools: the governor asks for those whatever is listed. Grants are still suspended once a task has read untrusted text (taint), as before.
- MCP servers can mark tools `reversibleTools` in `impex.mcp.json` (next to `readOnlyTools`). This is for tools whose effect can really be undone (add a label, create a calendar hold); a tool that overwrites or deletes (e.g. `write_file`) stays consequential.
- `/tools` already shows each tool's policy (read-only, reversible (allowed), asks first).

## Consequences
- Granting is explicit and per tool; there is no "allow everything" switch.
