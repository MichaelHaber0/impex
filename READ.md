# IMPEX CORE
### Intelligent Model for Process EXecution

**Founder:** Michael Haber  
**Motto:** You dream. IMPEX builds.

---

# 1. THE VISION

IMPEX is an autonomous AI agent designed to become Michael Haber's second brain with agency.

IMPEX is not a chatbot. It is an intelligent execution system capable of understanding objectives, reasoning, planning, using tools, completing tasks, verifying results, and learning from experience.

The goal is to create a JARVIS-like personal AI that can communicate through Telegram, email, messaging platforms, and other interfaces while independently operating connected applications, services, and systems.

IMPEX should function as a personal assistant, researcher, developer, administrator, and autonomous worker.

**Core principle: IMPEX must execute outcomes, not just generate responses.**

# 2. CORE CAPABILITIES

- **Intelligence:** Understand instructions, reason through problems, and make decisions.
- **Autonomous Execution:** Break objectives into steps and complete them independently within granted permissions.
- **Communication:** Interact through Telegram, email, messaging platforms, and CLI.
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

Implemented so far (Phases 1–7): `src/config/`, `src/shared/`, `src/models/` (registry, router, catalog), `src/orchestrator.ts`, `src/app.ts` (composition root — the only place concrete providers are wired), `src/brain/` (`agent.ts` loop, `plan.ts` planner, `verifier.ts`), `src/governor.ts`, `src/tools/`, `src/mcp/`, `src/memory/` (long-term memory, sessions, lessons, task history), `src/scheduler/`, and the interfaces: `src/cli/`, `src/http/`, `src/telegram/`, `src/email/` (Gmail tools and the email interface), with `src/chat/hub.ts` shared by the chat interfaces. State (`state.ts` in the list above) lives in `src/memory/sessions.ts` and `data/tasks.jsonl`.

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

Requires Node.js 24+. Everything is configured in `.env` (template: `.env.example`).

## 1. First run (2 minutes)

```
npm install
copy .env.example .env      # then put ANTHROPIC_API_KEY and/or GROQ_API_KEY in .env
npm start                   # chat with IMPEX (REPL)
npm start -- "question"     # one answer, then exit (answer on stdout)
```

- Set `GROQ_API_KEY` (console.groq.com, free) or configure another supported provider. IMPEX uses `IMPEX_MODEL_ORDER` to order its providers.
- Model: chosen automatically by what is left of today's budget: Opus 5.5 first, then Sonnet 5.5, then Haiku 5.5, then Groq's free models (so IMPEX keeps answering when the budget or your API credit runs out). To always use one model: `IMPEX_CLAUDE_MODEL=claude-sonnet-5-5` (or `claude-opus-5-5`, `claude-haiku-5-5`).

## 2. Always-on agent

```
npm run agent               # every interface you configured below, plus scheduled tasks, in one process
```

Run `npm run agent` **or** a single interface (`npm run telegram`, `npm run email`, `npm run serve`), never two at once: they share the files in `data/`.

| Interface | What you set in `.env` | How you use it |
|---|---|---|
| **Telegram** (easiest) | `TELEGRAM_BOT_TOKEN` from @BotFather. Start the agent, message your bot once, copy the chat id it replies with into `IMPEX_TELEGRAM_CHAT_IDS`, restart. For OAuth sign-in links from Telegram, also set `IMPEX_API_TOKEN` and `IMPEX_TUNNEL=on` (or `IMPEX_PUBLIC_URL`). | Message the bot. `/help` lists Telegram controls; all agent tool groups are available on demand. Use `/vault create <passphrase>` then `/key <provider> <key>` for encrypted model-key setup, or `/secret set <name> <value>` for other credentials. Credential commands work in private chat and the submitted message is deleted before processing. |
| **Gmail tools + email** | `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET` (Google Cloud: enable the Gmail API, OAuth consent screen External and **published**, OAuth client of type Desktop app), then `npm run gmail:auth` and paste the `GMAIL_REFRESH_TOKEN=...` line it prints. | IMPEX can search, read, draft and send your mail. Email `<you>+impex@gmail.com` and it answers by reply; reply again to continue. |
| **HTTP API** | `IMPEX_API_TOKEN` (24+ random characters). | `POST http://127.0.0.1:7700/v1/messages` with `Authorization: Bearer <token>` and `{"text": "...", "session": "<optional id from a previous reply>"}`. `GET /health` needs no token. No approvals here: actions that need one are refused. |
| **Other apps (MCP)** | `impex.mcp.json` lists the MCP servers IMPEX may start (more examples: `impex.mcp.example.json`). It ships with a `files` server limited to the `workspace/` folder. | Their tools appear in `/tools` as `server__tool`. "Save that as notes.txt" writes into `workspace/` (after asking). |
| **From Claude Code / Claude Desktop** | Register IMPEX as an MCP server: `claude mcp add impex -- node <path to impex-core>/src/cli/mcp.ts` (Claude Desktop: the same command and argument in its MCP settings). | Claude gets `impex_ask`, `impex_memory`, `impex_tasks`, `impex_status`. No approvals here, as with the HTTP API. |

