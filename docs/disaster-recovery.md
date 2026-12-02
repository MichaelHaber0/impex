# Disaster recovery (public platform)

Everything a public user owns is in one SQLite file (`IMPEX_PUBLIC_DB`, default `/var/lib/impex-public/accounts.sqlite`). Its contents are sealed with `IMPEX_PUBLIC_ACCOUNT_KEY`. **Without that key, the database and every backup are unreadable.** Keep a copy of the key offline (password manager), never in the repository or next to the backups.

## Backups (`src/public/backup.ts`)

- Daily when `IMPEX_PUBLIC_BACKUP_DIR` is set, and on demand: `POST /admin/backup` with the operator token.
- `VACUUM INTO` a temporary copy → streamed through AES-256-GCM under a key derived from the account key → `accounts-<time>.impexbk` (mode 600). The plain copy is deleted, leftovers of an interrupted run are removed next time. 7 are kept. Backups keep a deleted account's data until they rotate out (7 days); the privacy notice says so.
- Restore check is automated in `test/unit/public-control-backup.test.ts` (right key restores and searches; wrong key and tampering are refused; an existing file is never overwritten).

## Procedures

| Event | Do |
|---|---|
| Server crash / service crash | systemd restarts it (`Restart=on-failure`). WAL keeps committed data; jobs whose lease ran out go back to the queue automatically. |
| Corrupt database | Stop the service. Restore the newest backup to a new file (below), check, then swap files. Data since that backup is lost. |
| Accidental deletion by a user | Account deletion is final for the live database. A backup older than the deletion can restore it to a separate file for an export; never merge by hand into the live file. |
| Failed deployment | Use the deploy backup and `rollback.sh` pattern from earlier releases (`~/impex-backups/…`). Schema changes are additive (`CREATE … IF NOT EXISTS`), so older code still runs on the newer file. |
| Oracle reclaims or terminates the VM | Only an off-site copy survives. **Off-site copy is not set up yet**: copy the `.impexbk` files to Oracle Object Storage (Always Free) or the PC. Until then this risk is open. |
| Disk failure | Same as above. |
| Provider outage | Nothing to restore: the gate's circuit breaker skips the provider, users get "try again later". |

## Restore

```sh
node --input-type=module -e "const {restore}=await import('./src/public/backup.ts'); console.log(await restore(process.argv[1], Buffer.from(process.env.IMPEX_PUBLIC_ACCOUNT_KEY,'hex'), process.argv[2]))" /path/backup.impexbk /var/lib/impex-public/restored.sqlite
```

It throws on a wrong key, tampering or a failed `integrity_check`. Then stop the service, keep the old file aside, move the restored file into place, start, check `/health` and `/admin/metrics`.

## Limits at $0

One VM, no replica: an outage of the VM is an outage of the platform. Backups on the same disk protect against corruption and mistakes, not against loss of the VM.
