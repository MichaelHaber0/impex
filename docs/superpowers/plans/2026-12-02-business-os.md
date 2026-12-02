# Plan: Autonomous Business OS (ADR-0091) — resume point

Branch `feat/business-os`, worktree `C:\Users\Mikej\OneDrive\Desktop\impex-core-business-os` (off main 19da25b, own
`node_modules` from `npm ci --ignore-scripts`, NOT a junction). Spec: the owner's "IMPEX — Autonomous Business Operating
System" message, root of the project thread (2026-12-01). Stopped 2026-12-02 04:05Z at the owner's request (model switch);
the next thread continues from here. ADR not written yet: write `docs/decisions/0091-business-os.md` from the
"Design decisions" section below (0089 = model scout on another branch, 0090 = owner directives).

## Status 2026-12-02: built and verified on mocks (successor thread)
All phases below are done and committed on `feat/business-os`; nothing is pushed, merged, deployed or switched on.
- Verified: `npm test` 1248 tests, 1246 pass, 0 fail, 2 skipped; `npx tsc --noEmit` clean; `npm run eval:business`
  holds all 16 invariants over 14 simulated days; `/business` tested in headless Chrome.
- Both customer CSVs imported locally into an ignored folder as a check (orders: 225 created, 21 duplicate rows;
  signups: 560 created, 23 duplicate, 6 invalid; re-import creates nothing), then the local copies were deleted.
- Review was a self-review (no fresh reviewer agent). It fixed: older Saunders engines ignored rules that need the
  owner's yes; browser tools could reach the local `/business` page; work cancelled by a stop was not due again.
- Not live-verified: Brevo, a live mailbox, live web research, template campaign id 4.
- Next: the owner's written approval to push/merge/deploy, then the activation steps in `docs/business-os.md`.
- Later work: page editing of segments/markets; an owner-only secret for the controls (ADR-0091 "Limits").

Everything below is the earlier resume notes, kept as history.

## Hard constraints (development)
- No real email, no spend, no live campaign, no customer contact. Every provider in tests is a mock or stub `fetch`.
- Customer CSVs stay out of git. Real files on the PC: `C:\Users\Mikej\Downloads\orders-2026-11-02.csv` (382 rows; headers
  Date,Name,Email,Phone,Status,Items,Total,Shipping Paid,Promo Codes,Tracking,Ship To,Notes; no order id; statuses include
  pending_payment; Items like "15x Bamboo 2000 6 PC Sheet Set - Case of 12 — Queen — ...; 7x ...") and
  `C:\Users\Mikej\Downloads\signups-2026-11-02.csv` (588 rows; Date,Phone,Email,Name). "orders-filtered.csv" was not found
  on disk. Fixtures must be synthetic; real data only imported into ignored `data/`.
- No push, deploy or switch of the running folder without the owner's written approval in the thread.
- Ships OFF: `IMPEX_BUSINESS_OS` unset, every business `dryRun: true`, `mode: advisory`, no permissions, $0 budget.

## Baseline
`npm test` on the worktree before any change: 1104 tests, 1102 pass, 0 fail, 2 skipped. `npx tsc --noEmit` clean.
After the files below: `tsc` still clean. No tests written yet for them.

## What exists already (reuse, do not duplicate)
- Owner directives (ADR-0090) `src/directives/`: "until I say so" rules, `DirectiveGate.check(ActionCall)` called in
  `src/brain/agent.ts` (~lines 777 and 838) before the governor for every tool call (MCP, browser, shell, sub-agents and
  scheduled tasks all go through that loop). `actionsOf()` classifies tools by name. Owner words come from
  `currentTaskOrigin()` (`src/brain/initiative.ts`); `unattended` runs can't change rules.
- `src/business/` = Saunders-only: legacy Gmail outreach engine (ADR-0064, `IMPEX_SALES=on`) and the newer
  `sales-operations.ts` worker (`IMPEX_SALES_OPERATIONS=on`, `docs/sales-operations.md`): SQLite `SalesLedger` with leases,
  atomic `reserve`, once-only actions (pending/done/uncertain), audit, consent feed, Brevo REST adapter
  (`sales-adapters.ts` brevoMarketing), Brave discovery (`sales-discovery.ts`), qualification (`sales-qualification.ts`),
  inbox replies with quote/checkout (`sales-dialog.ts`), `readSalesCsv` (`sales-history.ts`). The sales-operations worker
  does NOT call the directives gate: gap to close (route its sends through the new policy engine).
