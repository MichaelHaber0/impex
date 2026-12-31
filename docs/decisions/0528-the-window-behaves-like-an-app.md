# ADR-0528: The desktop window behaves like an app: its place, a right click, the text size

Date: 2026-12-31. Status: accepted and built; seen in a real Electron window on Linux, not yet on Windows or a Mac by hand
(`scripts/window-check.ts` runs there on GitHub). Extends ADR-0381 (the window keeps IMPEX running) and ADR-0500 (Linux).

## Context
The owner asked (2026-12-31) to improve every aspect of IMPEX. Looked at as a person who uses the window all day, three things
every desktop program does were missing (E-2943..E-2945): the window opened at 1180 x 820 in the middle every time, wherever it
had been left; a right click did nothing, so text in an answer could only be copied with the keyboard and a misspelt word had no
suggestions; and the text could not be made larger, although Electron removes the menu that normally carries those keys.

## Decision
One file, `src/desktop/electron/comfort.cjs`, holds all three, and `main.cjs` calls it in three places. Its deciding parts are
plain functions with no Electron in them, so they are tested without a screen.

1. **Place.** The window's bounds (the normal ones when it is maximized, plus that fact) are written to `window-place.json` in
   the app's own data folder a second after the last move, and when it is closed or hidden. At the next start `fitPlace` reads
   them against the screens that exist now: a size is cut to the screen and never under the window's minimum; a place no screen
   shows any more (a monitor was unplugged) keeps the size and lets the system choose where. A missing or damaged file means the
   usual size. A window that starts hidden (at login) is maximized on its first show, not behind the user's back.
2. **Right click.** Only on IMPEX's own pages, never in T3 Code or the built-in browser's pages: Copy on picked text; Cut, Copy,
   Paste, Select all in a field, with the spelling suggestions first and "Add to dictionary"; on a link "Open link in your
   browser" and "Copy link address", and only for `http` and `https` addresses. A right click on nothing shows no menu. In the
   page, a right click on a message with text picked is left to this menu and no longer opens the reactions.
3. **Text size.** Ctrl (Cmd on a Mac) with plus, minus and 0, in half steps between -3 and +5, kept by Electron per address so
   it survives a restart. Settings has the same three buttons for people who do not know the keys; the page asks through
   `window.open("impex://zoom/in|out|reset")`, which the window answers itself and never opens.

## Rejected
- A preload script with an IPC channel for the zoom buttons: the app has none today, and one more bridge into the page is one
  more thing to guard. The `impex://` link is refused by any browser, so the buttons are simply not shown outside the app.
- Electron's own application menu (it brings these keys): it also brings reload and developer tools to every user.
- `electron-window-state` and `electron-context-menu`: two dependencies for 150 lines; a new runtime dependency needs an ADR of
  its own and neither does more than this.

## Consequences and limits
- `src/desktop/app` (the Windows starter in C#) is unchanged, so IMPEX-Setup.exe keeps its bytes.
- Spelling suggestions need a dictionary: Windows and macOS bring theirs, Chromium downloads one on Linux. Not seen with a real
  dictionary. A maximized window coming back maximized was not seen either (the test screen has no window manager).
- Tests: `test/unit/window-comfort.test.ts` (9, the pure parts), and a step in `scripts/window-check.ts` (real window: zoom by
  key and from the page, the place written, the same size after quit and reopen).
