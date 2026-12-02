# ADR-0084: the vault is remembered per device and synced across devices

Date: 2026-12-02. Status: built on `feat/vault-remember`, not merged. Nothing is switched on by default.

## Problem
The vault (`data/vault.json`) holds the connector keys, the Google sign-in and some model keys. Its passphrase is never saved, so every IMPEX restart locked it again and the connectors that live in it (Brevo, GitHub, Google) stopped working until the passphrase was typed. Michael also uses IMPEX on several devices and wants one vault, not one per device.

## Decision
1. **Same vault on every device, through the existing sync link.** `vault.json` is already end-to-end encrypted (AES-256-GCM under a scrypt key from the passphrase). It now carries two plain fields, `rev` (a save counter) and `updatedAt`. `syncVault` (in `src/cli/sync.ts`, next to the memory sync, same SSH link and 15-minute rhythm) copies only that sealed file. (Amended 2026-12-02, see the end.) The server stores bytes it cannot read; it never gets the passphrase, the key or a plain secret.
2. **The passphrase is typed once per device.** A device that pulls the vault asks for the passphrase on first use. An open vault re-reads the new file with the key it holds (`vault.reload()`).
3. **Remember this device (opt-in, off by default).** `/vault remember` (Telegram) or `POST /v1/manage {kind:"vault",action:"remember"}` seals the unlocked vault's key with Windows DPAPI (current user) into `data/vault.json.sealed`. At start-up IMPEX opens the vault with it before any connection starts. `forget` deletes it. Only Windows has a sealer; elsewhere the option does not exist. Trade-off, stated to the user: any program running as the same Windows user can read the vault on that PC.

## Safe defaults where only Michael can decide
- **Forgot passphrase:** no recovery. That is what end-to-end means; the vault would have to be made again and the connectors re-entered. No recovery key is stored anywhere.
- **Conflict** (two devices saved the same revision): the newer file wins; the other is kept as `vault.json.conflict-<time>`, still sealed and openable with the same passphrase.
- **Two vaults made separately** (different salt): neither is overwritten; `vault_sync_different` is logged. Michael keeps one.
- **OAuth sign-ins** (Higgsfield) live in `connections.json`, not the vault, and are not synced because that would send tokens to the server in the clear. Each device signs in once.

## Not done (follow-up)
- Syncing the connector *list* (names, URLs, which tools are allowed) between devices. It needs removal tracking so a removed connector does not come back. Key-based connectors already work on a second device once the vault is there and the connector is added.
- A button for remember/forget in the web app (the API and Telegram commands exist).
- Changing the passphrase.

## Tests
`test/unit/vault-sync.test.ts`: remember/forget/stranger, no sealer, stale sealed key, two-device sync both ways, the server never being sent the passphrase, key or any secret, conflict, separate vaults, old files without `rev`, and the real DPAPI round trip on Windows.

## Addendum: the always-on server (Linux), same day
The goal of IMPEX running 24/7 on the server with the PC off (Brevo, Gmail, scheduled work) cannot work if a person must type the passphrase after every server restart. So the server gets the same "remember" option with a different sealer, `serverKeySealer` (`src/secrets/seal.ts`):
- **Off unless asked twice.** It exists only when the server's own `.env` says `IMPEX_VAULT_REMEMBER=file`, and it does nothing until a person unlocks the vault there and runs `/vault remember` once. `/vault forget` deletes it.
- **Where the key lives:** `data/vault.json.sealed` on the server only. Mode 0600, owned by the account IMPEX runs as. It is never synced (only `vault.json` travels), never in git, never inside the vault file. A copy with looser rights, or another owner, is not trusted and the passphrase is asked for instead.
- **The honest trade-off:** anyone who gets into that account on the server can read the connector keys, so a server compromise exposes them. The synced vault file is still useless without the passphrase or this key file. This is a deliberate step down from "the server can't read your secrets", chosen so the server can run unattended.
- **Not verified on this PC:** the Linux file-mode checks run only on Linux; here the mode test is skipped. They must be run on the server before relying on them.

## Amendment (2026-12-02): sync by the agreed version, not the save count

"The higher `rev` wins" lost a Gmail sign-in on the PC. The local file was rewritten without a count, then the new secret was saved at rev 1. The server's older copy (rev 2) then replaced it, with no copy kept. Now `vault.sync.json` keeps the version (a hash of the nonce and ciphertext) that this device and the server last agreed on. The server's file replaces the local one only when the local one has not changed since then, and the local file is pushed only over an unchanged server copy. When both changed, or no version was agreed yet (the first sync after this change), the newer file is kept and the other is put aside as `vault.json.conflict-<time>`. The vault also never lowers its own save count below what it has seen. Regression test: "a new secret on this device is never replaced by the server's copy".
