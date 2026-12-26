# ADR-0091: Business OS, IMPEX operating businesses inside the owner's permanent rules

Date: 2026-12-02. Status: built on `feat/business-os`, tested on mocks only, not deployed, not switched on.
Operator guide: `docs/business-os.md`.

## Context
The owner asked for IMPEX to run and grow businesses by itself (Saunders Wholesale first) without ever breaking his
rules, spending unauthorized money, mailing people who may not be mailed, or sending anything twice. The repository
already had a Saunders-only outreach engine (ADR-0064), a Saunders worker (`docs/sales-operations.md`) and owner
directives (ADR-0090). Neither of the first two is reusable for a second business.

## Decision
A business is a profile plus its own data. Everything generic lives in `src/business-os/`; Saunders is only
`saunders.ts`.

| Part | File | What it guarantees |
|---|---|---|
| Storage | `db.ts` | One SQLite file per business; once-only actions (pending, done, uncertain); atomic counters; audit |
| Queue | `queue.ts` | Idempotent jobs with leases; a crash loses nothing; work a stop cancelled is due again after resume |
| Registry | `registry.ts` | Protected settings change only with an owner proof; a business can name only its own secrets |
| Stop | `stop.ts` | Global or per business; stopping is always allowed, resuming is the owner's |
| Constitution | `constitution.ts` | His rules in his words, compiled by plain code; add and lift only; they only tighten |
| Policy | `policy.ts` | One answer (allow, deny, ask) for workers and for every agent tool call, composed after ADR-0090 |
| Budget | `budget.ts` | Nothing is spent without a reservation that passes every limit; $0 by default |
| CRM | `crm.ts` | Idempotent order and signup import; consent basis; suppression; only paid orders are revenue |
| Leads | `leads.ts` | Scored, sourced, de-duplicated; never padded to the target; a prospect is not a marketing contact |
| Marketing | `marketing.ts` | The approved template only (fingerprint); capacity from the provider and the 300 limit; consent; once-only send; bounce and complaint pause; Brevo and mock |
| Cycle | `workflow.ts` | Prospect days and customer days alternate; one a day; missed days do not double |
| Support | `support.ts` | Plain code triages; a model only words answers from the facts; code checks them; failures go to the owner |
| Learning | `memory.ts`, `improve.ts` | Facts apart from hypotheses; opportunities found, permitted ones done and later measured |
| Running | `runtime.ts`, `report.ts` | Per-business schedules; a daily report counted from the database |
| Doors | `api.ts`, `tools.ts`, `/business`, `src/cli/business.ts` | The owner controls; IMPEX may look, set up (off), stop and ask the ledger |

## Rules that follow
- Off means off: `IMPEX_BUSINESS_OS` unset, and every business starts disabled, advisory, dry run, no permissions, $0.
- A dry-run business never uses a live provider.
- A rule that needs the owner's yes asks at every autonomy level; unattended engines (including the older Saunders
  ones) treat it as a hold (`heldInBackground`).
- The Business OS folder, API, page and command line are refused to IMPEX's own tool calls.
- Third-party text (customer email, web pages) is data. It reaches a model only to word a reply, and the reply is
  checked by code.
- No new runtime dependency (`node:sqlite`, `zod`).
- Beside computer control at autonomy `auto` or `full` the Business OS runs only on a fenced server (below). Anywhere
  else (the Windows PC) nothing is queued or sent, no business can be switched on, and the owner is told.
- "Never email @domain" and "never mention <name>" are exact rules, refused by code for every task and by the older
  Saunders outreach. A clause with a condition ("unless", "without asking") is not turned into a flat ban.

## The server fence, 2026-12-02
The owner decided: computer control stays, autonomy `auto`, no approval prompts. So the limits moved below the tools.
With server control on Linux (since 2026-12-24 with or without `IMPEX_BUSINESS_OS=on`, ADR-0408):
- Every process IMPEX starts (shell, scripts, git, connectors, its Chrome) goes through `src/shell/fence.py`
  (Landlock). It cannot read or write `data/` (except the logs and self-written tools, read only), `.env`, the backups
  and keys in the home folder, or IMPEX's code; cannot connect to IMPEX's API or the local model; and cannot create a
  symbolic link in the workspace. It writes in `workspace/` and `/tmp`. The fence is proven at start; if it cannot be,
  the Business OS refuses as before.
- Tools that work inside IMPEX's process refuse the same paths, links resolved, for every caller.
- An excluded address is also refused when typed into a page, sent to the PC (`pc_do`), named as an invitee, or
  hidden behind a connector's list send. `pc_do` is refused in unattended runs.
- Tested on the server's kernel inside the same systemd sandbox (`test/unit/business-os/fence.test.ts`).

## Independent review, 2026-12-02
A second agent reviewed the branch and found 3 critical, 7 important and 5 minor defects. All were fixed, each with a
test in `test/unit/business-os/review.test.ts` that failed first: stops and rule lifts that did the wrong thing, rule
clauses that were dropped, a send that could be reconciled away while running, sending before Brevo had imported the
list, opt-outs and old mail that were missed, answers that could state unlisted numbers or actions, the older Saunders
lanes losing opt-outs and pauses under a hold, and permissions that were not checked.

## Limits, stated plainly
- An answer is checked by patterns, not understood: a false sentence without a number, term or claimed action can still
  pass. Approval mode shows every draft first.
- An unclear opt-out stops marketing to that address and reaches the owner. There is no button to undo a suppression.
- A send is given up on after 30 minutes without a campaign, or 15 minutes as an untouched draft.
- Not verified against live Brevo, a live mailbox or live web research. Every provider in tests is a mock or a stub.
- **The PC is not fenced.** It holds an SSH key to the server, and at autonomy `auto` its shell can use it. A task the
  owner starts from his phone may still be handed to the PC. There the limits are text checks only; a deliberately
  disguised command on the PC is not recognized. Removing the key from the PC's reach, or autonomy `ask` there, closes it.
- A fenced command can still stop IMPEX (same user; it restarts), and uses the same network allowlist.
- Hidden-recipient and address checks on connectors and pages read what the call shows; the fence and the server's
  egress allowlist are the hard limit.
- The older `IMPEX_SALES_OPERATIONS` lanes' rule check is not given the recipient.
- The server's egress allowlist has no `api.brevo.com` and no general web: live campaigns and web research cannot work
  there until the owner allows those hosts. The browser connector there fails since ADR-0083 (it needs a Unix socket).
- Free web search will rarely find 300 qualified, verified retailers in a day. The target is a ceiling.
- Researched prospects are not emailed. Cold outreach stays with ADR-0064 until the owner decides otherwise.
- Campaigns go to whole lists with one approved template; there is no per-segment copy.
- The older `IMPEX_SALES` and `IMPEX_SALES_OPERATIONS` engines keep their own records. Running them next to the
  Saunders business could mail the same person twice: switch them off before activating it.
- Every sender to the support mailbox is recorded as a contact (never mailable without consent); newsletters sent
  there can reach the owner as questions.

## Verification
`test/unit/business-os/` (including `acceptance.test.ts`, the owner's 22 checks, and `page.test.ts` in a real
browser) and `npm run eval:business` (14 simulated days with provider failures, restarts, an injection, an opt-out and
an emergency stop).
