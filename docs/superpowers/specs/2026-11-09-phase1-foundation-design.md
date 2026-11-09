# IMPEX Core — Phase 1 (Foundation) Design

**Date:** 2026-11-09
**Status:** Design approved in conversation; written spec awaiting review
**Scope:** READ.md §10, Phase 1 — project structure, configuration and secrets, model-provider registry, Claude integration, Groq fallback, basic CLI.

---

## 1. Goal

A CLI where Michael talks to IMPEX. Claude answers; if Claude is unavailable, Groq answers and the CLI says why. Every model call is recorded with tokens, estimated cost, and latency. API keys never appear in output or files.

Phase 1 also builds the seams later phases plug into: the provider registry, the error taxonomy, usage tracking, and a single orchestrator entry point that every interface (CLI now, WhatsApp/email later) calls.

### In scope
- Project structure, TypeScript toolchain, test setup
- Config and secrets: loading, validation, redaction
- Model catalog, provider registry, router with fallback and cooldowns
- Claude adapter, Groq adapter, fake adapter for tests
- Usage and cost tracking with a daily spend cap
- Structured logging
- Orchestrator with in-memory multi-turn sessions
- CLI: interactive REPL and one-shot mode

### Out of scope (later phases)
Planning and the execution loop, tools, MCP, governor and approvals, persistent memory, streaming output, WhatsApp/email, model tiers.

---

## 2. Decisions

| # | Decision | Choice | Rationale |
|---|---|---|---|
| D1 | Runtime | Node.js 24 LTS (installed: 24.12.0) | Native TypeScript type stripping: `.ts` files run directly — no build step, no tsx/ts-node |
| D2 | Language / modules | TypeScript, `strict`, ESM (`"type": "module"`), `erasableSyntaxOnly` | Native type stripping forbids enums, namespaces, and parameter properties; ESM is the current Node standard |
| D3 | Type checking | `tsc --noEmit` | Node strips types without checking them |
| D4 | Tests | `node:test` + `node:assert/strict` | No dependency |
| D5 | Config | `.env` loaded by `node --env-file-if-exists=.env`, validated with `zod` | No dotenv; zod is reused for tool schemas in Phase 3 |
| D6 | Model layer | Own thin adapters over the official SDKs (`@anthropic-ai/sdk`, `groq-sdk`), own registry and router | Full control of fallback, error classification, and cost data; READ.md forbids single-provider lock-in |
| D7 | Primary model | `claude-opus-5-5`, effort `low` by default (configurable) | Current default Claude model; low effort suits conversation; per-call-type effort arrives with the brain in Phase 2 |
| D8 | Fallback model | Groq model chosen in build step 8 from Groq's live model list | The free-tier lineup changes; no guessed model IDs |
| D9 | Retries | SDK `maxRetries: 0`; the router owns every retry/fallback decision | One place decides, so behavior is deterministic and testable. Same-provider retry with backoff belongs to Phase 5 (error recovery) |
| D10 | Output | Non-streaming | Simpler fallback semantics; messaging interfaces don't stream |
| D11 | Storage | Append-only JSONL under `data/` (gitignored) | The database is a Phase 4 decision |
| D12 | CLI | `node:readline/promises` | No dependency |
| D13 | Refusals | Anthropic server-side refusal fallback enabled (`fallbacks: "default"`); **no** cross-provider fallback on a refusal | A safety decline is not an outage; re-routing it to Groq would sidestep it |
| D14 | Model tiers | Deferred | Phase 1 has one Claude model and one Groq model; candidate order lives in one function so tiers can be added in Phase 2 |

**Dependencies** — runtime: `@anthropic-ai/sdk`, `groq-sdk`, `zod`. Dev: `typescript` (≥ 5.8, for `erasableSyntaxOnly`), `@types/node`. Exact versions pinned at install.

---

## 3. Structure

```
impex-core/
├─ src/
│  ├─ app.ts                 composition root: config → providers → registry → router → orchestrator
│  ├─ orchestrator.ts        createSession(), handle() — the only entry point interfaces use
│  ├─ config/index.ts        loadConfig(env) → Config, or throws ConfigError
│  ├─ shared/logger.ts       JSONL logger with redaction
│  ├─ models/
│  │  ├─ types.ts            provider-neutral types
│  │  ├─ errors.ts           ModelError, ErrorKind, classifyError()
│  │  ├─ catalog.ts          model entries: provider, id, max output, prices
│  │  ├─ registry.ts         register / look up provider adapters
│  │  ├─ router.ts           candidate order, fallback, cooldowns, budget check
│  │  ├─ usage.ts            cost math, usage.jsonl, daily totals
│  │  └─ providers/
│  │     ├─ anthropic.ts
│  │     ├─ groq.ts
│  │     └─ fake.ts          scriptable test double
│  └─ cli/index.ts           REPL + one-shot mode
├─ test/
│  ├─ unit/*.test.ts         offline, $0
│  └─ live/*.live.test.ts    real APIs, opt-in
├─ docs/decisions/           ADRs
├─ data/                     runtime output (gitignored)
├─ .env.example
├─ tsconfig.json
└─ package.json
```

