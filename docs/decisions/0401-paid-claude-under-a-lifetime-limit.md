# ADR-0401: Claude Opus 5.6 and Sonnet 5.6 on the owner's organization key, never $100 in total

Date: 2026-12-24. Status: accepted (draft PR). Issues: E-1890 to E-1895. When the two models are asked: ADR-0402.
Changes the $0 rule (ADR-0094, E-85, E-89) for these two models and for nothing else.

## What the owner asked (2026-12-23)
"give IMPEX models Opus 5.6 and Sonnet 5.6 but make the usage always low ill give u an API key make sure it dosent reach $100 in
usage ever and uses the lowest amount posbbile but can still run the models and reserve those models for when IMPEX deems them
neccesary (mainly for coding and very hard tasks)"; "make sure these api credits are not my personal api credits in claude but
only the orginization credits".
Read as: $100 is a total for good, not a month's; it holds for the PC and the server together; it covers his own use only, never the
public line.

## Decisions
1. **A lane of its own, not the router.** `src/models/paid/` is the only code that can reach these models; the router never sees
   them, so no fallback, setting or budget can lead there. `IMPEX_DAILY_BUDGET_USD` was not extended: it opens every priced model,
   counts a call after it was made, and forgets at midnight.
2. **One door (`gate.ts`).** Every request leaves through one `fetch`. It lets out only a message to one of the two models in a form whose
   worst cost can be computed (one token per byte, dearest cache write, the longest reply, 10% for a US-only workspace); a field it does
   not know (server tools, a longer cache, fast mode, a fallback model) stops the request. No retries.
3. **Counted before it is sent (`spend.ts`).** `data/claude-spend.jsonl` only grows. A call is written down at its worst cost and flushed to
   the disk, the list is read again, and only then the request leaves; the real cost from the reply's `usage` replaces the worst one
   afterwards. A crash or a lost reply leaves the worst cost counted. Two programs asking at once see each other's line, without a lock.
   A list that is missing, shortened or unreadable allows nothing; a damaged line counts as the dearest call. A list that lost its
   beginning is put together again from the other machine's lines and every line of its own that can still be read.
4. **The limits (`src/config/paid.ts`).** No setting raises them, and IMPEX's own tools cannot change the file (`SAFETY_CODE`).

   | Limit | Amount |
   |-|-|
   | PC, for good | $49 |
   | Server, for good | $40 |
   | Both together, for good | $89 |
   | One machine in a day | $2 |
   | One call, at worst | $1.60 |
   | One task, each model | `IMPEX_TASK_BUDGET_USD` ($0.50) |

   Each machine has its own share, so the total holds while they cannot reach each other, and even if both believed to be the PC
   ($98). Prices nobody has checked for 180 days count double.
5. **Whose credits.** The key lies alone in `data/paid-claude.json`. It is never taken from `.env`, the environment, the vault, a chat or a
   Claude sign-in on the machine; a sign-in token or an admin key is refused by its form. He enters the key together with the
   Organization ID. Claude is asked free of charge (`GET /v1/models/<id>`) whose key it is, once per run before the first paid call; the
   header `anthropic-organization-id` of every reply is compared too. Another organization, a refused key or a call dearer than its
   worst case switches both models off on both machines and tells him; only his press of the switch, which asks again, brings them back.
6. **Two machines, one count (`src/cli/sync-claude.ts`).** Over the SSH link of the memory sync the PC reads the server's list and key file and
   leaves its own beside them; the server takes them in by itself. Lists are joined line by line, each with its own id, so nothing
   counts twice and an old copy put back gets its lines back. The later change of the key wins, and of two at the same moment the one
   that stops. A machine that belongs to a pair spends nothing before it has seen the other's list once. The PC keeps a second copy in
   `~/.impex`.
7. **Where he enters it.** IMPEX window, Models page, "Paid help from Claude". A Claude key sent in a chat goes to no model, is not
   stored and is not taken over. The router takes one out of every text on its way to a free model, whatever printed it.
8. **Reports.** `cost_report`, `/v1/costs`, the status page and the Models page name what the two models cost on a line of their own. It is no
   breach of the $0 budget; any other paid model still is.

## Left out on purpose
- The Usage and Cost API of Anthropic: it needs an admin key, which could change his organization.
- Only a spending limit at Anthropic: it is monthly and set by hand. It is recommended as a second ceiling, with a small prepaid
  credit and auto-reload off.
- Server-side `fallbacks`: they bill a second model for one call.

## What it cannot promise
- Not counted, because IMPEX cannot see it: tax, another program using the same key, a copy of the data folder run elsewhere.
- The count starts again only if both data folders and the copy in `~/.impex` are lost and the key is entered anew (E-1895). A PC set up again
  without its server link takes the server's share for itself. In both cases the prepaid credit is what stops.
- An organization linked to his own Claude plan can hold that plan's monthly credits, and Claude spends those first; no reply says
  which credit paid. He has to use an organization whose Billing page shows no "Promotional credits".
- Opus 5.6 needs 30 days of data retention at Anthropic. Its terms forbid training on API content.
- A switch thrown on the server reaches the PC within 15 minutes; the other way it takes seconds.
- After 2027-06-21 the prices count double until somebody checks them (E-1893).

## Checked
Mocked: 248 tests against a stand-in for Claude's API in the shape of its documentation (read 2026-12-23), six of them over real
connections on one computer; a real second IMPEX process for the exchange, a real headless Chrome for the box. The code was broken on
purpose in 469 places (count and gate 175, the rest 294). The tests notice every one but four: two wordings that only the type check
holds, and two that change nothing he could see (the time limit of the SSH call, a variable cleared too late in `key.ts`).
Not verified: anything live (E-1892). No key was used, so no paid call was ever made.
