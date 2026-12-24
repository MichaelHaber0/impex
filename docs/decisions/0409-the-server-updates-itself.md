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
3. **What counts as approval**: the change of that file came to `main` through a merge on GitHub (GitHub's own signature) by the owner's
   account. A plain `git push` does not count. The named commit must be part of `main` and every run of the check named `check` (Linux, and Windows
   where it ran) must be green. A rewritten history of `main` stops everything. A green check alone deploys nothing.
4. **One change at a time**: wait for a call to end (2 h at most) or a task (30 min; it goes on by itself afterwards, ADR-0301); new
   release folder; copy of the data while the service is stopped; change of the release path in the drop-in; health; two more minutes of
   watching. Anything wrong: the old drop-in comes back by itself, and that commit is not tried again. A power cut in between ends the same way.
   Data is never put back: older code reads it, and people's messages since then would be lost.
5. **`"hands": "<why>"`** in a target says that this release is no plain switch. The updater then does nothing but report it.
6. **The updater can replace itself** (target `updater`) under the same rules. The new one must read its configuration first; if its first run
   fails, `impex-updater.sh` puts the old pair back. So a change of the updater needs no PC either.
7. **What it did is readable from outside**: `updater.json` on the owner's host: commit, result, reason, time. No setting, no message.

## How to deploy
Use one pull request and one yes. When the release commit is reviewed and its check is green, add a commit on top that names it in `deploy/live.json`,
and ask the owner "merge, and let it go live on your server?". The merge is the deploy. To go back, name the older commit the same way.
A first look at the result comes three to ten minutes after the merge.

## Rejected
- GitHub Actions with an SSH key: whoever gets at one secret of a public repository has the server, and the SSH port must stay open to the world.
- Remote Control on the server itself: it needs several hundred MB, and the server has 956 MB in all.

## Limits
- Whoever can merge as the owner on GitHub controls the server. This was so before, only slower. A token that can write to
  this repository must never be given to IMPEX.
- Changes of `.env`, Caddy and systemd units are not covered; such a release says `hands`.
- npm runs without packages' own scripts, so a package that needs one says `hands` too.
