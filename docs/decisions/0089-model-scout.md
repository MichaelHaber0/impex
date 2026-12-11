# ADR-0089 — The model scout: free models tested daily, kept or dropped on evidence

Date 2026-12-02. Status accepted (code); server switch-on waits for the owner's approval.

## Problem

IMPEX chose its free models by name: each provider's list was read every six hours and `pickModels` took the best
few by family and size (ADR-0027, ADR-0028). Nothing checked that a chosen model was free on this account, allowed
by the provider's terms, or able to call a tool. The rotation on 2026-12-02 held `deep-research-max-preview-04-2026`
(an agent product, not a chat model) and a dozen NVIDIA models, and NVIDIA's API Trial Terms (section 1.4) allow
free use for internal testing and evaluation only, not production. The owner asked for a daily job on the server
that finds new free models, tests them, adds the good ones and removes dead ones, and for a one-time sweep at the
largest scale.

## Decision

`src/models/scout.ts`, run by `app.runModelScout()`:

1. **Discover.** Every configured free provider's own model list, plus Groq's (keyless ones included). One new
   keyless provider: the Kilo Gateway (`kilo`, `api.kilo.ai/api/gateway`), whose free models answer without an account
   at 200 requests an hour per IP (Kilo's own docs). Ollama (local) and the custom provider are not scouted.
2. **Judge from the list** (`judge`): chat models only, context of at least 32K tokens when the list says, tool
   calls when the list says, never Claude. Free is checked where the list can prove it: OpenRouter and Kilo need
   `:free` (or their free router) and every listed price zero (Kilo also `isFree`); LLM7 only its keyless `turbo`
   tier. For keyed providers on a free plan (Groq, Gemini unpaid quota, Cerebras, Mistral Experiment) the list has no
   prices; the live test is the check (a paid-only model is refused with "limit: 0", 402 or a billing error and is
   marked `not-free`). Keyless endpoints cannot bill anything.
3. **Terms** (`TERMS`, read 2026-12-02, with the source URL for each). NVIDIA is `trial` (evaluation only), and so
   are NVIDIA-hosted free models resold by OpenRouter and Kilo (`nvidia/…`, or "Trial use only" in the description).
   `IMPEX_SCOUT_TRIAL=skip` (default) leaves them out; `keep` restores the old behaviour. A provider without reviewed
   terms is never used by the scout.
4. **Live test** (`testModel`): one request with an `add` tool ("add 17 and 25"), which must come back as a tool call
   with those numbers, then the tool's result, after which the reply must contain 42. A model already verified is
   rechecked weekly with the first call only. Each call goes to exactly that model through its adapter (no router
   fallback) and is counted in the usage ledger, so the router knows what the test spent and learns limits from the
   replies' headers.
5. **Budgets.** Free capacity is per account or per IP for most providers, not per model: OpenRouter's 50 requests
   a day cover all its free models together and are shared with real work. Each provider has a test budget per run
   (`BUDGETS`: OpenRouter 6 a day, 24 in the sweep) and a pause between calls. New models are tested strongest first;
   what does not fit waits for the next day.
6. **Joining and leaving.** A verified model joins the rotation. A model missing from its provider's list leaves at
   once and is forgotten after two scans. A provider whose every tested model was refused for billing (Cerebras, 402
   "payment required" on 2026-12-02) is held out of the rotation entirely; refused models are retested daily
   (results otherwise weekly), so the provider returns the day its free tier does. Without the scout the router's
   own hold covers the same case (bug B-18: the provider rests 1 hour, doubling to a day, across restarts). A verified model leaves after two failed tests in a row; a rate limit, a
   timeout or a server error never removes one. A list that cannot be read changes nothing.
7. **Rotation.** With `IMPEX_MODEL_SCOUT=on`, each provider's rotation is its verified models that it still lists (up
   to 40), none for a provider ruled out by terms, and the old choice by name while the scout has verified nothing
   for that provider yet. Michael's pinned model (`IMPEX_<P>_MODEL`) still wins. Off (the default), nothing changes;
   the file is ignored. The router's own ordering (speed, room, stronger free models first for hard work, ADR-0086)
   is unchanged.
8. **Daily run** (`dailyModelScout` in `src/cli/boot.ts`): five minutes after start, then hourly checks, running when
   23.5 hours have passed since `lastRunAt` in `data/model-scout.json` (a restart does not rerun it). Michael is told
   only when the rotation changed: one notification with the count per provider and what joined or left. Every run
   is logged as `model_scout` (counts only).
9. **Now:** `npm run models:scout [-- --sweep] [-- --trial keep] [-- --json]`.

## What it does not do

It does not rotate accounts or keys, create accounts, or work around a provider's limits; more models from one
account do not add capacity where the allowance is per account. It never sends a paid request (the CLI forces
`IMPEX_DAILY_BUDGET_USD=0`, and only free providers are asked). It does not judge quality beyond the test; the router
keeps learning speed and failures in real use.

## Server

The server's egress allowlist (ADR-0083) does not include `api.kilo.ai`: until it is added (the owner's approval),
Kilo's list fails there and changes nothing. Switching on: `IMPEX_MODEL_SCOUT=on` in the server's `.env`.

## The one-time sweep (2026-12-02, from the PC, keys of the PC)

About 1,120 models were listed across nine providers. 66 passed the list checks and 21 passed the live test:
Gemini 7, Kilo 6, OpenRouter 4, Groq 3, Pollinations 1. Not usable today, with the reason the providers gave:

