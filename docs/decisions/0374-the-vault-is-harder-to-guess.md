# ADR-0374: the vault is harder to guess, and its passphrase has a place in the window

Date: 2026-12-22, amended 2026-12-24. Status: accepted (draft PR). Issue: E-444. Builds [ADR-0289](0289-vault-hardening-proposal.md) with the changes below.

## Context
The vault file travels: to the server, and to Drive as a backup. Whoever holds a copy can guess the passphrase offline, at the price
of one scrypt per guess. Files made until now used N=2^15, r=8, p=1, a third of the least OWASP asks for (Password Storage Cheat Sheet,
read 2026-12-22: 2^17/8/1, 2^16/8/2, 2^15/8/3 and two more, all equal). The passphrase could be typed in Telegram only: several messages
said "unlock it in the IMPEX window", which had no such field.

## Decision
1. **A second file format in which the passphrase opens the key.** A new vault gets a random key; the passphrase, stretched with
   N=2^16, r=8, p=2, encrypts that key (`kdf` and `wrap` in the file). 64 MiB for about 0.3 s, once per unlock; the server has 1 GB.
2. **An older vault becomes one by itself when its passphrase is typed.** The key inside stays the same, so whatever was sealed with it
   goes on working: a remembered device, sign-ins that belong to one computer, the other machine's open vault. The old salt leaves the file
   (only a hash of it stays, as the vault's `id`), because with it a guess would cost the old price. The new file is written beside the old one,
   opened with the passphrase as a test, and only then put in its place; when that fails the vault opens as before.
3. **Older IMPEX code cannot open the new format**, on purpose (its contents are bound to the format). It would otherwise save the file
   without the way from the passphrase to the key, and the vault would be lost at the next restart.
4. **What a file may ask for is limited** (N 2^15 to 2^18, r 8, p up to 16), so a changed file can neither weaken the guess nor eat the memory.
5. **Settings in the window has a Vault row:** make it, unlock it, lock it, open it by itself on this device. `POST /v1/vault`; no tool
   and no chat reaches it, and the passphrase is neither logged nor sent back.
6. **`IMPEX_VAULT_CHAT_UNLOCK=off`** refuses `/vault create` and `/vault unlock` in Telegram, whose servers see the passphrase. Default on, because
   the server's vault may have to be opened from a phone.
7. **A value that `/secret get` shows him in Telegram is for his eyes** (2026-12-24). An inline reply or a reaction to that message used to hand
   the value to the model as the quoted words. Now the model reads "a secret from his vault, shown to him alone" in its place, also after a
   restart (`telegram-offset.json` keeps the numbers of the last 100 such messages, no value). A message that the other copy of IMPEX sent is known by the
   value while the vault is open; a value of three characters or fewer is not. Such an answer is never read aloud.

## Differences from the proposal
No separate "record first, raise later" step: 2 and 3 make a mixed pair of devices safe (the older one locks, nothing is overwritten).
No upgrade command and no backup of the weak file. N=2^16 with p=2 instead of 2^17: the same strength for half the memory.

## Accepted
- **PC and server are updated together.** A machine on older code that receives the new file says the vault is locked, and its
  connected services wait until it is updated. Going back to a release before this one after the passphrase was typed does the same.
- Copies made before (Drive, backups) keep the old, cheaper guess. A passphrase that was ever weak should be changed by making the keys new.
- Windows' account protection and the server's opt-in key file open the vault for any program of the same account. `/vault remember` and the
  window say so. No code can change that without hardware keys, which need a dependency.

## Verified
`test/unit/vault-hardening-e444.test.ts` (12 tests with real files and real scrypt; 10 failed on main), the sync and vault tests that were there, and the
Vault row clicked through in headless Chromium: made, two different phrases refused, locked, wrong phrase refused, opened. Point 7: `private-kept-e1498.test.ts` ("E-444: ..."), a stub Telegram. Not tried on the PC or the server.
