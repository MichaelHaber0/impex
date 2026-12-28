# ADR-0463: IMPEX Dive in the Mac app

2026-12-28. Status accepted. E-2520. Builds on ADR-0393/0394/0442 to 0444 (Dive) and ADR-0445 (the Mac app).

## Context
The owner, 2026-12-28: "make the skydive for mac too". Dive's brain and window already run anywhere; its hands and eyes were Windows only (`Hands.cs`).

## Decision
1. **One helper in Swift** (`src/dive/mac/Hands.swift`) with the same JSON lines as `Hands.cs`: accessibility for what is on the screen, CGEvent for mouse and
   keys, an event tap that notices the user, ScreenCaptureKit for the drawing's comparison. Only Apple's own frameworks, no package. It is compiled when the app is built
   (`scripts/build-mac-hands.ts`, both chips in one file) and lies in the part of the app that updates itself.
2. **One set of rules.** The helper names what it finds as Windows does (Button, Edit, ListItem); `mac/apps.ts` gives programs the names `policy.ts` knows; `mac/keys.ts` makes "ctrl"
   mean the key for shortcuts (Command) and "macctrl" the real Control, and tells the rules what a key does in Finder. A second policy would drift from the first.
3. **Places are points of the whole desktop**, not pixels, because macOS counts so everywhere. The pictures stay as sharp as the screen.
4. **Permissions.** macOS lets the user switch on Accessibility (mouse, keys, reading windows) and Screen Recording (pictures, titles of windows). Both count for IMPEX.app, which starts everything
   and never changes itself, so an update of IMPEX does not lose them; a new IMPEX.app (a new download) does, because the signature is ad hoc. Dive says which switch is
   missing, opens it, and goes on by itself. Private asks for no pictures and so not for Screen Recording. Without that switch nobody can say whether passwords are on the screen, so no picture goes out.
5. A closed list never chooses by key on a Mac, so its entries are read when it is open. In Finder a file goes by its real name with its ending, also where Finder hides it; a file without an
   ending and an app outside the Applications folder count as a program.

## Not chosen
- JavaScript for Automation (`osascript`): no event tap, so nobody would notice the user taking over; slow.
- An npm package for the mouse (nut.js, robotjs): a native dependency per chip and Node version, and none reads controls.

## Limits
- macOS 15 and later may ask again now and then whether IMPEX may see the screen: an app without Apple's $99 signature cannot change that.
- The bar and the drawings can be in the pictures on macOS 15 and later: Apple gave up the way to leave a window out.
- Nothing can be pressed in windows that macOS protects itself (the password prompt of the system, parts of System Settings).
- Tried on GitHub's Macs (`mac.yml`, `scripts/dive-hands-check-mac.ts`, `scripts/check-mac-app.ts`), not on a person's Mac, not with a real model.
