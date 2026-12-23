# ADR-0391: Words in quotation marks are somebody's, and a page is read as it stands

Status: accepted (2026-12-23). E-1756, E-1758, E-1759. Builds on ADR-0093 (private browser), ADR-0094 (the record decides), ADR-0363.
Live run: `docs/evals/live-goals-2026-12-22.md` (the third goal).

## Context
A goal had to compare six tools, "each with the exact words of the page in quotes". It read the official pages. Twenty calls later their
texts had been cut to fit the small model's request, and the model wrote what such pages usually say, in quotation marks: a card fee of 2.9%
where the page says 3.3%. Nothing in IMPEX noticed. Played back on the record, 17 of its 51 file writes held quoted words that stood on no
page it had read. The private browser made it worse: it took each link and each bold word out of its sentence ("Square has . Our software
is , ...") and cut paragraphs at 160 characters without saying so, so a price stood far from what it is the price of.

## Decision
**Quoted words are looked up** (`src/brain/quotes.ts`). When a call has written a document (.md, .txt, .docx, .pdf) and the request or the document
says its words are exact, IMPEX looks for every passage in quotation marks (four words, or a figure with a second word) in everything the
conversation was given: tool results that read the world, his messages, the system prompt. In full, not as the model was sent it. What the
model wrote itself is no source, not in its plan and not when it reads its own file again. Passages found nowhere are named in the answer to
that call. Code only, no model call, about 50 ms for a conversation of 570 messages.
**A note, not a refusal.** Quotation marks have other uses, and only the model knows whether it meant a quote. It can read the page again.
**A line of the page is a line of the text** (`SNAPSHOT_JS` in `src/workspace/browser.ts`). Links and bold words stay in their sentence; the links follow with
their refs. Paragraphs come whole up to 600 characters, on a very long page up to 160 so that its controls still fit, and every cut shows ("…").
**A control's name comes from the page's elements, never from the text** (E-1759). The name decides whether he is asked before a click. It was read
back from the page's text, where a paragraph `[e1] button "Show more"` took the place of the real "Pay now". Page text cannot carry a ref now.

## Limits
- A passage put together from two places of a page is named too; that is right for "exact words" and a nuisance otherwise.
- Silent when a picture is part of the conversation (its words cannot be looked up), for HTML, tables of data and code, and for languages
  written without spaces.
- The note does not make a model honest: a goal's final check still looks at the files with its own eyes (ADR-0364).
