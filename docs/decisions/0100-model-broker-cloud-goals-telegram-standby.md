# ADR-0100: Model broker for public AI, goals on the cloud server, a quiet Telegram standby

Status: accepted (2026-12-02). Built and tested; not deployed. Public AI stays off.

Three gaps from `docs/STATUS-done-definition.md` ("Missing, engineering, not blocked"), judged against the goal: free,
does anything digital, does not bug Michael.

## 1. Model broker for the network-less public service

**Problem.** The public service (`src/public/`, ADR-0096) runs with no network, so its $0 gate (`model-gate.ts`) had
nothing to call: `providers` was `undefined` and public AI could never answer, even after a terms review.

**Decision.** The existing free provider broker (`src/billing/broker.ts`, unix socket `/run/impex-free-broker.sock`,
relay on `127.0.0.1:7711` inside the public namespace) gets one more route, `POST /v1/model/complete`
(`src/billing/model-broker.ts`). The gate stays in the public service; the broker holds the keys and checks every
call again on its own:

- the model must be listed at exactly $0 in the broker's **own** root-owned copy of the reviewed provider file
  (`/etc/impex-broker/model-providers.json`, same format as `IMPEX_PUBLIC_PROVIDERS`, re-read on every call; a missing,
  unreadable or unreviewed file refuses everything);
- the provider's terms must say `endUsers: "allowed"` there (the same `ModelGate.refusal` rule);
- the provider account's daily pool (90% of its stated allowance, in the broker's SQLite, reset at 00:00 UTC) must
  have room for the request's reserved tokens; the reservation is corrected to what the provider reported, and a failed
  call keeps it;
- a provider that answers with a billing complaint (402, out of credit) is stopped until the next UTC day; the owner's
  `/v1/stop/all` stops every model provider too, until the owner lifts it (a durable stop since the 2026-12-02 security audit, `docs/audit/2026-12-02-security-audit-new-surfaces.md`);
- at most 4 calls in flight per provider; output at most 2,048 tokens; the request shape is strict (no images, no
  provider-native content, no URL, key or price from the caller).

Keys: `IMPEX_BROKER_<KEY NAME>` in `/etc/impex-broker/broker.env` (for example `IMPEX_BROKER_GROQ_API_KEY`). Base URLs
are fixed in code (`modelTransports`); keyless endpoints and Ollama are never used. The route exists only with
`IMPEX_BROKER_MODELS=1` and at least one key. The public service uses it only with `IMPEX_PUBLIC_MODEL_BROKER=1`
(`brokerModels()` in `src/billing/model-broker-client.ts`). The broker answers 400 for the caller's mistakes (the
gate's circuit breaker is spared), 429 for limits and 502/503 for provider trouble. The relay's idle limit went from
20 s to 35 s so a slow free model (25 s broker limit) is not cut off.

**Not done, on purpose.** Nothing is enabled. Turning public AI on still needs, in order: Michael's review of one
provider's terms for end users (recorded in both provider files), the broker's network path to that provider only
(today the broker unit is staged with `PrivateNetwork=yes`; it needs the allowlist proxy or `IPAddressAllow` for that
host), the keys in `broker.env`, and the two `=1` switches. Then a live check: one public turn, `GET /v1/usage` shows
the pool.

## 2. Background goals that run with the PC off

**Problem.** Goals made on the PC lived in the PC's `data/goals.json` and ran only while the PC was on. Handing one
over with `cloud_do` did not work either: a handed-over job is unattended on the server, and restraint (ADR-0086)
refuses goals nobody there asked for.

**Decision.** With a cloud link (`IMPEX_SYNC_HOST`/`IMPEX_SYNC_KEY`), `start_goal` on the PC takes `where: here | cloud`
(offered only when the link exists). `cloud` sends the goal over the same SSH link as `cloud_do`
(`node src/cli/cloud.ts goal`) to the server's own API (`POST /v1/manage {kind: "goal", action: "add"}`), which adds
it with the same rules as `start_goal` (`addGoal`: no twin of an open goal, at most five running, sessions capped by the
server's own limit). The server's goal worker then runs it with the PC off. Restraint is checked on the PC, where
Michael's words are. Michael's "Where work runs" setting decides: `cloud` sends every goal there, `computer` refuses
the server. `list_goals` on the PC shows both machines' goals. "while my PC is off" counts as asking for a goal.

## 3. Telegram standby (F-6)

**Problem.** Real Telegram lets the **newest** `getUpdates` win and ends the older one with Conflict; the test fake
modelled the opposite. Under the real rule the standby copy (the PC) cut the primary (the server) off every time it
started, could receive a waiting message, and the primary could receive the same unconfirmed message again: both
answered it.

**Decision.** The standby starts by watching Telegram's unread count (`pendingUpdates`) instead of polling, and takes
over only when messages sit unread (as it already did after stepping back); it no longer tells Michael "another copy
answers" at start-up, since none was seen. After a takeover, the standby confirms each batch at Telegram before
answering it; when that confirming poll meets the primary (Conflict) it leaves the batch to the primary. The fake now
models newest-poll-wins; three tests cover the start-up overlap, a primary that comes back, and the left batch. The
start-up test fails without the fix. Still not checked against the live API: `getWebhookInfo.pending_update_count`
under long polling.

## Not changed: the older Saunders outreach's MX lookup

It fails inside the fenced server (`queryMx` ECONNREFUSED: no DNS in the namespace), so the older outreach sends
nothing. Fixing it is cheap (DNS over HTTPS through the proxy) but would restart Saunders outreach, which Michael is
holding back (2026-12-02). The right step at go-live is to switch the older outreach off (`IMPEX_SALES`) and send
through the Business OS.

## Verification

`test/unit/model-broker.test.ts` (11), `test/unit/goals-cloud.test.ts` (6), two cases in `http-api.test.ts` (one runs
`src/cli/cloud.ts goal` against a live test server), one in `initiative.test.ts`, `stage4b-telegram.test.ts` (3).
