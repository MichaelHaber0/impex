# ADR-0431: "When a PDF lands in Downloads, do X": a watch on a folder

Status: accepted (2026-12-27, feature request #218, built on the owner's word). Tests with real folders and the real app, a scripted model.

## Decision
1. **A trigger like the others (ADR-0066).** `schedule_task` with `trigger: { kind: "folder", path, pattern?, event?, settle_s? }`; `src/scheduler/folder-watch.ts` looks at the
   folder every 2 minutes by plain code, without a model. No `fs.watch`: it misses changes on network and synced folders, and a listing costs next to nothing.
2. **A file counts once.** What is there when he orders it does not; that is noted then, because the first look can be minutes away. Size and time must stand still between two looks (10 seconds apart); downloads under way, lock files,
   hidden and empty files and links are left out. Files that come together are one run, twenty are listed, a slow one holds the others back 2 minutes at most.
3. **Only a folder he named**, checked against his own words by code. Refused, where links really lead: IMPEX's own folder, system folders, folders with keys, passwords or program
   data, a whole drive, another computer's share. Windows' short names (`C:\PROGRA~1`) are written out first. The check is repeated at every look.
4. **What came is data.** The run gets names, sizes and times as outside text, so saving or sending asks as in any task that read something from outside. Names count as private.
5. **No loop.** What the run itself saved in the folder is taken as known, also when it broke off after that; else its summary would start the next run. A file that a command
   left there under a name the run did not give can start one more; from the fourth run in a row it gets no more of the free models than a task that repeats often (E-2155).
6. **A folder that is gone**, or a drive that does not answer within 15 seconds, at two looks pauses the watch; he hears it once, and it goes on by itself with what came in between. The emergency stop holds it like any watch.
7. **It stays on the computer that has the folder.** With a server that keeps the schedule, the PC keeps this one, so it works while the PC is on.

## Limits
- Not inside subfolders. Not on the public number, which has no computer. Told to his phone, a server can only watch its own folders and says so for a Windows path.
- While no model is free the file waits: tried again after 5, 15 and 60 minutes, then every hour. He hears of it once, after five tries (about two hours), with the names. A run that
  had done something outside by then is not begun again, and he is told at once. A computer that is switched off in the middle of a run loses that file, as with every trigger.
- A pattern is an ending ("pdf"), a name with `*` ("Bank statement*.pdf", spaces and all) or a part of a name ("invoice"); several stand apart by commas.
