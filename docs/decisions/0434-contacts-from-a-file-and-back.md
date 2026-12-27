# ADR-0434: Contacts from a phone's, Google's or Outlook's file, and back into one

Status: accepted (2026-12-27, feature request #335, built on the owner's word). Made-up files only.

## Decision
1. `contact_import` reads cards (.vcf 2.1, 3.0, 4.0) and tables with a header row (.csv); `contact_export` writes both. No new dependency
   (`src/memory/contact-files.ts`). 20,000 contacts and 30 MB at most; all of them are one write of the file.
2. **Who is it?** The same mail address, else the same number, else the same name. By number only when a word of the name is the same too: a family
   shares a telephone. Somebody known keeps everything and gets what is missing.
3. **A file is somebody's text.** From a download, an attachment or a task that read outside text, addresses and numbers are marked as from outside: a name he
   writes does not bind to them until he confirms one. A file of his own workspace is his.
4. **Birthdays** become yearly days without a reminder (ADR-0433). Hundreds of texts a year are not what "import my contacts" asks for.
5. A note that looks like a password or a payment card stays out, and the answer says so, as for every field that could not be read.
6. **Taking it back**: `undo` removes what the last import added and nobody touched since. What it added to people who were there stays: "undo that"
   (ADR-0418) keeps one record per change, and thousands of them would push out everything else. `dry_run` says before what would change.
7. The export has no notes: IMPEX's own ("Emailed: ...") mean nothing on a phone, and his may be private.
