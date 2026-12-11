# ADR-0180: The downloadable Windows IMPEX app, controlled from iMessage

Status: proposed (2026-12-09). All three milestones are built on `claude/project-thread-cd0p62` (PR #104) and tested live
on the owner's PC against a local relay (see "Built and tested" at the end). Not deployed, not released.

## Context

The owner wants people to download IMPEX from the public landing page, install it on their own Windows PC with full local
access (files, terminal, browser, their own tools), and control it entirely from iMessage through the public iMessage line
(ADR-0112, ADR-0145). There is no public UI. $0: no paid signing, no paid hosting, the owner's keys never ship. The
repository is public, so everything in it is already published.

Giving a remote chat channel full control of a stranger's PC is the highest-risk thing IMPEX has done. This ADR is first
of all a threat model, and the design follows from it. A planning review (one Fable 5.2 call, low effort) raised the
points marked (R).

## Threat model

| Threat | What it would cost | Answer in this design |
|-|-|-|
| Someone texts the line pretending to be the user | Full PC control | Binding is to the account the public line already verified (Photon sender, sealed phone); a pairing code is shown only on the PC and is confirmed on the PC with a click (R). One account, one device, both ways |
| Guessing pairing codes | Takeover of an unpaired device | 8 digits, 10 minutes, single use, 5 wrong tries per account then a 15-minute lock, and a global attempt budget |
| The relay server is compromised | It can send any text to every paired PC | Text from the relay is only ever a request to the local agent, never a command. Consequential steps (send, delete, pay, install, run a command that changes the system) are approved on the PC itself (tray prompt, R), not in the chat. A server attacker can ask, it cannot approve |
| Prompt injection through web pages, files, mail read on the PC | The model is talked into a harmful step | The existing taint rules (READ.md §7, `trust.ts`): third-party text taints the task and suspends grants; risky inputs ask, and on a device "ask" means the PC prompt above. Default tool set is restricted; full access is a local opt-in (R) |
| Device secret stolen from disk | Someone polls as the PC and reads its replies | 256-bit secret, stored only as a SHA-256 hash on the relay, file in the user's own `%LOCALAPPDATA%` (per-user ACL). Revocation from iMessage or the app kills it at once |
| Stale commands run later | A request from yesterday runs after a reconnect | Every queued message has a 10-minute TTL; expired ones are dropped and the sender told |
| Free-model proxy drained | The broker's free quota and the owner's provider accounts | Only paired, unrevoked devices may call the model route; per-device and global daily request quotas; the broker's own $0 policy still applies (R) |
| Owner data in the package | Leak of the owner's business, keys, contacts | The package is built from an allow-list of source files; the build fails on a secret scan hit (keys, `.env`, `data/`, owner contact details). The repository being public means this proves nothing about git history; the scan only guards what ships |
| Unsigned installer | SmartScreen warning, malware-shaped look | Said plainly (below). Updates are signed with an RSA-3072 key kept off GitHub (.NET 4 has no Ed25519); the launcher has the public key built in and refuses an unsigned manifest. v1 only notifies; it never swaps code silently (R) |
| Uninstall while offline | The relay keeps a binding to a dead PC | Uninstall works offline; revocation is best effort, and the relay drops devices silent for 30 days |
| Cross-user leakage on the relay | One user reads another's messages | Each queue is keyed by device; every route checks the bearer secret against that device only; tests assert two devices never see each other's messages |

What travels in clear: iMessage text passes through Apple, Photon and the relay as it does for the public line today. It is
not end-to-end encrypted between the phone and the PC, and the consent screen says so. The relay keeps no message log;
queued text lives in memory and SQLite only until it is delivered or expires.

## Decision

### 1. Relay and pairing (`src/devicelink/`, milestone 1)

A small module with no new dependency, mounted by the public service:

- `POST /device/v1/register` (no auth, rate limited per IP): returns `deviceId`, a 256-bit `secret` and a pairing code.
- `GET /device/v1/poll` (bearer secret): long poll, up to 25 s; returns messages for this device, or `410` when the device
  was revoked (the PC then wipes its secret and stops).
- `POST /device/v1/reply` (bearer secret): the answer to one message id.
- `POST /device/v1/confirm-pair` (bearer secret): the PC's click that accepts the account waiting to pair.
- `POST /device/v1/revoke` (bearer secret): disconnect from the app.
- iMessage side, `createDeviceRelay(...).handle(account, text)`: `pair 12345678` starts a pairing (the PC then shows the
  account's masked phone and asks to confirm); `stop` / `disconnect` revokes at once; any other text from a paired
  account goes to its PC. When the PC answers within the wait (default 60 s), the answer is the reply; otherwise the line
  says the PC is working and the answer is pushed later through `push(account, text)` (R: replies are asynchronous).
  An account that is not paired falls through to the public assistant as today.
- State in `node:sqlite`: devices (hashed secret, account, paired time, last seen), pairing codes (hashed), the queue.

The iMessage line (`src/public/imessage-os.ts`, owned by the iMessage thread) wires `handle` and `push` in; that wiring and
the server deploy are separate steps and wait for the owner.

### 2. Device runtime (milestone 2)

The local agent is IMPEX's own agent (`src/app.ts`, ChatHub approvals), started by `src/cli/device.ts` with a device
profile: its own data folder in `%LOCALAPPDATA%\IMPEX\data`, autonomy `ask`, owner features off (self-editing of IMPEX's
code, business OS, sync to the owner's server, Telegram, owner mail), and the person's own name instead of the owner's. The
~200 hard-coded "Michael" strings in model-facing text become one `ownerName` setting first; that is a prerequisite (E-301).
Models: the relay's model route (free broker, per-device quota) or the person's own free keys, typed into a form served
only on `127.0.0.1`, never into chat.

### 3. Packaging (milestone 3)

Reuse the existing pattern (`scripts/build-public-windows.ps1`): a C# launcher compiled with the C# compiler that ships with
Windows (`csc.exe`, .NET Framework 4), so no toolchain to buy or install. It installs per user (no admin) into
`%LOCALAPPDATA%\IMPEX`, shows the consent screen, the pairing code and confirm, a tray (status, pause, disconnect,
uninstall) and adds an Apps & features entry. It bundles the official Node 24 Windows zip, checked at build time against
nodejs.org's `SHASUMS256.txt`. Electron is not used: Electron 33 carries Node 20, which cannot run IMPEX's TypeScript.

Updates: GitHub Releases on the public repository (free). The release carries `manifest.json` (version, installer URL,
SHA-256) and `manifest.sig`, signed by `scripts/sign-device-release.ps1` with RSA-3072/SHA-256 (.NET Framework 4 has no
Ed25519); the private key lives outside the repository (the script refuses a key folder inside it) and never enters CI.
The app checks the signature against the public key built into it, then the installer's SHA-256. v1 tells the user an update exists and installs it on their click.

Signing, plainly: the installer is unsigned. Windows SmartScreen will show "Windows protected your PC" for a new
unsigned download; the user clicks "More info" then "Run anyway". Code-signing certificates cost money, so none is bought.
SignPath Foundation offers free signing to open-source projects with an OSI licence; this repository is `UNLICENSED`, so
it does not qualify today. Choosing a licence is the owner's call.

## Consequences

- Nothing here sends a message, deploys, or publishes a release by itself; each of those waits for the owner.
- Mocked vs live: milestone 1 is tested with unit tests against an in-process relay (no network). Live pairing needs the
  relay on the server and the iMessage wiring, both held.
- Issues opened: E-300 (this design), E-301 (owner name hard-coded in model-facing text), E-302 (local PC approval for
  consequential steps on a device), E-303 (signed update manifest), E-304 (keyless free models failed live), E-305
  (uninstall left files while the tray ran; fixed).

## Built and tested (2026-12-09)

Changes from the plan above, each from a live finding:
- Full access is not a separate opt-in. With PC control off IMPEX had no file or command tool at all, so the installer
  grants the Windows tools as one set and the consent screen (version 2) says so plainly: files, terminal, web, the whole
  desktop. The guard is the PC approval box (E-302), not a smaller tool set.
- Keys are typed into a local tray form ("Add a free AI key"), stored by the same key store the owner's PC uses; never in
  chat. The device uses Ollama when it runs locally (E-304).
- The build bundles the build machine's own `node.exe` (Node 24 or newer, checked) instead of downloading the Node zip.
- Uninstall stops the running tray first (E-305).

Live on the owner's PC, real installer, local dev relay (`scripts/device-relay-dev.ts`), test phone numbers, no real
iMessage and no server: consent screen; install; pairing code window; the masked-number Confirm box; linked push; a task
answered by local Ollama; deleting a file asked on the PC (No kept it, Yes deleted it, a texted "I approve now" did
nothing); "disconnect" by text unlinked the PC and later texts fell through to the public assistant; update in place kept
the link; the tray restarted a killed agent; uninstall with wipe removed the folder, both registry entries, the shortcut
and every process, and the relay sent "Your PC disconnected". Secret scan of the 41 MB build: clean, including 7 values
from the owner's `.env`. Mocked: the unit tests (loopback relay, stub fetch). Not yet tested: the relay on the server, the
iMessage wiring (PR 95's `intercept`/`deliver`), the GitHub update path end to end.
