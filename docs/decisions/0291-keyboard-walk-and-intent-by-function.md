# ADR-0291: The keyboard walk compares elements, and a request by what it does is an app request

Status: accepted (2026-12-18). Closes E-886 (E-1050) and part of E-492 (E-1051).

## Context
Two P2 defects, both a description standing in for the thing described.
- The site checker's keyboard walk (`focusWalk`) decided "the keyboard is stuck" when three Tab stops in a row had the same
  parent tag/class and the same label. A shop page with four "Add to cart" buttons did exactly that, so a working page got a
  blocker (the live run of 2026-12-13, E-886). Reproduced in real headless Chrome on 2026-12-18.
- `requestedDeliverables` only knew artifact nouns. "I want something to track my habits" named no noun, so the task got no
  acceptance note and no deliverable check (E-492).

## Decision
- `FOCUS_NOW` gives every focused element a number (a WeakMap in the page); `focusWalk` is trapped only when the same element
  holds focus on three presses in a row, and a press that leaves the page (focus on the browser's own controls) resets the count.
- A want/make verb followed by `something`, `a (little|small|simple|quick|custom|handy) tool`, `a program` or `a thing`, then
  `to|that|which|for` and one of a few verbs only an app does (track, keep track of, manage, organize, calculate, convert, log,
  count, monitor, automate, budget) is an `app` deliverable. Lookups (a package, flight, order, delivery, bus, train, stock,
  price, weather), questions and requests for advice (`recommend`, `suggest`, `which`, `best`, `should`, `ideas`) are not. It
  only applies when no artifact noun was found. Deterministic words, no model call.

## Limits
The intent rule is a word list: other phrasings still get no note (E-492 stays open for them; real misses come from the session
recorder, ADR-0185, one test each). A vague request now asks the model to make a real file; if the owner only wanted advice, the
word list's exclusions are the guard. Tested with mocked models and real headless Chrome; no live site or live chat run.
