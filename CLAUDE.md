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
  payments) needs an explicit confirm step before executing, unless the owner
  raised `IMPEX_AUTONOMY` (`ask` default | `auto` | `full`, ADR-0014). Code and
  tests default to `ask`; never change that default

## Non-goals right now
IMPEX Glasses, IMPEX Energy, IMPEX FEEL are hardware products — out of
scope for this repo. This repo is software-only (IMPEX Core).

## Status
Built: model router (Claude → Groq, retries, rate-limit waits, budgets), agent loop with planner (`update_plan`) and deterministic verifier (ADR-0008) and tools (datetime, calculate, get_weather, web_search, fetch_url, memory, scheduler, Gmail search/read/draft/send (ADR-0009), MCP), governor (allow/ask, taint tracking, configurable grants ADR-0011), approvals (REPL y/N, Telegram and email yes/no), long-term memory + saved sessions + deterministic lessons, interfaces: CLI, local HTTP API, Telegram bot, WhatsApp (ADR-0013), email (ADR-0010), scheduled tasks; `npm run agent` runs them all in one process (ADR-0012); credit-aware model choice (ADR-0015); IMPEX as an MCP server, `npm run mcp` (ADR-0016); compaction of long sessions, skills (`save_skill`/`use_skill`), the `delegate` sub-agent and live evals (ADR-0017). Desktop app (`npm run app`: chat window at `GET /` with in-page approvals), PC control tools (`src/tools/builtin/pc.ts`, `IMPEX_PC_CONTROL=on`, Windows) and browser control through the Playwright MCP server (ADR-0018). Not yet: voice (ElevenLabs), calls/texts (Twilio), image input (IMPEX cannot see screenshots), self-written tools, live-verified Claude/Gmail/WhatsApp calls (no keys during build; Groq verified live), model-graded verification.

## Conventions
- Node.js ≥ 24 running TypeScript directly (type stripping) — no build step. ESM, `strict`, `erasableSyntaxOnly`: no enums/namespaces/parameter properties. Imports use `.ts` extensions; type-only imports use `import type`.
- Commands: `npm start` (REPL), `npm start -- "question"` (one-shot), `npm run agent` (all configured interfaces), `npm run mcp` (IMPEX as an MCP server on stdio), `npm run app` (start + open the chat window), `npm run setup:desktop` (desktop icon, `--autostart`), `npm test` (offline, $0), `npm run test:live` (real APIs), `npm run eval` (live behaviour evals in `evals/run.ts`; add a case for every real failure), `npm run typecheck`. Keep typecheck and tests green.
- TDD with `node:test`. Unit tests never touch the network: use `FakeProvider` (`src/models/providers/fake.ts`) or a stub `fetch` passed to the SDK.
- Layering: interfaces (`src/cli/`, `src/http/`, `src/telegram/`, `src/whatsapp/`, `src/email/channel.ts`; chat interfaces share `src/chat/hub.ts`; long-running entry points share `src/cli/boot.ts` + `agent-runner.ts`) → `src/orchestrator.ts` → `src/brain/agent.ts` (loop, with `plan.ts` and `verifier.ts`) → `src/models/` + `src/tools/` + `src/memory/` + `src/mcp/` + `src/email/` (Gmail tools) + `src/scheduler/`; `src/governor.ts` gates every tool call. Only `src/app.ts` imports concrete providers. CLI imports model types via `orchestrator.ts`.
- The system prompt must only describe tools that exist in this setup (`systemPromptFor`); naming absent tools made the model call them.
- Scripts that patch files: write backslashes with the Edit tool, not a shell heredoc (Git Bash halves `\\` in heredocs, which has silently broken regexes).
- Model calls go through the router only. SDK clients use `maxRetries: 0`; the router decides retries and fallback.
- Never log prompt/reply content or key values. Logs: `data/log.jsonl`; usage: `data/usage.jsonl`.
- Runtime deps: `@anthropic-ai/sdk`, `groq-sdk`, `zod` only. Add one only with an ADR.
- Security model (READ.md §7): anything reading third-party text (web, MCP) sets `untrustedOutput` → taints the task (grants suspended; risky inputs ask). Never put raw tool output or model-written text into the system prompt. MCP children get a minimal env.
- Every tool spec is sent with every model call: the free Groq tier allows about 8K tokens a minute, so keep the tool list small (trim MCP servers with `allowedTools`).
- New tools: zod input schema + honest `risk` (`read_only` | `reversible` | `consequential`). Anything that sends, deletes, pays or changes external state is `consequential`.
- Claude model and effort default to `auto` (ADR-0015: Opus → Sonnet → Haiku → free Groq models as today's budget is used; `app.modelPlan()`); Groq default `openai/gpt-oss-120b`, then the other free Groq models. Models are added via `src/models/catalog.ts` (prices, optional long-prompt tier, `serverFallback`).
