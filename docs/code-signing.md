# Code signing policy

**Today `IMPEX-Setup.exe` carries no signature**, so Windows may warn about it, and Smart App Control may block it. IMPEX is preparing to apply to the
[SignPath Foundation](https://signpath.org), which signs open source programs for free. This page changes on the day they accept; until then a file that says it is
IMPEX and is signed by anybody is not ours.

## How to check a download now
- Take it only from [the releases of this repository](https://github.com/MichaelHaber0/impex/releases/latest).
- GitHub builds every release from the source in this repository ([`pc-app.yml`](../.github/workflows/pc-app.yml)) and signs a record of that. The installer
  checks this record before it installs or updates anything ([ADR-0412](decisions/0412-impex-for-windows-download.md)). It cannot check itself.

## Rules for signing
- Only programs built by GitHub from the main branch of this repository are signed: `IMPEX-Setup.exe`, which is also the launcher `IMPEX.exe`. Parts made by others
  (Electron, Node.js) keep the signature their makers gave them, or none.
- Every signed file has the product name `IMPEX` and one product version.
- A person approves every signing request by hand.

## Who does what
- Author, reviewer and approver: [MichaelHaber0](https://github.com/MichaelHaber0), the owner of this repository. AI coding agents write most changes as pull
  requests; none of them can sign.
- Everybody with these roles uses two-step login on GitHub, and on SignPath when signing starts.

## Privacy, changes to the PC, removing it
- What IMPEX sends to others and what it keeps: [privacy page](store/privacy.md).
- The installer writes the program into `%LOCALAPPDATA%\Programs\IMPEX`, one entry in Windows' list of installed apps, and icons on the desktop and in the Start menu. It
  needs no administrator. Everything else IMPEX changes on a PC is a task its user gave it.
- To remove it: Windows Settings, Apps, IMPEX, Uninstall. It asks whether your chats and files go too.

To report misuse: <https://github.com/MichaelHaber0/impex/issues>. That page is public. For a security problem write only that you found one, without the details: you get
a private way to send them.