- `src/billing/firewall.ts` (free-quota firewall for the public broker), `src/goals/`, `src/scheduler/`, notifier, router
  (`app.router.complete`), vault, login-guarded HTTP server (`src/http/server.ts`, page map ~line 154, `/v1/sales` route
  ~line 694 as the pattern), page style `src/http/web/sales.html`.
- Code tools refuse `data/`, `.env`, `.git`, `node_modules` (`src/tools/builtin/code.ts` `isOwnState`, ~line 60);
  Claude-fix deny list in `src/self/claude.ts` ~line 43.
- `src/app.ts` line ~707 `const businesses = ["saunders"]` (directive scoping) → replace with registry ids.

## Done (files written, typecheck clean, untested)
`src/business-os/`:
- `db.ts` — `BusinessDb`: one SQLite file per business (`data/businesses/<id>/business.db`), full schema (metadata,
  audit, counters, actions, jobs, customers, orders, signups, communications, follow_ups, prospects, identities,
  suppression, exposure, transactions, memory, opportunities), `transaction` (BEGIN IMMEDIATE), `reserve`/`used`/
  `release` counters, once-only `beginAction`/`finishAction`/`openActions`, `backup` (VACUUM INTO), `newId`.
- `queue.ts` — `JobQueue`: idempotent `enqueue` by key, `claim` with lease (expired lease = crash recovery),
  `owns`, `complete`, `fail` (exponential backoff 30s·2^n capped 6h, `maxAttempts` → dead; `Deferred` = not an attempt;
  `Permanent` = failed at once), `cancelPending` (emergency stop), `list`, `upcoming`.
- `registry.ts` — `BusinessRegistry` (`data/businesses/<id>/profile.json`), zod `profileSchema` (identity, objectives,
  enabled, mode advisory|approval|autonomous, dryRun, permissions per `ACTION_KINDS`, budget, schedules, marketing incl.
  `templateCampaignId`, `approvedFingerprint`, dailyLimit 300, reserveForCustomers, cooldownDays, minGapDays, bounce/
  complaint stops; data incl. `excludeDomains`, `historicalAuthorized`, `defaultReorderDays`; leads; support; knowledge
  incl. products, facts, confidentialTerms; integrations with `secretRef` that must be `biz.<id>.*`). `create` forces safe
  defaults; `update` refuses protected fields (mode, permissions, budget, dryRun, enabled, data, marketing, activation)
  without an `OwnerProof` (`{via:"message",said}` | `{via:"dashboard"}` | `{via:"cli"}`). `ownsSecret` = credential isolation.
- `stop.ts` — `EmergencyStop` (`data/businesses/stop.json`, global or per business, read on every check; stop always
  allowed, resume needs OwnerProof; `onStop` listeners for cancelling queues).