### Running in the cloud (PC off)

The `Dockerfile` runs `npm run agent` on any container host (Railway, Fly.io, a VPS with Docker). Not yet tested on a real host.

1. Create the service from this folder and give it a persistent volume mounted at `/data` (memory, sessions, schedule, usage and `workspace/` live there).
2. Enter the settings from your `.env` as the host's environment variables (`.env` itself is never uploaded).
3. The former WhatsApp integration is retired. See [ADR-0013](docs/decisions/0013-whatsapp.md).
4. Stop `npm run agent` on the PC: only one copy may run.

## 3. What IMPEX does

- **Plans and checks its work.** For anything with several steps or an action it writes a plan (`  plan: [x] 1. ...` in the CLI), keeps it updated, and is sent back once if it tries to finish with steps open. A task stopped by a limit lists what is left; say "continue".
- **Tools:** current date/time, exact arithmetic (`calculate`), weather and forecast (`get_weather`), files in `workspace/`, web search and page reading (with sources), long-term memory, scheduled tasks, Gmail, and any MCP server you allow.
- **Keeps long conversations short.** Past a size limit the older part is summarized (the full copy stays in `data/sessions/archive`), so long chats stay fast and cheap.
- **Learns procedures.** After a task goes well, say "save that as a skill": next time it follows the saved steps (`/skills`).
- **Delegates research.** For broad reading it can hand a piece to a sub-agent with a fresh context and get back a short report.
- **Remembers.** "Remember that I prefer short answers" is kept across sessions (`/memory`). Every conversation is saved (`/sessions`, `/resume`).
- **Schedules.** "Every morning at 8, summarize the tech news." You approve each new schedule; results arrive on Telegram, else by email, else in the IMPEX window, while the agent is running.
- **Autonomy level.** `IMPEX_AUTONOMY=ask` confirms before actions by default. Both `auto` and `full` grant standing permission for ordinary tasks, with approval still required for writes and sensitive tool calls after reading third-party content. The start-up line and `/tools` show the active level.
- **Asks before acting** (at `ask`). Sending or drafting email, creating a schedule, and MCP tools that change something ask first: `Allow? [y/N]` in the CLI, "Reply yes or no" on Telegram and email. Only a clear yes approves; silence for 10 minutes declines. One-shot mode and the HTTP API cannot ask, so there such actions are refused.
- **Distrusts what it reads.** After reading web pages, email or MCP output, a task loses its standing permissions and risky inputs ask first, so text planted in a page cannot act for you.
- **Learns from failures.** A tool that keeps failing in the same place becomes a note for next time (`/lessons`).

## 4. Commands (CLI)

`/help`, `/status` (models, budget, autonomy, interfaces, tools, memory at a glance), `/usage` (calls, tokens, cost, budget, model in use), `/find <words>` (search memory and saved conversations), `/skills` (saved procedures), `/export` (save the conversation as Markdown in `data/exports`), `/tools` (every tool and whether it asks), `/tasks` (recent tasks, unfinished ones), `/memory`, `/sessions`, `/resume [id]`, `/lessons`, `/schedule`, `/use claude|groq|auto`, `/clear`, `/exit`. Ctrl+C cancels a reply in progress; at the prompt it quits.

Each reply ends with a footer like `[claude-opus-5-5 | 1 tool | 1200->300 tok | $0.0108 | 3.1s]`. Tool calls print as they run (`  > fetch_url {...} ok 0.4s`).

## 5. Limits, costs and autonomy

- `IMPEX_DAILY_BUDGET_USD` (default $5/day; once spent, only the free Groq models answer), per task `IMPEX_TASK_BUDGET_USD` ($0.50), `IMPEX_MAX_STEPS` (12 model calls), `IMPEX_TASK_TIMEOUT_MS` (5 min).
- `IMPEX_GRANTS` lists reversible tools IMPEX may use without asking (e.g. `schedule_task`, or an MCP tool you marked `reversibleTools` because its effect can be undone); `IMPEX_ASK` lists tools that must always ask. Consequential actions always ask.
- Who can command IMPEX: Telegram chat ids in `IMPEX_TELEGRAM_CHAT_IDS`; by email only your own account, or addresses in `IMPEX_EMAIL_ALLOW` that pass Gmail's DMARC check.

