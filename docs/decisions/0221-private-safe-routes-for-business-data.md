# ADR-0221: Say which private-safe model route exists, and stop before reading business data when none can answer

2026-12-13. Status accepted (mocked tests only; not deployed). Closes the product half of E-420 (benchmark 2026-12-13, PR 144).
Builds on ADR-0109 (private routing, S-02), ADR-0160 (Cloudflare), ADR-0111 (Ollama native API).

## Context
Strict private routing sends mail, contacts and customer records only to providers whose own terms rule out training and
human review (`keepsDataPrivate`). The benchmark found a real product state, not a model-quality problem: a machine with only
keyless providers has no such model (OVH's anonymous tier is one request per model per year; Kilo, Zen, LLM7 and Pollinations
may train), so five of eight business playbooks and `draft-reply` failed. They failed **late**: the task read the mailbox,
held the data, and only the next model call found nobody allowed to read it. Nothing told the owner, in advance or on the
status page, what to add. The router's failure text already names the way out, but only after the work was half done.

## Decision
1. `src/models/private-routes.ts` (pure, no model call, no network): from the rotation the router already keeps, the learned
   allowances and the owner's setting, it reports each private-safe route (Ollama on this computer, Groq, Cerebras, Cloudflare
   Workers AI, OVH keyless) as `usable`, `tight`, `scarce`, `resting`, `off` or `not-set-up`, with one plain sentence each and,
   for the ones that can be added, the free way to add them.
   - **tight**: set up, but the free allowance per minute is below one business step (about 14,000 tokens; measured 13,500 in
     E-109). Groq's free plan (8,000 tokens a minute) is this. It does not block: short steps still fit and the router shrinks.
   - **scarce**: fewer than 10 requests a day (OVH anonymous: one a year). A task makes several calls, so it is not a route.
   - **resting**: every model rests longer than 10 minutes, the most a task can wait.
   - Order of suggestion: Ollama on this computer (nothing leaves it), then Groq, then Cloudflare. **Cerebras is never suggested**:
     a new free account needs a card since late 2026 (ADR-0160) and the rule is $0; a key the owner already has is used and counted.
   - Never lists a provider that may train; a test compares the route list with `PROVIDER_TERMS`, so a new private-safe provider
     without a route (or a route for one that may train) fails the build.
2. Surfaces: `app.privateRoutes()`; a "Business data" item in the Thinking group of the status page (optional, so a machine that
   never touches mail still reads as ready); a line in `npm run doctor` (offline, from the config and `settings.json`); doctor's
   existing probe of a local Ollama now carries its model names, so the report can say "Ollama is running here with qwen3.5:4b,
   add `OLLAMA_MODEL=...`".
3. Early stop: the directive gate holds a call to a `privateOutput` tool while strict routing is on and no route can answer
   (not `usable`, not `tight`). The hold text tells the model to say plainly what could not be done and what the owner can add,
   and not to look for another way to read the data or to suggest a model that may train. Nothing was read, so nothing is
   marked private and no may-train provider ever sees it. `tight` is not held: the router decides per request.
4. Not done on purpose: no fallback to a may-train provider (the switch stays the owner's, on the Models page), no key is ever
   requested or printed, no model is installed for the owner.

## Consequences
- On a machine like the benchmark's, a mail task now ends at once with "No model that keeps your business data private can
  answer ... Free ways to fix it: Ollama on this computer, Groq and Cloudflare Workers AI", instead of after reading the mailbox.
- `usable` is "in the rotation, not resting for long, allowance not below a step". It is not "answers well": a 4B model on a CPU-only
  PC was measured too slow in E-129 (timeouts). The report cannot see that; the first real task proves it.
- Not covered: the model-size limit of a local model's context (ADR-0111 handles it per request); making a business step fit
  Groq's 8,000 tokens (prompt trimming, S-08) would turn Groq from `tight` to `usable`.
- Verified by mocked tests only: `test/unit/private-routes.test.ts`, `private-route-app.test.ts`. No Ollama, Groq or Cloudflare key
  was reachable from the cloud container; the live path (a real mail task on the owner's PC) is unverified.
