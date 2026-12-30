# ADR-0491: T3 Code runs inside the IMPEX app, fetched on the first use and stopped when unused

Status: accepted (2026-12-30, owner's request: "add t3 code from github to impex also and optimize it for mac and windows when it comes to ram usage"). E-2700..E-2703.

## Context
T3 Code (<https://github.com/pingdotgg/t3code>, T3 Tools Inc., MIT) is one window for the coding agents a person is signed in to: Codex, Claude Code, OpenCode and others.
It is a large program of its own: 41,000 files of source, a release of 165 to 200 MB that unpacks to 520 MB, a server that holds about 390 MB while nobody uses it, and a desktop app that is a second Electron.
Its licence covers the code; its name and logo are trademarks, and a changed copy may not carry them (`TRADEMARK.md` there).

## Decision
1. **IMPEX ships none of T3 Code and changes none of it.** The app downloads T3 Code's own release from T3 Code's own GitHub releases on the first "Open T3 Code". So IMPEX's download stays as small as it is, a person who never opens it pays nothing, the name stays T3 Code's, and the window says who makes it and that IMPEX is not affiliated.
2. **One version is named in the repository with the SHA-256 of each archive** (`src/desktop/electron/t3code/release.cjs`). Other bytes are never unpacked or run. The release's own `SHA256SUMS` is not trusted for that: it lies beside the archive. A newer T3 Code comes with a newer IMPEX; older versions are removed from the disk.
3. **Its page is a window of IMPEX**, not T3 Code's desktop app: no second Electron. The pages have a store of their own (`persist:t3code`), never get IMPEX's key, stay at the server's address on 127.0.0.1, and send every other link to the person's browser. The microphone, notifications and the clipboard are allowed for that address only.
4. **Memory** (`server.cjs`):
   - the server runs from the first opening on and is stopped ten minutes after its window was closed, once no program of it (a coding agent, a terminal, a git) is at work; "Keep running in the background" in the tray turns that off, for somebody who uses T3 Code's phone app;
   - the window is closed, not hidden;
   - the server is started straight, without T3 Code's Node launcher that stays beside it;
   - its young heap is 1 MB instead of 16 (`NODE_OPTIONS=--max-semi-space-size=1`, the person's own value wins). Node 18 to 24 take the option; coding agents written for Node inherit it on Windows and on a Mac.
5. **The server gets the person's environment** (their agents find their programs, sign-ins and keys by it) **without `IMPEX_*`, `ELECTRON_*` and `T3CODE_*`**, with its data under the app's own profile (not `data/`, which is backed up daily), and with T3 Code's usage data off (`DO_NOT_TRACK=1`).
6. **In the desktop app only**: a button in the app's page (shown there only) and "T3 Code" in the tray menu. Not on the server, not on the iMessage lines, and no tool of the agent: T3 Code is a person's window, and what its agents do is theirs.
7. The app does not restart itself under an open T3 Code or a coding agent at work, and ends the server when it quits.

## Left out
- A copy of T3 Code's source in this repository under another name: half a gigabyte and a second product to maintain, for nothing a person would see.
- A cap on the server's old heap (`--max-old-space-size`): 64 MB did not start, 96 MB saved 15 MB more and risks a crash in the middle of an agent's work.
- A tool that lets IMPEX's own agent start T3 Code threads: it would let outside text reach coding agents that run with the person's sign-ins. Not asked for.

## Numbers
Measured by `scripts/check-t3code.cjs` (real Electron, T3 Code 0.1.18, no agent signed in); the table is in `docs/evals/t3code-memory-2026-12-30.md`.

## Limits
- T3 Code has no build for a Mac with an Intel chip: the window says so there.
- A coding agent has to be installed and signed in by the person; none was run through it here, so "a coding agent at work keeps the server" is tested with stand-ins and with the real list of programs only.
- A terminal left open in T3 Code counts as work: the server then stays.
- With "Keep running in the background" the server still ends when the app quits or restarts itself after an update.
- Not signed by IMPEX: T3 Code's own programs carry T3 Code's signature or none; an antivirus that holds them back is not worked around.
