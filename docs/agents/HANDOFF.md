# Agent hand-off log

Shared notes between the coding agents that work on IMPEX (Codex, Claude Code, IMPEX itself). Newest first.
Read the top entries before starting; add one entry when you finish a task. Keep each entry under 12 lines.
Facts only: what changed, how it was checked, what is open. Never put keys, emails, customer data or server
addresses here. Long-lived decisions go in an ADR (`docs/decisions/`), not here.

Format:

```
## YYYY-MM-DD: <task in a few words> (<agent>, branch <name>, PR #<n or none>)
- Changed: <files or areas>
- Verified: <commands run and their result, e.g. npm run check: 1480 pass, 0 fail>
- Not verified / assumed: <anything not checked>
- Open: <what the next agent or the owner should do>
```

## 2026-12-02: Codex cloud can work on the repository (Claude Code, branch claude/project-thread-efrkbu)
- Changed: `AGENTS.md` (shared rules and commands), `scripts/codex-setup.sh` (Node 24 + `npm ci` in a Linux
  container), `npm run check`, this log; `CLAUDE.md` and `README.md` point to them.
- Verified: setup script from a clean clone on Linux starting from Node 22 (installs Node 24 from nodejs.org,
  checksum checked); `npm run check` there. Result in the PR.
- Not verified: a real Codex cloud run (needs the owner's ChatGPT account and environment set-up).
- Open: owner creates the Codex environment for `michaelhaber0/impex` with setup script `bash scripts/codex-setup.sh`.
- State before this: everything up to ADR-0100 merged to `main` (PR #10); Saunders Business OS stays in dry
  run (nothing sent) until the owner says go live; public AI stays off until a provider's terms are reviewed.
