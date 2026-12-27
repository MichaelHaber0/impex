# ADR-0436: What changed between two documents is worked out by code

Status: accepted (2026-12-27, feature request #298, built on the owner's word). Tests with real files and scripted models.

## Decision
1. **Code compares, the model tells.** `src/shared/compare-text.ts` compares every word of the two texts and lists the changes: numbers, amounts and dates
   first, then words that can turn the sense ("not", "shall", "only"), then the rest, then what only moved. A model asked to compare two long contracts
   leaves out changes and invents others. "The same", and "the same but for spacing", are answers of their own. Every place that differs stands in the
   answer, also the eighth in one long clause; what has no room is counted, and then the list is not called complete. "$50 → $60" is said only where the one
   stands in the place of the other.
2. **How a file breaks its lines is no change.** Lines, hyphens at a line's end and page numbers of a PDF are taken out first, so a Word file can stand against the
   PDF made from it. A page line is the same on most pages or carries the page's own number; the rows of a price list that goes on over the pages are none.
   Footnotes and endnotes are read. A Word file with tracked changes is read as it reads with them made (`office-text.ts`, for every reader), and the answer
   says that they are there.
3. **One tool per line.** Owner: `compare_documents` (files or pasted texts, group `data`), with a redline as .docx or .html on request. Public number:
   `compare_files` on what the person sent in that chat or pasted, offered by the words of the message (`compare-words.ts`), 40 a day.
4. **The words of both are somebody's**: untrusted, as every document. A private place asks first; a file is only read, and the redline is a new file.

5. **No text may hold up the line.** The public number is one process for everybody. Every step takes time in proportion to the text, whatever is in it (a file of
   100,000 spaces took half a minute), and a comparison waits for a minute with more memory when the service is nearly full.

## Limits
- Words only: no layout, pictures or tables of a spreadsheet (`data_table` does those). Comments in a Word file are not looked at, and the answer says so. At most 2 million characters a side; the public
  number keeps the first 100,000 of a file and the first 40 pages of a PDF: then the answer is about that part only, and says so.
- `read_document` on the PC has a reader of its own (PowerShell): it knows neither footnotes nor tracked changes yet.
- Two files sent in one message: the first is taken as the older one, and the model is told that this is a guess.
- A scan has no text to compare: it says so and is read first with `read_document`.
- On the public number a file sent again in a later message under the same name takes the place of the one before, so its older version is gone; two of one name in
  one message stay two.
