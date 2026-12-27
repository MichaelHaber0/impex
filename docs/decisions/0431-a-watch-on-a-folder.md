# ADR-0431: "When a PDF lands in Downloads, do X": a watch on a folder

Status: accepted (2026-12-27, feature request #218, built on the owner's word). Tests with real folders and the real app, a scripted model.

## Decision
1. **A trigger like the others (ADR-0066).** `schedule_task` with `trigger: { kind: "folder", path, pattern?, event?, settle_s? }`; `src/scheduler/folder-watch.ts` looks at the
   folder every 2 minutes by plain code, without a model. No `fs.watch`: it misses changes on network and synced folders, and a listing costs next to nothing.
2. **A file counts once.** What is there at the first look does not. Size and time must stand still between two looks (10 seconds apart); downloads under way, lock files,
   hidden and empty files and links are left out. Files that come together are one run, twenty are listed, a slow one holds the others back 2 minutes at most.
3. **Only a folder he named**, checked against his own words by code. Refused, where links really lead: IMPEX's own folder, system folders, folders with keys, passwords or program
   data, a whole drive, another computer's share. The check is repeated at every look.
4. **What came is data.** The run gets names, sizes and times as outside text, so saving or sending asks as in any task that read something from outside. Names count as private.
5. **No loop.** What the run itself saved in the folder is taken as known, else its summary would start the next run.
6. **A folder that is gone** at two looks pauses the watch; he hears it once, and it goes on by itself with what came in between. The emergency stop holds it like any watch.
7. **It stays on the computer that has the folder.** With a server that keeps the schedule, the PC keeps this one, so it works while the PC is on.

## Limits
- Not inside subfolders. Not on the public number, which has no computer. Told to his phone, a server can only watch its own folders and says so for a Windows path.
- A run that breaks off because no model is free tells him so; the file is not tried again.