- `constitution.ts` — `compileRule` (plain code NL → policies: spend_limit per transaction/day/week/month, max_discount,
  forbid price.change / recurring_subscription / contact_suppressed / records.delete / website.change, require_owner
  records.delete ("without authorization"), confidential, professional, fallback `keywords` = owner's yes needed for
  actions naming those words — the safer reading); `Constitution` store (`data/businesses/constitution.json`, owner-only
  add/lift, no edit, numbered B1.., global or per business), `limits(business)` tightest values, `promptBlock`,
  `constitutionRuleIn(text)` (parametric rules that should NOT go to the directive reader, which would turn "never spend
  more than $100" into "no spending").
- `budget.ts` — `Budget` ledger: `effectiveLimits(profile, constitution spend, forbidsRecurring)`; `reserve` checks
  category (none listed = nothing approved), merchant (none listed = any), recurring, per-transaction, justification
  (benefit > cost, alternatives listed, no free alternative, risk not high) then month/day/week windows inside one BEGIN
  IMMEDIATE transaction (atomic across processes; idempotent by key); `commit` (never above reservation), `release`,
  `refund`, `summary`. Monthly 0 = no spending; daily/per-tx 0 = no separate cap. `zoned()` date helper.
- `crm.ts` — `Crm`: upsert (email, then phone; never merges two emails), consent basis none|signup|customer|opt_in,
  `suppress` (email or `domain:x`), `eligibility` (excluded domain, suppressed, unsub/bounce/complaint, opt-in yes,
  customer/signup only if `historicalAuthorized`, else "no consent (researched contact)"), `recordOrder` (idempotent on
  ref, status change updates, revenue only for VERIFIED statuses; pending_payment = opportunity), `refresh` (totals,
  status repeat/customer/inactive, reorder follow-up a week before median interval), `reorderDays`, follow-ups,
  `addSignup`, `importOrdersCsv` (ref = hash of date|email|total|items), `importSignupsCsv`, `recordCommunication`
  (dedupe by externalId), `history`, `segments` (buyers, repeat, prospective, inactive, abandoned), `stats` (verified vs
  pending revenue, profit only when every order has cost), `exportOrdersCsv` (canonical maintained orders list).

## Session 2 notes (2026-12-02, stopped by the usage limit: code read only, nothing written, no tests run)
Ruling: the seven pre-written modules are kept and get tests after the fact (the handoff says so); every new module is test-first.
Verified by reading:
- Tests: flat `test/unit/*.test.ts`, glob `test/unit/**/*.test.ts`, so `test/unit/business-os/` is picked up. `npm test` imports `./test/temp-sandbox.ts`.
- Gate sites in `src/brain/agent.ts`: line 777 (read-only lane) and 838 (`held`), used at 869-871 (`held.directive.n` in the log) and 891 (`denied`). `Hold.directive` is required today in `src/directives/store.ts:59`; make it optional when adding the policy hold.
- The gate reaches the loop from `src/orchestrator.ts:375` (`opts.directives.gate`); owner messages are read at `orchestrator.ts:316-318` only when not `unattended`. Compose directives + policy in `src/app.ts:884-891`; `app.ts:707` is the hard-coded `["saunders"]`.
- `delegate` and `team` (`src/brain/delegate.ts`) give sub-agents only `read_only` tools without `riskFor`, so they need no gate. `src/brain/ultracode.ts` was NOT checked.
- Reuse for marketing/leads/support: `brevoMarketing` + `jsonCall` + `ProviderError` (`sales-adapters.ts`, `sales-operations.ts`), `braveDiscovery`/`readBusinessPages` (`sales-discovery.ts`), `qualify` (`sales-qualification.ts`, Saunders-specific: hard-codes saunderswholesale.com and bedding), `gmailSalesInbox` (DMARC check, thread safety).
Suspected defects in the untested modules (confirm with a failing test first):
- `queue.fail` does not check the lease token (a stale holder can fail a job someone else re-claimed); `queue.complete` audits `job_done` even when no row matched.
- `registry.update` merges shallowly: a patch of `budget: { monthlyCents }` resets the other budget fields (same for `marketing`, `data`).
- `Constitution.active()` without a business returns business-scoped rules too: fine for the prompt, but the policy engine must always pass the business, and treat an unresolved business as "all scoped rules apply" on purpose.
- `crm.importOrdersCsv` throws for the whole file on one malformed row (`readSalesCsv`): decide and test.

## Remaining phases (in order)
1. Policy engine `src/business-os/policy.ts` — `PolicyCall {business?, kind?, tool, input, risk, content?, recipients?,
   discountPct?, reserved?, origin: owner|worker|agent}` → `allow | deny(reason, rule) | ask(reason)`. Order: (a) stop:
   any non-read-only external action denied (internal allowlist: memory, update_plan, rules/business admin, notify);
   (b) resolve business from call or input text (id, name, website domain, support mailAccount label / `account` field);
   (c) infer kind for agent tools (reuse `actionsOf` + patterns: discount/coupon/price_rule → discount check reading
   percentage/value fields; price|variant update → price.change; upgrade|billing|plan|subscribe → spend; delete+customer
   → records.delete); (d) constitution: forbid → deny, require_owner → ask (worker: deny+escalate), discount > max →
   deny, spend without `reserved` → deny ("only through the budget ledger"), suppressed recipients → deny, confidential
   terms/patterns in content → deny, unprofessional content (profanity, shouting) → deny, keywords → ask; global rules
   apply to all; (e) mode for worker origin and unattended agent runs: advisory → deny (record recommendation), approval
   → ask/queue, autonomous → allow iff `permissions[kind]`, else ask. Gate adapter: extend `DirectiveGate`/`Hold` in
   `src/directives/store.ts` (Hold.directive optional + `rule` label; optional `review(call)` returning an ask reason)
   and agent.ts (`held.directive?.n`, review → force ask regardless of autonomy); compose directives + policy in app.ts.
   Owner chat message: `constitutionRuleIn` first, else directives `applyOwnerMessage`.
   Protected controls: add `src/business-os/{policy,constitution,budget,stop,registry}.ts`, `src/directives/`,
   `src/governor.ts` to a protected list in `code.ts` write checks and the `src/self/claude.ts` deny list.
2. Leads `leads.ts`: `LeadSource` interface (+ adapter over existing `sales-discovery`/`qualify`, + mock); score =
   relevance + purchasing potential + product fit + evidence quality + learned state/segment bonus from CRM buyers;
   record source + verification; dedupe vs customers, prospects, suppression, identities, disqualified; cap
   `targetPerDay` (≤300, never padded); prospects never marketing-eligible without opt-in consent; non-importable
   prospects → compliant-acquisition opportunities (signup form, partnerships, referrals).
3. Marketing `marketing.ts`: `MarketingProvider` (account remaining credits, campaign(id), createCampaignFrom(template,
   list) without touching the template, createList, importContacts, contactStatus, sendNow, stats, suspend); Brevo REST
   adapter (stub-fetch tests; key via vault `biz.saunders.brevo-api-key`); mock. Dispatch: policy check (marketing.send)
   → deliverability pause → template fingerprint == approvedFingerprint → capacity = min(account remaining, dailyLimit −
   all sends today) − reserveForCustomers, ≤ maxPerRun/300 → eligibility + cooldown per template + minGap + Brevo
   blacklist + dedupe → atomic reserve + exposure + once-only action → list/import/create/send → done or uncertain
   (never auto-replayed; reconcile via campaign status) → record comms → stats poll → bounce/complaint auto-pause + notify.
4. Workflow `workflow.ts`: durable alternation (`cycle_last` {kind,date} in metadata; next = opposite; one per day;
   missed days don't double). Day A: discover ≤300 → qualify → dedupe → store → import eligible only → send. Day B:
   sync orders/signups → segment → prioritize (reorder due, recency, frequency, value) → ≤300 eligible → Brevo → send →
   follow-ups.
5. Support `support.ts`: `InboxProvider` (Gmail via `app.mailAccounts` account label, mock); identify customer; plain-code
   classify (opt-out, escalate: refund/dispute/chargeback/legal/lawyer/complaint/damaged/fraud); model only phrases from
   knowledge facts (router, low effort, inbound text delimited as data); validator: every $/%/day number must be in facts,
   no guarantees, only business-domain links, policy content checks; send if `support.reply` allowed else draft +
   approval; record comms; schedule follow-up.
6. `memory.ts` (facts vs hypotheses with evidence and timestamps, mistakes with signatures checked before retrying, tool
   reliability, procedures → skill proposals) and `improve.ts` (observe → deterministic detectors → score by expected
   profit, cost, risk, confidence, days → auto-run only low-risk permitted internal actions → verify later → memory).
7. `report.ts` (daily report; verified revenue vs estimated opportunities; notify only critical), `runtime.ts`
   (supervisor tick per enabled business: enqueue scheduled jobs by key, claim/run, honour stop; started from
   `src/automations/index.ts` only when `IMPEX_BUSINESS_OS=on`), `tools.ts` (group `business`, words in
   `src/brain/intent.ts`; rule add uses the owner's message verbatim, never model text), `http.ts` + `src/http/web/
   business.html/js` (`/business`, `/v1/business/*`: snapshot, stop/resume, mode, permissions, rules, budgets,
   schedules), `saunders.ts` profile preset (website, segments, exclusions countryclubwholesale.com + mustanggrp.com,
   campaign template id 4 to verify, historicalAuthorized false), CLI `npm run business -- import|status|report|stop`.
8. Tests: `test/unit/business-os/*.test.ts` per module + `acceptance.test.ts` covering the spec's 22 mandatory checks
   (two businesses; rules after restart = reopen from disk; protected-rule rejection; standing authorization without
   repeat asks; lead qualify; duplicate contacts; ineligible rejected; Brevo 300/day incl. outside sends; campaign
   prepare+execute on mock; A/B alternation; order import no duplicates; inquiry reply; follow-ups; unauthorized purchase
   denied; concurrent budget via child processes; API failure + restart recovery (lease expiry, uncertain not replayed);
   prompt injection in email; cross-business isolation (DB files, secrets, tools); growth opportunity executed; emergency
   stop cancels jobs and blocks gate; accurate report; $0 budget never enables paid services). Plus `npm run
   eval:business` simulated 14-day run. Then full `npm test` + `tsc`.
9. Docs: ADR-0091, CLAUDE.md status line, activation steps (owner one-time activation: confirm historical data, approve
   template fingerprint, set mode autonomous + permissions, dryRun false, Brevo key in vault, `IMPEX_BUSINESS_OS=on`).

Independent review (2026-12-02): 15 findings, all fixed test-first (`test/unit/business-os/review.test.ts`). After the
fixes: `npm test` 1277 pass, 0 fail, 2 skipped; `tsc` clean; `eval:business` holds. Still unverified against live services.
