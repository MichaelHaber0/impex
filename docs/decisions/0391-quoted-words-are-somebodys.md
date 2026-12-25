# ADR-0391: Words in quotation marks are somebody's, and a page is read as it stands

Status: accepted (2026-12-23). E-1756, E-1758, E-1759, E-1762, E-1764, E-1790, E-1793, E-1794, E-1950, E-1951. Builds on ADR-0093 (private browser), ADR-0094 (the record decides), ADR-0363.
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
model wrote itself is no source: not in its plan or a summary, not in the prompt of a goal's next session, and not when it reads its own file
again or a program of it prints the words (E-1790). A page or a mail counts whenever it is read, a local file for what the model had not put there. Passages found nowhere are named in the answer to
that call. Code only, no model call, about 50 ms for a conversation of 570 messages. A page read before the conversation was summarised was
read: what is missing is looked up in the kept full text too (E-1762).
**A note, not a refusal.** Quotation marks have other uses, and only the model knows whether it meant a quote. It can read the page again.
**A goal's final check is told the same of its finished documents** (E-1764): how many passages were found in what the goal's tools read, and which
were not. It proves things by looking now, and a page that gives it only a menu today can prove nothing: two checks in a row refuted quotes that
the goal had read, and no repair could have ended that. The look-up settles whether words were read, the check whether they fit the claim.
**A line of the page is a line of the text** (`SNAPSHOT_JS` in `src/workspace/browser.ts`). Links and bold words stay in their sentence; the links follow with
their refs. Paragraphs come whole up to 600 characters, on a very long page up to 160 so that its controls still fit, and every cut shows ("…").
**What a person would see is on show, once it is there** (E-1793). A wrapper without a box of its own (`display: contents`, or all in it floats or is
fixed, like a cookie bar) hides nothing unless it clips: what stands in it decides. A page is read when it shows something, its text has not changed for
half a second and no script or data is on its way, at most four seconds after it was loaded. In a table of data the controls follow the rows, and a cut
says so; a table that lays out the page is read as the page (E-1794).
**What a page shows only on the way down is read too** (E-1950). Many pages hold their text back (opacity 0, `visibility: hidden`) until somebody scrolls
to it. When 200 characters or more below the first screen are held back, the reader scrolls through once per address, as a person would, and goes back;
what came out is read also if the page hides it again. What never comes out stays out: it is not on show. That costs such a page 3 to 6 seconds, the others nothing.
A page laid out only near the screen (`content-visibility: auto`) is laid out whole while it is read, and the answer in a closed question box comes
with its words whole (E-1951). `content-visibility: hidden` stays unread: the page itself says that nobody sees it.
**A control's name comes from the page's elements, never from the text** (E-1759). The name decides whether he is asked before a click. It was read
back from the page's text, where a paragraph `[e1] button "Show more"` took the place of the real "Pay now". Page text cannot carry a ref now.

## Limits
- A passage put together from two places of a page is named too; that is right for "exact words" and a nuisance otherwise.
- Silent when a picture is part of the conversation (its words cannot be looked up), for HTML, tables of data and code, and for languages
  written without spaces.
- The note does not make a model honest: a goal's final check still looks at the files with its own eyes (ADR-0364).
- A document that quotes its own headings has them named as well.
