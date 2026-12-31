# ADR-0500: IMPEX for Linux

2026-12-31. Status accepted. E-2760. Builds on ADR-0412 (the download for Windows) and ADR-0445 (the Mac app).

## Context
The owner, 2026-12-30: "make impex for linux (skydive too)". IMPEX itself has always run on Linux (the server); what was missing is the thing a
person downloads: an app that installs IMPEX, shows its window and keeps it up to date, as on Windows and on a Mac. Dive there: ADR-0501.

## Decision
1. **The Mac's starter, on Linux too.** `src/desktop/mac/main.cjs` and `updates.cjs` do on Linux what they do on a Mac: fetch the newest release,
   prove it, try it, go back when it does not start. `createUpdates` takes `kind` ("mac" or "linux"): each has a manifest of its own
   (`manifest-linux.json`, product `impex-linux`) in the same GitHub release, signed the same way (Sigstore, `attestation.cjs`). No second update system.
2. **Where things lie.** The app (Electron 45.8.2, checksum pinned) never changes itself. IMPEX, its Node and the person's settings, data and work lie in
   `~/.local/share/IMPEX`, as `~/Library/IMPEX` on a Mac. IMPEX's own processes are found through `/proc/<pid>/exe`.
3. **Two downloads for each kind of chip** (`scripts/build-linux-app.ts`): a package for Debian, Ubuntu and Mint (`IMPEX-Linux.deb`,
   `IMPEX-Linux-arm64.deb`: `/opt/IMPEX`, an entry in the menu, the command `impex`, and what it needs named for the system's installer) and an archive
   for every other Linux (`IMPEX-Linux.tar.gz`: unpack, start `impex`; it writes its own menu entry for this person).
4. **Chromium's guard stays on.** In the package `chrome-sandbox` belongs to root and may act as root, which is how Chromium works where a system
   forbids the other way to programs it does not know (Ubuntu 24.04 and later). Nothing in the app passes `--no-sandbox`; a test says so.
5. **Open when I sign in** is a file in `~/.config/autostart` (Electron's own switch does nothing on Linux). Quit ends all of it, as on a Mac.
6. **A release waits for Linux too** (`pc-app.yml`: job `linux` builds and checks; `publish` needs it). Never name a commit from before this ADR in
   `deploy/live-pc.json`: it has no script for Linux and nothing would be published, for Windows and the Mac either. Go back by a revert on main.

## Checked
`scripts/check-linux-app.ts`, 16 steps with the real package, Electron, Node and IMPEX and a feed on the same computer: the archive installs and opens;
the package installs with `apt-get`; the welcome window waits; install and open; Dive starts its helper; a newer version brings only its new part;
releases signed for a branch, by a stranger, changed after signing, with a changed package, writing `.env`, or made for the Mac are refused; a version that
does not start is taken back with the data; it starts without a network; ending the window ends all; removing the package leaves the person's folder.
Run in a Linux container (as root, so there with Chromium's guard off) and on GitHub's Ubuntu 24.04, x64 and Arm, as a person with the guard on.
`test/unit/linux-app.test.ts`.

## Limits
- Not tried on a person's Linux computer, with a real desktop (GNOME, KDE), nor a model's answer in an installed copy.
- No package for Fedora or Arch (the archive is for them). On Ubuntu 24.04 and later the archive does not start from a person's folder: the package is
  the way there. The check says which of the two it met.
- The login to an IMPEX account in the Linux app was not tried (`check-pc-login.ts` knows Windows and the Mac); without a keyring Chromium keeps what
  it saves only lightly protected.
- No signature of a distribution: `apt` installs the file a person downloaded, and the app proves every later release itself.
