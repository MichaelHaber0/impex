# IMPEX Phase 1 (Foundation) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A CLI that talks to Claude, falls back to Groq on outages, records tokens/cost per call, and never leaks keys.

**Architecture:** Provider-neutral model layer (catalog → registry → router with error taxonomy, cooldowns, budget) behind a single orchestrator entry point; the CLI talks only to the orchestrator via a composition root (`app.ts`).

**Tech Stack:** Node 24 (native TS type stripping), TypeScript strict ESM, `node:test`, `zod`, `@anthropic-ai/sdk`, `groq-sdk`.

**Spec:** `docs/superpowers/specs/2026-11-09-phase1-foundation-design.md`

## Global Constraints

- Node ≥ 24; `.ts` runs directly; imports use explicit `.ts` extensions; type-only imports use `import type`.
- tsconfig: `strict`, `noEmit`, `module`/`moduleResolution` `nodenext`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, `allowImportingTsExtensions`, `noUncheckedIndexedAccess`. No enums, namespaces, parameter properties.
- Runtime deps exactly: `@anthropic-ai/sdk`, `groq-sdk`, `zod`. Dev deps exactly: `typescript` (≥ 5.8), `@types/node`.
- SDK clients are created with `maxRetries: 0`.
- Prompt/reply content is never logged. Key values never appear in logs, usage file, stdout, stderr.
- `cli/` never imports `models/`; `orchestrator.ts` never imports a concrete provider; only `app.ts` does.
- Unit tests run offline (`npm test`); live tests only via `npm run test:live`.
- Commit after each task; messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. API key pasted with trailing whitespace/CR into `.env` → value is trimmed, not sent as-is (test in Task 1).
2. Empty line or whitespace-only input in the REPL → no model call, no session change (test in Task 9).
3. Unknown slash command (`/foo`) → "Unknown command" message, not sent to the model (test in Task 9).
4. First run with no `data/` directory → logger and usage create it (tests in Tasks 2 and 4).
5. Groq returns `content: null` → reply text is `""`, no crash (test in Task 7).

---

### Task 1: Scaffold + config

**Files:**
- Modify: `package.json`
- Create: `tsconfig.json`, `.gitignore`, `.env.example`, `src/config/index.ts`, `src/models/catalog.ts` (entries only — Claude now, Groq placeholder entry replaced in Task 7), `test/unit/config.test.ts`

**Interfaces — Produces:**
- `type Effort = "low"|"medium"|"high"|"xhigh"|"max"`; `type LogLevel = "debug"|"info"|"warn"|"error"`
- `interface Config { secrets: { anthropicApiKey?: string; groqApiKey?: string }; claude: { model: string; effort: Effort }; groq: { model: string }; maxTokens: number; timeoutMs: number; dailyBudgetUsd: number; dataDir: string; logLevel: LogLevel; warnings: string[] }` (frozen)
- `class ConfigError extends Error`
- `loadConfig(env: Record<string, string | undefined>): Config`
- `catalog.ts`: `CATALOG: readonly CatalogEntry[]`, `findModel(provider, id): CatalogEntry | undefined`, `modelIds(provider): string[]`, `DEFAULT_CLAUDE_MODEL = "claude-opus-5-5"`, `DEFAULT_GROQ_MODEL`. (`CatalogEntry` / `ProviderId` types live in `src/models/types.ts`, created here with just those two types; Task 3 adds the rest.)

