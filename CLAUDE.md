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
Built: model router (Claude → Groq, retries, rate-limit waits, budgets), agent loop with planner (`update_plan`) and deterministic verifier (ADR-0008) and tools (datetime, calculate, get_weather, web_search, fetch_url, memory, scheduler, Gmail search/read/draft/send (ADR-0009) over several accounts with an `account` argument, `email_accounts` and sends that never guess the account (ADR-0085, `src/email/accounts.ts`), MCP), governor (allow/ask, taint tracking, configurable grants ADR-0011), approvals (REPL y/N, Telegram and email yes/no), long-term memory + saved sessions + deterministic lessons, interfaces: CLI, local HTTP API, Telegram bot, WhatsApp (ADR-0013), email (ADR-0010), scheduled tasks; `npm run agent` runs them all in one process (ADR-0012); credit-aware model choice (ADR-0015); IMPEX as an MCP server, `npm run mcp` (ADR-0016); compaction of long sessions, skills (`save_skill`/`use_skill`), the `delegate` sub-agent and live evals (ADR-0017). Desktop app (`npm run app`: chat window at `GET /` with in-page approvals), PC control tools (`src/tools/builtin/pc.ts`, `IMPEX_PC_CONTROL=on`, Windows) and browser control through the Playwright MCP server (ADR-0018). Self-improvement (`IMPEX_SELF_IMPROVE=on`, ADR-0019): reflection after tasks proposes skills Michael accepts in the chat window, skills track outcomes, `create_tool`/`run_tool` self-written script tools, the seeded `improve-yourself` skill, and on-demand tool groups (`load_tools`). Version 1.0 (ADR-0020 to 0026, all in `docs/decisions/0020-jarvis-release.md`): inbox + notifier (`src/notify/`, `notify_michael`, Windows toasts, Twilio SMS), approval desk, watches and `every_minutes` schedules that run with the chat window alone, background goals (`src/goals/`), runtime settings (`data/settings.json`, autonomy switch in the window), a custom OpenAI-compatible provider (`IMPEX_CUSTOM_*`), lessons learned and post-mortems (`src/memory/insights.ts`, `src/brain/postmortem.ts`), loop guard and intent-based group loading in the agent loop, a computational-thinking system prompt, voice (`src/voice/`, Whisper in, browser/ElevenLabs/Groq out, Telegram voice notes), `screen_read`/`screen_act` and image input, hosted MCP connections with OAuth (`src/mcp/http.ts`, `src/mcp/oauth.ts`, `src/connections/`), 15 built-in skills, the `world` tools, the chat website (`src/http/web/`), and `npm run doctor`. ADR-0027 (same file): requests are fitted to small models (`src/models/providers/fit.ts`, error kind `TOO_LARGE` moves to the next model), old tool results are cleared from the model's view, read-only tool calls of one turn run in parallel, memory is sent by relevance, free/open providers (`src/models/free-providers.ts`: Gemini, Cerebras, Mistral, OpenRouter, NVIDIA, Ollama; model chosen from each provider's own list at start-up), and the window is glass over the wallpaper in warm paper and clay. ADR-0028 to 0030 (`docs/decisions/0028-models-coding-self-edit.md`): the usage ledger (`src/models/limits.ts`: limits learned from reply headers and refusals, a model without room is skipped, the router waits up to `IMPEX_MAX_WAIT_MIN` when all rest), several models per provider chosen from its own list, usage-based switching before the limit (`IMPEX_SWITCH_AT`, ADR-0031), keyless endpoints (OVHcloud, LLM7, Pollinations; `IMPEX_KEYLESS`), keys pasted on the Models page (`data/model-keys.json`), the `models` tools; the `code` tools (`src/tools/builtin/code.ts`) and coding prompt; self-editing (`src/self/`: undo journal, `self_check`, `self_restart` with rollback through `src/cli/relaunch.ts`, `self_undo`); `add_model_key`, the `get-a-free-api-key` skill and `trustedHosts` for a browser server; dictation auto-send; scrolling pages. Not live-verified: Claude and vision (the account has no credit), the studio voice, Twilio, ElevenLabs, a completed OAuth sign-in, a real sign-up, a rollback after a failed self-restart. Not yet: phone calls, receiving SMS, model-graded verification.

