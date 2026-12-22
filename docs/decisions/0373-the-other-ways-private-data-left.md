# ADR-0373: the other ways private business data reached a model that may train on it

Date: 2026-12-23. Status: accepted (draft PR). Issue: E-93. Completes ADR-0109, which marked mail, contacts and Business OS records.

## The gaps, reproduced on main 04699b3
Eleven of the thirteen tests written first (`test/unit/private-paths-e93.test.ts`) failed before the change. Where a test runs a whole task
with a Gemini and a Groq key, Gemini, whose free terms allow training, got the text.

## Decision: what is private, always judged by code
| What | Private when |
|-|-|
| A connected service (MCP server or official API) | IMPEX answers with his key or sign-in, unless the catalogue says it holds designs, code, hosting or public data (`notPrivate`). A service IMPEX does not know is private |
| A local MCP server | `impex.mcp.json` hands it a `${VAR}`, or says `"private": true`; `"private": false` lifts it |
| A page in his own browser | the address the browser reports is his mail, calendar, files, chats, customers, shop or bank (a fixed list, `src/models/private-data.ts`), or a site he connected by signing in |
| A file | a task that held private data wrote it, or a business tool read it (by path, `data/private-files.json`); it is saved mail, a contact card or a calendar; it is a table whose shown rows hold an email address or phone number. A web page, program, picture or `package.json` never is |
| His own message | he says so ("this is confidential", "between us:", "don't share this with anyone"), or it holds a card or IBAN with right check digits, a US social security number, a password or a PIN |
| What his PC reports for `pc_do` | the PC's task held private data (`Reply.private`) |
| `email_accounts` | always |
| His own model endpoint | may take private data only with `IMPEX_CUSTOM_PRIVATE=on`: a local address can be a proxy to a cloud model |

His rules go into every prompt, so there an address, a phone number, and the names a rule is about are left out; the code that
enforces the rule reads the whole one, and a private conversation shows it whole. Lessons and "similar requests" from a private task
appear only in a private conversation, like the memory notes since ADR-0184.

## Consequence, wanted
With strict routing (the default) and no private-safe model set up, work on Stripe, HubSpot, Notion and the like is now stopped before
it starts, with the free ways to fix it, as mail already was. The switch is unchanged: private routing on the Models page.

## Left out, on purpose
- The screen (`screenshot`, `screen_read`): it can show anything; marking every look would take most models away from PC work.
- Other text he types: guessing what is delicate would miss some of it and cost him most free models. He can say it is confidential.
- Skills he accepted (he read them), code, web pages, pictures.
- A copy a command makes under a new name, and a wildcard. A name inside a rule that is not an address, a domain or a "never mention" name.

## Verified
`private-paths-e93.test.ts` (17 tests, fake models, stub services, temporary files) and the neighbouring suites. Nothing here ran against a real service or model.
