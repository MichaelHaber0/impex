# ADR-0360: After outside text, a picture search runs without a question when it holds only plain picture words

Status: accepted (2026-12-23). Closes E-1298.

## Context
On `auto`, a task that has read a web page asked the owner before every `site_image` call, because the search phrase leaves the
computer (to Wikimedia Commons only). Nobody is there in an unattended task, so its websites had no pictures. The question had a
reason: a page can tell a model to "search a picture of <a customer's name and number>", and that phrase must not leave unasked.

## Decision
- A tool may say `carriesOutsideText(input)`: undefined when what leaves holds nothing outside text could have put there, else
  what is wrong with it. The governor asks it for a reversible tool on `auto` after outside text: the call runs, or it is refused
  with that reason. It never becomes a question, because the model can always use harmless words instead. If the check throws,
  the call is refused. `ask` and `full` are unchanged, and so is a task that has read nothing from outside.
- `site_image` answers with `phraseProblem` (`sitebuilder/picture-words.ts`): at most eight words, letters only, normal spelling,
  at most two number words, each word either in a fixed list of things a photograph shows (about 1,500 words; no brands) or in
  the owner's own request of this task. What leaves is written one way (small letters, single spaces) and in one of two fixed
  picture widths, so capitals, commas and sizes carry nothing. Alt text and file names stay in the workspace.
- His own request (`requestWords`) is what he wrote himself (`shared/bare-words.ts` `ownWords`): never IMPEX's offer he said yes
  to, its notes, what set off a trigger, the message he replied to, or the text and subject of a mail he forwarded, answered or
  pasted. In an unattended run it is the task he set up. A mail address, a link, a code or a password in it gives no word.
- A search that finds nothing is made again with fewer of the same words, the words for the look first ("coffee roasting drum roaster
  beans", then "coffee roasting drum", then "coffee roasting"): no new word leaves. Of the pictures found, one named after what was
  asked for goes first, and the answer tells the picture's own name and description, so that its alt text can be made true.

## Limits
- Choosing and ordering harmless words can still carry something: about 84 bits a search at the very most, and a name made only of
  listed words ("Rose Baker") passes. `web_search`, which runs unasked, carries far more; this is not a new way out of the kind the
  question was there for.
- Nobody looks at the picture: when no name fits, the best match of the search is taken, and the answer says what it is called.
- The list is English. A phrase with another everyday word is refused with the reason and an example; the model rewords it.
- Only `site_image` uses the hook. A tool that reaches more than one fixed, harmless service must not.
