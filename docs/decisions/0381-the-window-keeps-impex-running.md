# ADR-0381: The window keeps IMPEX running, and every end leaves a line

Status: accepted (2026-12-22). Builds on ADR-0029 (self-restart), ADR-0065 (self-heal), ADR-0106 (executive controller) and E-362
(start with Windows). Issues E-1550..E-1559, E-1710..E-1729, E-1740..E-1744, E-1765 and E-1766; the later ones come from an independent
review of this change.

## Context
On 2026-12-22 the owner's PC was without IMPEX twice.
- 1:50 PM: IMPEX was gone for four hours, without a line in its log. Most likely it ended with the remote session whose shell had
  started it; that is not proven, because nothing was written down.
- 6:19 PM, right after an update: the window opened and said "IMPEX did not start", IMPEX itself was not there. This one is proven
  and reproduced. IMPEX had been stopped with `taskkill /F`, so its lock file (`data/impex.lock`) stayed with process number 18864
  in it. Windows gave 18864 to the next program that started. The lock looked at the number alone, found it alive and answered "IMPEX is
  already running". The window threw that message away and did not try again.

Looking for what else could do this showed a worse one: two such refusals within ten minutes counted as "the code fails to start
twice", so self-heal put the **old code back over the update** (reproduced twice, also with a port held by another program). And IMPEX said
that it starts with Windows although its shortcut had been switched off in Task Manager since 2026-12-03.

## Decision
1. **A process number counts only together with a time.** `src/shared/running.ts` asks the computer when the process under that number
   began (Linux `/proc`, Windows WMI). One that began after the number was written down is another program. If the start time cannot be
   read, a running process still counts: a refused start is better than two copies on one data folder. The lock, the data move, the task
   journal, the restart helper and the controller's watchdog all use it. The last two would have *ended* that other program.
   On Windows the question is .NET calls only, no PowerShell command: in a cut-down environment (no `PSModulePath`) the first command
   searches for its module and used up the whole 20 s the question has; now 0.3 s (both measured on a Windows runner; the cause of E-53).
2. **Only the code's own faults count against the code.** "Runs already", a port that is taken or that Windows keeps for itself, a full
   disk, no memory, a data file that cannot be read and a setting that the last good code refuses too are not counted, because older code
   meets the same. The port is asked for before any of IMPEX's own code is loaded: taken then, the reason is outside; free then and taken
   when IMPEX itself asks, its own change did it and is undone. A start turned away for an outside reason ends with exit code 69, so the
   restart helper keeps the change as well. New: an error nobody caught within the first minute is counted; before, a change that broke
   IMPEX seconds after it was up restarted for ever.
