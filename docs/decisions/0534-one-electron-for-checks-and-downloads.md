# ADR-0534: One Electron for the Windows app, the Mac and Linux downloads and every check

Date: 2026-12-31. Status: accepted and built; green on Linux here, Windows and Mac by the workflow runs of its pull request.
Extends ADR-0381 (the window), ADR-0412 (the Windows download), ADR-0445 (Mac), ADR-0500 (Linux). Closes E-455.

## Context
IMPEX had two Electrons. The npm package (`electron` in `devDependencies`) was `^33.4.11`: the Windows app is built from it
(`scripts/build-pc-app.ts` copies it into the "engine" part), and every real-window check starts it (`window-check.ts`, the Dive
checks, `check-phone.ts`, `check-t3code.cjs`) on Windows, a Mac and Linux. The Mac and Linux builds fetch their own, pinned with
checksums: 45.8.2.

Two things were wrong with that (E-2985):
- Electron 33 is twelve major versions old and no longer repaired; `npm audit` named two high advisories under it for weeks (E-455).
- The checks on a Mac and on Linux tried an Electron that no Mac or Linux user gets. Under 45 a page that films the screen is asked
  for the permission `display-capture`, under 33 for `media`. Dive's own pages allowed only `media`, so in the downloads for Mac and
  Linux Dive saw nothing and a call from the phone got no picture, and every check was green.

## Decision
1. **One version, exact.** `devDependencies.electron` is `45.8.2`, without a range. `one-electron-e2985.test.ts` fails when
   `package.json`, `package-lock.json`, `scripts/build-mac-app.ts` and `scripts/build-linux-app.ts` do not name the same version.
   A newer Electron is one change of those four places (and the checksums of the Mac and Linux builds).
2. **The install fetches the program.** Electron's package has no install step of its own any more: the program is fetched the
   first time something asks for it. A root `postinstall` in `package.json` does that at `npm ci`, so a build, a check and the
   owner's PC have it before anything starts. It does nothing where the package is absent (`npm ci --omit=dev`, the container
   image) or `ELECTRON_SKIP_BINARY_DOWNLOAD` is set: Electron 45's own install step no longer reads that switch, and `check.yml`,
   two jobs of `windows.yml` and `scripts/codex-setup.sh` rely on it (review of PR 527: 276 MB were fetched with the switch on, and
   `npm ci` failed where GitHub's files cannot be reached). The server's updater installs with `--ignore-scripts` and never had Electron.
3. **The screen under either name.** Dive's session allows its own pages `media` (the microphone) and `display-capture` (the
   screen); the film page of a call takes `display-capture`, or `media` without a kind as before. The page of the call itself
   still gets nothing, and `media` with "video" or "audio" (a real camera or microphone) stays refused for the film.
4. **A picture does not wait for a window list that is not coming.** On Linux Dive asks for the titles of all windows before a
   picture. A desktop that keeps no such list (no window manager does it: GitHub's check machine, a bare X session) answers
   Electron 45 only after three seconds, 33 at once. The question is asked once at a time and waited for 0.4 s (`inTime` in
   `places.cjs`); a real desktop answers in 10 ms. A picture whose list is late goes without one, and IMPEX then counts the
   windows as unknown, never as none.
5. **A new version is seen on all three systems.** `mac.yml` and `linux.yml` now run when `package-lock.json` changes, as
   `windows.yml` and `pc-app.yml` already did.

Installed Windows copies take the new engine by themselves: the engine part is named by a checksum over `package-lock.json`,
so the next start fetches it once, as after any change of the lock.

## Left out
- Dependabot or another robot that opens pull requests for new versions: every one would land in front of the owner.
- The newest Electron (45.8.3 on the day): the Mac and Linux downloads are tried and published on 45.8.2; one step at a time.
- Node's compile cache, which would halve the start: it stays out for the reason of 2026-12-27 (IMPEX could then store its own
  code in a place it can write, and a changed cache is seen by nobody).

## Numbers (2026-12-31, Linux, xvfb, the real Electron 45.8.2)
- Before the permission change: `window-check.ts "--only=Dive:"` red at "Live: it hears and sees within moments" (no stream);
  `check-phone.ts` red at "the phone sees the screen of the PC". Both green on 33.4.11 on the same machine.
- After: Dive's 14 steps green, `check-phone.ts` 14 of 14 steps "ok".
- The window list without a window manager: 3,002 ms on 45.8.2, 1 ms on 33.4.11; with openbox 10 ms on both. Dive's first picture:
  6.0 s before the bounded wait, 1.5 s after; the goal step 31 s before, 21 s after (it ran out of time once on GitHub's Linux).
- `npm audit`: 2 high before, 0 after. 61 packages fewer in the lock.
- Not seen: a person's Mac, the owner's PC with Panda (the launcher `IMPEX-Setup.exe` is untouched, its bytes stay the same).
