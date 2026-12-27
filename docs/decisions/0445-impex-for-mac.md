# ADR-0445: IMPEX for Mac is a download that updates itself at every start

Status: accepted (2026-12-27, owner: "add the impex app for mac"). Issues E-2400 to E-2419. What is not said here is as in ADR-0412 (Windows).

## Decision
1. **Two disk images**, `IMPEX-Mac.dmg` (Apple chip) and `IMPEX-Mac-Intel.dmg`, macOS 13.5 or later. Inside is `IMPEX.app`: an Electron of its own
   with a small starter (`src/desktop/mac/main.cjs`) and no IMPEX. At the first start it fetches the newest release into `~/Library/IMPEX/app`.
2. **`IMPEX.app` never changes itself**: macOS asks for a permission when an app writes into an app. Everything that is updated lies in the
   library folder. A release that needs a newer starter raises `SHELL` (`updates.cjs`) and old ones say "download it again".
3. **The same feed, workflow and approval as Windows**: `deploy/live-pc.json`, `pc-app.yml`, one GitHub release for both. It is published only
   when Windows and the Mac that builds are green and the Apple chip did not fail, because the newest release has to hold the files of both.
   `manifest-mac.json` is signed for the workflow like the Windows one and checked by `attestation.cjs`.
4. **Updates use the Windows journal** (trial start, copy of the records, way back). The unit test cuts the power at every step.
5. **What it can do on a Mac**: chats, tools, files and commands of the computer (`run_command`, zsh). Not there: IMPEX Dive, clicking and
   typing in other apps, the screen. Paths are compared without upper and lower case, as the Mac's disk does.
6. Closing the window hides it, Cmd+Q ends all of IMPEX.

7. **Going back is a revert on `main`**, never naming a commit from before this change in `deploy/live-pc.json`: the workflow builds a commit with the
   scripts in it, and without the Mac's nothing is published, for Windows either.
8. **What outside text may not start on a Mac** at full access is refused as on Windows and Linux: `launchctl`, LaunchAgents, zsh's start files, the
   Keychain, AppleScript that sends, deletes or switches off, `diskutil erase`. `IMPEX.app` and the notes of the updates are closed to every command.

## Limits
- An urgent Windows release waits for GitHub's Intel Mac too, which builds for both chips. When GitHub has no Apple chip free, the release comes out
  without that check, and the published files are checked there as soon as one is.
- Not signed by Apple (99 dollars a year, against the $0 rule). At the first start macOS says it cannot check the app: System Settings, Privacy &
  Security, "Open Anyway" once. The app is signed "ad hoc", which Apple chips need to run it at all.
- The key of a saved login lies in a file only this user can read, not in the Keychain, which would ask again after every new download.
- Dragging the app to the Trash leaves chats and settings in `~/Library/IMPEX`.
- The browser tool needs Google Chrome, Chromium or Edge. It runs without a window there, and Google may ask it for a robot check.
- Tested on GitHub's Macs (`scripts/check-mac-app.ts`), not on a person's Mac, and without a model.

## Rejected
- The Mac App Store and Apple's notarization: both need the paid membership.
- One image for both chips: twice the download for everybody.
- The Electron 33 of the Windows app: it is old and slows down macOS 26.