READ.md lists `models.ts`; it becomes the `models/` folder because it holds seven units. The other READ.md modules (brain, governor, memory, state, tools, verifier) are not created in Phase 1.

**Dependency rules**
- `cli/` imports `app.ts` and orchestrator types only — never `models/`.
- `orchestrator.ts` imports the router and model types — never a concrete provider.
- Only `app.ts` imports concrete providers. Tests build the app with the fake provider through the same composition function.

---

## 4. Configuration

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | at least one of the two keys | — | Enables the Claude provider |
| `GROQ_API_KEY` | at least one of the two keys | — | Enables the Groq provider |
| `IMPEX_CLAUDE_MODEL` | no | `claude-opus-5-5` | Must exist in the catalog |
| `IMPEX_CLAUDE_EFFORT` | no | `low` | `low` \| `medium` \| `high` \| `xhigh` \| `max` |
| `IMPEX_GROQ_MODEL` | no | catalog's Groq entry (chosen in step 8) | Must exist in the catalog |
| `IMPEX_MAX_TOKENS` | no | `16000` | Per-response cap; clamped to the model's max output |
| `IMPEX_TIMEOUT_MS` | no | `120000` | Per attempt. Very long generations may exceed it; streaming (later) is the fix |
| `IMPEX_DAILY_BUDGET_USD` | no | `5.00` | No new calls once today's estimated spend reaches this |
| `IMPEX_DATA_DIR` | no | `./data` | Where `usage.jsonl` and `log.jsonl` live |
| `IMPEX_LOG_LEVEL` | no | `info` | `debug` \| `info` \| `warn` \| `error` |

**Rules**
- No provider key set → startup fails with a message naming both variables.
- One key missing → that provider is not registered; one startup warning line.
- Invalid value → startup fails naming the variable and the expected format. The value itself is never printed.
- A model ID not in the catalog → startup fails listing the catalog IDs for that provider. Adding a model means adding one catalog entry.
- `Config` is frozen. Key values live only in `config.secrets`, which is passed to the adapters and the redactor and nowhere else.
- `.env.example` lists every variable with placeholder values only.

---

## 5. Core types (`models/types.ts`)

```ts
export type ProviderId = "anthropic" | "groq" | "fake";
export type StopReason = "end" | "max_tokens" | "refusal";

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  // Raw provider content, replayed unchanged to the same provider (keeps Claude's
  // thinking blocks intact; history is append-only).
  native?: { provider: ProviderId; content: unknown };
}

export interface TokenCounts { input: number; output: number; cacheRead: number; cacheWrite: number }

export interface CatalogEntry {
  provider: ProviderId;
  id: string;
  maxOutputTokens: number;
  priceUsdPerMTok: { input: number; output: number; cacheRead: number; cacheWrite: number };
  pricesCheckedOn: string; // ISO date
}

export interface ModelRequest {
  system: string;
  messages: ChatMessage[];
  maxTokens: number;
  sessionId: string;
  signal?: AbortSignal;        // user cancellation
  onlyProvider?: ProviderId;   // CLI /use override
}

export interface AdapterRequest {
  model: CatalogEntry;
  system: string;
  messages: ChatMessage[];
  maxTokens: number;           // already clamped to model.maxOutputTokens
  signal: AbortSignal;         // user signal combined with the timeout
}

export interface AdapterResult {
  text: string;
  model: string;               // model that served — may differ after server-side refusal fallback
  stopReason: StopReason;
  tokens: TokenCounts;
  native: unknown;
}

export interface ProviderAdapter {
  readonly id: ProviderId;
  complete(req: AdapterRequest): Promise<AdapterResult>;
}

export interface Attempt {
  provider: ProviderId;
  model: string;
  outcome: "ok" | "failed" | "skipped";
  errorKind?: ErrorKind;
  detail?: string;             // redacted, human-readable
  latencyMs: number;
}

export interface ModelResponse extends AdapterResult {
  provider: ProviderId;
  costUsd: number;
  priceEstimated: boolean;
  latencyMs: number;
  attempts: Attempt[];         // every attempt in order, including the successful one
}
```

