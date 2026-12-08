# ADR-0102: Free-model resilience: no provider is written off for good, shared allowances rest together, outages are not asked model by model

Status: accepted (2026-12-02). Built and tested offline (`test/unit/router-resilience.test.ts`); not deployed.

Goal: IMPEX runs on free models only and keeps answering when one of them (or one provider) is out of quota, down,
refused or flaky, without spending a cent and without asking Michael. The router (`src/models/router.ts`), the usage
ledger (`src/models/limits.ts`) and the scout (`src/models/scout.ts`) already did most of this (per-model rests,
learned limits, usage-based switching, B-17/B-18). A read of the code found these remaining holes:

| # | Hole | Effect |
|---|------|--------|
| 1 | A 401, or a 403/405 that was not a 404, set `provider.disabled` for the whole process, with no way back. | One hiccup from a gateway (a 403) or a key since fixed left a provider off for days on the server, until a restart. |
| 2 | Pasting a new key (`registry.add`) did not clear the router's state for that provider. | The new key was refused until a restart. |
| 3 | A 429 naming an allowance shared by all of a provider's free models (OpenRouter `free-models-per-day`) rested only the model that was refused. | Every sibling was asked and refused in turn, each a wasted call, on a 50-a-day allowance. |
| 4 | Two models of one provider failing with 5xx / overload / no connection did not stop the provider's other models being asked. | A provider outage cost one failed call per model, per request, until each model's own rest had run. Connection failures rested the provider a flat 15 s however long it lasted. |
| 5 | A model's "unreliable" mark came from its last 10 outcomes with no age. A model put last because of it was rarely asked, so the mark rarely cleared. Rate limits and empty accounts counted as failures. | Good models stayed at the back after a rough patch or after hitting their quota. |
| 6 | One record per model for every kind of work. | A model that chats well but slips on tool calls was demoted for chat too (or not at all). |
| 7 | A model benched for hanging or failing was forgotten at restart. | After each self-restart or deploy the same dead model was asked again first. |

## Decisions

1. **A refusal is a rest, not a verdict.** A provider refused for its key (AUTH) rests an hour, doubling each time in a
   row up to a day; refused for its request (CONFIG other than 404) rests ten minutes, doubling up to six hours. After
   the rest it is asked once; any answer clears it. A model the provider does not serve (404) still goes out for a week
   (unchanged). The rest is in memory only, so a restart (when Michael has probably fixed the key) asks again at once.
2. **A new key lifts what was held against the old one.** The router notices that the registry holds a different adapter
   for a provider and forgets its disable state, cooldowns, out-of-credit and shared-allowance holds.
   The Models page and `add_model_key` also used to refuse a key for a provider that was "already active" even when
   that provider was off because its key was refused; a provider the router reports as disabled now takes a new key.
3. **Shared allowances rest the provider's free models together.** `sharedAllowance(message)` (`limits.ts`) recognises
   OpenRouter's `free-models-per-day|min`, "for/across all (free) models", "per account/organization" and Gemini quota
   ids that name the project but not the model. The refused model's rest is applied to the provider; when the provider
   gave the time (Retry-After, a used-up daily allowance) it is also kept in the ledger across restarts. Any answer
   clears it. A refusal that names one model's own allowance changes nothing for its siblings.
4. **A provider that is down rests as a whole.** Two different models of one provider failing server-side (overloaded,
   5xx, no connection) within two minutes rest the provider a minute, doubling each time in a row up to ten minutes; any
   answer resets it. Within a request, after one such failure the provider's other models go behind the other providers
   (as already done for timeouts and 413s), and a same-model retry is skipped while the provider rests. Connection
   failures rest the provider 15 s, 30 s, 60 s ... up to five minutes.
5. **Health fades and ignores quota.** A model counts as failing with at least 4 outcomes in the last 30 minutes and
   under half answered. Older outcomes do not count, so a model put last gets its place back after half an hour without
   tries. Rate limits (429), empty accounts and refused requests (400) are not health signals (the ledger and the
   cooldowns already handle them). The Models page and `model_status` mark such a model "failing lately".
6. **Health is kept per kind of work.** Outcomes carry the request's kind (`code`, `deepcode`, `tools`, `chat`); a model
   that fails 4 tool-call requests of the last 30 minutes goes last for tool requests only. No new setting and no model
   list: the record is learned from live use, as the limits are.
7. **A bench survives a restart.** A model benched for hanging, a refused config or a bad output (the existing
   `BENCH` steps) is also written to the ledger (`<model>#bench`) and honoured after a restart; an answer clears it.

## Addendum 2026-12-04: what a stress test found (ISSUES E-60 to E-65)
A seeded offline run of every failure kind at once (`test/unit/router-stress.test.ts`) showed six more gaps, fixed the
same day:
- An answer nobody foresaw (an HTTP status outside the table, a reply that breaks off in its body, one adapter's bug) is
  `UNKNOWN` and goes to the next model; that model sits out a minute. Before, it ended the task. 410 retires a model
  like 404. Only a refused request (400) from a paid model, or one two free models refuse alike, still stops.
- A wait of 0 (`Retry-After: 0`) is no word from the provider; the ledger's own backoff applies.
- A failure said with HTTP 200 keeps the code in its body (OpenRouter-style gateways); a 200 with no choice in it is a
  server failure, not an empty reply.
- A busy server's `Retry-After` on 503/529 is kept as a hard rest, at most 15 minutes.
- A connection that never reached the provider is taken back out of the ledger's count (`ledger.unsent`).
- Timeouts on three providers within ten minutes with no answer in between are a stalled connection: nobody is benched.

## Not changed, on purpose

- $0: `freeOnly` / budget $0 still removes every priced model before anything is asked, and no new path adds a paid one.
- Providers' limits stay learned from their replies, never hard-coded.
- The scout still decides which models are in the rotation once a day; this ADR only changes how the router treats a
  model that is in it. Feeding live failures back to the scout was considered and left out: the router's bench and
  health already move a failing model aside within minutes, and the scout's daily live test is the authority on
  whether it stays in the rotation.

## Checks

`test/unit/router-resilience.test.ts` (12 tests): timed rest of AUTH and 403, a new key lifting a disable, shared
allowance (including across a restart) against a single-model allowance, a provider outage (sibling deferral, trip,
recovery), escalating connection failures, health fade and per-kind health, rate limits not counting, a bench kept
across a restart. All existing router, ledger, scout and routing tests are unchanged and pass.

Not verified against live providers (no keys in a cloud session): the wording of a real OpenRouter or Gemini
shared-quota refusal. `sharedAllowance` matches the wording in the repository's own tests and the provider docs; if a
provider words it differently the old per-model behaviour applies, which is the safe side.
