# ADR-0503: Importing memory has a place in the app, and reads what the other assistants really answer

Status: accepted (2026-12-31, owner's request "Add importing memory to IMPEX"). E-2780..E-2783. Builds on ADR-0451.

## Context
Since 2026-12-27 a chat sentence ("import my memory from chatgpt") gives a text to paste into the other assistant and keeps its answer. Nothing in the
app showed that this exists, and no answer of a real assistant had been tried. Answers written to the shape of real ones
(`test/fixtures/memory-import/`) showed four faults: a list without the line MEMORY FOR IMPEX was not read at all (what ChatGPT lists under
"Saved memories", Claude's memory summary, an export made for another assistant); "Fact - ..." kept its label in the note; a sentence about how
to answer without the label "preference:" became a fact; and "undo the import" was forgotten at a restart.

## Decision
1. **A card on Settings, Memory & skills** ("Import from ChatGPT or Claude"): the text to copy, a box for the answer, Import, and "Undo the last
   import". The Menu has "Import memory from ChatGPT or Claude", which opens it. `GET` and `POST /v1/memory/import` behind the window's token.
2. **One importer** (`src/memory/bring.ts`) for the chat tool and the page. The notes of the last import are written to `data/memory-import.json`, so
   either undoes what the other brought, after a restart too. An import that brings nothing new leaves the one before it to undo.
3. **The page reads a list without its first line**; the chat does not, because there any message could be taken for one. A line is then a
   sentence about the person: "Lives in Austin", "User is ...", "She plays ..." become "The user ...", running text is one note a sentence,
   headings and talk to the person ("Let me know ...", "I don't have ...") are left out.
4. **Still read by rule, never by a model**, with the same refusals (ADR-0451): passwords and numbers, and lines that would let IMPEX act by
   itself. A line is judged as it was written and as it is kept, so a first word put in front hides nothing.
5. What he told IMPEX himself still wins over a list from elsewhere, and undo leaves a note he has confirmed or rewritten since the import.
6. **A list holds sentences about him, not orders** (independent review, E-2784): a line that tells somebody to do something, and a line on
   paying, sending, his checks or the guardrails, stays out in both ways of reading; those are settled in IMPEX's settings, never by a note.

## Left out
Reading the export file of all chats (ChatGPT's `conversations.json`, Claude's data export): hundreds of megabytes of talk, where finding facts
needs a model over private text. The public number keeps its chat way; it has no page.

## Limits
Rules by words never catch every wording of a planted line. What holds then is that a note is given to the model as a note, which does not
override the approval rules; that was read in the code, not tried with a model. A fact can be refused by mistake ("pays rent automatically by
standing order"); he is told how many were left out. Bringing 150 notes into a memory of 3,000 takes about 1.7 s, in which IMPEX answers nothing else.
No answer of a live ChatGPT or Claude was pasted: the fixtures are written to their shape. Without the first line a sentence that begins with a
name ("Priya is ...") is kept as it stands, and a line that is no sentence about the person can be kept as a note; each can be deleted on the
same page, and undo takes out the whole import. English only for the lines without a subject.
