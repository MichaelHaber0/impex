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
| A run that a new mail starts, and what it tells him | always: sender, subject and first words are in it |
| What a command showed that failed or was cut off | it read a private file. A read that threw (no such file) showed nothing |
| A summary, an alert about a goal, "what else can you improve?", an idea IMPEX carried out by itself, a question that waits for his yes | it repeats or names something private |
| A project folder (title, objective), the progress and checkpoints a model wrote there, a project's notes | a private task wrote them. What code records of itself is file names and counts, and stays ordinary. A copy of a project that IMPEX makes to try it keeps every mark, also those of its files, and they go with it |
| What he is shown without a model: `/goals`, `/ops`, `/list`, `/today`, `/automations`, the question whether IMPEX may act, the step in "Still working on that" | it names a private thing: then his inline reply to it is private. Another request that starts beside a private task is not told the step |
| One of his rules with an address or a phone number in it | always: listed, lifted or given as a reason in full, it makes the conversation private; without those, or in the prompt, it is ordinary |
| The note to the model after "stop reminding me about ..." | never: it names a private reminder only by its number |
| `data/log.jsonl`, which any conversation may read | never: of a private task's failed call it keeps the kind of failure, not the words |
| Everything else in IMPEX's own `data/` | a command or a file tool shows it, unless it is on a fixed list (events, counts, limits, programs, copies of the source). A file that list does not know is private |

Search words of a private task are not sent to Exa, neither by `web_search` nor by Exa's own tools, and its text not to MyMemory,
whose terms say that it stores "any segment submitted ... on a long term basis, whether it's public or private" (read 2026-12-24).

A name is what tells whom a private text is about. An address counts as one too ("dana.whitlock84@..."), and a name that a mail
writes small in an address, a link or a file name stays a name.

**The mark must not break the way back.** Older versions read a project folder's `meta.json` strictly and refuse one with a field they do
not know, so its mark is an empty file named `private` beside it; every other store ignores a new field. Tried with 04699b35, 1c32542e and
77cef791: old, new, old again, nothing lost. A PC or server on an older version drops the mark of what is handed to it.

## Added 2026-12-24: which files a command shows
A path in a command was looked for as a word. A wildcard, `grep -rh`, `find -exec cat`, `cat "$f"`, `D=shop; cat $D/notes.md` or a copy under
another name were missed, and `rm notes.md` or `echo see notes.md` counted. `src/models/command-files.ts` now reads the command the way bash or
PowerShell would, without running anything: folders it goes into, variables, loops, pipes, `xargs`, `find`, quoted code of python, node,
perl and other shells, what a program only lists or counts, and what is copied, moved, renamed or packed. What cannot be known counts as
shown. The new place of a private file gets the mark when the file is there and was changed by that command.

Measured by really running random commands in bash on folders with private and ordinary files (the reviewer's generator and a second one with
98 other kinds): 3,600 commands, 1,088 show a private file, none missed, 36 marked for nothing. On the 1,750 of them that were also
tried on 77cef791: 170 of 534 missed (23 of them wildcards and copies, written down as limits then) and 162 marked for nothing before, 0 and 15 now. Strange texts of up to 100,000 characters take at most a quarter of a second.
PowerShell has a table of 58 commands and ten ways to copy or move, which GitHub's Windows runner runs for real; no random ones.

What the model words itself in a chat that has read his mail is private too: code cannot tell what it took from there. So a goal
started in such a chat runs on private-safe models only; started in a new chat it runs on all of them.

## Consequence, wanted
With strict routing (the default) and no private-safe model set up, work on Stripe, HubSpot, Notion and the like is now stopped before
it starts, with the free ways to fix it, as mail already was. The switch is unchanged: private routing on the Models page.

## Left out, on purpose
- The screen (`screenshot`, `screen_read`): it can show anything; marking every look would take most models away from PC work.
- Other text he types: guessing what is delicate would miss some of it and cost him most free models. He can say it is confidential.
- Code, web pages, pictures.
- What a program opens by itself: `npm test`, a script with paths of its own, `sqlite3` asked for a table. A file taken out of an archive that
  the private task did not make itself.
- A name inside a rule that is not an address, a domain or a "never mention" name.
- What a private task asks a service that is not a model: search words at DuckDuckGo and Bing (without them it could look nothing up), a
  place or a route at OpenStreetMap, the description of a picture at Pollinations.
- Descriptions of tools he had IMPEX write, titles of its suggestions and of improvements, and the research ledger.

## Verified
`private-paths-e93.test.ts` (24 tests), `command-files-e93.test.ts` (6), `voice-private-e1481.test.ts` (14), `private-kept-e1498.test.ts` (33),
`web-search-e95.test.ts` (10): fake models, stub services, temporary files, real commands; the window and the call page also in headless
Chromium with stand-in voices (by hand, 2026-12-22). The independent review's 53 scripts find no leak on the last code. In 40 of its random
lives (727 messages, 230 private facts) no fact got out and 19 marks were not needed: all of them words the model had put together itself in
a chat that had read his mail. Nothing here ran against a real service, model or voice.
