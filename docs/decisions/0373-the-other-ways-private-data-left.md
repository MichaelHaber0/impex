# ADR-0373: the other ways private business data reached a model that may train on it

Date: 2026-12-22, amended 2026-12-24. Status: accepted (draft PR). Issues: E-93, E-1481, E-1498. Completes ADR-0109, which marked mail, contacts and Business OS records.

## The gaps, reproduced on main 04699b3
Eleven of the thirteen tests written first (`test/unit/private-paths-e93.test.ts`) failed before the change. Where a test runs a whole task
with a Gemini and a Groq key, Gemini, whose free terms allow training, got the text.

## Decision: what is private, always judged by code
| What | Private when |
|-|-|
| A connected service (MCP server or official API) | IMPEX answers with his key or sign-in, unless the catalogue says it holds designs, code, hosting or public data (`notPrivate`). A service IMPEX does not know is private |
| A local MCP server | `impex.mcp.json` hands it a `${VAR}`, or says `"private": true`; `"private": false` lifts it |
| A page in his own browser | the address the browser reports is his mail, calendar, files, chats, customers, shop or bank (a fixed list, `src/models/private-data.ts`), or a site he connected by signing in |
| A file | a task that held private data wrote it, or a business tool read it (by path, `data/private-files.json`; another file of that name is not meant, and a bare name in a command counts where the command runs); it is saved mail, a contact card or a calendar; it is a table whose shown rows hold an email address or phone number. A web page, program, picture or `package.json` never is |
| His own message | he says so ("this is confidential", "between us:", "don't share this with anyone"), or it holds a card or IBAN with right check digits, a US social security number, a password or a PIN |
| What his PC reports for `pc_do` | the PC's task held private data (`Reply.private`) |
| `email_accounts` | always |
| His own model endpoint | may take private data only with `IMPEX_CUSTOM_PRIVATE=on`: a local address can be a proxy to a cloud model |
| Words to be spoken (E-1481) | they share five words in a row with an answer made with private data |

Speech is asked for by the window, Telegram, iMessage and calls, which pass on only a sentence. Private ones are spoken by a program on
this computer, Cloudflare or Groq (their terms rule out training), never by the helper `scripts/speak.py --serve`, which asks Microsoft's
online voice first, nor by ElevenLabs. The window and the call page then use only a voice that runs on the device itself.

His rules go into every prompt, so there an address, a phone number, and the names a rule is about are left out; the code that
enforces the rule reads the whole one, and a private conversation shows it whole. Lessons and "similar requests" from a private task
appear only in a private conversation, like the memory notes since ADR-0184.

## Added 2026-12-24: what a private task leaves behind (E-1498, review of PR 207)
Another conversation, or a run weeks later, read it and sent it to a model that may train on it. The mark now goes on the thing itself,
in its file: it survives a restart and is gone with the thing (`src/models/private-data.ts`: `keptPrivate`, `showsKept`, `sincePrivate`).
| What | Private when |
|-|-|
| An inline reply or a reaction to something IMPEX said | IMPEX said it with private data, also as a report, an alert or a text to his phone |
| A list entry, a note, a reminder or scheduled task (also one the PC hands to the server), a goal (also there), a workflow | a private task wrote it. Words he dictated in that very message stay ordinary ("put milk on my list"), unless they repeat a name or a number of the private part |
| A skill, or a proposal for one | a private task wrote it; accepted, it keeps the mark. Other conversations are told only how many there are |
| An old message that `recall_past` finds | the conversation had held private data by then; what was said before it stays ordinary |
| The calendar | always |

Search words of a private task are not sent to Exa, and its text not to MyMemory, whose terms say that it stores "any segment
submitted ... on a long term basis, whether it's public or private" (read 2026-12-24).

What the model words itself in a chat that has read his mail is private too: code cannot tell what it took from there. So a goal
started in such a chat runs on private-safe models only; started in a new chat it runs on all of them.

## Consequence, wanted
With strict routing (the default) and no private-safe model set up, work on Stripe, HubSpot, Notion and the like is now stopped before
it starts, with the free ways to fix it, as mail already was. The switch is unchanged: private routing on the Models page.

## Left out, on purpose
- The screen (`screenshot`, `screen_read`): it can show anything; marking every look would take most models away from PC work.
- Other text he types: guessing what is delicate would miss some of it and cost him most free models. He can say it is confidential.
- Code, web pages, pictures.
- A copy a command makes under a new name, a wildcard, and `git show HEAD:name`. A name inside a rule that is not an address, a domain or a
  "never mention" name.
- What a private task asks a service that is not a model: search words at DuckDuckGo and Bing (without them it could look nothing up), a
  place or a route at OpenStreetMap, the description of a picture at Pollinations.
- Descriptions of tools he had IMPEX write, titles of its suggestions and of improvements, and the research ledger.

## Verified
`private-paths-e93.test.ts` (18 tests), `voice-private-e1481.test.ts` (14), `private-kept-e1498.test.ts` (22), `web-search-e95.test.ts`: fake
models, stub services, temporary files; the window and the call page also in headless Chromium with stand-in voices (by hand, 2026-12-22).
The independent review's scripts find no leak on the last code. In its 60 random lives 25 marks were not needed: all of them words the
model had put together itself in a chat that had read his mail. Nothing here ran against a real service, model or voice.
