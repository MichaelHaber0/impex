# ADR-0282: A small-window form of every request, for free models with a few thousand tokens a minute

Status: accepted (2026-12-16). Fixes E-255, the product half of E-420 that ADR-0221 left (a private job on a free key
gets an answer), and the measurable part of E-419. New findings E-920..E-923.

## Context
Private routing is strict by default (ADR-0109): mail, contacts and customer records go only to providers whose terms rule
out training. On a machine with free keys only, that leaves Groq: Cerebras's free tier now needs a card (never suggested,
$0 rule), keyless OVH rests until 2027-01-01, a local Ollama is often absent or too slow. Groq's free plan
(console.groq.com/docs/rate-limits, read 2026-12-16) allows `openai/gpt-oss-120b`, `gpt-oss-20b` and `qwen/qwen3.8-27b`
each 10 requests a minute, 100 a day, **8,000 tokens a minute** and 200,000 a day.

Measured in-process on 2026-12-16 (`main` febbc70, the benchmark rig, autonomy full, characters):

| Request | System prompt | Tool list | Tools | Total | Tokens at 2.6 chars |
|-|-|-|-|-|-|
| plain question, whole | 4,751 (base 3,392, autonomy 1,066, clock and notes 293) | 14,374 (load_tools 2,907, update_plan 1,840, remember 1,357, ask_michael 934, 14 others 7,336) | 18 | 19,203 | ~7,400 |
| mail step, whole (Gmail set up) | 4,757 | 22,069 (adds email 3,723, contacts 2,884, drive 1,014) | 30 | 26,942 | ~10,400 |
| plain question, small-window form | 2,381 | 4,982 | 9 | 7,441 | ~2,900 |
| mail step, small-window form | 2,387 | 9,604 | 21 | 12,107 | ~4,700 |

A single mail step was over Groq's whole minute, so the router skipped every Groq model ("the request is larger than this
model's allowance") or Groq refused it with 413; the job ended "All model providers failed". The router could already shrink
the conversation and shorten tool descriptions (ADR-0027/0028), but never the prompt or the number of tools, which are
the request's fixed part.

## Decision
1. **The caller supplies a small-window form** (`ModelRequest.compact`): the task loop builds it beside the whole request.
   - Prompt: `COMPACT_SYSTEM_PROMPT` (1,028 characters) instead of `SYSTEM_PROMPT` (3,398). It keeps every rule that guards
     Michael (decide yourself, evidence before a claim, untrusted content, no retry of a refusal, no work he did not ask
     for, no secrets, the mail-tool rule) and drops the method, the voice and the examples. The autonomy block, the group
     prompts, Michael's rule notes and the continuation note are the same blocks as in the whole prompt. Memory:
     `compactMemoryBlock` (clock, at most 8 notes in 1,200 characters with standing instructions first, every directive and
     constitution line). A prompt set by the caller (`systemPrompt`) has no small form and is sent whole.
   - Tools: the loaded groups, a fixed core (`SMALL_WINDOW_CORE`: calculate, get_datetime, web_search, fetch_url, remember,
     recall, ask_michael and the four mail tools the prompt names), update_plan, and load_tools with one 44-character line
     a group. The other ungrouped tools wait in a `basics` group that load_tools loads like any other. A tool the model
     calls without being shown still runs (the registry runs any registered tool), so a leftover call is not lost.
2. **The router picks the form per model** (`formFor`): whole above `SLIM_BELOW` (40,000 characters of room), short tool
   descriptions between `TINY_BELOW` (24,000) and that, and the small-window form below it or whenever even the short
   form's fixed part does not fit. In the small-window form each tool's description is its first sentence (at most 100
   characters) and parameter notes are left out (`tinyTools`; names, types, enums and limits stay). Groq's adapter caps a
   request at 15,000 characters until the ledger has learned the minute from Groq's own headers, so Groq gets this form
   from the first call. Claude and large-window models are unchanged.
3. **Waiting and failing.** A request that fits the minute but not what is left of it waits for the window
   (`IMPEX_MAX_WAIT_MIN`, 3 minutes a call, unchanged). One that cannot fit even in this form fails at once, and the
   failure now names the limit for every request, not only private ones: "Groq (...) cannot take a request this long
   within their free allowance per minute (it needs about 9,800 tokens; the limit is 8,000 a minute)" or "refused this
   request as too long (...)".
4. **Sizes in the usage log.** Every call's `usage.jsonl` line carries `sent: {form, system, tools, messages}` in characters
   (no content), so the server's own numbers explain its token counts.

## Consequences
- In the test that plays Groq's free tier (`test/unit/small-window.test.ts`: the real GroqProvider and app, a stub `fetch`
  with a token bucket per model, 413 and 429 as Groq words them), a private mail job used two requests of about 3,300
  tokens and finished with no wait; on `main` the same job sent 6,500-token requests, and at 2.6 characters a token it was
  refused and waited. A six-step job that uses up all three Groq models' minutes now waits for the window and finishes (28 s of waiting in the test, no call refused).
- Why three of that job's nine calls used to be refused after a wait (E-923, settled 2026-12-23): IMPEX counts a request's
  tokens from its characters and was 1.5 to 2.4 % short, and it waited for exactly that count. The router now waits until 5 %
  more is there (`COUNT_SLACK`). A refusal that says the request weighed more than that corrects the count. Such a refusal used
  to mark the model as one whose allowance comes back all at once, for good, so each later wait was the whole minute: that mark
  now needs a request that was counted right, and lasts a day. Marks saved before this are dropped.
- A small model sees fewer rules about method and voice; answers on Groq are plainer. The safety rules are unchanged.
- The compact prompt is a second text to keep in step with `SYSTEM_PROMPT`: a rule added to one must be judged for the
  other (`prompt-size.test.ts` checks that the guarding rules are present).
- Coding and website tasks on Groq still do not fit (their group prompts and tools alone are near the minute); they were
  skipped before too. That needs a larger free private window (a local Ollama on a stronger machine), not a smaller prompt.

## Limits
- Mocked only. No Groq key in the cloud container. The live check is on the owner's PC (see the PR): strict private
  routing, Groq key only, the mail question, then read `data/usage.jsonl` for `sent.form: "tiny"` and the tokens.
- E-419's 12,027 tokens were not one call (settled 2026-12-23): `reply.tokens` adds up the whole task, and that question is two calls
  (the question, then the answer from the calculator's result), about 6,000 each. A booted `serve.ts` against a stub model sends 18,089
  characters first: prompt 3,683, tools 14,374 (`load_tools` 2,937, `update_plan` 1,870, `remember` 1,387), question 32.
- Groq's free plan also allows only 100 requests a day per model; a long day of mail jobs runs out of requests before
  tokens. The ledger learns that limit from the headers; nothing here changes it.