- **Cerebras:** 402 "Payment required" for both models: this account no longer has free access.
- **OVHcloud (keyless):** every model refused with `x-ratelimit-limit-year: 1` and a retry-after of about 30 days
  for this IP. Retested daily; the server has its own IP.
- **NVIDIA:** left out by terms (evaluation only), 13 chat models.
- **Gemini:** 15 more were stopped by rate limits or server errors and are retested daily; 3 answered 404.
- **LLM7:** one refused the tool request (400), one rate-limited.

Capacity is not the number of models: OpenRouter's 50 requests a day are for all its free models together, Kilo's
200 an hour are per IP, and Kilo and OpenRouter serve several of the same free models. Groq's headers confirmed
1,000 requests a day and 8,000 tokens a minute per model.

The first run of the sweep had a bug: models the list had already ruled out (priced, trial-only, too small) were
tested once as "never checked". It called four paid OpenRouter models, which OpenRouter billed at $0.0024 to an
account with no credit (free models still answer). Fixed: only what the list shows to be free and suitable is ever
tested, and the probe refuses any OpenRouter model that is not `:free` or its free router. Both have tests.

## Addendum 2026-12-03 (E-43): gateways serve production from concrete models only

Seen live: Kilo's `kilo-auto/free` router answered from NVIDIA's trial-only endpoints, and OpenRouter's choice by name
still took `openrouter/free` beside a concrete model. A router picks the model for each request, so no rule about
model ids can hold behind it. One rule now decides for both gateways, `eligibleModel` in `src/models/free-providers.ts`:

- never a router (`openrouter/free`, `openrouter/auto`, `kilo-auto/<tier>`, `kilo/auto`), never an `nvidia/` id, and on
  OpenRouter only a `:free` id; OpenRouter's zero-price check on the list entry stays as it was;
- asked on every path into their chain: the choice from the list (`pickModels`, `usable`), the model before the list is
  read (Kilo's concrete fallback; OpenRouter has none, because only its list shows a zero price), the scout's saved
  choices (`verifiedModels`, so a file written before this change cannot bring one back), a model fixed in `.env`
  (`IMPEX_OPENROUTER_MODEL`, `IMPEX_KILO_MODEL`: left out with a start-up note, the models are then chosen from the
  list; a paid OpenRouter model is still a configuration error), and `createApp` itself (`choose`);
- a gateway whose list was read and offers nothing eligible has no model (before, Kilo kept an unlisted fallback); a
  list that cannot be read leaves OpenRouter empty and Kilo with the concrete models it had;
- a list entry that says "Trial use only" is not chosen by name either (before, only the scout read it);
- on a refresh a gateway's scouted models must be on today's list as free, concrete and not a trial endpoint (before,
  being listed at all was enough), so a model verified on an earlier day leaves when its price or terms change.

This replaces "or their free router" in point 2 and in the sweep note above. It narrows point 3: through a gateway a
trial endpoint (an `nvidia/` id, or an entry marked "Trial use only") is never tested or used, also with
`IMPEX_SCOUT_TRIAL=keep`; `keep` now speaks for NVIDIA's own provider only.
Tests: `test/unit/trial-routing.test.ts` (mocked lists: mixed, ineligible-only, unreadable; start-up and refresh; scout
file; `.env`).

### After the independent audit (2026-12-04)

The audit of the first version found paths the id rule alone does not hold. On a gateway only today's list shows that a
model is free, concrete and not a trial endpoint, so the list is now the one authority there:

- nothing remembered or configured is used before the list has been read in this process (`beforeList` in `src/app.ts`):
  not the scout's file (it put a model that has a price today back in OpenRouter's chain at start-up), not a model fixed
  in `.env`. OpenRouter then has no model; Kilo (used without an account) has its built-in concrete fallback, unless a
  model was fixed, which waits for the list. This removes the "known limit" the first version named;
- a model fixed with `IMPEX_KILO_MODEL` is held by the list like OpenRouter's: used only when its entry is free and not
  marked "Trial use only" (before, it was used as set and the list was never read). An unreadable list leaves it out;
- a list that names one model twice, free and priced (or free and trial), does not make it free: every entry of an id
  must be usable (`discoverFree`), and in the scout the entry that rules a model out decides (`runScout`);
- refreshes of one provider can overlap (timer, Models page, a new key, the end of a scout run): only the one started
  last sets the choice (`discoverTurn`), so an older list arriving late cannot put back what the newer one dropped, and a
  read made with a replaced key says nothing. Two scout runs at once are one run;
- the rule is asked again at the moment of the call (`RouterOptions.mayCall`): a request holds the candidates it started
  with through retries and waits, and a gateway model a refresh removed meanwhile is skipped, not called.

Cost of this: with `IMPEX_DISCOVER=off`, or while a gateway's list cannot be read, OpenRouter serves nothing and Kilo only
its fallback. That is the intended direction: no call on a remembered price.

## Addendum, 2026-12-09: NVIDIA's own provider (E-250)

The rule above covered NVIDIA endpoints resold by a gateway. NVIDIA's own provider still joined the production chain
whenever `NVIDIA_API_KEY` was set and the scout was off (the PC), and served more calls than any other provider there
(2,210 from 27 Nov to 9 Dec). Now a provider whose terms verdict is `trial` gets no models in `createApp`'s one `choose`
path unless `IMPEX_SCOUT_TRIAL=keep`, the owner's explicit choice to keep trial models. Gemini's agent products
(deep-research, antigravity) are left out of start-up discovery by the same `GEMINI_NOT_CHAT` rule the scout uses (E-251).
