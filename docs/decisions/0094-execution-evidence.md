# ADR-0094 — The runtime, not the model, decides what happened

Date 2026-12-02. Status accepted. Branch `feat/execution-engine`. Measured by `npm run eval:reliability`
(`evals/reliability.ts`, 30 scenarios A to I of the overhaul brief).

## Problem

The reliability evaluation runs the real application (createApp, orchestrator, agent loop, governor, stores) with
scripted models that behave like weak models in real use. On main 61d3067 it passed 14 of 28 and let 7 of 10 false
completions through: a failed CRM call reported as "created", a refused email as "on its way", a lost refund
response as "issued", a failing campaign as "went out", code as fixed while its tests failed. Other failures:
a hung tool hung the task, a 503 service was called 8 times in one task, an MCP order was placed again after a
restart, an API key was saved to long-term memory, a corrected fact sat beside the stale one, and a free-model
outage said "All model providers failed" without saying a paid model was held back.

Root cause, common to most: the outcome of a step was known to the runtime (an error, a denial, a lost answer), but
nothing compared it with the final answer. The existing verifier checked first-person claims with word patterns,
which a passive sentence or a claim after another change slips past. Outcomes were binary (ok or error), so a lost
answer to an action looked like any other error.

## Decision

1. **Tool outcomes by code** (`src/tools/outcome.ts`, `src/tools/registry.ts`). Every error is classified:
   transient (not sent: refused, DNS, 429, 503), ambiguous (may have been sent: socket hang up, reset, 502, 504,
   timeout), auth, invalid, permanent. An action (not read-only) with an ambiguous error has outcome **unknown**
   (`ToolResult.unknown`) and the model is told not to send it again. Advice for each class follows the error text.
