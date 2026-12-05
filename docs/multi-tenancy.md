# Multi-tenancy: audit, design and capability matrix

Decision: [ADR-0096](decisions/0096-multi-tenant-platform.md). Progress: [implementation-progress.md](archive/implementation-progress.md).

## Two services, two trust models

| | Owner agent (`src/app.ts`) | Public platform (`src/public/`) |
|---|---|---|
| Users | Michael only (tenant "owner") | anyone with a verified email |
| Data | `data/*.json`, per-business SQLite | one SQLite file, every row has `account` |
| Tools | PC, shell, Gmail, MCP, self-edit, browser | calculate, own memory only |
| Network | allowlisted egress (ADR-0083) | none (`PrivateNetwork=yes`); providers only via a broker |
| Process | `impex.service` | `impex-public.service`, `MemoryMax=180M`, `TasksMax=32` |

The public service must never import the owner agent's tools, memory or vault.

## Audit (2026-12-02, repository only)

| Area | Found | State |
|---|---|---|
| Database | `node:sqlite` everywhere; public accounts DB; per-business DBs | working |
| Authentication | owner: one password hash in `.env` → master token. Public: email code + WhatsApp link | owner single-user by design; public now also email + password |
| Authorization | owner: governor/autonomy. Public: session cookie `__Host-impex`, SameSite=Strict, origin check | working |
| User management | public `accounts` table | extended: passwords, codes, sessions per account, suspension |
| Conversations | owner: `data/sessions`; public: 16 messages in a sealed blob | public now: conversations + messages tables |
| Memory | owner: `src/memory/*` (single user); public: up to 100 notes | public now: layered memory with blinded FTS |
| Model routing | owner: router, scout, usage ledger | public: `model-gate.ts`; no provider wired (no network, no reviewed terms) |
| Scheduled / background | owner: scheduler, goals, engineering queue | public: `jobs.ts` fair queue |
| Files | owner workspaces (ADR-0093, tenant "owner") | not offered publicly (no OS isolation at $0) |
| Frontend | owner chat window; public `/` (WhatsApp beta) | public `/app` (platform) |
| Deployment | `deploy/impex-public.*` units, Caddy example | units exist; deployment state of the public service not verified |
| Oracle | 1 GB RAM, no Chrome (project memory) | console and VM not inspected (no access in this session) |
| Shared global state | owner process: global singletons by design | public: per-process in-memory `busy` set and backpressure counters (one process only; documented in public-impex.md) |
| Tests | 1,400 tests, 0 failing before this work | +36 platform tests |

## Isolation design

1. The server takes the account only from the session cookie (`accounts.sessionAccount`). `TenantStore.tenant(account)` returns an object bound to it; no method accepts an account id.
2. Every statement binds `account = ?`. Foreign ids are "not found" (tested for read, write, delete, task cancel, task start, memory update).
3. Sealed values carry `<kind>:<account>:<row>` as AES-GCM associated data: a row moved to another account fails to open (tested).
4. Index terms are `HMAC(per-account key, word)`: the same word gives different tokens for different accounts (tested).
5. Account deletion cascades (foreign keys + triggers for FTS); tested that nothing remains.
6. Logs and operator metrics carry counts and states, never content or emails (tested on `/admin/metrics`).
7. Model input: memory is a data message; the system prompt is fixed text.

## Capability matrix (spec section → state)

Verified = automated test or measurement in this branch. Partial = built, part of the spec missing. Missing = not built. Blocked = needs something outside the code.

| Spec | State | Evidence / gap |
|---|---|---|
| Sign up, log in, use at once (email + password) | Verified (local) | `public-platform-api.test.ts`; UI `/app` checked in a browser on the PC |
| Password reset, sign out everywhere, session revocation | Verified | same |
| Account deletion, data export | Verified | same |
| Auto-provision workspace, conversation, memory namespace, quotas | Verified | `provision()`; quotas in `storage` |
| Credentials vault, connected apps per user | Missing | not offered publicly yet |
| Shared business workspaces with roles | Missing | next milestone |
| Tenant isolation (DB, API, memory, search, jobs, export, logs) | Verified | tenant-store, API and jobs tests |
| Row-level security | Not applicable (SQLite) | replaced by bound queries + AEAD binding + keyed index |
| Memory layers 1–7, view/edit/disable/export/delete | Verified | tenant-store tests |
| Summarisation of old conversations | Missing | needs a model; retrieval works without it |
| Storage quotas per user and global, warnings | Verified | tenant-store tests |
| Upload limits, file storage | Missing | no public file upload yet |
| $0 model gate, user + provider-account pools, atomic reservations | Verified | `public-model-gate.test.ts` (incl. 50 concurrent) |
| Provider health / circuit breaker | Verified | same |
| Free-model discovery for public use | Partial | scout exists for the owner; public candidates = catalog free models + reviewed file |
| Provider terms allow end users | Blocked | needs Michael's review; none marked allowed |
| Public inference transport | Built, off | model broker route on the free broker (ADR-0100); waits for the provider terms review |
| Durable fair job queue, leases, idempotency, dead letters, restart recovery | Verified | `public-jobs.test.ts` |
| Task cancel / retry / history / result | Verified | API test |
| Arbitrary code / browser for public users | Blocked (disabled) | no OS-level isolation available at $0 on the server |
| Resource thresholds 70/85/95, backpressure | Verified | control test; load test (0 failures at 100 concurrent) |
| Operator console: metrics without content, settings, suspend, stop job, backup, audit | Verified (API) | API test; no dashboard page yet |
| Encrypted backups, bounded retention, tested restore | Verified | `public-control-backup.test.ts` |
| Off-site backup copy | Missing | Oracle Object Storage not set up |
| Load tests 100/1,000/10,000 users, 10–100 concurrent | Measured (PC, mocked model) | [capacity-report.md](capacity-report.md) |
| Server capacity | Not measured | needs the server |
