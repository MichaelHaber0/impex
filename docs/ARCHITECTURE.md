# IMPEX architecture

## Entry points and execution

- [CLI entry points](../src/cli/) launch the REPL, HTTP service, MCP server, Telegram, email, or the combined agent. [Boot](../src/cli/boot.ts) and [app composition](../src/app.ts) load config, providers, tools, storage, and channel adapters.
- [HTTP](../src/http/) serves the API, static chat client and settings. The [chat hub](../src/chat/) manages common sessions and approvals across interfaces. [Electron](../src/desktop/) embeds the owner web app and [the pet](../src/pet/) has its own entry point. Telegram, WhatsApp, Gmail and [voice](../src/voice/) have independent adapters.
- [Orchestrator](../src/orchestrator.ts) enters the [brain loop](../src/brain/agent.ts). It builds context, routes requests, executes governed tool calls, and records evidence. The brain modules own planning, steering, prompt assembly, compaction, verification, and completion checks.
- [Models](../src/models/) owns the provider-neutral router, model catalogue and scout, quotas, usage, fallback, and free-provider policy. The app composition root wires adapters. Use the router for all model calls.
- [The registry](../src/tools/registry.ts), [governor](../src/governor.ts), [owner directives](../src/directives/), and [refusal rules](../src/governor-refusals.ts) enforce risk, provenance, directives, approvals, and retry or replay behavior. Isolation also depends on [shell fencing](../src/shell/), [workspace egress controls](../src/workspace/), and the [Oracle egress units](../deploy/).

## Integrations and durable work

- [Connections](../src/connections/) owns discovery, verified API connections, device-bound OAuth and sign-in state. [MCP](../src/mcp/) supports stdio and hosted MCP with auth; server definitions are in [impex.mcp.json](../impex.mcp.json). [Secrets](../src/secrets/) owns vault primitives. The versioned examples contain placeholders.
- [Browser](../src/browser/), [workspaces](../src/workspace/), and [execution](../src/execution/) cover browser sessions, artifact generation, contained JS/TS, execution placement, and PC/cloud hand-off. Windows desktop control, a hosted browser, and a credentialed connector have different capability and verification requirements.
- [Scheduler](../src/scheduler/), [goals](../src/goals/), [notifications](../src/notify/), [workflows](../src/workflows/), and [hooks](../src/hooks/) cover scheduled and background work, delivery, and lifecycle gates. The [execution-engine ADR](decisions/0095-execution-engine-gaps.md) describes steering, conversation lifecycle, checkpoints, and resumed work.
- [Engineering](../src/engineering/) provides durable SQLite job and lease state, isolated snapshots, verification gates and guarded export. The [engineering guide](ENGINEERING.md) documents optional Docker-backed workload checks. [Self](../src/self/) handles controlled edits, rollback and status.
- [Business OS](../src/business-os/) owns separate ledgers, policy, CRM, campaign, and support workflows. [Business](../src/business/) also contains the legacy Saunders worker and the newer sales-operations implementation. See the [business guide](business-os.md), [sales guide](sales-operations.md), and [zero-cost policy](zero-cost-policy.md).

## Data and deployments

- [Memory](../src/memory/) stores owner facts, sessions, tasks, skill and learning records in the configured data directory. [Sync](../src/cli/sync.ts) defines the synchronized files, conflict handling, and device boundaries. Test configuration creates its own temporary directories.
- [Public service](../src/public/) has a separate process, account key, SQLite store, auth and encrypted tenant data. It owns schemas, job leasing, backup and model gates. [Billing](../src/billing/) and [public deployment files](../deploy/) contain broker and network boundaries. See [multi-tenancy](multi-tenancy.md) and [public IMPEX](public-impex.md) for schemas, recovery, and operational prerequisites.
- [Dockerfile](../Dockerfile) packages the always-on development/deployment runtime without desktop dependencies. The [Oracle guide](../ORACLE-CLOUD-SETUP.txt), [deployment templates](../deploy/), and [disaster recovery guide](disaster-recovery.md) describe production. Production flags, data, credentials, and host state remain private to their runtime.

## Verification

[Unit tests](../test/unit/) cover code paths using temporary stores, fake providers and local endpoints. [Evaluations](../evals/) check task outcomes, engineering recovery, sales simulation, business workflows and execution evidence. [Recorded reliability evaluations](evals/) and [audit notes](audit/) preserve earlier evidence. Tests and startup commands are listed in [cloud setup](CLOUD_SETUP.md).
