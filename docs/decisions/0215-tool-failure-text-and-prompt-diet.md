# ADR-0215: A failed tool always hands the model words, and every model call carries less

Date: 2026-12-13. Status: built on `claude/project-thread-vtrllk` (draft PR), mocked tests only, not deployed.
Ask: fix the tool and routing defects the benchmark (ADR-0190) found, each with a test that failed first: E-401, E-402, E-407, E-408, E-409, E-419.

## Decisions
1. **`describeThrown` (`src/tools/registry.ts`) turns anything a tool throws into text and never throws.** An Error's message, a string, an
   object's `message`, else its JSON; a null-prototype object, null, undefined or a value whose `toString` throws get a plain sentence. Before,
   `String(e)` read "[object Object]" for a service client's plain error object and threw for a bare object, which failed the whole task (E-401).
2. **A failure's text is cut at the same 20,000 characters as an answer, with the same visible marker** (E-402). The error class is
   decided from the whole text first, so a 401 late in a long page still reads as `auth`; only what the model sees is cut.
3. **`checkout`, `login` and `sign up` are not browser words in a coding request** (E-407): they name a function or a bug there. A site's own
   name or the word browser still load the browser group; outside a coding request the broad word list is unchanged.
4. **`isSmallTalk`** (`src/brain/agent.ts`) accepts greetings and thanks with filler ("Thanks a lot!", "hey there", "hi, how are you?", "thanks, that is all"),
   capped at 60 characters; a request after the greeting, or `ok`/`great`, is not small talk, and a reply to an offer still reaches tools (E-408).
5. **The setup explanation trims the trailing full stop of each setting line** before adding its own (E-409).
6. **The always-sent prompt gets smaller** (E-419): a regex `pattern` over 100 characters is left out of a tool spec (zod checks the input when the
   call arrives; `format` stays); the built-in group lines in `load_tools` are shorter and any other group's text is capped at 160 characters
   (`shortGroup`); the list tools load with the `schedule` group and `delegate`/`team` in a new `delegation` group, each by its own words in
   `src/brain/intent.ts` (`ultracode` stays with the code tools). The default tool specs went from 18,070 to 13,760 characters.

## Not done, and why
- The server's 12,027 input tokens were not reproduced. In process the first call is 4,747 characters of system prompt and 13,760 of tools; JSON
  schema text costs about 2.5 to 3 characters a token, which alone explains much of the gap against the case's chars / 4. What the server adds
  (its own tools, MCP groups, memory and rules blocks) needs a request dump on the PC: E-419 stays open for that.
- The system prompt (4,747 characters) was not cut: its wording steers weak models and nothing here measures that offline.
- A model that needs `team` or the lists without the words in the request must call `load_tools`; the group lines say what each holds.

## Consequences
`test/unit/prompt-size.test.ts` holds the budgets (tools 14,300 characters, `load_tools` 2,300, system prompt 4,800) so the always-sent part cannot grow back unnoticed.