## 6. Files

`data/usage.jsonl` (every model call), `data/tasks.jsonl` (every task, its tool steps and plan), `data/log.jsonl` (events), `data/memory.json` (long-term memory), `data/sessions/` (conversations), `data/schedule.json` (scheduled tasks), and `data/vault.json` (encrypted credentials). Keep the vault passphrase safe. Existing provider keys in `data/model-keys.json` and hosted MCP OAuth sign-ins in `data/connections.json` use IMPEX's existing local storage format.

### Connect an account or service

If you only know the service name, ask IMPEX to connect by name. For unfamiliar services, it searches the public MCP registry and looks for API documentation when it has no clear match. The setup link lets you review the options. For services with a website, choose **Website** and sign in directly in the IMPEX browser. This gives you a browser session for the service.

Ask IMPEX to “connect my Google account,” or open **Settings → Connectors → Google Account**. Open the setup link, sign in to IMPEX if prompted and create or unlock the vault. Continue to Google's consent page to authorize Gmail, Drive and Calendar. If IMPEX asks for OAuth client details, create a Google Cloud **Web application** client, enable those three APIs and register the exact callback URL shown on the setup page. You can enter the client details on that page or configure `IMPEX_GOOGLE_CLIENT_ID` and `IMPEX_GOOGLE_CLIENT_SECRET` on the IMPEX host. Set a stable HTTPS `IMPEX_PUBLIC_URL` for Google sign-in from a phone or Telegram.

For another service, ask IMPEX to connect by name or provide its hosted MCP endpoint. Connectors can open the service's sign-in page or provide a private form for a documented API header. For services with a regular HTTPS API, choose a request method and enter a documented endpoint. Each direct API connection gives IMPEX one tool for that endpoint, with optional query parameters and a JSON request body for write methods. IMPEX stores API header values and Google Account credentials in its encrypted vault. After IMPEX restarts, open setup and unlock the vault before using those credentials again. Each service controls the actions and permissions it offers.

**Windows notes:** use `npm start --silent -- "..."` to hide npm's own error banner. In Git Bash, a leading `/` in an argument is rewritten into a path; use `//tools` there (PowerShell is fine).

Development commands include `npm test`, `npm run typecheck`, `npm run eval:engineering` and `npm run eval:business`. To authorize a Groq evaluation, run `npm run eval -- --live-groq` with an optional case filter. `npm run test:live` uses real APIs. See `docs/decisions/` for architecture decisions and `docs/hermes-agent.md` for the local Hermes command.

## 6b. Models, code and itself (ADR-0028 to 0030)

For persistent engineering jobs, use `npm run engineering` with a project manifest and acceptance checks. See [Durable engineering queue](docs/decisions/0082-durable-engineering-queue.md).

IMPEX learns each model's limits from the provider's own replies (`data/model-limits.json`), skips a model that has no room, and waits when every model rests (`IMPEX_MAX_WAIT_MIN`). Each provider gives several models; three keyless endpoints are the last resort (`IMPEX_KEYLESS`). The Models page shows all of it and takes a pasted key. The `code` tools make it a software engineer on any project; with `IMPEX_SELF_IMPROVE=on` it can change its own source: journal, `self_check`, `self_restart` with rollback, `self_undo`. `trustedHosts` in `impex.mcp.json` names the sites whose pages do not taint a task.

Free hosting, GitHub and encrypted Google Drive setup: `docs/free-services.md`.

## 7. Version 1.0

`npm run doctor` checks the whole setup. `npm run app` opens the chat website (conversations, live plan and steps, approvals, pictures, voice and hands-free mode, goals, automations, connections, memory and skills, settings). IMPEX now messages Michael first (inbox, Windows notification, Telegram/SMS/email), works on background goals across many sessions, learns lessons from failures and corrections, reads and operates windows by control name, connects itself to hosted MCP services with their own sign-in (Higgsfield, Notion, Linear, Slack, Canva, Stripe, Context7, or anything in the MCP registry), and can use a third, OpenAI-compatible model provider. Decisions: `docs/decisions/0020-jarvis-release.md`. New settings: the last block of `.env.example`.
