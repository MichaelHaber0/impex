# ADR-0424: An IMPEX account for the desktop app, which IMPEX itself cannot read

Status: accepted (2026-12-26, owner: "add save information and all settings a logging in to impex with the desktop app"). Issues E-2260 to E-2279.

## Decision
1. **One account system.** The account is a row of the public service's `accounts` (ADR-0170) with two tables beside it (`saved_accounts`,
   `saved_devices`), not a second login. Verification emails cannot be sent for $0 today, so it is a name (an email address works as one, and is not
   checked) and a password. Forgetting the password is what the **recovery code** is for: shown once, 25 signs.
2. **Encrypted before it leaves the computer** (`src/account/crypto.ts`). scrypt makes two keys from name and password: one proves who he is, the
   other opens the data key and never leaves. The service keeps a blinded name, fingerprints of the proofs, the wrapped data key and one encrypted
   box (4 MB a person, 128 MB in all; boxes that are already kept may grow up to 192 MB). Whoever has the service's database can guess passwords, one scrypt each, and nothing else.
3. **The computer's files stay the working copy** (`src/account/saved.ts`). Everything works without an account and while the service is away. Saving is by
   itself: after 20 s, then every 5 minutes when something changed. Two computers are joined in three ways (here, there, what both last agreed on).
   In the background what he did here counts; at a login the account's settings count, and what they replace is kept in `data/account-before/` (last 10).
   They are joined thing by thing (a contact, an item of a list, a setting, a key), so what is deleted or changed on one computer is so on the other.
   **Only evidence counts as a deletion:** a missing file or folder is filled again, a damaged or unreadable one stops the save, a conversation counts as
   deleted when it lies in `sessions/deleted`. What a deletion takes from the other computer is kept there in `account-before` too. A value an older
   IMPEX refuses is carried along. Vaults that were made separately both stay where they are, and he is told.
   An older box than the last one, or one that does not open, is refused; when he logs in again himself, an older one is joined and what stands here counts.
   Logging in to an account this computer never had asks first when something of his own is here, because it goes into that account.
4. **Saved:** settings, how the window looks, notes, skills, lessons, contacts, lists, standing rules, muted alerts, quiet hours, notification
   settings, the list of connections, the model keys (also those in `.env`, since 2026-12-27: the owner wants "all connectors and models" of his IMPEX in the account; E-2277), the vault as the sealed file it is, and the newest conversations (200, 1 MB each, 12 MB).
   **Stays on the computer:** reminders, schedules and goals (two computers would both carry them out), sign-ins that belong to a device, connections with a
   token in them, the safeword, what a computer may be controlled by, the rest of `.env`, the paid Claude key, records.
   How much IMPEX may do without asking comes along only when he logs in himself, never in the background.
5. **Only IMPEX's own window** may use `/v1/account` (ADR-0408). A program with the sign-in code could otherwise make an account of its own and carry everything
   away in it. The login of the computer lies in `data/account.key`, sealed to the Windows account; where sealing fails it is not kept.
6. App and service can be released in either order: until the service answers `/api/saved/hello` the card does not come up. `IMPEX_ACCOUNT_URL=off`
   switches it all off.

## Limits
- Password and recovery code both lost: nobody can open the box. That is the price of point 2.
- A name is taken by whoever is first; it proves nothing about an email address.
- Wrong tries by strangers (100 in an hour, from at least ten addresses) keep a new computer from logging in for up to an hour. Computers that are logged in are not touched.
- "That name is taken" tells whoever asks that a name has an account (30 questions an hour for one address).
- A new password or recovery code does not change the data key: who once had the key and gets hold of a later box can open it. The first guesses of
  every password list are refused, a weak password beyond them is not noticed.
- Of a conversation continued on two computers at once the newer one stays; the other is in `account-before` (last ten).
- A model key in `.env` is used by that computer as long as it stands there, so removing it on another computer brings it back. When `.env` is gone or loses
  the key, IMPEX takes it from the account into `data/model-keys.json`, because a lost file looks the same as a line taken out on purpose. To remove a key
  for good, take it out of `.env` and then out of that file (for his own model server: Disconnect on the Models page, once more).
- Once a key was entered on the Models page, a newer one in `.env` is used on that computer but does not reach the account.
- `CLOUDFLARE_ACCOUNT_ID` is a setting, not a key, and stays: on a new computer it has to be set again beside the Cloudflare token.
- A box the account does not take whole keeps the newest conversations; the others stay on the computers. A key removed on one computer goes from the
  other's file at its next save, and out of its running IMPEX at the next start.
- After "Delete account" copies stay in the service's encrypted backups for up to 7 days.
- No web or phone login to this box yet. Accounts of the public web app and texting line are separate rows.
- The service's size limits come from its one free server (1 GB of memory): three boxes move at a time, one for each address, in pieces
  of 256 KB. `scripts/rehearse-public-web.ts` measured 113 MB at most (91 at rest) against the unit's limit of 180 (2026-12-27, made-up data).