- [ ] **Step 1:** git: set repo-local identity, branch `main`; `package.json` → `"type": "module"`, scripts `start`, `test`, `test:live`, `typecheck` (spec §14); install deps; `tsconfig.json`; `.gitignore` (`.env`, `data/`, `node_modules/`).
- [ ] **Step 2: Write failing tests** `test/unit/config.test.ts`:
  - `defaults applied`: `{ GROQ_API_KEY: "gsk_x" }` → `claude.model === "claude-opus-5-5"`, `claude.effort === "low"`, `maxTokens === 16000`, `timeoutMs === 120000`, `dailyBudgetUsd === 5`, `dataDir` ends with `data`, `logLevel === "info"`.
  - `no keys → ConfigError` naming both `ANTHROPIC_API_KEY` and `GROQ_API_KEY`.
  - `one key → warning` `warnings` has one entry mentioning `ANTHROPIC_API_KEY`.
  - `invalid value names var, never value`: `IMPEX_CLAUDE_EFFORT="turbo-secret"` → message includes `IMPEX_CLAUDE_EFFORT`, not `turbo-secret`.
  - `unknown model lists catalog ids`: `IMPEX_CLAUDE_MODEL="nope"` → message includes `claude-opus-5-5`.
  - `trims whitespace/CR from keys`: `ANTHROPIC_API_KEY="sk-ant-abc \r"` → `secrets.anthropicApiKey === "sk-ant-abc"`; empty string treated as unset.
  - `config is frozen`.
- [ ] **Step 3:** Run `npm test` → FAIL (module missing).
- [ ] **Step 4:** Implement with a zod object schema; collect all issues into one `ConfigError` message: one line per variable, `NAME: expected <format>`. Ranges: `IMPEX_MAX_TOKENS` int 1–128000, `IMPEX_TIMEOUT_MS` int 1000–600000, `IMPEX_DAILY_BUDGET_USD` number > 0.
- [ ] **Step 5:** `npm test` and `npm run typecheck` → PASS.
- [ ] **Step 6:** Commit (includes READ.md, docs/, scaffold).

### Task 2: Logger + redaction

**Files:** Create `src/shared/logger.ts`, `test/unit/logger.test.ts`

**Interfaces — Produces:**
- `redact(text: string, secrets: readonly string[]): string` — exact values (non-empty) and patterns `sk-ant-[\w-]+`, `gsk_\w+` → `[REDACTED]`.
- `interface Logger { debug(event: string, meta?: Record<string, unknown>): void; info(...); warn(...); error(...); redact(text: string): string }`
- `createLogger(opts: { file: string; level: LogLevel; secrets: readonly string[]; stderr?: { write(s: string): unknown } }): Logger` — sync append of `{ts, level, event, ...meta}` JSON line, whole line redacted; `warn`/`error` also write one line `<level> <event> k=v ...` to `stderr`; creates parent dir.

- [ ] **Step 1: Failing tests:** `redacts exact secret values`; `redacts key-shaped patterns` (`"sk-ant-api03-XYZ_1"`, `"gsk_ABC123"`); `writes JSON lines with ts/level/event`; `respects level` (info logger drops debug); `warn echoes to stderr redacted`; `creates missing directory` (file in non-existent nested temp dir).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS + typecheck.
- [ ] **Step 5:** Commit.

### Task 3: Types + error taxonomy

**Files:** Modify `src/models/types.ts`; create `src/models/errors.ts`, `test/unit/errors.test.ts`

**Interfaces — Produces:**
- `types.ts`: everything in spec §5 except `ProviderId = "anthropic" | "groq"` (fake adapters take a real id).
- `type ErrorKind` = the 10 kinds of spec §6 + `"BUDGET" | "NO_PROVIDER" | "ALL_PROVIDERS_FAILED"`.
- `class ProviderFailure extends Error { status?: number; retryAfterMs?: number; requestId?: string; transport?: "connection" | "timeout" | "abort" }` — adapters convert SDK errors into this; fakes throw it directly.
- `class ModelError extends Error { kind; provider?; status?; retryAfterMs?; requestId?; attempts: Attempt[] }`
- `classifyError(err: unknown, provider: ProviderId, signals: { user?: AbortSignal; timeout: AbortSignal }): ModelError` — check order: user aborted → CANCELLED; timeout aborted → TIMEOUT; `ProviderFailure.transport` timeout→TIMEOUT, connection→NETWORK, abort→CANCELLED; status map per §6; else UNKNOWN.
- `routerAction(kind): "cooldown" | "disable" | "stop"`; `cooldownMs(e: ModelError): number` (RATE_LIMIT: `retryAfterMs ?? 30000`, capped 300000; other cooldown kinds 15000).
- `parseRetryAfter(headers: Headers | Record<string, string | undefined> | undefined, nowMs: number): number | undefined` — `retry-after-ms`, then `retry-after` seconds or HTTP-date.

