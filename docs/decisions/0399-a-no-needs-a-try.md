# ADR-0399: "I can't" needs a try, "I did" needs a deed

Status: accepted (2026-12-24). Builds on ADR-0094 (evidence), ADR-0345 (claims on the public line). Issue E-1845.

## Context
Small free models say "I can't do that" for things IMPEX has a tool for. In a live round of 44 everyday texts on the public line, 10 of
the 13 that needed a small program, a picture or a special file were refused or answered wrongly.

## Decision
1. A fixed rule (`src/shared/denial.ts`) reads whether an answer says no to what was asked. It knows a refusal for safety, a "no" that is
   the answer to a question, and a limit that is really there, and leaves those alone.
2. If nothing that fits was tried, the model gets the answer back **once**, with the tools that fit offered and named. The note is
   IMPEX's own words: it never quotes a page or the model. After that the better answer goes out, at worst the first one.
3. A standing instruction on both lines: use what is there, find another way, or say exactly what is missing. Never claim what was not done.
4. The other direction: "I've ordered it", "it's on your list", "your picture is ready" need the tool that did it. Otherwise one line
   says that it did not happen (`src/public/claims.ts`); a list is judged by what stands on it.
5. A web search for something that has a tool of its own is told so once (`directNote`): models searched six times for a shop's hours.

## Rejected
A second model as judge (tokens, and it can be talked round); sending refusals to the owner by themselves (other people's words).

## Checked
Rules on lists of sentences written after the rule, both directions, and on 20,000 characters for time; whole turns with scripted
models. Live on keyless models: the 44 texts again (website, chart, QR code, table, picture, contact card, passwords, invoice made), 32
new ones, and the weak ones of those once more.

## Limits
The rule reads English. One more round costs one more request. In this branch a turn that uses up its rounds with look-ups still ends in
"I couldn't produce an answer" (seen live: "flights from Boston to Miami"); the closing round of PR 205 is the cure, to be checked live
after both are joined.
