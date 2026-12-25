# ADR-0244: Standing authorizations

2026-12-13. Status proposed. Owner directive section 21.

## Decision
`src/authz/`: he says once "you may send the Saunders follow-ups for the next week" and the mission stops asking. A grant has a
**scope** (create_artifacts, edit_files, install_dependencies, run_code, send_communications, publish, deploy, access_accounts), a
**subject** (the mission or scheduled task; required for every scope except creating documents, and it must be one his own message
named), limits (uses a day and in all: the numbers he wrote, else 3 and 20 for what reaches other people, 20 and 200 for the
rest), an end (his words, else 7 days for what reaches other people, else 30; never over 90), and an audit log. `authorize` / `revoke_authorization`
check his own attended message in code (like standing rules); "revoke authorization 2" is also read by plain code; a scheduled
run, an email, a page or a tool result gives nothing. **Never grantable or covered:** spending (the $0 rule), deleting, a bulk send
(`actionsOf`, any campaign or broadcast tool, three or more recipients), a command that deletes, sends, pays, pushes or publishes
(`rm`, `curl -X POST`, `git push`, `npm publish`...), a file path outside the workspace or into `.env`, `.git`, `.ssh`, `data`.
His words must hold a permission phrase and a verb of the action in one sentence ("check my email" is not permission to send). Checked after his standing rules, business rules, `mustAsk` and the emergency stop, only where the call would
otherwise ask, and **suspended when the task read outside text** (tainted), exactly like a grant. The use is counted before the
call runs, so a kill loses a use and never gains one. `IMPEX_AUTONOMY` stays `ask`. Not built: rollback (git and the data
folder's own backups are the rollback); the audit trail is in `data/authorizations.json` and `authorizations_list`.

Addendum 2026-12-23 (E-1695, ADR-0377): one permission holds after outside text too, the edits of a repair inside its product's folder
(`gate.ts` `match(call, outside)`). Everything else is suspended there as before, its commands too.
