# ADR-0244: Standing authorizations

2026-12-13. Status proposed. Owner directive section 21.

## Decision
`src/authz/`: he says once "you may send the Saunders follow-ups for the next week" and the mission stops asking. A grant has a
**scope** (create_artifacts, edit_files, install_dependencies, run_code, send_communications, publish, deploy, access_accounts), a
**subject** (the mission or scheduled task; required for the scopes that reach the outside world), limits (uses a day and in
all, default 20 and 200), an end (his words, else 30 days, never over 90), and an audit log. `authorize` / `revoke_authorization`
check his own attended message in code (like standing rules); "revoke authorization 2" is also read by plain code; a scheduled
run, an email, a page or a tool result gives nothing. **Never grantable or covered:** spending (the $0 rule), deleting, a bulk send
(`actionsOf`). Checked after his standing rules, business rules, `mustAsk` and the emergency stop, only where the call would
otherwise ask, and **suspended when the task read outside text** (tainted), exactly like a grant. The use is counted before the
call runs, so a kill loses a use and never gains one. `IMPEX_AUTONOMY` stays `ask`. Not built: rollback (git and the data
folder's own backups are the rollback); the audit trail is in `data/authorizations.json` and `authorizations_list`.
