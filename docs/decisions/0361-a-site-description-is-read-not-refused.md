# ADR-0361: A site description is read as it was meant, kept, and corrected place by place

Status: accepted (2026-12-23). E-1403 to E-1406, E-1413, E-1414. Replaces the rule of E-1296 that nothing is dropped or guessed.

## Context
Free models name the right thing with another word: a button as `{ text, url }`, a list called `questions`, a colour in words. Five
of six descriptions in one real run were refused over that, and each refusal cost the whole description again (5 to 12 KB, one to
two minutes), often with other parts changed on the way. Small models also resend a refused description unchanged.

## Decision
- `readSpec` (`sitebuilder/spec-read.ts`) puts what has one clear meaning into the schema's form. What the builder cannot use is
  left out and **named** in the answer, in a refusal too. A picture is completed from its file; one that is not there is left out.
- Refused is only what the model has to settle: a missing fact or word, unsafe markup, a link to nowhere, a made-up detail next to
  a real address, another site's name in the same folder.
- A refused description is kept per conversation (memory only), a built one in `.site/spec.json`. `site_build` with `fix` changes
  only the places it names (`[{ "at": "pages.1.sections.0.title", "value": "…" }]`; no value removes, `+` adds); nothing is changed by
  halves, and a place that does not exist is answered with what is there. The rename guard (E-1286) and the lost-page warning stay.
- Facts: contact details nobody vouches for, and a form no address stands behind, are shown as sample content; that mark is decided
  again at every build, so it goes when the real address comes. A business the owner never named is an example on every page.
  Prices, people, figures and founding years that are not in the owner's words (`facts.ts`; the conversation and IMPEX's notes about
  them, only compared, never written to the site) are listed for the owner. `source: "owner"` from a model is not proof.

## Limits
- What the owner said in an earlier conversation counts only as far as IMPEX noted it. A fact in other words can be listed although
  the owner gave it: a line to confirm, never a refusal.
- A made-up form address at a real service cannot be told from a real one by looking: the check says that nobody has seen a message
  arrive.
- A correction under another name for a field ("heading" for "title") adds a field the builder does not know; the answer names it.
