# IMPEX Core

Autonomous AI agent (Michael Haber's "second brain with agency"). Not a
chatbot — it understands an objective, plans steps, executes them,
verifies results, and learns from experience. Motto: "You dream. IMPEX builds."

Full vision and roadmap: `READ.md`. Decisions: `docs/decisions/`. Phase specs and plans: `docs/superpowers/`.

## Architecture
- Primary model: Claude API
- Fallback model(s): Groq (free tier) — provider-fallback registry, not a single hardcoded call
- Core loop: plan → execute → verify → learn (not just Q&A)
- Tool/app control: full MCP client, pre-configured servers
- Memory: long-term, persists across sessions
- Platforms: WhatsApp, email, other messaging — agent reachable there, not just CLI
- Safety: irreversibility safeguards — anything undoable (sends, deletes,
  payments) needs an explicit confirm step before executing

## Non-goals right now
IMPEX Glasses, IMPEX Energy, IMPEX FEEL are hardware products — out of
scope for this repo. This repo is software-only (IMPEX Core).

## Status
Built: Phase 1 (config, model router Claude → Groq, usage/cost, CLI), Phase 2 (agent loop with tools, limits, task records), early Phase 3 (governor allow/ask, REPL approvals, MCP stdio client) and early Phase 4 (long-term memory). Not yet: messaging interfaces, experience-based learning, explicit planner/verifier.

## Conventions
- Node.js ≥ 24 running TypeScript directly (type stripping) — no build step. ESM, `strict`, `erasableSyntaxOnly`: no enums/namespaces/parameter properties. Imports use `.ts` extensions; type-only imports use `import type`.
- Commands: `npm start` (REPL), `npm start -- "question"` (one-shot), `npm test` (offline, $0), `npm run test:live` (real APIs), `npm run typecheck`. Keep typecheck and tests green.
- TDD with `node:test`. Unit tests never touch the network: use `FakeProvider` (`src/models/providers/fake.ts`) or a stub `fetch` passed to the SDK.
- Layering: interfaces (`src/cli/`) → `src/orchestrator.ts` → `src/brain/agent.ts` (loop) → `src/models/` + `src/tools/` + `src/memory/` + `src/mcp/`; `src/governor.ts` gates every tool call. Only `src/app.ts` imports concrete providers. CLI imports model types via `orchestrator.ts`.
- Model calls go through the router only. SDK clients use `maxRetries: 0`; the router decides retries and fallback.
- Never log prompt/reply content or key values. Logs: `data/log.jsonl`; usage: `data/usage.jsonl`.
- Runtime deps: `@anthropic-ai/sdk`, `groq-sdk`, `zod` only. Add one only with an ADR.
- New tools: zod input schema + honest `risk` (`read_only` | `reversible` | `consequential`). Anything that sends, deletes, pays or changes external state is `consequential`.
- Claude model default `claude-opus-5-5`; Groq default `openai/gpt-oss-120b`. Models are added via `src/models/catalog.ts`.
