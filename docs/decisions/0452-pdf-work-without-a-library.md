# ADR-0452: PDFs are joined, split and filled in by IMPEX's own code

Status: accepted (2026-12-27). Tried by hand on 12 real public forms; the tests use made-up files.

`src/pdf/` reads and writes a PDF's objects itself: no new dependency, and nothing leaves the machine. A page is copied with everything it uses and nothing else.

1. The file that was given is never changed. The result is a new file.
2. A form is filled in only through its own fields. Names like "f1_01[0]" say nothing, so what is printed beside a field is read with pdftotext and given to the model
   (`near.ts`). A field that does not exist, or a choice the form does not offer, is an error with the ones there are.
3. What a form prints is somebody's words: marked as outside text, so it gives no orders.
4. A digital signature cannot survive a change. The person is told.
5. Limits: 25 MB, 3,000 pages, 32 MB unpacked, 60 levels, against files made to exhaust the reader.

## Limits
Printed text is not changed. A PDF with a password, forms made with Adobe LiveCycle (XFA) without ordinary fields, and lines that are only drawn cannot be filled in; IMPEX says so.
