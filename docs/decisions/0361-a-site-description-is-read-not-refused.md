# ADR-0361: A site description is read as it was meant, kept, and corrected place by place

Status: accepted (2026-12-23; "By hand" 2026-12-24). E-1403 to E-1406, E-1413, E-1414, E-1416, E-1418, E-1970 to E-1989, E-2050 to E-2061. Replaces the rule of E-1296 that nothing is dropped
or guessed.

## Context
Free models name the right thing with another word: a button as `{ text, url }`, a list called `questions`, a colour in words. Five
of six descriptions in one real run were refused over that, and each refusal cost the whole description again (5 to 12 KB, one to
two minutes), often with other parts changed on the way. Small models also resend a refused description unchanged.

## Decision
- **Read.** `readSpec` (`sitebuilder/spec-read.ts`) puts what has one clear meaning into the schema's form: other field names, lists
  given as objects, hours, prices with sizes, a look in words, a section that is one picture, text given as JSON. What the builder
  cannot use is left out and **named** in the answer, in a refusal too. A picture is completed from its file; one that is not there
  is left out.
- **Markup** is tidied the way a browser would read it (`markup.ts`): parts of a whole document, closing tags too many or too few and
  a cut-off end stay inside their section; markup that is right is not touched. Scripts, `on…` attributes and script addresses are
  refused. An address that ends up in a header or a robots file is one plain https address or left out.
- **Words** come with tags, Markdown and character references: they are read as what they mean (`words.ts`, `markdown.ts`), and a figure
  keeps its value ("£4<sup>99</sup>" is £4.99). A text that holds a table or boxes becomes an html section. A form in own markup that
  sends nowhere becomes the builder's own with every word of it (`own-form.ts`), or stays as it was. A map or video frame is a link.
- **Pages.** An entry of `pages` that is written like a section belongs to the page before it, unless the menu, a link or the owner
  names it as a page.
- **Lost parts.** A build that lost a page, a form or a section says so. What nobody asked for may go with a reason; a form the owner
  asked for is owed until it is back.
- **Refused** is only what the model has to settle: a missing fact or word, text nobody wrote ("Lorem ipsum", "Your text here"),
  unsafe markup, a link to nowhere, a made-up detail next to a real address, another site's name in the same folder.
- **Kept.** A refused description is kept per conversation and site (memory only), a built one in `.site/spec.json`. `site_build` with
  `fix` changes only the places it names (`[{ "at": "pages.1.sections.0.title", "value": "…" }]`; no value removes, `+` adds). All of
  it or nothing: a place that does not exist is answered with what is there. Parts of a description without pages are merged into
  the site at hand. A description never changes a site of another name (E-1286, E-1418), and a page a script rewrote is copied to
  `.site/edited/` before it is generated anew.
- **By hand** nothing is changed in a page `site_build` wrote (`sitebuilder/hand-edits.ts`, wired around `workspace_edit` and
  `workspace_write` in `app.ts`). The next build would undo it, and a model took the notes that say what is not real off that way
  (E-1978). The answer lists the places of the description where those words stand and shows how a `fix` looks, never a finished call:
  the first version gave one, and a review found edits where it changed another text than the one meant. A change that was asked for and
  refused this way stays an unfinished step until a build holds it (`brain/page-change.ts`). The head of a page and other generated
  files have no place in a description: they are edited, with the word that the next build undoes it. Each build counts the notes of
  every page; a page with fewer of them fails `site_check`, whatever changed it, one whose styles hide them too (`notice-hidden`), and
  `site_build` with nothing but the folder writes the pages anew.
- **Every page says something of its own** (E-1981). The check reads a page's main part, without its menu, its footer and the builder's
  notes: under 120 characters (60 on the front page) fails, unless a form, a table, an address, several pictures, a price or a person
  with a role is what the visitor came for. The build names such pages and the entries that are names alone. The answers of a passed
  `site_check` and of `site_package` list by kind and number what the pages hold, because the model that writes the final answer is often
  not the one that wrote the pages. What that answer says is still the model's own; no word of it is changed.
- **Facts.** `facts.ts` compares names, prices, people, figures, years, ratings, licence numbers, hours, contact details and the
  addresses of forms with the owner's words (this task, the conversation, IMPEX's notes; only compared, never written to the site).
  What is not there is listed for the owner. `source: "owner"` from a model is no proof, and his own words win over what the model
  calls the source. Contact details nobody vouches for, a form no address stands behind and an open fact ("Price: TBD") are shown as
  sample content; that is decided again at every build. A business the owner never named is an example on every page.
- **Forms.** A request that names a form ("a wholesale inquiry form") gets that form offered with fitting fields, read from what the
  form is for; "no booking form" is respected.
- **Record.** Each build and check adds short `record` lines (what is not ready, what was not tested, a digest of the files). They, not
  the model's answer, decide what is said at the end and whether a check still holds after a change (ADR-0094).

## Limits
- A style in `assets/custom.css` can still hide a note from the eye; the check reads the page's source and goes on naming the sample
  content to the owner.
- What the owner said in an earlier conversation counts only as far as IMPEX noted it. A fact in other words can be listed although
  the owner gave it: a line to confirm, never a refusal.
- A made-up form address at a real service cannot be told from a real one by looking: the check says that nobody has seen a message
  arrive. A script that cancels the form, calls only a counter and says thank you still counts as sent.
- Two of 12,000 random pieces of broken markup (formatting tags in a table but outside its cells) still move the next section.
- A correction under another name for a field ("heading" for "title") adds a field the builder does not know; the answer names it.
