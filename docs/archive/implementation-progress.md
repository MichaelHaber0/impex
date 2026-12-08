# Implementation progress: multi-tenant platform

Spec: project chat message "IMPEX — Production-Grade Multi-Tenant Cloud Architecture" (2026-12-02). Decision: [ADR-0096](../decisions/0096-multi-tenant-platform.md). Branch `claude/project-thread-uiwotd`, worktree `../impex-core-multitenant`.

A new session starts here: read this file, then `docs/multi-tenancy.md` (audit + capability matrix). Do not repeat the audit.

## Done (milestone 1, 2026-12-02)

- Phase 1 audit, Phase 2 design: docs/multi-tenancy.md, ADR-0096.
- Phase 3: email + password accounts (`accounts.ts`, `passwords.ts`), codes for signup and reset, sessions per account, sign out everywhere, deletion, export; tenant store with isolation in three layers.
- Phase 4: layered memory with blinded full-text recall, confirmation of model-written memory, supersede-not-overwrite; per-user and global storage quotas with warnings.
- Phase 5: `model-gate.ts` ($0 gate, terms review, privacy, atomic user + provider-account pools, refunds, circuit breaker).
- Phase 6: `jobs.ts` (fair durable queue) + background turns in `platform-api.ts`.
- Phase 7: operator API (`/admin/metrics|audit|settings|suspend|unsuspend|jobs/stop|backup`), resource levels, backpressure.
- Phase 8: encrypted backups with tested restore; docs/disaster-recovery.md.
- Phase 9 (local): 42 new tests; load test on the PC (docs/capacity-report.md).
- UI: `/app` (sign up, sign in, reset, conversations, background tasks, memory, usage, export, delete), checked in a browser on the PC with a mocked model.

## Test results (this branch)

- `npm test` after the review fixes: 1,406 tests, 1,403 pass, 0 fail, 3 skipped (56 of them platform tests).
- `npm run typecheck`: clean.

## Independent review (2026-12-02)

A separate reviewer found 2 high, 7 medium and 5 low issues. Fixed with regression tests: signup takeover by a second registration (codes now bound to the asking browser, never replaced while valid), search-index deletes that scanned the whole index (rowid-keyed index), legacy chat deleting a password account without the password (refused), token use beyond the reservation (re-estimated per round, excess charged), user-caused errors opening the provider breaker (not counted), unbounded password-hash queue (32 waiting, then 503; IPv6 limited by /64), signup/reset timing enumeration (emails sent in the background, same answers), backup memory use (streamed), login lockout by strangers (only failures count, per email and source, plus a per-email ceiling), code guessing across reissues (since the 2026-12-02 security audit: at most 10 codes per email per day, 5 tries each; the per-email wrong-code count let strangers lock owners out), cancelled jobs still answering, unbounded dead-letter retries, concurrent memory edits, plaintext backup leftovers, backup retention in the privacy notice.
Known and accepted: message ids are global integers, so a user can estimate platform-wide message volume (low).

## Not done / blocked

1. **Public AI is off**: no provider is reviewed for end users (Michael's call, docs/zero-cost-policy.md). The model broker that reaches providers for the network-less service exists (ADR-0100, `src/billing/model-broker.ts`); the steps to enable it are in that ADR.
2. Operator dashboard page (API exists; the existing `/admin/billing` page is the pattern).
3. Shared business workspaces with roles; per-user connectors and credential vault; file uploads.
4. Conversation summarisation (needs a model).
5. Off-site backup copy (Oracle Object Storage).
6. Server measurements: Oracle shape, free disk, Always Free allowances against Oracle's documentation, the public service's real deployment state. No server access was used in this session.
7. Phase 10 final review and deployment: deploy needs Michael's own message, with backup and rollback.

## Next steps, in order

1. Independent review of this branch; fix findings.
2. ~~Model broker for the network-less service~~ done (ADR-0100): the gate stays in the public service, the broker holds the keys and forwards only $0 calls it re-checks against its own provider file and pool.
3. Operator dashboard page.
4. Measure on the server with `scripts/load-public.ts` (stop well before memory pressure; mocked model).
5. Business workspaces with membership and roles.
