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

## ADR-0072: charts (2026-11-21)
`data_table` takes a `chart` ({type: bar|line|pie, x, y, title, save_as}) and draws the result as SVG by hand,
with no library. It is saved as .svg, or as a small .html page that scales to a phone screen and can be published with
site_publish. Up to 40 points; group and sort first. The axis reaches below zero only as far as the data does.

## ADR-0073: documents (2026-11-21)
`write_document` (`src/tools/builtin/docs.ts`, group `data`) turns simple Markdown (headings, paragraphs, bullet and
numbered lists, tables, bold/italic/code, links, rules) into a real Word file, a web page, or a PDF.
- **Word (.docx):** built as zip archives of XML with Node's zlib, with Calibri and heading styles, bordered tables
  with a shaded header row, and working hyperlinks.
- **Web page (.html):** printable and phone-friendly, and can be published with site_publish.
- **PDF:** the same page printed by IMPEX's own Chrome (`InternalBrowser.printPdf`: a tab of its own, closed
  afterwards).

It never overwrites without `overwrite`, and sensitive paths ask first.
