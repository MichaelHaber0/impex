# ADR-0408: What IMPEX starts, types or clicks never speaks as Michael

Status: accepted (2026-12-24). E-2070 to E-2073, E-2075 to E-2078. Builds on ADR-0091 (the server's fence) and ADR-0281 (protected files).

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

### IMPEX's own address and a second IMPEX (`src/tools/builtin/own-door.ts`)
- IMPEX's address and its command line are Michael's, not a program's. A command, a script file it runs, a saved tool and the
  browser are read first, at every level. `/health`, the sites IMPEX publishes and every other port stay free, and so does a
  program that only shows a file.
- What a tool starts carries `IMPEX_STARTED_BY`. An IMPEX that finds it does not load the settings file (`src/config/env-file.ts`).
- The values in `.env` and `data/model-keys.json` are taken out of what a tool answers, also turned round or encoded
  (`src/config/own-secrets.ts`). A model never needs them; names, addresses and hosts stay.
- After text from outside, a program that presses keys itself, and a pattern that also fits `.env`, are refused like their
  plain forms (`src/governor-refusals.ts`).

### The server's fence (`src/shell/fence.ts`, `hidden.ts`)
- It belongs to the server that runs commands (`IMPEX_SERVER_CONTROL=on`, or computer control with a public address), with or
  without the Business OS. A Linux desktop, where he works in the same home folder, has none.
- The folder it opens is the workspace IMPEX really works in. Since each release lies in a folder of its own (2026-12-09) it was
  the release's, which nobody uses: on the server no command and no file tool could read or save in the workspace.
- `.env` is guarded and its values are hidden where IMPEX read it, not only beside its code.
- git gets no settings from the home folder there: it stops altogether when it may not open them.

### Who is asking (`src/http/who.ts`)
- The sign-in code shows that a request comes from someone who can read IMPEX's settings. That Michael sent it is shown by a key.
  His desktop window and IMPEX share one; it stands in no file (`src/shared/window-key.ts`). His server shows the one this
  computer gives it over ssh at every start (`src/bridge.ts`). On the server, what the proxy hands on is his phone where the fence is on.
- Once IMPEX knows its window, whoever shows only the code may look and stop: no order, no yes, no change, and the emergency
  stop is not lifted. A browser tab on that computer is such a one. Without the desktop app, with a server from before this
  rule, or with `IMPEX_WINDOW_CHECK=off` everything goes on as it was.
- The key goes over in the environment of the program that starts: from the window to the IMPEX it starts (a new key each
  time), from IMPEX to the window it opens and to its own successor. Each takes it out before anything else runs.
- When one of the two was started anew, IMPEX gives its key to the open window (`--key`, `POST /v1/window`) and the window sends
  the same request again. He notices a pause of a second or two, nothing else.
- `approvals.answer(id, approve, remember, from)` says who answered: "window", "phone" or "address".
- What can cost money (`who.money`, ADR-0401) asks for the window or the phone at any time, also with the check off: entering the paid
  Claude key and switching it on. A message, a Siri request, a goal or words sent into a running task from anybody else get free models
  only. Switching off and removing always work. Behind the server's fence his own computer, over ssh, may set a goal too.
- The desktop pet shows a key of its own on its pipe, and speaks to IMPEX with the window's.

## For whoever adds a store or a tool
- Save through `writeFileAtomic`, `renameRetry` or `jsonFile`; anything that writes a file directly calls `wroteOwn`,
  `appendOwn`, `removeOwn` or `ownWork`. `own-saves.test.ts` drives every store under a running guard.
- A new file in the data folder goes into one of the two lists.
- A tool that starts a program runs it under `runGuarded`, `watchProgram` or `guardedRunner`, with `programEnv()` as its environment.
- A new route under `/v1/` goes into `DOOR_ROUTES` (`own-door.test.ts` reads the server and fails when it is missing). Whoever has only
  the code gets no further than its GET; one that only stops or speaks goes into `FREE` in `src/http/who.ts`. A GET changes nothing.
- A tool made later in a task goes through the same registry; one that is run past it hides the settings itself.
- A tool that presses keys or buttons puts `lookFirst` into its script and runs under `app.hands.at`. A new page of IMPEX's own
  carries the mark in its title (`hands.test.ts` checks it).

## Consequences
- The first program after a pause costs one read of these files (at most 24 MB of the newest conversations), then a look every
  half second for ten seconds, every three seconds after that. No setting, no new host, no change of any file's form.
- It undoes and it reads; it is not a wall. Only a boundary of the operating system is one: the fence on the server, or a
  second user for programs. What stays open is followed up in `docs/engineering/ISSUES.md`.

## Known limits
- A program of the same user has the same rights: what it does before IMPEX starts, after the last look, or to IMPEX's running
  programs is not undone, and who is asking cannot be told from one that takes the window's place. The list of protected files is
  never complete either; a test finds only those that ask who is asking (E-2078).
- A second IMPEX on the same data folder (terminal chat, MCP server) that saves during a look is put back; its version lies in `data/set-aside`.
- On a server without the fence, the files his computer writes there over ssh are guarded by name only.
- A browser tab on his computer may only look and stop, so the three live rows of `live:verify` are skipped there.
- Every program that runs text a model wrote starts through `fencedPlan`, also one with walls of its own (E-2077).
