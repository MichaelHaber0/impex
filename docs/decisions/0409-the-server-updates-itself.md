# ADR-0409: The server fetches approved releases itself, without the owner's PC

Status: accepted (2026-12-24, owner: "Make it that nothing needs my pc on so merging and deploying and other things don't need it").
Issues E-2090 to E-2109.

## Context
Every deploy to the server ran over SSH from the owner's PC, because only that PC holds the key and the cloud containers reach the
internet over HTTPS only. With the PC off, an approved security repair waited for a day.

## Decision
1. **The server pulls; nothing pushes into it.** `impex-updater.timer` starts `deploy/updater/impex-updater.mjs` every three minutes. It
   fetches `main` of the public repository. No key lies on GitHub, no port is opened, no program stays in memory.
2. **`deploy/live.json` on `main` says what runs**: `{ "owner": { "commit": "<40 signs>" } }`. The updater acts only when a target names
   another commit than the last one it dealt with, so a deploy made by hand is never undone.
3. **What counts as approval**: the change of that file is the merge of a pull request into `main` by the owner's account, and the title of that pull request
   says `[live]`, so no deploy hides in other work. A plain push does not count, nor does an older approval that a push puts back in front.
   The named commit must be part of `main`, hold the `main` it was merged into (or have been live before), and the newest run of `check.yml`, and of
   `windows.yml` where it ran, must be green. A rewritten history of `main` stops everything. A green check alone deploys nothing.
4. **One change at a time**: wait for a call to end (2 h at most) or a task (30 min; it goes on by itself afterwards, ADR-0301); measure the data
   and the free disk; new release folder; copy of the data while the service is stopped; change of the release path in the drop-in; health; two
   more minutes of watching. Anything wrong: the old drop-in comes back by itself, and that commit is not tried again. A power cut in between
   ends the same way. Data is never put back: older code reads it, and people's messages since then would be lost.
5. **Releases lie in `/opt/impex-releases`, owned by root.** What a folder holds is known from the updater's own state, never from a mark in
   it; packages are shared only between releases built there, the first one fetches them against the hashes in the lock file.
   IMPEX can write its data folder only; what the updater reads there may be anything and holds nothing up.
6. **`"hands": "<why>"`** in a target says that this release is no plain switch. The updater then does nothing but report it.
7. **The updater can replace itself** (target `updater`) under the same rules. The new one is on trial until one of its own runs has read what is
   approved; if it breaks, or cannot do that in ten runs, `impex-updater.sh` puts the old pair back.
8. **What it did is written to `updater.json`**: commit, result, time. The reason and error texts can name folders or say that IMPEX is on a
   call, so they stay in the journal and in the updater's own state.
9. **The socket in front of a service (`front`) closes and opens with it.** The first release (0c52a9ce, 2026-12-24 23:27Z) failed safely here:
   `impex-ingress.socket` went on listening, a request started its forwarder, which is bound to `impex`, and systemd cancelled the stop.
   The data copy counts only when the service was stopped before and after it.
10. **The public iMessage line is the target `line`** (only when `live.json` names one): its broker first, then the line, each with its own data
    copied while it is stopped; the way back goes the other way round and never touches data.
    - `quiet` waits, however long, until neither the journal nor the database (open texts, answers, jobs, a message in the last three minutes)
      shows a conversation, and asks again right before the line stops. If somebody talks for ten minutes, the line is left alone, the broker goes
      back, and the next try comes an hour later; after three tries a new yes is needed. A journal that knows nothing of the unit is a refusal.
    - `counts` compares the rows of named tables before and right after the start. Fewer rows, or none that can be counted in ten looks, bring
      the old release back.
    - Closing the broker's socket also stops `impex-imessage-pilot-broker-relay`, and only a start of the line would start it again: it stands in
      `after` (measured with real systemd, 2026-12-25).
    - A change of `deploy/impex-public-memory.conf` or of the units says `hands`.

11. **The drop-in must be the one that decides.** Before anything stops, systemd has to show the folder that the configured drop-in names. After a
    move by hand with a later file name the updater refuses instead of editing a file without effect.

## How to deploy
One pull request and one yes. When the release commit is reviewed and green, add a commit on top that names it in `deploy/live.json`, put `[live]` in
the title, and ask the owner "merge, and let it go live on your server?". Use a merge commit: a squash or rebase leaves the named
commit outside `main`, and it is refused. The merge is the deploy; expect the result after five to
fifteen minutes. To go back, name the older commit the same way.

## Rejected
- GitHub Actions with an SSH key: whoever gets at one secret of a public repository has the server, and the SSH port must stay open to the world.
- Remote Control on the server itself: it needs several hundred MB, and the server has 956 MB in all.

## Limits
- **GitHub cannot tell the owner's yes from a thread's merge.** Claude's threads act with the owner's account and `main` has no branch
  protection. The only real yes is the owner's answer in the project; a merge with `[live]` without it breaks the rule, and the updater would not notice.
- Whoever can merge as the owner on GitHub controls the server. A token that can write to this repository must never be given to IMPEX.
- Changes of `.env`, Caddy and systemd units are not covered; such a release says `hands`.
- npm runs without packages' own scripts, so a package that needs one says `hands` too.

## Added 2026-12-26

- **The updater first.** A release may need what the new updater knows (E-2093: a changed health question). While a named updater is not live, nothing else goes on, also when GitHub was silent for a moment or that updater was refused. An updater that is installed by hand counts as done.
- **IMPEX never writes to its own repository (E-2091).** What is merged there runs on the server by itself, so `src/tools/builtin/own-repo.ts` refuses it at every autonomy level and with full access. It judges where a call goes and what it does, not a mention: requests by method and address (API connections, `gh api`, curl, PowerShell), git by the remote it names, scripts and saved tools where address and change stand in one call, and the GitHub connector. git is held by a setting of its own as well (`GIT_WALL`, given to every program IMPEX starts): git itself refuses such a push, also from a loop or from Python. Reading stays free, as does every other repository. Limit: it reads text. An address or options built elsewhere, a `pushurl` in a file, an `insteadOf` shorthand in his own git settings, a remote with a user or key inside its address, and clicks in a browser signed in to GitHub are not seen, so IMPEX still gets no key with write rights there. Open: to ask GitHub what a key may do when it is saved; how that is answered for fine-grained keys has to be tried with a real one.
- **The public web is a target too (`web`).** It moves `impex-public` alone, with a copy of its data, its two health questions and the way back. Its broker and the relay stay on their release: a change of what the web and its broker say to each other needs both, by hand or as a further service here.
  Of the saved logins (ADR-0424) only `saved_accounts` is counted: the service itself deletes `saved_pieces` (cut-off uploads, at its
  start) and `saved_devices` (logout), and fewer rows send a release back.
- **Before a move the log names `OOMPolicy`, `MemoryMax` and `NeedDaemonReload` of each service.** Unit files are placed by hand, so the
  server's can differ from ours. It is only told (journal of `impex-updater`), never a reason to refuse, and not in `updater.json`.
- **GitHub asks the server's question before the merge.** The job `live` in `check.yml` (`deploy/updater/check-live.mjs`) fails with the reason
  when a pull request names a commit that does not hold main, whose checks are not green, an unknown target or no [live] in its title.
  PR 376 was merged and then refused by the server for the first two. If main moves after the check, it must run again.
- **The log says how long each service was away**, and how much of it was stopping and copying.
