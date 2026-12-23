# ADR-0360: After outside text, a picture search runs without a question when it holds only plain picture words

Status: accepted (2026-12-23). Closes E-1298.

## Context
On `auto`, a task that has read a web page asked the owner before every `site_image` call, because the search phrase leaves the
computer (to Wikimedia Commons only). Nobody is there in an unattended task, so its websites had no pictures. The question had a
reason: a page can tell a model to "search a picture of <a customer's name and number>", and that phrase must not leave unasked.

## Decision
- A tool may say `carriesOutsideText(input, said)`: undefined when what leaves holds nothing outside text could have put there,
  else what is wrong with it. The governor asks it for a reversible tool on `auto` after outside text: the call runs, or it is
  refused with that reason. It never becomes a question, because the model can always use harmless words instead. If the check
  throws, the call is refused. `ask` and `full` are unchanged, and so is a task that has read nothing from outside.
- `site_image` answers with `phraseProblem` (`sitebuilder/picture-words.ts`): at most eight words, letters only, normal spelling,
  each one either in a fixed list of things a photograph shows (about 1,500 words; no names, no brands) or in the owner's own
  request of this task. An address in the request, or a code or password with digits or
  signs in it, gives no word. Alt text and file names stay in the workspace and are not checked.

## Limits
- Choosing and ordering harmless words can still carry a few bits. `web_search`, which runs unasked, carries far more; this is
  not a new way out of the kind the question was there for.
- The list is English. A phrase with another everyday word is refused with the reason and an example; the model rewords it.
- Only `site_image` uses the hook. A tool that reaches more than one fixed, harmless service must not.