## Conventions
- Node.js ≥ 24 running TypeScript directly (type stripping) — no build step. ESM, `strict`, `erasableSyntaxOnly`: no enums/namespaces/parameter properties. Imports use `.ts` extensions; type-only imports use `import type`.
- Commands include `npm start`, `npm run agent`, `npm run mcp`, `npm run app`, `npm run setup:desktop`, `npm test` and `npm run typecheck`. The offline evaluations are `npm run eval:engineering` and `npm run eval:sales`. The provider-backed evaluation requires `npm run eval -- --live-groq`. Add a case for real failures. `npm run test:live` also uses real APIs.
- TDD with `node:test`. Unit tests never touch the network: use `FakeProvider` (`src/models/providers/fake.ts`) or a stub `fetch` passed to the SDK.
- Layering: interfaces (`src/cli/`, `src/http/`, `src/telegram/`, `src/whatsapp/`, `src/email/channel.ts`; chat interfaces share `src/chat/hub.ts`; long-running entry points share `src/cli/boot.ts` + `agent-runner.ts`) → `src/orchestrator.ts` → `src/brain/agent.ts` (loop, with `plan.ts` and `verifier.ts`) → `src/models/` + `src/tools/` + `src/memory/` + `src/mcp/` + `src/email/` (Gmail tools) + `src/scheduler/`; `src/governor.ts` gates every tool call. Only `src/app.ts` imports concrete providers. CLI imports model types via `orchestrator.ts`.
- The system prompt must only describe tools that exist in this setup (`systemPromptFor`); naming absent tools made the model call them.
- Scripts that patch files: write backslashes with the Edit tool, not a shell heredoc or `node -e` (Git Bash halves `\\`, which has silently broken regexes and turned `\n` into real line breaks).
- `npm run doctor` checks the whole setup (never prints a key). Live-test anything that opens a window from PowerShell, not Git Bash: there `Start-Process notepad` finds Git's `notepad` script.
- The system prompt says how to work, not what each tool does; a tool's description is its documentation. Anything new that is not needed in every task goes in a group and gets words in `src/brain/intent.ts`.
- Rate limits are learned, not configured: do not hard-code a provider's limits; give `limits` in `free-providers.ts` only as a first guess. A tool that reads only IMPEX's own source may say so with `untrustedFor`; nothing else is trusted text.
- The code tools never write `data/`, `.env`, `.git` or `node_modules`; keep it so. Test self-editing on a copy of the repository, never on this folder.
- Model calls go through the router only. SDK clients use `maxRetries: 0`; the router decides retries and fallback.
- Never log prompt/reply content or key values. Logs: `data/log.jsonl`; usage: `data/usage.jsonl`.
- Runtime deps: `@anthropic-ai/sdk`, `groq-sdk`, `zod` only. Add one only with an ADR.
- Security model (READ.md §7): anything reading third-party text (web, MCP) sets `untrustedOutput` → taints the task (grants suspended; risky inputs ask). Never put raw tool output or model-written text into the system prompt. MCP children get a minimal env.
- Every tool spec is sent with every model call: the free Groq tier allows about 8K tokens a minute, so keep the always-sent tool list small: put new capability tools in a `group` (loaded with `load_tools`; MCP servers via `deferred` in `impex.mcp.json`) and trim MCP servers with `allowedTools`.
- New tools: zod input schema + honest `risk` (`read_only` | `reversible` | `consequential`). Anything that sends, deletes, pays or changes external state is `consequential`.
- Claude model and effort default to `auto` (ADR-0015: Opus → Sonnet → Haiku → free Groq models as today's budget is used; `app.modelPlan()`); Groq default `openai/gpt-oss-120b`, then the other free Groq models. Models are added via `src/models/catalog.ts` (prices, optional long-prompt tier, `serverFallback`).
