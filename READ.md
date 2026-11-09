# IMPEX CORE
### Intelligent Model for Process EXecution

**Founder:** Michael Haber  
**Motto:** You dream. IMPEX builds.

---

# 1. THE VISION

IMPEX is an autonomous AI agent designed to become Michael Haber's second brain with agency.

IMPEX is not a chatbot. It is an intelligent execution system capable of understanding objectives, reasoning, planning, using tools, completing tasks, verifying results, and learning from experience.

The goal is to create a JARVIS-like personal AI that can communicate through WhatsApp, email, messaging platforms, and other interfaces while independently operating connected applications, services, and systems.

IMPEX should function as a personal assistant, researcher, developer, administrator, and autonomous worker.

**Core principle: IMPEX must execute outcomes, not just generate responses.**

# 2. CORE CAPABILITIES

- **Intelligence:** Understand instructions, reason through problems, and make decisions.
- **Autonomous Execution:** Break objectives into steps and complete them independently within granted permissions.
- **Communication:** Interact through WhatsApp, email, messaging platforms, and CLI.
- **Tool Control:** Connect to and operate external applications through MCP and APIs.
- **Web Access:** Research, browse, retrieve information, and use external resources.
- **Persistent Memory:** Retain useful information, preferences, decisions, and past experiences.
- **Learning:** Analyze successes and failures to improve future execution.
- **Task Management:** Maintain task history, progress, priorities, and unfinished objectives.
- **Verification:** Confirm that actions produced their intended results.
- **Extensibility:** Support new models, tools, integrations, and capabilities without rebuilding the core.

# 3. SYSTEM ARCHITECTURE

Build IMPEX as a modular system with one central execution engine.

### Core modules

- `brain.ts` — Reasoning, objective understanding, and planning.
- `governor.ts` — Permissions, autonomy, execution limits, and safety.
- `memory.ts` — Persistent memory, retrieval, and knowledge management.
- `state.ts` — Task state, progress, and session management.
- `tools.ts` — Tool registry, execution, and MCP integration.
- `verifier.ts` — Result verification, error detection, and completion checks.
- `models.ts` — Model providers, routing, and fallback management. *(Built as the `src/models/` folder — catalog, registry, router, usage, provider adapters. See `docs/decisions/0002-model-provider-registry.md`.)*
- `orchestrator.ts` — Coordinates the execution cycle and internal modules.

Implemented so far (Phase 1): `src/config/`, `src/shared/logger.ts`, `src/models/`, `src/orchestrator.ts`, `src/app.ts` (composition root — the only place concrete providers are wired), `src/cli/`.

### Execution cycle

RECEIVE → UNDERSTAND → PLAN → EXECUTE → VERIFY → LEARN

The system must:
1. Receive an objective.
2. Understand the desired outcome.
3. Create an actionable plan.
4. Select the appropriate tools and models.
5. Execute permitted actions.
6. Verify the results.
7. Retry, recover, or report failures when necessary.
8. Store useful information for future tasks.

Execution must be bounded by configurable iteration, time, and cost limits. Avoid infinite loops.

# 4. MODEL INFRASTRUCTURE

Primary provider:
- Claude API.

Fallback provider:
- Groq API (free-tier models).

Requirements:
- Use a centralized model-provider registry.
- Support multiple models and providers.
- Automatically handle rate limits, timeouts, and provider failures.
- Switch providers when appropriate.
- Support different models for different task requirements.
- Keep provider integrations independent of the core execution engine.
- Never assume free-tier APIs provide unlimited availability.
- Track model usage and estimated costs.

IMPEX must never depend entirely on one model provider.

# 5. MEMORY & LEARNING

Memory must persist across sessions and be organized by purpose.

Separate:
- **Working Memory:** Current conversation, active tasks, and temporary context.
- **Long-Term Memory:** Important facts, preferences, instructions, and established knowledge.
- **Experience Memory:** Past tasks, outcomes, errors, and successful approaches.

Requirements:
- Retrieve relevant memories when needed.
- Avoid storing unnecessary information.
- Prevent duplicate and contradictory memories.
- Allow information to be updated or corrected.
- Keep memory separate from model-provider infrastructure.
- Use past experiences to improve future decisions.

Learning must be controlled and measurable. IMPEX should not automatically modify its own source code or security rules.

# 6. TOOLS & INTEGRATIONS

IMPEX should have a unified tool system.

- Implement an MCP client.
- Support multiple MCP servers.
- Maintain a registry of available tools.
- Allow tools to be added or removed without changing the execution engine.
- Support API integrations alongside MCP.
- Validate tool inputs and outputs.
- Handle failures and timeouts.
- Restrict access to approved tools and servers.

Start with a small number of reliable integrations and expand progressively.

# 7. AUTONOMY & SECURITY

Autonomy should be configurable.

IMPEX should distinguish between:
- Read-only actions.
- Reversible actions.
- Consequential or irreversible actions.

