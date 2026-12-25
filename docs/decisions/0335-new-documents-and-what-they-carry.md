# ADR-0335: A new document in the workspace is no question on auto, and it carries where its words came from

Status: accepted (2026-12-22). Closes the rest of E-97 (E-1284, E-1290).

## Context
On `auto`, a task that has read the web asked the owner before every file it saved, although the owner had asked for that file and
nothing left the computer: 4 questions in one live research job. The question was there for a reason: a web page can
tell a model what to write, and a later task read the saved file as the owner's own words.

## Decision
- A tool may say `newOwnDocument(input)`: a file that does not exist yet, in IMPEX's own workspace (`newInWorkspace`), or a
  private artifact under a random id. The governor lets that run on `auto` after outside text. `ask` still asks; replacing a file,
  the owner's own folders, protected files and anything outside the workspace still ask; `full` is unchanged. If the check fails, it asks.
- `write_document` and `data_table` note each file they write in a task that had read outside text (`noteWritten`, `trust.ts`,
  kept in `data/outside-text.json`, newest 2,000). Reading such a file, or a command that names it, counts as reading outside
  text. A clean task that writes the file anew clears the mark.

## Limits
`write_file`, `edit_file` and shell redirection do not leave the mark (on `auto` they still ask after outside text); a copy
made by a shell command loses it. Mocked tests only.

## Addendum (2026-12-23, security review: E-1518, E-1519)
- The mark is seen where the call names no marked file: `code_search` over a folder counts as outside text when it prints a line of
  one (`ToolOutput.outside`), and so does a command that reaches one by a wildcard or reads its folder whole (`grep -r`, `rg`,
  `Get-ChildItem -Recurse | ...`). Lists of names, and searches that show only his own files, do not. A name alone does not count when
  another file is there under it (`index.html` in another folder).
- The files of a project (`workspace_write`, `_edit`, `_make`, `_run`, `site_build`) never asked and left no mark at all: they do now,
  through a move, a restored checkpoint, `workspace_deliver` and a packaged site (its staged copy is marked as one folder). A clean task
  that writes the file anew clears it.
- A new document inside a finished site or a program (a folder below the workspace with `index.html`, `package.json`, ...) asks again:
  it would go online, or run, with the rest.
- A CSV cell that a spreadsheet would run is saved as text (an apostrophe, taken away when the file is read).
- Not here: what a task writes about its work for the next one (a goal's notes, `workspace_progress`): E-1701, pull request 200. Work it
  sets up for later (jobs, goals, the other machine): ADR-0377.
