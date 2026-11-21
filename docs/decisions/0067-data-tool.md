# ADR-0067: the data tool

Date: 2026-11-21. Status: accepted.

IMPEX could read the text of a spreadsheet but could not work with it as a table. `data_table`
(`src/tools/builtin/data.ts`, group `data`) loads a CSV/TSV, Excel (.xlsx) or JSON/JSONL file and profiles it
(each column's kind, gaps, distinct values, and for numbers min/average/max/total). It then applies steps in order:
clean, dedupe (case and spaces ignored), filter, select, drop, rename, sort, group with
count/sum/avg/min/max/count_distinct, fill, join with another file, and limit. The result can be saved as CSV
(with a BOM so Excel reads UTF-8), a real .xlsx, or JSON. Excel files are zip archives of XML: Node's own zlib reads
and writes them, so there is no new dependency and it runs the same on the PC and the server. Reading is read-only,
saving is reversible and never overwrites without `overwrite`, and sensitive paths ask first. Old .xls files are
not supported (save as .xlsx).
