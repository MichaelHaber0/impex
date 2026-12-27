# ADR-0419: Backups of what IMPEX knows, and the way back

Status: accepted (2026-12-27, from Grok's notes, GitHub 303). Issue E-2234. Code: `src/recovery/backup.ts`, `src/shared/tar.ts`.

## Decision
1. **One `.tar.gz` a time**, `impex-backup-<id>.tar.gz` in `data/backups` or `IMPEX_BACKUP_DIR`, readable without IMPEX, with `manifest.json` (every file, its size and
   SHA-256). Written beside its place and renamed when whole. `data/backups/index.json` keeps the fingerprint of each archive IMPEX made.
2. **A list says what goes in** (`BACKED_UP`): notes, reminders, contacts, lists, skills, goals, conversations, exports and the like. **Never in it:** keys, sign-ins, `.env`,
   permissions and settings, waiting messages, records, businesses' books, workspaces, the browser profile. `NOT_IN_IT` gives the reason for each; a test fails on a new data
   file that is in neither list. The vault goes in as the locked file it is, and the answer says so.
3. **A restore is prepared while IMPEX runs and put in place at the next start**, before anything opens the data: a running IMPEX would write its old state back. It waits
   for that start only after his yes, so Ctrl+C or a closed window at the question leaves nothing behind. Every fingerprint is checked when it is prepared and again at the
   start. A damaged, foreign or newer archive, or one with any other file in it, changes nothing.
4. **First a backup of how things are now**, so a restore can be taken back too. Without it nothing is replaced. **All of it or nothing:** when a file cannot be replaced
   (locked, full disk), those before it get their old content back and he is told why. Cut off in the middle, the next start goes on.
5. **Nothing goes off by itself afterwards.** A one-time reminder whose time has passed stays away, a repeating one goes on with its next turn, and active goals wait for
   "resume". A mail for later is an order on its way: each stays exactly as it waits now, and none comes back. What was set again, what stayed away and what is gone is
   said to him, and is in no log.
6. **An older backup never loosens anything.** Standing rules, muted alerts, the marks for private files and the vault come back only where there are none, as on a new computer.
   Conversations begun since stay.
7. **A daily one by itself** (`IMPEX_DAILY_BACKUP`, on): the last 7 stay and one a week for 4 weeks before them, 10 he asked for, 3 made before a restore.
   All together at most 200 MB (the oldest daily ones go first), because the server's updater copies the data folder at every release. The daily one needs 2 GB free
   beside its own size, else it is left out and only the log says so (the health check tells him of a full disk). While a task runs it waits for the next hour, for at most
   a day; the very first one does not wait. Measured in a container: 100 MB of conversations in about 1 s with 128 MB of heap, longest pause for other work 16 ms.
8. Ways in: `npm run backup`, `/backup`, the tool `data_backup`, `/v1/backups`. Putting one back is asked about at every autonomy level. A file from another
   computer is only taken from the command line (`npm run backup -- restore <file>`), never from a chat.

9. **Only his.** The folder is 0700, an archive 0600. For the tools an archive is a secret like the conversations: reading asks, changing and uploading are refused, by its
   name also outside `data/`; the refusal says where they lie, since only he copies one to a stick. No mail IMPEX sends has files.
10. **His safeword** (ADR-0404) is taken out of the archives too when it is taken out of what was saved before. Each is read through first, and one without it is never
    touched. One with it is written anew beside the old one, file by file in memory, so nothing is unpacked onto the disk and only the room of one archive is needed. The
    list gets the new fingerprint just before the new archive takes its place, and keeps the old one beside it: cut off there, it can still be put back and the next
    cleaning ends the work. Without room, or while another program holds it, it stays for the next time he says the word. Only a damaged one, or one that has it and
    that IMPEX did not make, is removed, since it can never be put back; he hears that. The list is changed under a lock, because `npm run backup` may run beside IMPEX.

## Consequences
- A note he has IMPEX forget stays in the backups until they age out, on his computer only.
- In the data folder a backup does not survive a broken disk: `IMPEX_BACKUP_DIR` on another one does.
- With two linked computers each has its own backups. A note deleted on both and brought back on one can be deleted again by the memory sync.
- The public number is not covered: it has its own encrypted backups (`src/public/backup.ts`).