**Catalog at the end of Phase 1:** `claude-opus-5-5` (input $4.00, output $20.00, cache read $0.20, cache write $5.00 per MTok; prices re-verified against Anthropic's pricing page in step 7) and the Groq model chosen in step 8 (prices $0, free tier).

---

## 6. Error taxonomy (`models/errors.ts`)

Classification uses the abort signals, SDK error classes, and HTTP status — never message text. Order of checks: user abort → IMPEX timeout → SDK connection/timeout error classes → numeric `status`.

| Kind | Source | Router action |
|---|---|---|
| `RATE_LIMIT` | 429 | Cool down for `Retry-After` (or 30 s if absent), max 300 s; try next |
| `OVERLOADED` | 529 | Cool down 15 s; try next |
| `SERVER` | 500–599 except 529; 409 | Cool down 15 s; try next |
| `TIMEOUT` | IMPEX timeout fired; SDK timeout; 408 | Cool down 15 s; try next |
| `NETWORK` | Connection failure (DNS, reset, offline) | Cool down 15 s; try next |
| `AUTH` | 401 | Disable the provider for this process; try next |
| `CONFIG` | 403; 404 (e.g. unknown model) | Disable the provider for this process; try next |
| `BAD_REQUEST` | 400, 413, 422 | Stop and surface — it's our bug; falling back would hide it |
| `CANCELLED` | The user's AbortSignal fired | Stop immediately |
| `UNKNOWN` | Anything else, including bugs in adapter code | Stop and surface |

**Router-level outcomes:** `BUDGET` (daily cap reached, raised before any call), `NO_PROVIDER` (the `onlyProvider` choice isn't registered), `ALL_PROVIDERS_FAILED` (every candidate failed or was skipped).

`ModelError` carries `kind`, `provider?`, `status?`, `retryAfterMs?`, `requestId?`, `attempts`, and a redacted message.

Cancel vs. timeout: the adapter receives `AbortSignal.any([userSignal, AbortSignal.timeout(timeoutMs)])`. On abort the error is `CANCELLED` if `userSignal.aborted`, otherwise `TIMEOUT`.

---

## 7. Router (`models/router.ts`)

```
complete(request):
  if usage.todaySpentUsd() >= dailyBudget: throw ModelError(BUDGET)
  candidates = [configured Claude entry, configured Groq entry]
               keep only registered providers; apply request.onlyProvider
  if candidates is empty: throw ModelError(NO_PROVIDER)
  attempts = []
  for entry in candidates:
    state = providerState[entry.provider]
    if state.disabled:           attempts += skipped("disabled: " + reason); continue
    if state.cooldownUntil > now: attempts += skipped("cooling down until " + time); continue
    try:
      result = registry.get(entry.provider).complete({ model: entry, ..., signal })
      response = result + provider, cost, latency, attempts + ok
      usage.record(response, request.sessionId)
      return response
    catch e:
      err = classifyError(e, entry.provider, signals)
      attempts += failed(err); log.warn("model_attempt_failed", ...)
      RATE_LIMIT | OVERLOADED | SERVER | TIMEOUT | NETWORK → set cooldown; continue
      AUTH | CONFIG                                       → disable provider; continue
      BAD_REQUEST | CANCELLED | UNKNOWN                   → throw err with attempts
  throw ModelError(ALL_PROVIDERS_FAILED, attempts)
```

- Provider state (cooldowns, disabled flags) is in memory, per process.
- The clock is injected (`now()`) so cooldowns are testable.
- The budget check compares spend so far, not a pre-estimate: a single call can push spend past the cap, after which further calls are refused.

---

## 8. Provider adapters

### Claude (`providers/anthropic.ts`)
- Client: `new Anthropic({ apiKey, maxRetries: 0 })`; timeout enforced through the combined signal.
- Request (wire level): `model`; `max_tokens` (clamped); `system`; `messages`; `output_config.effort` from config; top-level `cache_control: { type: "ephemeral" }` (automatic prompt caching for multi-turn sessions); server-side refusal fallback via beta `server-side-fallback-2026-07-01` with `fallbacks: "default"`. `thinking` is omitted (Opus 5.5 always uses adaptive thinking). No `temperature` / `top_p` / `top_k`.
- History: an assistant message whose `native.provider === "anthropic"` is sent with its native content unchanged; all other messages are sent as text.
- Response: `text` = concatenated `text` blocks; `native` = full content array; `model` = `response.model`. Stop reasons: `end_turn` / `stop_sequence` → `end`, `max_tokens` → `max_tokens`, `refusal` → `refusal`; anything else → `warn` log, treated as `end`.
- Tokens: `input_tokens`, `output_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens` (null → 0).
- The exact SDK call shape (beta vs. GA namespace for `fallbacks`) is taken from the SDK documentation in step 7, not guessed.

### Groq (`providers/groq.ts`)
- Client: `new Groq({ apiKey, maxRetries: 0 })`.
- Request: Chat Completions; system message first, then history as text; output tokens clamped to the catalog entry.
- Response: `choices[0].message.content`. Finish reasons: `stop` → `end`, `length` → `max_tokens`, `content_filter` → `refusal`; anything else → `warn` log, treated as `end`. Tokens from `prompt_tokens` / `completion_tokens`; cache counts 0.
- **Model selection (step 8):** list models through Groq's models endpoint with the configured key; choose a general-purpose chat model available on the free tier; record its ID and max output in `catalog.ts` and the reasoning in ADR-0002.

### Fake (`providers/fake.ts`)
- Scripted queue of steps: `{ reply, tokens? }`, `{ fail: { status?, retryAfterMs?, connection?: true } }`, or `{ delayMs, then: step }`.
- Honors the abort signal.
- Throws errors shaped like the SDKs' (numeric `status`, `headers`), so `classifyError()` runs the same path as production.

---

## 9. Usage and cost (`models/usage.ts`)

- `cost = Σ tokens × price / 1,000,000`, using the catalog entry for `result.model`. If the server-side refusal fallback served a model not in the catalog, the primary entry's prices are used and the record is marked `priceEstimated: true`.
- `data/usage.jsonl` — one line per successful call:
  ```json
  {"ts":"2026-11-09T14:03:12.511Z","sessionId":"…","provider":"anthropic","model":"claude-opus-5-5","tokens":{"input":120,"output":300,"cacheRead":0,"cacheWrite":0},"costUsd":0.00648,"priceEstimated":false,"latencyMs":2140,"stopReason":"end","fallbackFrom":null}
  ```
- `fallbackFrom` = provider of the first failed attempt in this call, else `null`.
- At startup, today's spend (local date) is summed from `usage.jsonl`, then kept as a running total. A malformed line produces a `warn` naming its line number and is skipped.

---

## 10. Logging and secrets (`shared/logger.ts`)

- JSON lines to `data/log.jsonl`. `warn` and `error` are also printed to stderr in one short human-readable line.
- Fields: `ts`, `level`, `event`, plus metadata. Prompt and reply content is never logged in Phase 1.
- Redaction applies to every log line and every user-facing error message: exact configured key values → `[REDACTED]`; patterns `sk-ant-[\w-]+` and `gsk_\w+` → `[REDACTED]`.
- Logged at `warn`: failed attempts, fallbacks, cooldowns, provider disabling, startup warnings.

---

## 11. Orchestrator (`orchestrator.ts`)

```ts
interface Session { id: string; messages: ChatMessage[] }

interface Reply {
  text: string;
  provider: ProviderId;
  model: string;
  stopReason: StopReason;
  tokens: TokenCounts;
  costUsd: number;
  latencyMs: number;
  notices: string[];
}

createSession(): Session
handle(session: Session, text: string, opts?: { signal?: AbortSignal; onlyProvider?: ProviderId }): Promise<Reply>
```

- Builds a `ModelRequest` from the system prompt, `session.messages`, and the new user message.
- On success, appends the user turn and the assistant turn (with `native`) together. On failure, the session is unchanged.
- Notices: fallback (`Claude unavailable (RATE_LIMIT) — answered by groq/<model>`), truncation (`Reply cut off at the token limit`), refusal (`Claude declined this request`).
- Errors propagate as `ModelError` with a redacted message and the attempts list.
- **System prompt:** short and static (no timestamps, so the prompt cache stays valid). It identifies IMPEX as Michael Haber's personal AI agent and states that in this phase it can only converse — it has no tools, no memory between sessions, and cannot take actions — so it must never claim to have done anything.

---

## 12. CLI (`cli/index.ts`)

- `npm start` → REPL. `npm start -- "question"` → one-shot: print the reply and exit.
- Startup line: enabled providers, today's spend vs. budget.
- Prompt: `impex> `. Commands:
  - `/help` — list commands
  - `/usage` — session and today's totals (calls, tokens, $) and budget remaining
  - `/use claude|groq|auto` — pin one provider (for testing) or return to the fallback order
  - `/clear` — start a new session
  - `/exit`
- After each reply: notices (if any), then a footer: `[claude-opus-5-5 · 120→300 tok · $0.0065 · 2.1s]`.
- Ctrl+C during a call cancels it and the REPL continues. Ctrl+C at an empty prompt exits.
- Errors: one readable line per attempt (provider, kind, redacted detail). No stack traces unless `IMPEX_LOG_LEVEL=debug`.
- One-shot exit codes: `0` success, `1` config or model failure, `130` cancelled.
- A global `impex` command (`npm link`) is tried in step 10 and documented only if it works on Windows with native TypeScript.

---

## 13. Testing

**Unit tests** — offline, `npm test`, $0:
- **config:** defaults; no keys; one key; invalid values (error names the variable, never the value); model not in catalog.
- **logger:** exact-value and pattern redaction.
- **errors:** one case per row of §6, using SDK-shaped error objects and real abort/timeout signals.
- **router** (fake provider, injected clock): first-try success; 429 → second provider answers, cooldown honors `Retry-After`, provider skipped on the next call and retried once the cooldown expires; 401 → provider disabled for the process; 400 → no fallback; both fail → `ALL_PROVIDERS_FAILED` listing both attempts; user cancel → `CANCELLED` with no further attempts; `onlyProvider`; budget reached → `BUDGET` before any call.
- **usage:** cost math; JSONL line shape; today's total from an existing file; malformed-line warning.
- **adapters:** both SDKs are given a stub `fetch` that returns recorded response bodies and error statuses — tests request mapping, response parsing, stop-reason mapping, and error classification offline.
- **orchestrator:** session appended only on success; unchanged on failure; notices.
- **secrets end-to-end:** with fake key values, run a fail-then-fallback scenario and assert neither key string appears in `log.jsonl`, `usage.jsonl`, stdout, or stderr.

**Live tests** — opt-in, `npm run test:live`, requires keys, about $0.01 total:
- Each provider: "Reply with exactly: pong" → reply contains `pong`, tokens > 0, usage line written.
- Each provider with a deliberately invalid key → `AUTH` (no tokens billed).
- A missing key skips that provider's tests with a clear message.

---

## 14. Build order

Each step's gate must pass before the next step starts.

| Step | Deliverable | Gate |
|---|---|---|
| 0 | Scaffold: first commit on `main`; ESM `package.json`; `tsconfig.json`; `.gitignore` (`.env`, `data/`, `node_modules/`); scripts `start`, `test`, `test:live`, `typecheck` | `npm run typecheck` passes |
| 1 | Config loader + `.env.example` | config tests |
| 2 | Logger + redaction | logger tests |
| 3 | Types + error taxonomy | classification tests |
| 4 | Fake provider | used by step 5 tests |
| 5 | Catalog + registry + router | router tests |
| 6 | Usage tracking | usage tests |
| 7 | Claude adapter | offline adapter tests + live Claude tests |
| 8 | Groq model selection + Groq adapter | offline adapter tests + live Groq tests |
| 9 | `app.ts` + orchestrator | orchestrator + secrets end-to-end tests |
| 10 | CLI | manual checklist in §15 |
| 11 | Docs: ADR-0001 (stack), ADR-0002 (provider registry and fallback); update CLAUDE.md conventions and READ.md's module list | review |

---

## 15. Definition of done

- `npm run typecheck` and `npm test` pass with no network access.
- `npm run test:live` passes for both providers.
- Manual checks:
  - A normal question → Claude answers, footer shown.
  - `/use groq` → Groq answers.
  - Invalid `ANTHROPIC_API_KEY` → Groq answers with a fallback notice; Claude is reported disabled.
  - Both keys invalid → one clear error, exit code 1, no stack trace.
  - Ctrl+C mid-call → call cancelled, REPL continues.
  - `/usage` totals match `data/usage.jsonl`.
- An automated test confirms no key value appears in `data/`, stdout, or stderr.
- ADRs written; CLAUDE.md and READ.md updated.

---

## 16. Notes for Phase 2

- Add model tiers to the catalog only when the brain has call types that need them.
- `ChatMessage.native` already carries Claude's raw content, so tool loops can replay it unchanged.
- The execution loop needs at least one read-only tool to be testable. The governor and approval gate must exist before any tool that can write, send, delete, or pay (Phase 3).