- [ ] **Step 1: Failing tests:** table test over statuses `429→RATE_LIMIT, 529→OVERLOADED, 500/503/409→SERVER, 408→TIMEOUT, 401→AUTH, 403/404→CONFIG, 400/413/422→BAD_REQUEST, 418→UNKNOWN`; `user abort wins over everything`; `timeout signal → TIMEOUT`; `transport connection → NETWORK`; `plain TypeError → UNKNOWN`; `cooldownMs honors retryAfter and caps at 300000`; `parseRetryAfter` for ms, seconds, HTTP-date, absent.
- [ ] **Step 2–4:** FAIL → implement → PASS + typecheck. **Step 5:** Commit.

### Task 4: Usage tracking

**Files:** Create `src/models/usage.ts`, `test/unit/usage.test.ts`

**Interfaces — Produces:**
- `computeCost(tokens: TokenCounts, entry: CatalogEntry): number`
- `interface Totals { calls: number; inputTokens: number; outputTokens: number; costUsd: number }`
- `interface UsageTracker { price(model: string, primary: CatalogEntry): { entry: CatalogEntry; estimated: boolean }; record(r: ModelResponse, sessionId: string): void; todaySpentUsd(): number; today(): Totals; session(id: string): Totals }`
- `createUsageTracker(opts: { file: string; logger: Logger; now?: () => number }): UsageTracker` — on create, sums today's (local date) lines from `file`; malformed line → `logger.warn("usage_line_malformed", { line })`.
- Usage line shape exactly spec §9.

- [ ] **Step 1: Failing tests:** `computeCost: 120 in / 300 out on opus-5-5 = 0.00648`; `cache tokens priced` (cacheRead 1M → $0.20, cacheWrite 1M → $5); `record appends spec-shaped line`; `todaySpentUsd sums only today's lines from existing file`; `malformed line warns with line number and is skipped`; `session and today totals`; `price falls back to primary with estimated=true for unknown model`; `creates missing data dir`.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit.

### Task 5: Fake provider + registry + router

**Files:** Create `src/models/providers/fake.ts`, `src/models/registry.ts`, `src/models/router.ts`, `test/unit/router.test.ts`

**Interfaces — Produces:**
- `type FakeStep = { reply: string; tokens?: Partial<TokenCounts>; model?: string; stopReason?: StopReason } | { fail: { status?: number; retryAfterMs?: number; transport?: "connection" | "timeout" } } | { delayMs: number; then: FakeStep }`
- `class FakeProvider implements ProviderAdapter { constructor(id: ProviderId, steps: FakeStep[]); calls: AdapterRequest[] }` — honors `signal` during delay (rejects with `ProviderFailure{transport:"abort"}`); throws when script exhausted.
- `interface Registry { get(id): ProviderAdapter; has(id): boolean; ids(): ProviderId[] }`; `createRegistry(adapters: ProviderAdapter[]): Registry` (duplicate id throws).
- `interface Router { complete(req: ModelRequest): Promise<ModelResponse>; providerStatus(): Record<ProviderId, "ok" | "disabled" | "cooling"> }`
- `createRouter(opts: { candidates: CatalogEntry[]; registry: Registry; usage: UsageTracker; logger: Logger; timeoutMs: number; dailyBudgetUsd: number; now?: () => number }): Router` — algorithm spec §7; `maxTokens` clamped to `entry.maxOutputTokens`; attempt `detail` passed through `logger.redact`.