Requirements:
- Read-only actions can execute independently when authorized.
- Reversible actions can execute within granted permissions.
- Consequential actions require explicit approval.
- Sending messages, deleting data, making payments, and similar actions require confirmation unless a narrowly defined authorization has been explicitly configured.
- Never expose API keys or credentials.
- Use environment variables and secure secret storage.
- Maintain execution logs.
- Prevent unauthorized tool access.
- Support task cancellation and recovery.

**The goal is maximum useful autonomy without sacrificing control.**

# 8. COMMUNICATION INTERFACES

IMPEX must eventually be accessible through multiple interfaces.

Planned interfaces:
- CLI.
- WhatsApp.
- Email.
- Additional messaging platforms.

All interfaces must communicate with the same central IMPEX engine.

Do not duplicate intelligence, memory, or execution logic across interfaces.

The CLI should be developed first. Messaging integrations should connect to the existing engine later.

# 9. DEVELOPMENT TECHNOLOGY

Initial stack:
- Runtime: Node.js.
- Language: TypeScript.
- Architecture: Modular monolith.
- Model integration: Provider adapters.
- Tool integration: MCP and APIs.
- Memory storage: Start with a simple persistent database appropriate for local development.
- Configuration: Environment variables.
- Testing: Automated unit and integration tests.

Use Python only when a clearly justified specialized capability requires it.

Avoid unnecessary dependencies, infrastructure, and abstractions.

# 10. DEVELOPMENT ROADMAP

Build in independent, testable phases.

**PHASE 1 — FOUNDATION**
- Project structure.
- Configuration and secrets.
- Model-provider registry.
- Claude API integration.
- Groq fallback.
- Basic CLI.

**PHASE 2 — THE BRAIN**
- Objective understanding.
- Planning.
- Execution loop.
- Tool selection.
- Task state management.
- Execution limits.

**PHASE 3 — TOOLS**
- MCP client.
- Tool registry.
- Tool execution.
- API integrations.
- Permissions and approval system.

**PHASE 4 — MEMORY**
- Persistent storage.
- Working memory.
- Long-term memory.
- Experience memory.
- Memory retrieval and updating.

**PHASE 5 — AUTONOMY**
- Multi-step execution.
- Error recovery.
- Result verification.
- Task persistence.
- Controlled learning.

**PHASE 6 — COMMUNICATION**
- WhatsApp integration.
- Email integration.
- Additional interfaces.
- Unified access to the same agent.

**PHASE 7 — EXPANSION**
- Additional integrations.
- Advanced research capabilities.
- More sophisticated planning.
- Improved memory retrieval.
- Performance and cost optimization.

Phases can evolve as the architecture develops, but reliability must come before expansion.

# 11. CLAUDE CODE DEVELOPMENT RULES

These instructions are mandatory throughout development.

1. Inspect the existing repository before making changes.
2. Understand existing code before replacing or restructuring it.
3. Plan each development phase before implementation.
4. Build incrementally. Never attempt to implement the entire vision in one operation.
5. Prioritize working functionality over complicated architecture.
6. Keep code modular, readable, and maintainable.
7. Avoid unnecessary files, dependencies, abstractions, and duplicate functionality.
8. Test each major component before moving forward.
9. Never silently ignore errors or failed operations.
10. Preserve existing working functionality.
11. Keep API usage, token consumption, and infrastructure costs low.
12. Do not invent integrations or claim functionality works without testing it.
13. Document important architectural decisions briefly.
14. Ask before making major architectural changes that affect existing systems.
15. Keep this document updated when important architectural decisions change.

Before implementing a new feature, determine whether existing functionality can already accomplish it.

Do not build future features prematurely.

# 12. DEFINITION OF SUCCESS

IMPEX is successful when it can:

- Understand a natural-language objective.
- Independently develop a reasonable execution plan.
- Select and operate appropriate tools.
- Complete multi-step tasks.
- Maintain memory between sessions.
- Verify its own results.
- Recover from common failures.
- Communicate through external platforms.
- Operate within configurable permissions.
- Improve future execution using past experiences.

**Build a working autonomous agent first. Expand it into something extraordinary afterward.**

---

# QUICK START

Requires Node.js 24+.

```
npm install
copy .env.example .env      # then put your ANTHROPIC_API_KEY and/or GROQ_API_KEY in .env
npm start                   # chat with IMPEX (REPL)
npm start -- "question"     # one answer, then exit (answer on stdout)
npm run agent               # always on: every interface you configured (Telegram, email, HTTP API) + scheduled tasks
```

