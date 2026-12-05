# ADR-0086 — Stage 4 architecture: restarts, one Telegram listener, honest connectors, stronger models, restraint, no asking

Date 2026-12-01. Status accepted. Bugs B-08, B-10, B-17 and four owner requests (docs/archive/BUGS-2026-12-01.md, section 8).
Branch `fix/architecture`, on top of `fix/complex-bugs`.

Each part extends something that existed. Nothing here adds a runtime dependency or a paid model.

## 1. Connectors that looked forgotten after a restart

**Cause.** A key-based connector (Brevo, GitHub) keeps its key in the encrypted vault. The vault passphrase is
never saved, so the vault is locked after every restart. `connectAll()` then failed for those connectors without
a log line, and unlocking the vault later reconnected nothing. The log of 2026-12-02 00:30 UTC shows it: only the
OAuth connector came back. Nothing was deleted.

**Decision.** `SecretVault.onUnlock`; `Connections.reconnectLocked()` connects every connector that was waiting;
the failed start is logged (`connection_waiting_for_vault`); Michael is told once per start which connectors wait.
Keeping the vault open across restarts is another thread's work (`feat/vault-remember`); no passphrase goes in `.env`.

## 2. "Connected" meant only that the tool list loaded

Many services list their tools without checking the sign-in. **Decision.** `ConnectionView.verified` is true only
after a real request succeeded. The catalog may name a harmless read (`probe`: Higgsfield `balance`, GitHub
`get_me`, Brevo `accounts_get_account`) that is called once after connecting; without one, the first tool call
proves it. A request the service turns away with sign-in wording shows the connector as an error until the next
success. The status enum is unchanged, so nothing that reads `status === "connected"` breaks.
Not verified live: the three probe tool names against the real services (a wrong name is skipped, not an error).

## 3. B-08: two copies polled the same Telegram bot

**Cause.** The PC and the server both held the bot token; `data/impex.lock` only covers one data folder.
**Options.** (a) a lease file on the server: needs the server changed and reachable. (b) configuration only:
nothing stops it coming back. (c) roles settled through Telegram itself.
**Decision (c).** `telegramRole()`: the server (`IMPEX_PUBLIC_URL`) is primary, a PC that knows of a server
(`IMPEX_SYNC_HOST`) is standby, `IMPEX_TELEGRAM_ROLE` overrides. A standby stops polling after two Conflicts in a
row and looks for unread messages with `getWebhookInfo`, which does not cut the primary's long poll; three unread
looks in a row (about a minute) mean the primary is gone and it takes over. The primary retries quickly and alerts
only when Conflicts go on. `takeTelegramLock` (a file named after a hash of the token in `~/.impex`) stops a second
copy on the same computer with another data folder.
**Cost.** Up to about a minute before a standby takes over. The server only behaves as primary once it runs this
code. Not verified live: `pending_update_count` under long polling against the real Telegram API.

## 4. B-10: a restart dropped queued messages and the running task without a word

**Decision.** Two small journals, no new store.
- Chat hub (`<channel>-queue.json`): a received message is on disk until it is answered. At the next start one
  that never began is handled; one that was being worked on, or waited over 12 hours, is reported in the chat.
- Agent loop (`data/tasks-open.jsonl`, `src/brain/open-tasks.ts`): a line at task start, per step, at the end.
  At start-up, under the data-folder lock, what is still open becomes an `interrupted` record in `tasks.jsonl`
  with the steps that ran, and Michael is told which of them change things.

Nothing is run again automatically. A second send or payment is worse than an unfinished task, and the model can
continue from the saved conversation when Michael says so. Not covered: the web window's own request queue.

## 5. B-17: 78% of calls went to two small models

**Cause.** The router ordered by speed and free room only. **Decision.** `isWeakModel` (named lite, nano, mini,
xs, small, lightning, or under 30B). For a hard request (`effort: "high"` or a code task, never a spoken or
chit-chat one) small free models go behind every stronger free model, also one that is being saved. They keep easy
requests and remain the fallback. **Cost.** Hard tasks answer more slowly and use the strong models' allowance
first. Free models only.

## 6. IMPEX gave itself reminders, tasks and goals

**Cause.** At autonomy `auto` and `full` nothing asks, and asking was the only thing between the model and
`schedule_task`, `start_goal` and `list_add`.
**Decision** (`src/brain/initiative.ts`). Code reads Michael's own recent words to decide whose idea a creation is.
Asked for: created as before. Not asked for: refused, and the model is told to suggest it in its reply; his "yes"
to that suggestion counts as asking. A run nobody watches (a scheduled task, a goal session) cannot create new
ones. Near-identical reminders, tasks and goals are not created twice. `IMPEX_INITIATIVE=ask` asks him first at
every autonomy level (the governor's new `mustAsk`); `allow` creates up to `IMPEX_INITIATIVE_MAX` (3) a day, each
with a reason, written to `data/initiative.json` and put in the inbox.
**Cost.** The check is word patterns: a request phrased in an unusual way is refused once and IMPEX suggests it
instead. That errs on the side Michael asked for.

## 7. IMPEX kept asking Michael to run commands

**Cause, from the task log.** Every `shell`, `run_command` and file read outside IMPEX's own source marked the
task as having read third-party text; from then on every action asked (126 shell questions in 250 tasks at
autonomy `full`).
**Decision** (`src/tools/builtin/trust.ts`). Local command output and Michael's own files are not third-party
text. The injection guard is unchanged for the web, email, connectors, the screen, the clipboard and sub-agent
reports, and applies by rule to commands that fetch from the network (curl, Invoke-WebRequest, git clone/pull,
gh, ssh, a URL in the command) and to files where others' text lands (Downloads, node_modules, site-packages,
.git, temporary folders, attachments, `workspace/repos`). An answer that says "run this command" or "would you
like me to run it?" while a command tool exists gets one automatic nudge to do it (`handsBack`); a hand-back for
a password, sign-in, code or payment is left alone.
**What this gives up.** A file with hostile text that sits outside those folders (a repository cloned by hand
into a project folder) is now read as trusted, so at autonomy `auto`/`full` instructions inside it could reach a
command without a question. Before, the price of closing that gap was a question on almost every step, which made
raised autonomy useless and trained Michael to approve without reading. Default autonomy stays `ask`, protected
files stay protected, spend limits are untouched.

## Deferred

- Taint and approval across hops (audit P14: `pc_do`, trigger runs, sub-agents) and the sub-agent redesign
  (P6/P22): security designs of their own size.
- The web window's request queue (part of B-10).
