# ADR-0408: What IMPEX starts, types or clicks never speaks as Michael

Status: accepted (2026-12-24). E-2070. Builds on ADR-0091 (the server's fence) and ADR-0281 (protected files).

## Context
IMPEX starts programs: commands, a project's checks, background processes, tools it wrote itself, install steps. They run as
the same user as IMPEX, so what IMPEX keeps on disk is only its own as long as no program changes it. ADR-0281 refused a
command that names a protected file and undid changes to the safety code after some of these tools, not after all of them.

## Decision
- **One guard for every tool that starts a program** (`runGuarded`, `watchProgram`, `guardedRunner` in
  `src/tools/builtin/protected.ts`): refused by name before the start; the safety code and IMPEX's own files are looked after
  while it runs and for a minute after its end (ten when the task had read text from outside). A step that changed one fails
  and says which; a background process that does it is stopped.
- **IMPEX's own files** (`src/shared/own-files.ts`): IMPEX's saves say what they wrote, so the difference between its own
  save and a change from outside is known. A changed file is put back, the changed version is kept in `data/set-aside`, and a
  store that reads one meanwhile gets IMPEX's version. `.env` and `hooks.json`, which he edits too, are put back only while a
  command in front runs or after text from outside. The emergency stop may be switched on from outside, never off.
- **Which files** (`src/shared/own-state.ts`): `OWN_STATE`, or `LEFT_OUT` with the reason. `own-state.test.ts` reads the source
  and fails on a name in neither list.
- The copies IMPEX repairs itself from are used only while they are whole (`src/self/guard.ts`), and an older checkpoint never
  brings older safety code back (`src/self/checkpoint.ts`).
- Where the server's fence holds every program, or another IMPEX runs on the same data folder, only the safety code is
  looked after: there others write the data folder on purpose.

### IMPEX's own window (`src/tools/builtin/hands.ts`)
- `keyboard`, `mouse` and `screen_act` never operate IMPEX's own window, at any level: what is typed or clicked there counts as
  Michael's word. The script that presses looks first, in the same moment, which window it would reach. Keys go out in pieces
  with a look before each, so that none brings IMPEX's window forward for the ones behind it.
- The window is known by the program that shows it (IMPEX's own Electron) or by an invisible mark at the end of the title of
  IMPEX's pages and prompt (`src/shared/own-window.ts`), never by its name: an editor or a page called "IMPEX" is typed into as before.
- What arrives in the window or at the prompt while IMPEX presses keys itself, or within two seconds after, is not taken as his;
  he is asked to send it again. Words that only stop something always count, and so does his phone.

## For whoever adds a store or a tool
- Save through `writeFileAtomic`, `renameRetry` or `jsonFile`; anything that writes a file directly calls `wroteOwn`,
  `appendOwn`, `removeOwn` or `ownWork`. `own-saves.test.ts` drives every store under a running guard.
- A new file in the data folder goes into one of the two lists.
- A tool that starts a program runs it under `runGuarded`, `watchProgram` or `guardedRunner`.
- A tool that presses keys or buttons puts `lookFirst` into its script and runs under `app.hands.at`. A new page of IMPEX's own
  carries the mark in its title (`hands.test.ts` checks it).

## Consequences
- The first program after a pause costs one read of these files (at most 24 MB of the newest conversations), then a look every
  half second for ten seconds, every three seconds after that. No setting, no new host, no change of any file's form.
- It undoes; it is not a wall. Only a boundary of the operating system is one: the fence on the server. What stays open is
  followed up in `docs/engineering/ISSUES.md`.
