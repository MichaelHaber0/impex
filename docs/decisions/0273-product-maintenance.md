# ADR-0273: Continuous product maintenance

2026-12-13. Status proposed. Owner acceptance test 9 ("Proactive maintenance"), master directive item 20L.

## Decision
`src/maintenance/` watches products IMPEX delivered (a site, app or API in a local folder, or behind an http(s) health address)
and keeps them working. A product record (`store.ts`) names its checks (the site builder's file check `type: site`, an
allow-listed command `npm test` / `npm run <x>` / `node <file in the folder>` / `node --test`, or `type: http` with an expected
status and text), a regression command, a log file, the repair scopes the owner may grant (`edit_files`, `run_code`; never
`deploy`), the attempt cap (default 3) and whether IMPEX may put back the last working copy when it gives up. The state is one
JSON file per tenant, `data/maintenance/<tenantKey>/products.json`, written through `src/shared/json-store.ts`; snapshots live
beside it. A tenant's store opens only its own folder.

`runHealthCycle` (`cycle.ts`) is plain code, no model:
- DETECT: a failure counts after 2 failing cycles in a row (1..5); the second look comes 2 minutes after the first. A check that
  passes and fails in turn (4 flips in its last 8 results) is reported once as unstable and never repaired. A failure the
  recovery classifier (`src/recovery/classify.ts`) calls temporary (a 503, a refused connection, a timeout) is retried quietly
  in the cycle, then on the recovery store's back-off; it is reported once after `MAX_TRIES` and never repaired.
- INVESTIGATE: a bounded bundle: the failing checks (finding ids, errors, clipped output), the files added, removed or changed
  since the last green check (sha256 manifest, at most 2000 files and 20 MB), the last 20 lines of the log, the cause.
- PREPARE REPAIR: only with a live standing authorization (`src/authz/`) for every repair scope on the scheduled-task subject
  `maint-<id>`; each attempt consumes one use. The folder is copied first. One goal at a time is created through the goal path
  (title holds a marker, so a restart that finds the attempt but not its goal id adopts the goal instead of making a second).
  The objective states the folder boundary, the checks and the regression command that must pass, that IMPEX re-tests
  itself, earlier attempts' outcomes, and the evidence between `<<<MAINTENANCE EVIDENCE` and `MAINTENANCE EVIDENCE>>>` as
  data (control characters and marker look-alikes in product text are neutralized). It becomes the goal's user-turn brief,
  never the system prompt.
- TEST: when the goal ends, IMPEX runs every check and the regression command itself. "Done" from the goal is never proof. A
  check that was green before the outage and is red now means the repair made it worse: the pre-attempt copy is put back and
  the attempt says so. Otherwise the failure reason is recorded and the next attempt starts, up to the cap; then it is
  blocked until the owner says retry.
- COMMUNICATE: through the injected notifier (the courier: dedupe by key, quiet hours, preferences). One outage is one
  `missionId` thread: "Problem found" once, then "Fixed" (what broke, what was found, the file diff from the hashes, the
  checks and regression IMPEX ran, the deploy line) or "Could not fix" (the exact blocker, the evidence, what each attempt
  did), or "Back to normal" when it passes again by other hands. Messages hold code-made words, finding ids and file names,
  never log or output text.
- RECORD: a lesson through `Recovery.learn` (recovered or gave_up).
- DEPLOY: not done by this module. The message says "ready and tested; deploying it needs your word" unless a `deploy`
  authorization for `maint-<id>` is in force, and then only an injected `deploy(product)` is called; IMPEX has none yet.

Scheduling (`job.ts`) is one timer for all tenants, set for the next due product (15 min after green), woken early when a
product is added or a repair goal leaves `active` (`goalChanged` from `goals.watchAll`). It is not a scheduler job: those run a
model task and cost tokens. Tools (`tools.ts`): `maintenance_watch` (consequential: it creates future work; refused in an
unattended run; wrapped with `restrained` in `src/app.ts`) and `maintenance_status` (read only, untrusted output), group
`maintenance`.

## Limits
- The repair goal runs with origin `mission = <goal id>`; a grant on `maint-<id>` covers it only once `src/app.ts` maps a
  repair goal to its product subject in the standing gate (E-870). Until then its edits ask as any goal's do.
- The folder boundary of a repair is an instruction plus an after-the-fact diff of the product folder; nothing stops a
  repair goal from writing elsewhere (E-871).
- npm itself is never started: `npm test` / `npm run <x>` run the script's one node command (E-890), on Windows too (E-873).
- Tested with a scripted stand-in repair agent (`test/unit/maintenance-acceptance.test.ts`), not a model, not a production
  app, no deploy (E-874: one live run with a free model on a real delivered site is still to do).

## Amendment 2026-12-23: the pages in a real browser (E-872)
- A `site` check may ask for `browser: true` and up to six of the flows that passed `site_check`. After the file check passes,
  `src/maintenance/site-browser.ts` runs the site builder's own check (`checkSite`): the folder is served on this computer and
  opened in a headless Chrome that can reach nothing else. A blocker or major finding there fails the check like a broken link
  does: seen twice, investigated, repaired under the standing permission, and tested in the browser again.
- The same files show the same pages, so they are opened when a file changed, after a first failure, or once a day; the result says
  when they were really opened. A 15-minute check of an unchanged site stays a file check.
- Not counted as broken: what nobody tested (a form without a flow, pages over the limit) and speed, which on a busy computer says
  more about the computer.
- No Chrome, more than 5 minutes, or a browser that broke is never a failure of the site: the file check stands, and the reason is
  in the result, in `maintenance_status` and in the "Fixed" message.
- Off by default: a product already watched keeps the check it has.

Addendum 2026-12-23 (E-1695, ADR-0377): the repair goal starts as work after outside text, because it quotes the product's pages and logs.
What it may do without a question is edit the product's folder; a command or a send that a page or log asks for is asked about or left out.
