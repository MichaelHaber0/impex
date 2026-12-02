# ADR-0096: The multi-tenant platform grows out of Public IMPEX

Date: 2026-12-02. Status: accepted (milestone 1 built and tested locally; not deployed).

## Context

Michael's spec "Production-Grade Multi-Tenant Cloud Architecture" asks for one shared IMPEX where anyone can sign up and use it at a $0 platform budget, with tenant isolation, layered memory, a $0 model gate, fair background work, an operator console, backups and measured capacity. The audit (docs/multi-tenancy.md) found:

- The owner agent (`src/app.ts`, `npm run agent`) is single-owner by design: PC control, self-editing, Michael's Gmail and Telegram, `data/` JSON files. Making it multi-tenant would mean rewriting most of it and exposing tools that must never be public.
- `src/public/` already is a separate, hardened multi-user service: SQLite accounts with blinded email/phone indexes, account data sealed with AES-256-GCM bound to the account, hashed session tokens, atomic quota buckets, a billing firewall and broker, systemd units with no network (`PrivateNetwork=yes`, `MemoryMax=180M`). Its signup needs WhatsApp, its chat keeps 16 messages in one sealed blob, and its model provider is not wired (`undefined`), so it is a beta, not a platform.
- The server is an Oracle Always Free VM with 1 GB RAM and no Chrome (project memory; the Oracle console and the VM were not inspected in this session).

## Decision

1. **Extend `src/public/`, do not convert the owner agent.** The platform is a modular monolith in that service: `accounts.ts` (identity, sessions, codes), `tenant-store.ts` (conversations, messages, memory), `model-gate.ts` ($0 gate), `jobs.ts` (queue), `control.ts` (operator settings, resource levels, audit), `backup.ts`, `conversation.ts` (one turn), `platform-api.ts` (HTTP), `platform.ts` (assembly). The owner agent stays the "owner" tenant on its own process and data.
2. **SQLite (node:sqlite, WAL), not PostgreSQL, for now.** No new runtime dependency, about 0 MB idle overhead against PostgreSQL's ~100 MB on a 1 GB machine, FTS5 is built in. The schema keeps `account` on every row and uses only portable SQL apart from FTS5, so moving to PostgreSQL later is a port of these files, not a redesign. `synchronous=NORMAL` in WAL: an app crash loses nothing, a power loss can lose the last transactions; the daily encrypted backup bounds the rest.
3. **Isolation without row-level security**, three layers: (a) a `Tenant` object is built from the session's account id only and binds `account = ?` into every statement; (b) every stored text is sealed with its account and row id in the AES-GCM associated data, so a row that reaches another account does not decrypt (tested); (c) search terms are HMACs under a per-account key, so one account's index never matches another's query. Deleting an account cascades through every table, FTS rows included (tested).
4. **Memory layers**: active context (last 12 messages of the conversation), recent/relevant past user messages, long-term facts and decisions, preferences/instructions/rules (always recalled, capped), project-scoped and business memory. Retrieval is bm25 over the blinded index; nothing loads the whole history. A memory the model writes is confirmed only if every content word is in the user's own message (same idea as ADR-0087); otherwise it waits for the user's confirmation. Edits supersede, never overwrite. Memory goes to the model as a data message, never into the system prompt.
5. **$0 gate**: a model is usable only when priced at exactly 0, its provider's terms have been reviewed by the owner as allowing end users of a multi-user app (`IMPEX_PUBLIC_PROVIDERS`), and, for private requests, the provider does not keep or train on prompts. Unknown = refused. Reservations are atomic across the user's allowance and the provider ACCOUNT's pool (90% of it), with refunds of unused tokens and a per-provider circuit breaker. There is no owner override and no paid path.
6. **Durable fair queue** in the same database: priority, then the account served longest ago; global and per-account running limits; leases with heartbeats; idempotency keys; dead letters; recovery after restart. No process per user.
7. **Backpressure**: at most 12 model turns at once (FIFO wait up to 15 s, then 503); resource levels from measured memory, disk and running work (70/85/95%); unknown disk counts as full.
8. **Passwords**: scrypt N=2^14, r=8, p=5 (an OWASP-equivalent setting at 16 MB instead of 128 MB), at most two hashes at once, same work for unknown emails.

## Consequences

- Public AI stays off until (a) Michael records a provider review in `IMPEX_PUBLIC_PROVIDERS` and (b) a model transport exists for the network-less service (a broker like the billing broker). Groq's Services Agreement defines "Customer Application" and "End Users", but the clauses on free-tier and consumer use were not verified, so no provider is marked "allowed" here.
- Arbitrary code execution, browser automation and connectors are not offered to public users: the server has no OS-level isolation for them at $0 (the Node permission sandbox of ADR-0093 is not an OS boundary).
- Capacity claims are limited to what `scripts/load-public.ts` measured, on the PC with a mocked model (docs/capacity-report.md); the server has not been measured.
