# T3 Code inside IMPEX: memory, 2026-12-30 (ADR-0491)

Measured by `scripts/check-t3code.cjs` in the `t3code` workflow on GitHub's own machines (run 52815777627, commit 558767c): the real Electron,
T3 Code 0.1.18 from its own release, no coding agent signed in, nothing at work. Megabytes held by the program and everything below it
(working set on Windows, resident memory on a Mac and on Linux), 25 seconds after the start. One run each; a second run earlier the same
day (commit 8339273) differed by up to 30 MB.

| | Windows (x64) | Mac (Apple chip) | Linux (x64) |
|-|-|-|-|
| `npx t3 serve`, as T3 Code's README starts its server | 487 | 438 | 536 |
| The server's program started straight, Node's usual heap | 351 | 321 | 391 |
| The same with IMPEX's small young heap (how IMPEX starts it) | 300 | 257 | 333 |
| IMPEX's server with its window open and connected | 322 | 321 | 390 |
| T3 Code's page as a window of IMPEX, on top of what IMPEX holds anyway | 224 | 280 | 298 |
| Ten minutes after the window was closed, no agent at work (6 s in the check) | 0 | 0 | 0 |
| The first opening, with the download | 17 s | 13 s | 9 s |
| Opening it again | 4 s | 4 s | 4 s |

## What it says
- Next to T3 Code's own command-line start, IMPEX's server holds 187 MB less on Windows and 181 MB less on a Mac while nobody is connected: no launcher beside it (136 and 117 MB there, npx included) and the small young heap (51 and 64 MB).
- Open and unused, T3 Code inside IMPEX costs about 550 MB on Windows and 600 MB on a Mac, server and page together. Closed, the page's share is back at once and the server's after ten minutes.
- A person who never opens T3 Code pays nothing: no download, no program.

## Not measured
- T3 Code's own desktop app (a second Electron with its own main, graphics and helper programs): not installed on these machines, so the saving against it is not a number here.
- A coding agent at work, a long session, a person's PC or Mac. `npx` itself is part of the first row.
- The small young heap makes Node collect more often; how much slower a busy server is was not measured.
