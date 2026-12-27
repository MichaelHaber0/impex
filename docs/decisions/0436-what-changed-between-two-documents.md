# ADR-0436: What changed between two documents is worked out by code

Status: accepted (2026-12-27, feature request #298, built on the owner's word). Tests with real files and scripted models.

## Decision
1. **Code compares, the model tells.** `src/shared/compare-text.ts` compares every word of the two texts and lists the changes: numbers, amounts and dates
   first, then words that can turn the sense ("not", "shall", "only"), then the rest, then what only moved. A model asked to compare two long contracts
   leaves out changes and invents others. "The same", and "the same but for spacing", are answers of their own.
2. **How a file breaks its lines is no change.** Lines, hyphens at a line's end and page numbers of a PDF are taken out first, so a Word file can stand against the
   PDF made from it.
3. **One tool per line.** Owner: `compare_documents` (files or pasted texts, group `data`), with a redline as .docx or .html on request. Public number:
   `compare_files` on what the person sent in that chat or pasted, offered by the words of the message (`compare-words.ts`), 40 a day.
4. **The words of both are somebody's**: untrusted, as every document. A private place asks first; a file is only read, and the redline is a new file.

## Limits
- Words only: no layout, pictures or tables of a spreadsheet (`data_table` does those). At most 2 million characters a side; the public number keeps the first
  100,000 of a file and says so.
- A scan has no text to compare: it says so and is read first with `read_document`.
- On the public number a file sent again in a later message under the same name takes the place of the one before, so its older version is gone; two of one name in
  one message stay two.
