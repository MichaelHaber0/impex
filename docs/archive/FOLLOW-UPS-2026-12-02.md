# Follow-ups after the 2026-12-02 review

Open items from `docs/archive/REVIEW-2026-12-02.md` that were deliberately not fixed in `release/2026-12-02`.

## F-4 (Medium): trust.ts treats too many commands as local — FIXED on branch claude/project-thread-6853ig (E-03, allow-list)
`src/tools/builtin/trust.ts` decides what is third-party with a deny-list. Checked with `commandIsThirdParty`:
`npm install`, `npx`, `pip install`, `docker pull`, `node -e "require('https').get(...)"`, `python fetch_news.py`, and
`git log` or `cat README.md` in a repository cloned outside `workspace/repos` all count as local, so their output
does not taint the task. This was the owner's trade-off (no asking), so it was left in place. Cheap hardening:
- add package managers (`npm`, `npx`, `pnpm`, `yarn`, `pip`, `uv`, `uvx`, `cargo`, `go get`), `docker`, `node -e`,
  `python -c`/`-m`, `bitsadmin`, `Invoke-Expression` to `FETCHES`;
- treat a folder inside a git repository whose remote is not Michael's as third-party;
- longer term, an allow-list of Michael's own project roots instead of "anything not on the deny-list".

## F-6 (Medium): the Telegram fake models the opposite of real Telegram — DONE 2026-12-02 (ADR-0100)
Fixed: the fake models newest-poll-wins, the standby starts by watching the unread count instead of polling, and after
a takeover it confirms a batch before answering it. Live `pending_update_count` under long polling is still unchecked.
Original note:
The flake in `stage4b-telegram.test.ts` is fixed (deterministic start, wider windows). The fake still lets the *first*
poller keep the bot; real Telegram ends the *older* request with the Conflict. The bot still converges under the
real rule (read from `src/telegram/bot.ts`), but while the two copies meet, an update the standby received is not
confirmed until its next successful poll, so the primary may get it and answer it too. To do: model "newest poll
wins" in the fake, add a test for that overlap, and check `getWebhookInfo.pending_update_count` under long polling
against the live API.

## F-7 (Medium): vault sync conflicts are only logged — DONE 2026-12-02
Fixed without asking anyone: `mergeVaultConflicts` (`src/cli/sync.ts`) puts every secret the set-aside copy holds and
the open vault lacks back in, after each sync and on unlock; a fully merged copy is removed, one with a different value
for the same name is kept. Tests in `test/unit/vault-sync.test.ts`. Original note:
`syncVault` puts the losing copy aside as `data/vault.json.conflict-<time>` and boot logs `vault_sync`. Nobody is
told, so a secret in the set-aside file is lost in practice. To do: notify Michael once on `conflict-resolved` and
offer a merge (both files open with the same key: entries can be merged one by one). Also expect one conflict file per
device on the first sync after the release, since no agreed version exists yet.

## Also open
- B-11: `data/tasks.jsonl` and `data/sessions/` are readable without approval and still hold an old plaintext
  password. Michael rotates it; purge the lines.
- ADR-0087: risky-word detection is English and heuristic (stated in the ADR).
- `serverKeySealer().check` reads `process.platform` instead of its `platform` argument (harmless in production).
