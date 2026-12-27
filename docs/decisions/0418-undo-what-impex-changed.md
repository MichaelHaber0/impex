# ADR-0418: "Undo that" for his files and for IMPEX's own records

Status: accepted (2026-12-27, from Grok's notes, GitHub 213 and 323). Issue E-2232. Code: `src/undo/`.

## Decision
1. **One journal for both** (`data/changes.json`, 500 changes, 30 days). For a file it keeps the old bytes in `data/changes/` (50 MB a file, 100 MB in
   all, since the server's updater copies the data folder at every release; the same bytes once, the oldest copies go first, and none while something is taken back); for a list item, note, contact, skill or reminder the record before and after.
2. **Written where the writing happens.** Files: `writeChecked` (`src/shell/opened.ts`), which every file tool uses. Records: the stores a tool may
   touch (`TOUCHES` in `src/undo/stores.ts`) are compared before and after its call, and the window's buttons do the same (`src/manage.ts`). So contacts
   learned from mail, learned preferences, sync and a reminder that fires are not in it. A new tool that changes a store needs a row in `TOUCHES`.
3. **"Undo that", "put it back", "redo" as a whole message are carried out by code**, also when no model can answer. They mean everything his last message
   changed in this conversation; said again, the message before. When that message also did something that is not in the journal (sent an email), or
   changed nothing, the model gets the words, with `recent_changes` and `undo_change` (group `undo`).
4. **Nothing newer is lost without asking.** What changed again since then is left alone and said; "undo it anyway" puts the older version back. An undo is a
   change like any other, so it can be undone.
5. **Never kept:** the content of files with secrets. IMPEX's own state and program are not in it at all. A file IMPEX may not write is not put back either.
6. A reminder whose time has passed is not set again, he is asked for a new time; a repeating one goes on with its next turn. What has gone out or come since is not
   called undone, also not with "undo it anyway": he hears that its time is over. A forgotten note comes back
   under a new id, because the other computer keeps the old one on its list of deleted notes.

## Consequences
- A note he has IMPEX forget stays in the journal for up to 30 days, on his computer only. The answer says so.
- Not covered: what a command, a program or a connector changes; mails and messages that went out; the public number (its accounts keep other stores).
- Changes that a background job makes to the same store during a tool's call are counted as the call's. The calls are short, so this is accepted.
