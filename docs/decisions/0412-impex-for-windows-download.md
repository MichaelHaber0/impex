# ADR-0412: IMPEX for Windows is a download that updates itself at every start

Status: accepted (2026-12-24, owner: "add a download IMPEX for pc on theimpex.duckdns.org where u can download IMPEX (LATEST VERSION ALWAYS)
and it auto updates when you start it"). Issues E-2110 to E-2129. Putting it on the site needs the owner's yes.

## Decision
1. **One small file, `IMPEX-Setup.exe`** (C#, `src/desktop/app/`, for the .NET Framework every Windows 10 and 11 has). It installs, starts, updates and
   removes IMPEX. It holds no IMPEX: it fetches the newest release, so an old copy of the file installs the newest version too. For one
   user, in `%LOCALAPPDATA%\Programs\IMPEX`, no administrator rights.
2. **"Latest" is what the owner approved**: the commit that `deploy/live-pc.json` on `main` names (`{ "pc": { "commit": "<40 signs>" } }`), not every
   merge. Changing that file starts `.github/workflows/pc-app.yml`: the commit must be part of `main` with green checks; it is built and tested on
   Windows, then published as the newest GitHub release. The site's button points at the newest release.
3. **Two parts**: the engine (Node, packages, Electron) and the app (IMPEX's own files). A start fetches only what changed.
4. **Where a release comes from is proved without a key**: GitHub signs for the workflow that built it (Sigstore). The program takes only a
   manifest signed for this repository, `pc-app.yml`, on `main`, and only files whose SHA-256 stands in it, never an older version.
5. **An update is on trial.** IMPEX's settings and small data files are copied, the program folders are swapped by renaming, with a journal of every step. If IMPEX does
   not answer `/health`, the old version and that copy come back and this release is not tried again. A power cut ends in the old or the new version, never between.
   Without internet IMPEX starts as it is.
6. **A copy belongs to who installed it.** `.env`, `data/` and `workspace/` are never in a package; the build refuses files that look like keys.
   `IMPEX_OWNER_NAME` puts their name where prompts say the owner's (E-301), and the owner's server address is taken out of the pages (E-2111).
   The window does not raise their copy to full access as it does for the owner: it stays at `auto` (asks after outside text) until they choose otherwise.
   The paid Claude help (ADR-0401) is the owner's alone and is not there.
   Any copy that came out of a package counts as somebody else's, also without a usable name, and the profile of the owner's business is not in it.
   An installed IMPEX does not edit its own code and does not put older code back by itself: releases and the launcher do that.

## Limits
- The file has no paid code-signing certificate, so Windows warns on the first start ("More info", "Run anyway"). A certificate costs money every year.
- Without a key only the keyless free models answer, and those are often busy (E-304). Under Models anybody can add a free key.
- Data above 512 MB is not copied before an update. A changed `impex.mcp.json` is replaced: use `IMPEX_MCP_CONFIG`.
- The browser tool needs Google Chrome. Prompts still say "he" for the owner.
- The Sigstore certificate the program trusts ends 2031-10-05. If Sigstore changes it earlier, installed copies stop updating and need one new download.
- Only `pc-app.yml` may publish releases in this repository: any other one marked "latest" hides the download and the updates.
- A version that answered and crashes later is not taken back by itself; the next release cures it.
- The owner's own PC runs a git checkout and is not changed by this.

## Rejected
- A signing key of our own: it would have to lie on GitHub or on a PC, and whoever has it can put anything on every installed copy.
- `git pull` on every PC: needs git, follows every merge, has no way back.
- electron-updater / Squirrel: a large package more, and without a certificate it does not check who made the update.
- One package with everything: each update would be over 100 MB.
