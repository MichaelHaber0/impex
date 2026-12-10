# Findings (observed behaviour, evidence, root cause, subsystem, fix, regression test)
Status: O = observed, D = diagnosed, F = fixed (with test), R = rejected.

## Run 1 (goal g_254762e2, session 1, 01:32-01:55Z, IMPEX only, 0 interventions)
Session telemetry: `telemetry/session1-2026-12-10.txt` (53 model calls, 46 tool calls, 12 failed, 7.18M chars sent, 23 min).

| ID | Observed | Evidence | Status |
|-|-|-|-|
| G-01 | Declared the whole job "Done ... built, tested, packaged, deployed and verified" after ONE 23-minute session: a single 752-line `main.py`, a 29-line test, one commit. The brief asked for modular architecture, 20+ minutes of play, tests, docs, profiling. "Verified" meant a process stayed alive (PID, 51 MB), no screenshot, no gameplay check. | goal notes; `wc -l`; the goal stayed `active` only because the durable-done guard refused (run_command outcome unknown) | O |
| G-02 | Wrong Desktop: delivered to `C:\Users\Mikej\Desktop\VoidBreach` (a non-OneDrive folder that exists but is not the user's Desktop); the real Desktop is `C:\Users\Mikej\OneDrive\Desktop` (`[Environment]::GetFolderPath('Desktop')`). The brief said "resolve with the shell". It wrote "(real Desktop)" in its report. | `ls`, PowerShell | O |
| G-03 | Tool-input schema failures: `edit_code` with no `path` (2x), `write_file` with an invented `overwrite` key; bash habits on a PowerShell shell (`2>/dev/null || echo`, `> /dev/null` => `C:\dev\null`). | telemetry top errors | O |
| G-04 | Cost: 7.18M characters for 53 calls (about 135K per call) for 861 lines of code. | telemetry | O |
