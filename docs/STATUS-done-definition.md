# What "IMPEX is done" means, and what is still open

Written 2026-12-02 against `main` c884d95 plus the open work. Michael's hold: the multi-tenant platform (ADR-0096) is
not deployed to the server until IMPEX is done. This file defines "done" so that hold has an end, and lists every
gap with its evidence. "Verified" means a test or a live check that someone ran; everything else is an assumption.

## Definition of done
IMPEX is done for this release when all of these hold:
1. **One main.** The open work is merged: PR 5 (execution engine, ADR-0095), PR 6 (PC-off delivery, ADR-0098, already
   running on the server), the computer-use-or-cloud branch (ADR-0097) and this branch (ADR-0099 and the
   excluded-domain fix). The server then runs main, not a hand-patched copy ahead of it.
2. **Green on that main.** `npm test`, `npm run typecheck`, `npm run eval:reliability` and `npm run eval:business` pass.
3. **No known hole in a hard limit.** $0 spend, excluded domains and banned names, credentials, owner-only rules.
4. **Every "not live-verified" item is either checked live or written down as blocked on Michael** (below).
5. **Deployed with a backup and a rollback**, then the multi-tenant deploy he is holding.

Items 1 and 5 need Michael's own message (merge, deploy). Everything else is engineering.

## Ranked against the goal
Michael's goal (2026-12-02): a totally free AI that runs your business, does your assignments and anything digital,
and does not bug you for information or permission. The open items, most important first:
1. **No unnecessary questions.** Full access must never show an approval card: fixed on this branch (ADR-0099),
   live once merged and deployed. Remaining asks are deliberate: money APIs, a business in approval mode.
2. **Free only.** Paid paths are held at $0 in code (ADR-0094); the PC budget is 0. Public AI for other people needs
   a provider whose free terms allow end users (Michael's review) and the model broker.
3. **Runs a business.** Saunders is safe (exclusions now hold everywhere) but still in dry run; going live needs the
   four owner steps below, then a live Brevo test.
4. **Does anything digital.** Gaps in breadth: no browser on the server (PC-off work cannot use websites), goals made
   on the PC do not run with the PC off, website sign-ins (`SiteBrowser`), sandboxed Python/npm (Docker), PRs from
   IMPEX (GitHub token). The execution engine (PR 5) and computer-or-cloud (ADR-0097) add breadth once merged.
5. **Reliability housekeeping.** F-6, F-7, stale folders.

## Fixed on this branch (verified by tests)
| Gap | Evidence |
|---|---|
| The older Saunders outreach (and any agent tool) could email a domain the Saunders profile excludes (`countryclubwholesale.com`, `mustanggrp.com`) whenever no constitution rule also named it. Profile exclusions were only enforced by the CRM and the lead finder. | Two failing tests first in `test/unit/business-os/never-rules.test.ts` (policy said `allow`; engine said `sent first`), now pass. Fix in `src/business-os/policy.ts`: the business's own `data.excludeDomains` deny every outbound path. |
| At Full access an approval card still appeared after IMPEX read outside text (the `pip install boto3` card). The fix was written in an earlier thread but left uncommitted in the `impex-core-noask` folder. | Recovered as ADR-0099 (`docs/decisions/0099-full-access-never-asks.md`, `src/governor-refusals.ts`); `test/unit/full-never-asks.test.ts` and the four governor suites pass (48/48). `auto` and `ask` unchanged. |
| A page could make IMPEX type its text into a form at Full access (the original fix let typing through; a page's scripts see typed text even unsent). | `workspace-web-agent.test.ts` Test I failed, now passes: typing text not in Michael's words is refused after outside text. |
| That same test hung every full test run for hours (its cleanup was skipped on failure, leaving a server open). | Cleanup in `finally`; the file now ends in seconds. |
| F-7: a vault sync conflict set a copy aside and nobody was told, so a secret could be lost. | Two new tests in `vault-sync.test.ts`; merged back automatically, no question. |

Banned names and banned addresses in the constitution were already enforced for the older outreach (commit bf9cdf0,
test "the older Saunders outreach skips an excluded store and a banned name"). Confirmed, not changed.

## Open work waiting for Michael's merge
- **PR 5** execution engine (ADR-0095): built, reviewed, draft.
- **PR 6** PC-off delivery (ADR-0098): deployed to the server, not merged. A deploy from main today would undo it.
- **ADR-0097** computer use or cloud (`claude/project-thread-fcpkm3`): committed, never pushed.
- **This branch** (`claude/project-thread-m0o8mh`).

## Blocked on Michael (cannot be finished by code)
- **Saunders going live:** approve the campaign template, confirm which historical contacts consented, switch off
  `IMPEX_SALES` (the older outreach) on the server, allow `api.brevo.com` in the server egress allowlist. Until then
  live Brevo sending is untested and the Business OS stays in dry run.
- **Older outreach sends nothing since 2026-11-27** (`queryMx` ECONNREFUSED, likely the egress isolation). Moot if
  `IMPEX_SALES` is switched off as above. Deliberately not fixed while Saunders is held back (2026-12-02): a working
  lookup would restart the older Saunders outreach (ADR-0100).
- **Public AI:** off until Michael reviews a provider's terms for end users (`IMPEX_PUBLIC_PROVIDERS` and the
  broker's own copy). The model broker exists (ADR-0100); the enabling steps are listed there.
- **Server browser:** the server has no Chrome and 956 MB RAM; the browser connector needs AF_UNIX, which is not added
  on purpose. Real fix: Oracle's free Ampere A1 machine, which only Michael can create.
- **Paid or credentialed paths:** Claude and vision (no credit), Twilio, ElevenLabs, a GitHub write token for PRs from
  IMPEX, Docker for sandboxed Python and npm.

## Missing (engineering, not blocked)
- Done 2026-12-02 (ADR-0100, not yet deployed): the **model broker** for the public service (public AI still off),
  **goals on the cloud server** (`start_goal` `where: cloud`, runs with the PC off) and **F-6** (the Telegram
  standby no longer polls at start-up; the fake models newest-poll-wins). F-7 was fixed earlier the same day.
- **Website sign-in adapter** for universal connect (`SiteBrowser`).
- **Operator dashboard page** for the platform.

## Not live-verified (assumptions until checked)
Business OS against real Brevo, Gmail and web research; Claude and vision; studio voice; Twilio; ElevenLabs; a
completed OAuth sign-in; a real public sign-up; a rollback after a failed self-restart; the multi-tenant platform on
the server (PC load test only).

## Verified facts checked for this list
- The PC `.env` budget is `IMPEX_DAILY_BUDGET_USD=0` (an older note said 5.00; it was changed since).

## Housekeeping
- Five leftover Desktop copies of old branches (`impex-core-google-client`, `-multi-gmail`, `-same-mailbox`,
  `-vault-sync`, and the empty `-tests`): each matches a commit kept under `refs/backup/merged-20261202/*`; the only
  extra files are browser screenshots. Safe to send to the Recycle Bin; not done here because the session's safety
  check refused folder deletion without Michael's own yes.
- Seven worktrees whose branches are merged (`impex-core-business-os`, `-directives`, `-engine`, `-model-scout`,
  `-multitenant`, `-universal-connect`, `.claude/worktrees/universal-workspace`) can be removed. `-directives` still has
  a `node_modules` junction to the main folder: delete the junction first (see the folder lesson in project memory).
- `impex-core-noask` held the uncommitted full-access fix, now on this branch; removable once this branch merges.
