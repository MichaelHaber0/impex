# ADR-0355: working inside the free limits on the owner's line and the public line

Date: 2026-12-22. Status: accepted (draft PR). Issues: E-1360 to E-1370. Builds on ADR-0028, 0102, 0175, 0282.

## What was measured (server and PC logs, read only, 2026-12-18 to 12-22)
- Owner's line: 7 tasks failed on a limit in four days, all with private data. Two were a 17-character message in a
  conversation that had loaded six connector groups: about 50,000 characters of tools went along, and no free private model
  takes that (Groq: 8,000 tokens a minute).
- About 48 unattended runs a day used up the small daily allowances (Gemini flash 20 each, OpenRouter 50 together) before the
  owner wrote. OpenCode Zen's six models refused all of about 109 calls, LLM7's gemma all of 213, Pollinations 43 a day.
- Public line: no limit message has been shown to anyone yet (one account). Three faults were waiting in the code.

## Decisions
1. **Tools give way first (E-1360).** In the small-window form, loaded tool groups are kept whole from the last used backwards
   while they fit; of the newest one, tools that do not fit keep their name and line. Older ones can be loaded again.
2. **A limit on the reply is not a limit on the request (E-1361).** Groq's "output tokens per minute" is kept apart; the same
   model is asked again once with a reply that fits, and the cap is remembered.
3. **A model that never answers is asked once a day (E-1362).** Eight refusals in a row over six hours, and no answer for a day: the
   rest doubles from an hour to a day. One answer ends it. Zen's refusal rests all its models.
4. **What a provider said it refuses is not sent (E-1363):** Pollinations over 14,000 characters, `reasoning_effort` to LLM7.
5. **Cached tokens at Groq are not counted against its day (E-1364),** as its documentation says.
6. **Background work leaves half of every small daily allowance to the owner (E-1365).** An allowance of 100 requests a day or
   less counts as small. Past half, such a model is tried last by background work, never blocked: an allowance nobody uses is worth nothing.
7. **Public line: a model that refuses a request is left for that turn (E-1366);** before, it was asked six times and the user
   read "I couldn't produce an answer". **What goes to Groq is fitted to 17,000 characters, and the tool list counts when a
   model is picked (E-1367).** New provider files propose 90 requests a day for each Groq model, not 900 (E-1368).

## Checked live (PC, branch code outside the installed IMPEX, real Groq key, made-up text, 2026-12-22)
Six tool groups (68,852 characters of tools), marked private: gpt-oss-120b answered with 3,744 input tokens, qwen3.8-27b with
4,037. The refusal of E-1361 did not come up in that run, so that path is mocked only, like the rest.

## Not done, on purpose
No second account, no key rotation across accounts, no scripted web chats: each breaks a provider's terms. No paid model.

## What stays limited at $0
Private data may go only to providers that do not train on it: today Groq (100 requests and 200,000 tokens a day for each of
three models, 8,000 tokens a minute). A long private job can still run out. Cloudflare Workers AI (free account, no training)
is supported and would add a second private route; it needs the owner's token and account id.