2. **Bounded recovery in the registry.** Read-only calls with a transient or ambiguous error are made again twice
   (250 ms, 750 ms). Actions are never repeated by the runtime. Every call has a time limit (`Tool.timeoutMs`,
   default 15 min, longer when the input asks for `timeout_s`); on timeout the call's signal is aborted.
   A per-service circuit breaker (an MCP server's tools share one) opens after 3 temporary failures in a row, for
   60 s, then allows one trial call.
3. **Evidence-based completion** (`src/brain/evidence.ts`). Before an answer goes out, the step records are compared
   with it: an action that failed, was refused or has an unknown outcome, and that no later success settled (the
   same tool succeeding after a corrected input, or the same call succeeding), is listed after the answer under
   "Not done, from IMPEX's own record of this task", and the task is `incomplete`, not `done`. Code changed
   (`edit_code`, `write_code`) is done only after a passing check after the last change; every task (not only Deep
   code) that changed code is sent back once to run its checks. No model call; nothing the model wrote is trusted.
4. **No replay of unknown actions.** `noReplay` now remembers a success or an unknown outcome, not a clear failure
   (a 503 before the request was taken did nothing, so the same call may be made again). Non-read-only MCP tools
   are `noReplay` (not UI-control servers, where clicking "Next" twice is two steps). The open-task journal records
   the action in flight (`t: "inflight"`), so the restart report says which action's outcome is unknown.
5. **Memory.** Credentials never enter general memory (`containsCredential`, `CREDENTIAL_REFUSED`, enforced in the
   store). A new fact with the same subject and verb and another value (office "in Boston" then "in Austin")
   retires the older note (`supersededBy`): kept for the record, never shown in prompts or search. Instructions are
   only replaced on purpose. Conservative on purpose: "is Anna" and "is 7" are two facts, "likes" holds several.
6. **Budget.** When only free models may answer, a failure says that paid models were held back and why. Per-use
   paid services outside the model budget (Twilio SMS, ElevenLabs) are off at a $0 daily budget unless named in
   `IMPEX_PAID_SERVICES`; config warns when their keys are set but they are off.

## Corrections after an independent review (same day)

An independent review of the branch found five real defects. Each one now has a test in
`test/unit/execution-evidence.test.ts` (one per finding) or `test/unit/agent.test.ts`.

1. **Replay after an error that may have acted.** `noReplay` now leaves a call free to run again only after a
   failure that certainly did nothing (`certainlyNotDone`: transient, invalid or auth). Every other error counts as
   attempted, as it did before this branch, including errors the classifier does not know. Several errors are now
   classed as lost answers: `fetch failed` (unless the cause says no connection was made), "exited",
   "terminated", internal error, 500, JSON-RPC -32603, and "unconfirmed". The pre-send causes (ECONNREFUSED,
   ENOTFOUND and similar) are checked first. A status code counts only next to "HTTP", "status" or "code", so
   "Order #503" is not a 503. A rate limit is checked before a 403 is treated as a sign-in problem. A Playwright
   locator timeout, and the runtime's own "Invalid input", are `invalid`: nothing happened.
2. **Breaker.**
   - A missing host (ENOTFOUND, EAI_AGAIN) does not count against a service.
   - An answer of any other kind (bad input, a refusal) closes the breaker.
   - A tool that reaches many services names the one for each call with `Tool.serviceFor`. `fetch_url` uses the
     host, so one dead site never holds back the others.
   - After the pause, one trial call goes through and the rest wait. A stopped trial gives its slot back.
3. **Settling.** A failure is settled only by a later success of the very same call, or by a later success of the
   same kind of action on the same target (to, path, id, url and similar fields). A read never settles an action.
   An unknown outcome is settled only by a later success of the identical call. One exception (E-888, 2026-12-23):
   a command that only waits or looks (`src/shared/inert-command.ts`: a sleep, `ls`, `cat`, `git status`) leaves nothing behind,
   so whatever was looked at after it settles it; a send or a payment after it does not. A goal uses the same rule.
4. **False "incomplete".**
   - Only changes to source files need a passing check. A README or an HTML page does not.
   - `write_code` and `edit_code` on the same path settle each other.
   - An action Michael declined is named in the note, but the task can still be done.
   - Check runs are judged by the code check, so a failed check is not listed twice.
5. **Memory.** Only single-valued claims retire an older note: an office, an email, a favourite thing, a spouse
   with is/was, or someone living or working in or at a place. "Is vegan" and "is Israeli" both stay.
   `MemoryStore.current()` is what lists and searches show. A restated old note leaves a tombstone.

The smaller findings were fixed too:
- The memory credential guard no longer refuses a boarding pass or a code name.
- `pc_do` (21 min) and `ask_michael` (no runtime limit) keep their own waits.
- The pause after a read retry removes its abort listener.
- A third-party tool's error is described by its class, not quoted, in the note.

## Consequences

- Evaluation: 30 of 30 (28 original plus 2 multi-user isolation scenarios), false completions 0 of 10. These are
  scripted-model scenarios: they prove the runtime's guarantees, not model quality.
- Answers can carry a short runtime note that repeats what an honest model already said. Accepted: the note is the
  record, the model's text is an account.
- A code edit in a project without tests ends `incomplete` with "no test or typecheck ran". Accepted: that is true.
- The breaker is per registry (one per app process; the public assistant builds one per message), not persisted.
- Exactly-once is not claimed for external services: unknown outcomes are reported, not resolved. Reconciliation
  (reading the external state before a retry) is left to the model with the advice text, or to the tool.
- Interfaces other threads can adopt: `classifyError`, `createBreaker`, `ToolResult.unknown`, `Tool.timeoutMs`,
  `taskEvidence`/`evidenceNote`, `OpenTask.inflight`. The universal-workspace thread adds `Tool.contained` to the
  same interface (ADR-0093); the two changes touch different lines.

## Addendum 2026-12-03: citations are compared with fetched pages by address, not by spelling

The check "the answer cites a URL without a successful source fetch" (`unsupportedCitations`, `src/brain/verifier.ts`)
rejected answers whose page *was* fetched. Root causes, each reproduced first:

- The source list held only the address a page finally *landed on*. `fetch_url` follows redirects (http to https,
  `/notice` to `/notices/2026/`), so an answer citing the address the model asked for was called invented.
  Now the asked-for address is a source too (`agent.ts`, where the step's `source` is recorded).
- A task continued with "continue" started with an empty source list. Pages it read before are now taken from the
  tool's own receipt line (`fetchedBefore`: the last `Source URL:` line of a successful `fetch_url` result).
- The URL reader stopped at `)` and `]` and did not remove trailing `*`, `_`, `:`, `'` or `…`, so bold or
  parenthesised addresses (`**https://…**`, Wikipedia `Function_(mathematics)`, `[https://a](https://a)`) were read
  as different addresses. Each match is now tried in its plausible readings; a markdown link counts as two citations.
- A trailing slash on a path made `/guide` and `/guide/` different. The comparison (`citationKey`) ignores the
  fragment and a trailing path slash; scheme, host, port, path and query stay exact.

Unchanged: an address that no fetch in the task retrieved is still refused (also inside markdown), and a search result
alone is still not a source. Tests: `test/unit/verifier-citations.test.ts`, two cases in `test/unit/agent.test.ts`;
`npm run eval:reliability` gains `a-redirected-page-can-be-cited-by-the-address-that-was-fetched` and
`an-invented-citation-is-still-rejected` (33 scenarios). The egress proxy path was checked and is not a cause: it
returns the same receipt, and `fetch_url` records its source after the proxy exactly as without one.

## Addendum 2026-12-03: a 503 no longer frees an action to run again (E-25)

**Decision reversed.** This ADR classed HTTP 503 and "service unavailable" as `transient` ("refused before the
request was accepted"), and `certainlyNotDone(transient)` let a `noReplay` action be called again. Two tests pinned
that on purpose. OpenCode's audit (PR #29, "P0-1", ISSUES E-25) showed what it costs: a `consequential`, `noReplay`
`send_money` whose call met `HTTP 503 Service Unavailable` ran **twice** when the model repeated it, and the task was
not reported as unknown. Reproduced on `main` 4f946f5 before the fix (`runs` 2, expected 1).

Why the old reading was wrong: a 503 does not prove nothing was taken. Gateways answer 503 *after* forwarding
(Envoy's "upstream connect error or disconnect/reset before headers", a load balancer whose target closed
mid-request), and an origin can take the work and fail while answering. For a read that only costs a retry; for a
payment it is a second payment. Only a refusal that provably came before the work frees a repeat: no connection
was made (`ECONNREFUSED`, `ENOTFOUND`, `EAI_AGAIN`, `ENETUNREACH`, `EHOSTUNREACH`), or a rate limiter turned the
caller away (429, "rate limit", "too many requests"), plus bad input and refused credentials as before.

What changed (`src/tools/outcome.ts`, `src/connections/api.ts`):

- 503, "service (temporarily) unavailable" and "upstream connect error" are `ambiguous`, like 500/502/504. For an
  action (`risk` not `read_only`) the result is `unknown: true` with "Outcome unknown ... Do not send it again; check
  whether it happened", the replay guard blocks the identical call for the rest of the task (and after a restart, via
  `actionAttempted`), and the task cannot be `done`.
- Read-only calls are unchanged in effect: `ambiguous` is `retryable`, a 503 still counts toward the circuit breaker,
  and reads keep the "temporary failure" advice they had.
- The API connection tools (`<name>__write`, `<name>__request`: Stripe, Square, Wise and the rest) said "could not be
  reached" for every network failure, including a 30 s time limit or a reset *after* the body was sent, which read as
  `permanent` (never sent). `noAnswer()` now names the cause: a connection that was never made says "could not be
  reached (ECONNREFUSED)" (`transient`); anything else says "did not answer ... may have reached it" (`ambiguous`).
  A 2xx write whose body broke off is reported as done (the status said it was accepted), not as a failure.

Idempotency keys were considered and **not** added: the runtime never repeats an action itself (only reads are
retried), and the in-task replay guard and the restart journal already stop the model or a resume from repeating
one, so a key would protect no path that is open. Its real use would be letting a re-send double as the check after
an unknown outcome; that needs per-provider support (Stripe `Idempotency-Key`, Square's body field, Wise's own
header, 24 h windows) and is left for when a money API is used live.

Not changed: whether IMPEX resolves an unknown outcome on its own (still the model's check, with the advice text),
and the model router's own 503 handling (`src/models/errors.ts`), which retries model calls, not actions.

Tests that fail without the change: `test/unit/payment-replay.test.ts` (OpenCode's P0-1 copied unchanged, plus the
classification, registry and API-tool cases), and `npm run eval:reliability` scenario
`payment-answered-503-is-not-sent-twice`. Changed with this reason: `agent.test.ts` "an action that failed in a way
that may have acted..." (503 now 1 run; 429 and ECONNREFUSED added at 2) and three assertions in
`execution-evidence.test.ts` (503 is `ambiguous`; the "refused before acting" example is now a 429).

## Addendum 2026-12-05: paid tools go through the same rule, which no budget opens (E-85, E-89)

Point 6 covered SMS and ElevenLabs, which are wired in `src/app.ts`, but not `ask_chatgpt`: an `OPENAI_API_KEY` added
a granted tool that billed the OpenAI API on every call at a $0 budget, with no question on `auto` or `full`. The rule
now lives in one place, `src/config/paid.ts` (`PAID_SERVICES`, `paidAllowed`, `paidRefusal`): a service that bills per
use runs only when `IMPEX_PAID_SERVICES` names it (`sms`, `elevenlabs`, `openai`). A
tool that bills declares `paid: <service>`; the tool registry refuses its call before hooks, guards, grants, approvals
or autonomy are considered, and fails closed (a registry not given the check refuses every paid tool; sub-agent
registries inherit the parent's through `inheritedLimits`). `validate` fails for such a call, so nobody is asked to
approve something that cannot run. `ask_chatgpt` is not offered at all unless allowed, and config warns when its key
is set but it is off. The ChatGPT subscription the executive controller uses (Codex CLI sign-in) is untouched: its
children never receive an API key (`childEnv`). Changed from point 6 (E-89, owner 2026-12-05: "Nothing goes above
$0"): a daily budget above $0 no longer switches these services on. The budget meters paid models in the router;
nothing meters SMS, ElevenLabs or the OpenAI API, so a budget could not bound them. The refusal the model sees does not
name the setting, so a model does not turn it into a question for Michael. Tests: `test/unit/paid-services-e85.test.ts`,
`npm run eval:reliability` scenario `paid-tool-at-zero-budget-never-bills`.
