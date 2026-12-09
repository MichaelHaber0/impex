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

Allowances per account per day: research 8, web_search 40, read_page 60, documents 15, spreadsheets 15. Global caps:
research 2, search 3, page reads 4 at once.

## Consequences

- Search and page reads leave the server (to the search engine and the site), also for a "private" account; that flag
  governs model providers that train on prompts, not the open web. Queries are model-written text and are never logged.
- Voice notes, pictures and reminders follow in a second change (same ADR).