**What IMPEX can do now**
- Answer with Claude (`claude-opus-5-5`); if Claude is unavailable, Groq (`openai/gpt-oss-120b`) answers and a `!` line says why.
- Use tools in a bounded loop (plan → act → check): `get_datetime`, `web_search` + `fetch_url` (research the public web and cite sources), long-term memory (`remember` / `recall` / `forget`), plus any MCP server you allow in `impex.mcp.json` (see `impex.mcp.example.json`).
- Plan multi-step work and check it: for anything with several steps or an action, IMPEX writes a plan (`update_plan`), shows it as it changes (`  plan: [x] 1. ...`), and is sent back once if it tries to finish with steps still open. A task stopped by a limit lists what is left, so "continue" picks it up.
- Remember facts and preferences across sessions (`data/memory.json`), and save every conversation so you can `/resume` it later.
- Serve the same agent over a local HTTP API (`npm run serve`, needs `IMPEX_API_TOKEN`) — the base for WhatsApp/email later.
- Talk to IMPEX from your phone on Telegram (`npm run telegram`): create a bot with @BotFather, put `TELEGRAM_BOT_TOKEN` in `.env`, message the bot once to learn your chat id, add it to `IMPEX_TELEGRAM_CHAT_IDS`, restart. Approvals arrive as "Reply yes or no".
- Talk to IMPEX on WhatsApp (Meta WhatsApp Cloud API): create a Meta developer app with the WhatsApp product, put `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, a random `WHATSAPP_VERIFY_TOKEN` and your number in `IMPEX_WHATSAPP_NUMBERS` into `.env`, run `npm run whatsapp` (or `npm run agent`), expose it with `cloudflared tunnel --url http://127.0.0.1:7701`, and register `<tunnel URL>/whatsapp/webhook` with the same verify token in the app's WhatsApp configuration (subscribe to `messages`). Approvals work like Telegram.
- Work with your Gmail: search and read mail, save drafts and send (both only after you approve). Setup: create a Google Cloud OAuth client (Desktop app, Gmail API enabled, consent screen published), put `GMAIL_CLIENT_ID` / `GMAIL_CLIENT_SECRET` in `.env`, run `npm run gmail:auth`, and add the `GMAIL_REFRESH_TOKEN` line it prints.
- Email IMPEX: with Gmail connected, run `npm run email` and write to `<you>+impex@gmail.com`; IMPEX answers by reply in the same thread (reply again to continue). Only your own account (or addresses in `IMPEX_EMAIL_ALLOW` that pass Gmail's DMARC check) can command it. Actions that need approval arrive as "Reply yes or no" in the same thread.
- Learn from repeated tool failures (`/lessons`) — deterministic, no self-modification.
- Run tasks on a schedule ("every morning at 8, summarize the tech news"): IMPEX asks you to approve each new schedule; jobs run while `npm run telegram` is running and results arrive in Telegram. `/schedule` lists them.
- Choose how autonomous IMPEX is: `IMPEX_GRANTS` lists reversible tools it may use without asking (e.g. `schedule_task`, or an MCP tool you marked `reversibleTools` because its effect can be undone), `IMPEX_ASK` lists tools that must always ask. Consequential actions always ask. `/tools` shows the policy of every tool.
- Ask before anything consequential: MCP tools that write, send or delete prompt `Allow? [y/N]` in the REPL. One-shot mode never runs them.

**REPL commands:** `/help`, `/usage`, `/tools`, `/memory`, `/sessions`, `/resume [id]`, `/lessons`, `/tasks`, `/schedule`, `/use claude|groq|auto`, `/clear`, `/exit`. Ctrl+C cancels a reply in progress; at the prompt it quits.

Each reply ends with a footer like `[claude-opus-5-5 | 1 tool | 1200->300 tok | $0.0108 | 3.1s]`. Tool calls print as they run (`  > fetch_url {...} ok 0.4s`).

**Models:** Claude Opus 5.5 by default; set `IMPEX_CLAUDE_MODEL=claude-sonnet-5-5` or `claude-haiku-5-5` for cheaper runs (costs in the footer and `/usage` follow the model's prices).

**Limits and costs:** `IMPEX_DAILY_BUDGET_USD` (default $5/day), per task `IMPEX_TASK_BUDGET_USD` ($0.50), `IMPEX_MAX_STEPS` (12 model calls), `IMPEX_TASK_TIMEOUT_MS` (5 min). All settings: `.env.example`.

**Files:** `data/usage.jsonl` (every model call), `data/tasks.jsonl` (every task and its tool steps), `data/log.jsonl` (events), `data/memory.json` (long-term memory), `data/sessions/` (saved conversations).

**HTTP API:** `npm run serve`, then `POST http://127.0.0.1:7700/v1/messages` with header `Authorization: Bearer <IMPEX_API_TOKEN>` and body `{"text": "...", "session": "<optional id from a previous reply>"}`. `GET /health` needs no token. Actions that need approval are refused over the API for now.

**Windows notes:** use `npm start --silent -- "..."` to hide npm's own error banner. In Git Bash, a leading `/` in an argument is rewritten into a path; use `//tools` there (PowerShell is fine).

Development: `npm test` (offline, free), `npm run test:live` (real APIs), `npm run typecheck`. Decisions: `docs/decisions/`.