- [ ] **Step 1: Failing tests** (fakes registered as `anthropic` and `groq`, injected clock):
  - `first provider succeeds` → 1 attempt ok, groq not called, usage recorded.
  - `429 falls back` → reply from groq; attempts `[failed RATE_LIMIT, ok]`.
  - `cooldown honored then expires`: 429 with `retryAfterMs: 10000` → next call (clock +5s) skips anthropic (`skipped`); clock +11s → anthropic called again.
  - `401 disables for process` → later calls skip anthropic with detail containing `disabled`.
  - `400 stops without fallback` → throws `BAD_REQUEST`, groq not called.
  - `all fail → ALL_PROVIDERS_FAILED` with 2 attempts.
  - `user cancel → CANCELLED`, groq not called.
  - `timeout → TIMEOUT then fallback` (timeoutMs 20, fake delay 1000).
  - `onlyProvider groq` skips anthropic entirely; `onlyProvider` unregistered → `NO_PROVIDER`.
  - `budget reached → BUDGET` before any adapter call.
  - `maxTokens clamped` to entry max.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit.

### Task 6: Claude adapter

**Files:** Create `src/models/providers/anthropic.ts`, `test/unit/anthropic.test.ts`, `test/live/providers.live.test.ts` (Claude half)

**Interfaces — Produces:** `class AnthropicProvider implements ProviderAdapter { constructor(opts: { apiKey: string; effort: Effort; fetch?: typeof fetch; timeoutMs: number }) }` — request/response mapping per spec §8; SDK errors → `ProviderFailure` (status, `parseRetryAfter(headers)`, request id; `APIConnectionTimeoutError`→timeout, `APIConnectionError`→connection, `APIUserAbortError`→abort); non-SDK errors rethrown unchanged.

- [ ] **Step 1:** Verify the installed SDK's exact shape for beta `fallbacks: "default"` + `server-side-fallback-2026-07-01`, `output_config.effort`, top-level `cache_control` (SDK types / skill docs) — no guessing.
- [ ] **Step 2: Failing tests** (stub `fetch` captures request JSON, returns canned bodies):
  - `request mapping`: body has `model`, `max_tokens`, `system`, `output_config.effort === "low"`, `cache_control.type === "ephemeral"`, `fallbacks === "default"`, beta header contains `server-side-fallback-2026-07-01`, no `thinking`/`temperature`.
  - `native replay`: assistant message with `native.provider === "anthropic"` sent with its native content array; groq-native assistant sent as text.
  - `response mapping`: two text blocks + a thinking block → text joined, `native` is content array, tokens incl. cache (null → 0), `model` from response.
  - `stop reasons`: end_turn→end, max_tokens→max_tokens, refusal→refusal, pause_turn→end (+ no throw).
  - `errors`: 429 with `retry-after: 7` → `ProviderFailure{status:429, retryAfterMs:7000}`; 529 → status 529; network reject → transport connection.
- [ ] **Step 3–5:** FAIL → implement → PASS. Live tests: `claude replies pong` and `invalid claude key → AUTH`, both `skip` when `ANTHROPIC_API_KEY` missing.
- [ ] **Step 6:** Commit.

### Task 7: Groq model selection + adapter

**Files:** Modify `src/models/catalog.ts`; create `src/models/providers/groq.ts`, `test/unit/groq.test.ts`; extend `test/live/providers.live.test.ts`

**Interfaces — Produces:** `class GroqProvider implements ProviderAdapter { constructor(opts: { apiKey: string; fetch?: typeof fetch; timeoutMs: number }) }` — mapping per spec §8.

- [ ] **Step 1:** List Groq models via `GET https://api.groq.com/openai/v1/models` with the configured key (never print the key); choose a general-purpose chat model; set `DEFAULT_GROQ_MODEL` + catalog entry (`maxOutputTokens` from the API, prices $0, `pricesCheckedOn` today). Record reasoning for ADR-0002.
- [ ] **Step 2: Failing tests:** `request mapping` (system first, history as text, `max_completion_tokens` or SDK equivalent clamped); `response mapping` (content, usage tokens, cache 0); `null content → ""`; `finish reasons` stop/length/content_filter; `errors` 429 retry-after, 401 status, network → connection.
- [ ] **Step 3–5:** FAIL → implement → PASS. Live: `groq replies pong`, `invalid groq key → AUTH`; run `npm run test:live`.
- [ ] **Step 6:** Commit.