3. **Every end leaves a line** in `data/log.jsonl`: `start_refused`, `start_failed` (code that cannot be loaded too), `crashed` (error,
   first place in IMPEX's own code), `stopped`, and at the next start `last_run_cut_off` with the last sign of life. Causes only, keys
   blanked, never what was asked or answered. A start that failed ends within 3 s, whatever still holds the program open: the window can
   only bring back what is gone.
4. **The window does on the PC what systemd does on the server** (`src/desktop/electron/keeper.cjs`). While it runs, in the tray too:
   - It starts IMPEX when it is not there and again when it ended: after 2, 5, 15 and 30 seconds, then every minute. Never a second one
     beside a busy one; it waits while the restart helper works, and gives an IMPEX that was asked to stop a minute, for whoever asked to
     bring it back.
   - A start that never answers is ended after 5 minutes, and every further try gets 5 minutes more, up to 30. An IMPEX that this window
     started and that did answer is ended after 15 minutes of silence: its longest work in one piece takes minutes. Time in which the PC
     slept is no silence.
   - The waiting page says why the last start failed. At the third failure in a row the owner gets one Windows notification; for one that
     breaks again and again with minutes in between, at most one in six hours.
   - "Restart IMPEX" in the tray also works on one that hangs or that may not restart itself: the window ends it and starts it
     at once, however often a start has failed before.
   - An IMPEX that the window or the restart helper started never opens or raises a window itself.
   - Port and sign-in code are read from `.env` each time (`address.cjs`), as IMPEX's next start reads them, by a small reader of its own:
     the parser of Electron's older Node ends the whole window at a quoted last line without a line end, and misreads what follows a line
     that is no setting. After a change the window finds the new port and signs its page in again. The window and the restart helper no
     longer get the values that IMPEX had read from the old `.env`: those would count more than the file.
5. **What a start prints is kept**: `impex-output.log` in the window app's own folder (`%APPDATA%\IMPEX`). At a start it is cut to its last
   128 KB when it has more than 256. Not in `data/`: that folder may be moved while IMPEX starts.
6. **Switched off is said (E-1555).** The Startup folder and Task Manager's flag are read together. The status page's button (or
   `npm run doctor -- --fix=autostart --apply`) switches it on; `doctor --fix` for everything leaves a choice made in Task Manager alone.

A Windows service was rejected: it needs administrator rights, and a service has no desktop, so no window, screen tools or notifications.

## Checked with the real window (Electron 33.4.11) and a real IMPEX
`npm run check:window` (`scripts/window-check.ts`) does this to a copy of the checkout. The job `window` in `.github/workflows/windows.yml`
runs it on Windows for every pull request that touches these parts, with the clock on US Eastern. The code before this decision fails at
the first line, in the owner's words: the window says "IMPEX hasn't connected yet" and nothing is logged. Its `.env` always begins with a line
that is no setting and ends in quotes without a line end.

| What is done to it | What has to happen | Linux container | Windows runner |
|-|-|-|-|
| Its lock holds a number that another program has now | up, that program left alone | 2 s | 3 s |
| Killed (`taskkill /F`) | back | 4 s | 3 s |
| A link that only begins like IMPEX's address (`http://127.0.0.1:7700@elsewhere/`), in the app and in the console it opens | opened in the browser, not in a window of IMPEX | yes | yes |
| A wrong setting in `.env` | the reason on the page after a click on the icon, one notification at the third failure | 1 s, none possible there | 2 s, shown |
| Its port taken, right after an update, by a program that takes calls and never answers; two failed starts | the update stays, up after the port is free | 62 s | 61 s |
| "Restart IMPEX" in the tray | one helper, no second copy | 3 s | 11 s |
| Killed right after that, the window closed to the tray | back, the window stays closed until "Open IMPEX" | 70 s | 70 s |
| Another port and another sign-in code in `.env`, then "Restart IMPEX" | the page at the new address, signed in | 12 s | 12 s |
| The sign-in code deleted from `.env`, then killed | IMPEX makes a new one, the page is signed in with it | 71 s | 72 s |
| Stopped in its tracks (`SIGSTOP`), then "Restart IMPEX" | back | 14 s | cannot be done there |
| "Start with Windows" in the tray | on with a click, off with another | not there | yes |
| Its files only read, as IMPEX does a minute after each start; then its own program updated (E-1960) | nothing; then the window starts again and IMPEX runs on | 2 s | in the job since PR 211 |
| "Quit the app" in the tray, then killed | runs on without the window; after the kill it stays stopped | yes | yes |

The rows about the link, the new port, the sign-in code and `SIGSTOP` fail with the window as it was before the review.

## Limits
- On the owner's PC since 2026-12-24 00:10Z, after the merge: started through its shortcut, then ended by force twice (`taskkill /F`): back and
  healthy after 28 s with the window open and after 23 s with only the tray. Nothing else of the table was tried there.
- The window follows its own files: after an update it starts again, or loads its page again. It took a file that was only read for an
  update, because Windows reports that as a change of the folder; since PR 211 it compares what the folder holds (`changes.cjs`, E-1960).
- When Windows shuts down, the window stops starting IMPEX. That event exists on Windows only and was not tried; nor was a PC that sleeps
  and wakes up.
- Nothing keeps the window itself running. After "Quit the app" a stop stays a stop, and with Start with Windows off a reboot ends both.
- An IMPEX that hangs and was started by the restart helper or by another program is not this window's to end: the page and the
  notification say that it runs and does not answer. Restarting the computer helps.
- A change that makes IMPEX hang while it starts is undone by the restart helper (IMPEX's own changes), not by the window (an update by hand).
- A network fault that crashes IMPEX within its first minute still counts against the code.
- Windows can keep IMPEX's own port 7700 for itself after a reboot (Hyper-V, WSL, Docker); the page then says so. IMPEX does not move to
  another port by itself: the phone's address and the server's bridge name it.
- A chat page that is open stays open, with what was typed in it, and says only that IMPEX is not running; the reason comes with the
  notification or a click on the icon. A changed sign-in code loads it again.
- To stop IMPEX for an update, quit the window first; otherwise it starts IMPEX again.
- The tray's "Start with Windows" knows only its own entry, not the shortcut in the Startup folder.
