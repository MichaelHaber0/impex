# ADR-0419: Backups of what IMPEX knows, and the way back

Status: accepted (2026-12-27, from Grok's notes, GitHub 303). Issue E-2234. Code: `src/recovery/backup.ts`, `src/shared/tar.ts`.

## Decision
1. **One `.tar.gz` a time**, `impex-backup-<id>.tar.gz` in `data/backups` or `IMPEX_BACKUP_DIR`, readable without IMPEX, with `manifest.json` (every file, its size and
   SHA-256). Written beside its place and renamed when whole. `data/backups/index.json` keeps the fingerprint of each archive IMPEX made.
2. **A list says what goes in** (`BACKED_UP`): notes, reminders, contacts, lists, skills, goals, conversations, exports and the like. **Never in it:** keys, sign-ins, `.env`,
   permissions and settings, waiting messages, records, businesses' books, workspaces, the browser profile. `NOT_IN_IT` gives the reason for each; a test fails on a new data
   file that is in neither list. The vault goes in as the locked file it is, and the answer says so.
3. **A restore is prepared while IMPEX runs and put in place at the next start**, before anything opens the data: a running IMPEX would write its old state back. Every
   fingerprint is checked when it is prepared and again at the start. A damaged, foreign or newer archive, or one with any other file in it, changes nothing.
4. **First a backup of how things are now**, so a restore can be taken back too. Without it nothing is replaced. Cut off in the middle, the next start goes on.
5. **Nothing goes off by itself afterwards.** A one-time reminder whose time has passed stays away, a repeating one goes on with its next turn, a mail for later comes back only
   when it still waits now (else it could go out twice), and active goals wait for "resume". What stayed away is said.
6. **An older backup never loosens anything.** Standing rules, muted alerts, the marks for private files and the vault come back only where there are none, as on a new computer.
   Conversations begun since stay.
7. **A daily one by itself** (`IMPEX_DAILY_BACKUP`, on): the last 7 stay and one a week for 4 weeks before them, 10 he asked for, 3 made before a restore.
8. Ways in: `npm run backup`, `/backup`, the tool `data_backup`, `/v1/backups`. Putting one back is asked about at every autonomy level. A file from another
   computer is only taken from the command line (`npm run backup -- restore <file>`), never from a chat.

## Consequences
- A note he has IMPEX forget stays in the backups until they age out, on his computer only.
- In the data folder a backup does not survive a broken disk: `IMPEX_BACKUP_DIR` on another one does.
- With two linked computers each has its own backups. A note deleted on both and brought back on one can be deleted again by the memory sync.
- The public number is not covered: it has its own encrypted backups (`src/public/backup.ts`).