### Task 8: App + orchestrator

**Files:** Create `src/app.ts`, `src/orchestrator.ts`, `test/unit/orchestrator.test.ts`, `test/unit/secrets.test.ts`

**Interfaces — Produces:**
- `SYSTEM_PROMPT: string` (spec §11 content) in `orchestrator.ts`.
- `interface Orchestrator { createSession(): Session; handle(session: Session, text: string, opts?: { signal?: AbortSignal; onlyProvider?: ProviderId }): Promise<Reply> }`; `Reply` per spec §11.
- `createOrchestrator(opts: { router: Router; systemPrompt?: string; maxTokens: number }): Orchestrator`
- `interface App { config: Config; orchestrator: Orchestrator; usage: UsageTracker; router: Router; logger: Logger; providers: ProviderId[] }`
- `createApp(config: Config, overrides?: { adapters?: ProviderAdapter[]; now?: () => number; stderr?: { write(s: string): unknown } }): App` — builds real adapters only for providers with keys unless `adapters` given.

- [ ] **Step 1: Failing tests:**
  - `appends user+assistant on success` (assistant has `native`); `session unchanged on failure`.
  - `fallback notice`: anthropic 429 → notice `Claude unavailable (RATE_LIMIT) - answered by groq/<model>`.
  - `truncation and refusal notices`.
  - `secrets e2e`: config with fake keys `sk-ant-SECRET111`, `gsk_SECRET222`; anthropic fake fails with 401 whose message contains the key; groq answers; neither key string appears in `log.jsonl`, `usage.jsonl`, captured stderr, or `Reply`/error text.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit.

### Task 9: CLI

**Files:** Create `src/cli/index.ts` (entry: argv/env → exit code), `src/cli/commands.ts`, `test/unit/cli.test.ts`

**Interfaces — Produces:**
- `formatFooter(r: Reply): string` → `[claude-opus-5-5 | 120->300 tok | $0.0065 | 2.1s]`
- `parseInput(line: string): { type: "empty" } | { type: "command"; name: string; arg?: string } | { type: "message"; text: string }`
- `runCommand(app: App, state: { session: Session; only?: ProviderId }, cmd, out): "continue" | "exit"` — `/help`, `/usage`, `/use claude|groq|auto`, `/clear`, `/exit`; unknown → `Unknown command: /x (try /help)`.
- `formatError(e: unknown): string` — one line per attempt; 413 adds `conversation too long - use /clear`.
- `main(argv: string[], env, io): Promise<number>` — one-shot exit codes 0 / 1 / 130.

- [ ] **Step 1: Failing tests:** `formatFooter` exact string; `parseInput` empty/whitespace → empty, `/use groq` → command, text → message; `unknown command message`; `/use claude` sets only=anthropic, `/use auto` clears; `/clear` replaces session; `/usage` output contains today and budget; `main one-shot with fake app prints reply and returns 0`; `main with no keys returns 1 and prints both var names`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Manual checks (spec §15) with real Groq: `npm start -- "say hi"`, REPL `/use groq`, `/usage`, invalid Anthropic key fallback, both invalid → exit 1. Try `npm link`; document only if it works.
- [ ] **Step 6:** Commit.

### Task 10: Docs + final verification

**Files:** Create `docs/decisions/0001-stack.md`, `docs/decisions/0002-model-provider-registry.md`, `CLAUDE.md` (missing from disk — recreate with original content + filled conventions); modify `READ.md` §3 module list (`models/` folder note).

- [ ] **Step 1:** Write ADRs (context, decision, consequences; ≤ 40 lines each).
- [ ] **Step 2:** `npm run typecheck && npm test && npm run test:live` → all PASS (Claude live tests skipped without key).
- [ ] **Step 3:** Commit; final whole-branch review.
