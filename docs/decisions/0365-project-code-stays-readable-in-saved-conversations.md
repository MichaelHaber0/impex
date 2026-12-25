# ADR-0365: A project's own code stays readable in a saved conversation

Status: accepted (2026-12-22). E-1560. Narrows E-457 of ADR-0284 for one kind of text.

## Context
A conversation is saved with everything that could be a credential blacked out. The rule for a named value ("key = ...") also hits ordinary code:
`const key = a.slice(2);` was saved as `const key = [REDACTED]);`. After a restart, and in every later session of a goal, that copy is what the
model reads. In one live goal 18 readings of its own program and two of its own calls had the bar in them.

## Decision
`src/memory/saved-form.ts` tells whose text a message is. The text of a project's own files and of a run of them (the calls and answers of `workspace_*`,
`site_*` and the code tools) keeps lines that only look like a named value: the same text lies unmasked on the same disk. Known secrets (the values in
`.env`), key shapes, logins in addresses and tokens that look generated are blacked out there too. Everything else keeps the strict rule: commands and
their output, web pages, mail, other files of the computer, and the talk itself.

## Limits
A password written as a plain word in a project file is in the saved conversation as it is in the file. The recorder's archives
(`src/sessionlog/`) keep the strict rule.
