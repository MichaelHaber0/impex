# ADR-0460: IMPEX for Windows also comes through the Microsoft Store, which signs it for free

Status: accepted (2026-12-28, owner: "work on verifying it", then the card "Windows only, free"). It replaces "no Microsoft Store" of 2026-12-26. Issue E-2500.

## Why
On the owner's second PC Windows Smart App Control blocked the unsigned `IMPEX-Setup.exe` (Code Integrity events 3077 and 3033, 2026-12-28). It has no
exception for one program: a file is signed, known to Microsoft's cloud, or blocked. A package in the Store is signed by Microsoft, and the account for an
individual is free. Not taken: Azure Artifact Signing (9.99 dollars a month), a certificate from a shop, SignPath Foundation (needs an open source licence and a known
project), an EXE in the Store (needs a certificate of our own). For the Mac there is no free way (99 dollars a year): its app stays as it is.

## Decision
1. **An MSIX package beside the download**, from the same code: `scripts/build-store-app.ts`, `src/desktop/store/`. `IMPEX-Setup.exe` stays, byte for byte: Windows has learned to know it.
2. **The package is read-only**, so the person's `.env`, `data` and `workspace` lie in `%LOCALAPPDATA%\IMPEX-Store`. `homeOf` (`installed.cjs`) is the one place that knows; the working folder of
   IMPEX is that folder. The mark is `"store": true` in `pc-app.json`.
   Only the app itself may start programs in the package, not a shell or a tool server that it runs ("Access is denied"). So the launcher copies Node and npm once into the folder Windows keeps for
   the app (`Packages\<app>\LocalCache\runtime-<version>`, gone with the app); IMPEX itself runs with the Node of the package.
3. **Windows does what our launcher does in the download**: installing, updating, removing. No look for releases, no self-update, no change of its own code. "Start with Windows" is a startup task that is off
   until the person switches it on in Windows' settings, so nothing of ours outlives the app.
4. **The alias `impex.exe`** is the launcher's address, because the package's folder has another name after each update.
5. **Writes to AppData and the registry are not virtualized** (`unvirtualizedResources`, as PowerShell in the Store does it): what IMPEX sets up for the person has to be real for other programs.
   Should the Store refuse that capability, the two lines in the manifest can go: IMPEX runs, but such tasks would only seem done.
6. **Beside another IMPEX on the same PC** it is an app of its own: a port from 7760 up (never 7700, which another one may take later), and one folder for everything, the window's profile too.
   Not `%LOCALAPPDATA%\IMPEX`: IMPEX for iMessage lives there and deletes it when it is removed, and a checkout's data can be moved there. Chats are not brought over; the IMPEX account does that (ADR-0424).
7. **Handing in is by hand**: the owner's account, ID and agreements. The workflow `store-app` publishes nothing. What is handed in: `docs/store/listing.md`.

## Limits
- Uninstalling leaves `%LOCALAPPDATA%\IMPEX-Store`: these are the person's chats and files. The privacy page says how to remove them.
- The Store reviews every version (days, not minutes), so an urgent repair reaches the download first.
- 64-bit Intel and AMD only, Windows 10 2004 or later.
