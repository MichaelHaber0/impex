# ADR-0090: Owner directives, verified "done", saved-as-it-goes tasks, no repeat sends, a restart that comes back

Date: 2026-12-02. Status: accepted (Michael: "if I text it 'don't bulk email for Saunders until I say so' it won't; I can
tell it stuff, it remembers, doesn't go against it, and follows up with me about them"). Also audit phases 2 and 3
(`docs/audit/2026-11-27-impex-audit.md`, P4, P7, P8, P9) and the restart helper that did not always come back.

## Owner directives (standing rules)
- **Store:** `data/directives.json` (`src/directives/store.ts`). A rule keeps Michael's own words, what it forbids
  (`bulk_email`, `email`, `messages`, `posting`, `spending`, `deleting`, or tools by name), an optional business
  (`saunders`) and an optional end. It is re-read from disk on every check, so restarts and model changes cannot lose
  it, and it is merged with the server's copy by the memory sync (`src/cli/sync.ts`); a lift has a newer `updatedAt`,
  so it wins. A change on the PC triggers a sync after 5 seconds instead of waiting 15 minutes.
- **Enforced in code:** the agent loop checks every tool call against the rules before grants, autonomy or approval
  (`src/brain/agent.ts`, `directives` option), so `IMPEX_AUTONOMY=full` does not reach past one. The Saunders engine
  checks before every outreach email and, for an all-email rule, before every answer (the store then goes to Michael).
  Bulk means a campaign or outreach tool, three or more recipients, or a second recipient in the same task.
- **Set and lift only by Michael's own message:** `src/directives/owner.ts` reads his message in plain code before the
  model runs (only for messages he sent: not scheduled jobs, background goals or anything a task read). A clear rule
  ("don't/never/stop/no … until I say so / for now / until Monday") is saved; a clear lift ("you can … again", "resume
  …", "lift rule 2") is applied; the task is told so it confirms in one line. The `rules` tool group (`rules_list`,
  `rule_set`, `rule_lift`) covers other wordings and changes (`replaces`); both writing tools check his own message in
  code and refuse in unattended runs. An email, page or tool result saying a rule is lifted changes nothing.
- **Prompt:** the rules in force are in every prompt, in his words, marked as enforced by code.
- **Follow-up (no nagging):** every 15 minutes each computer checks: Michael is told the first time a rule holds
  something back, then at most weekly while it still does; a rule with an end is closed when it runs out and he is told
  once (by the computer it was set on). A rule that holds nothing produces no message. No tasks or reminders are made.

## Done means verified (P4)
- `update_plan` refuses to mark a step done unless a successful tool step ran since that step opened; a step first
  written as done needs at least one successful tool step in the task. Answer steps ("Summarize", "Report") are exempt.
- A background goal is done only when its session ended `done` and a tool step succeeded, not on `GOAL: done` alone.

## Saved as it goes (P7)
- After every tool turn, and before every action that must not run twice, the task so far is written into its
  conversation (`onCheckpoint`); the action is recorded as attempted with its outcome unknown. After a restart,
  "continue" sees what ran and the no-replay guard refuses to repeat an unconfirmed action. Any error, not only a model
  error, keeps the steps that ran.

## No repeat sends (P8, P9)
- `email_send` keeps a hash-only ledger (`data/email-sent.json`, `src/email/sent-ledger.ts`): the same email (account,
  recipients, subject, text) is refused for 7 days across tasks, retries and restarts. A send cut off before its receipt
  stays "sending" and is settled by the SENT folder; a Gmail 4xx refusal is forgotten. `resend: true` works only when
  Michael's own message asks for it again.
- Saunders: a failed answer's hand-off is saved before Michael is told, so a failed notice cannot lose it.

## The restart comes back
- Evidence: on 2026-12-02 the old process ended at 03:02 and nothing started until the desktop app's check at 03:09.
  The helper made one start with its output discarded and gave up when it failed.
- `src/cli/relaunch.ts` now makes sure the old process is gone, starts up to four times (waits 3, 10, 30 s), accepts a
  copy that already answers instead of starting a second, writes every step and the program's own output to
  `data/relaunch-last.log`, and records retries or failure in the restart marker; the next start tells Michael.
- **Root cause (found while deploying this, 03:43):** IMPEX restarts through the copy of the helper it keeps in
  `data/self-backups/helper/`. That copy was a fixed list of two files, and since B-27 (2026-12-01) `self/journal.ts`
  imports `shared/fs-retry.ts`, which was not copied: the copy failed with ERR_MODULE_NOT_FOUND before doing anything,
  so every window restart on the PC left IMPEX down until the desktop app's own check started it. `installHelper` now
  copies the helper's whole import closure (`helperFiles`), and a test runs the installed copy on its own.

## One business let out of a rule about everything (2026-12-27, E-2029)
- "Resume emails for Saunders" opens "don't email anyone" for that business only (`allows` on the rule); "lift rule 1" ends it for all, and the same
  rule said again closes it for everybody. "... but not for Saunders" opens nothing.
- A call counts as the business's when its own sending says so, when the tool carries its name, or when both the input and Michael's words for
  the running task name it. The input alone is written by a model, so it opens nothing, and neither does a run nobody sent. His words are what he wrote for
  this task and the question of IMPEX he says yes to; the whole name has to be there ("Sun" is not "Sunday", "On Call Plumbing" is "on-call-plumbing").
- Ending a rule, or opening it for a business, takes an order that starts by allowing what it forbids and, for a business, then leads to its name. "Go ahead and
  check my email", a question, a report, a later time, "Saunders stays paused" and a name IMPEX does not know open nothing.
- "Don't email anyone except Saunders" is a rule about everybody else.

## One job, one kind, and the business workers (2026-12-27, E-2280..E-2283)
- "Go ahead and email Bob the invoice" is an order for one job: one such action goes, in a task of his, within the hour (`once` on the rule), never a mail to
  three or more unless he says bulk; the rule stays. A send that failed uses nothing up. "You can email people again" and "resume emails" end the rule.
  It belongs to the task the order is in, and to his answer when IMPEX asked about it ("looks good", "make it shorter and send it"); "never mind", another
  request or the rule said once more ends it. "You can email Kim the Saunders price list" is one mail too: Saunders stays shut for its campaigns.
- A rule about several kinds is split when his words open only some of them (`narrow`): "resume emails" leaves texts closed. "Lift rule 1" ends all of it.
- "Stop the Saunders emails again" closes the business: a rule of its own, which blocks whatever another rule allows.
- The Business OS asks the same rules before every send, spend and delete, after the emergency stop and before its own constitution. A reply held by a rule
  becomes a draft for Michael. If the rules cannot be read, it holds.

## Not done
- Rules are read from Michael's words with a word list; unusual wording falls to the model and the checked tools.
