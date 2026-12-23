# ADR-0381: The window keeps IMPEX running, and every end leaves a line

Status: accepted (2026-12-22). Builds on ADR-0029 (self-restart), ADR-0065 (self-heal), ADR-0106 (executive controller) and E-362
(start with Windows). Issues E-1550..E-1555.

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
2. **Only the code's own faults count against the code.** "Runs already", a taken port, a full disk, no memory and an unreadable disk are
   not counted, because older code meets the same. New: an error nobody caught within the first minute is counted; before, a change that
   broke IMPEX seconds after it was up restarted for ever.
3. **Every end leaves a line** in `data/log.jsonl`: `start_refused`, `start_failed`, `crashed` (error, first place in IMPEX's own code),
   `stopped`, and at the next start `last_run_cut_off` with the last sign of life. Causes only, keys blanked, never what was asked or answered.
4. **The window does on the PC what systemd does on the server** (`src/desktop/electron/keeper.cjs`). While it runs, in the tray too, it starts
   IMPEX when it is not there and starts it again when it ended: after 2, 5, 15 and 30 seconds, then every minute. It never starts a second one
   beside a busy one, waits while the restart helper works, and gives an IMPEX that was asked to stop a minute, for whoever asked to bring it
   back. The waiting page says why the last start failed. At the third failure in a row the owner gets one Windows notification.
   An IMPEX that the window or the restart helper started never opens or raises a window itself.
5. **What a start prints is kept**: `impex-output.log` in the window app's own folder (`%APPDATA%\IMPEX`), at most about 256 KB. Not in `data/`:
   that folder may be moved while IMPEX starts.
6. **Switched off is said (E-1555).** The Startup folder and Task Manager's flag are read together. The status page's button (or
   `npm run doctor -- --fix=autostart --apply`) switches it on; `doctor --fix` for everything leaves a choice made in Task Manager alone.

A Windows service was rejected: it needs administrator rights, and a service has no desktop, so no window, screen tools or notifications.

## Checked with the real window (Electron 33.4.11) and a real IMPEX
`npm run check:window` (`scripts/window-check.ts`) does this to a copy of the checkout. The job `window` in `.github/workflows/windows.yml`
runs it on Windows for every pull request that touches these parts, with the clock on US Eastern. The code before this decision fails at
the first line, in the owner's words: the window says "IMPEX hasn't connected yet" and nothing is logged.

| What is done to it | What has to happen | Linux container | Windows runner |
|-|-|-|-|
| Its lock holds a number that another program has now | up, that program left alone | 2 s | 3 s |
| Killed (`taskkill /F`) | back | 4 s | 3 s |
| A wrong setting in `.env` | the reason on the page after a click on the icon, one notification at the third failure | 0 s, none possible there | 1 s, shown |
| Its port taken by another program right after an update, two failed starts | the update stays, up after the port is free | 62 s | 61 s |
| Restarts itself | one helper, no second copy | 3 s | 3 s |
| Killed right after that | back | 69 s | 69 s |
| Window quit, then killed | runs on without the window; after the kill it stays stopped | yes | yes |

## Limits
- Not run on the owner's PC before the merge. The tray's menu was not tried on Windows.
- When Windows shuts down, the window stops starting IMPEX. That event exists on Windows only and was not tried.
- Nothing keeps the window itself running. After "Quit the app" a stop stays a stop, and with Start with Windows off a reboot ends both.
- An IMPEX that hangs without ending is not restarted: it may be busy with work that must not be cut off.
- A chat page that is open stays open, with what was typed in it, and says only that IMPEX is not running; the reason comes with the
  notification or a click on the icon.
- To stop IMPEX for an update, quit the window first; otherwise it starts IMPEX again.
- A wrong setting, or a network fault that crashes IMPEX within its first minute, still counts against the code.
- The tray's "Start with Windows" knows only its own entry, not the shortcut in the Startup folder.
