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

# QUICK START (Phase 1)

Requires Node.js 24+.

```
npm install
copy .env.example .env      # then put your ANTHROPIC_API_KEY and/or GROQ_API_KEY in .env
npm start                   # chat with IMPEX (REPL)
npm start -- "question"     # one answer, then exit
```

In the REPL: `/help`, `/usage` (calls, tokens, cost, budget), `/use claude|groq|auto`, `/clear`, `/exit`. Ctrl+C cancels a reply in progress; at the prompt it quits.

Every reply ends with a footer like `[claude-opus-5-5 | 120->300 tok | $0.0065 | 2.1s]`. If Claude is unavailable, Groq answers and a `!` line says why. Usage is logged to `data/usage.jsonl`, events to `data/log.jsonl`. Spending stops at `IMPEX_DAILY_BUDGET_USD` (default $5/day). All settings: `.env.example`.

Development: `npm test` (offline, free), `npm run test:live` (real APIs), `npm run typecheck`.