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

## 2026-12-02: Security audit of the newest surfaces (Claude Code, branch claude/project-thread-9flxk2)
- Changed: fence handles listening ports and keeps 9333 for IMPEX's Chrome only; no links in shared temp folders;
  `hiddenInput` fails closed; durable owner stop in the model broker; owner's provider file overrides the catalog;
  public "private" sticks to the account and to background tasks; reset/sign-in limits that leaked or locked people out.
  Report: `docs/audit/2026-12-02-security-audit-new-surfaces.md` (8 fixed, open items with reasons).
- Verified: `npm run check`: 1506 tests, 1499 pass, 0 fail, 7 skipped; offline evaluations pass (reliability 30/30).
  Fence tests as an ordinary user (kernel fence active): 8 pass, the new kernel attacks fail without the fix.
- Not verified: on the live server (not deployed); Chrome under the new fence on the server (the server has no Chrome).
- Open: egress allowlist for fenced children (deploy change), `baseEnv()` for Chrome, see the report's "Open".

## 2026-12-02: Codex cloud can work on the repository (Claude Code, branch claude/project-thread-efrkbu)
- Changed: `AGENTS.md` (shared rules and commands), `scripts/codex-setup.sh` (Node 24 + `npm ci` in a Linux
  container), `npm run check`, this log; `CLAUDE.md` and `README.md` point to them.
- Linux fixes the clean run found: code tools refuse backslash paths into `data/` on Linux; the fence refuses to
  start as root (root read the parent's environment through it); desktop tool tests name their platform; Claude
  reports of one millisecond sort in order (was a flaky test).
- Verified: fresh clone on Linux starting from Node 22, both setup paths (nvm, and the nodejs.org tarball with its
  checksum): Node 24 installed and on PATH for a new shell. `npm run check` as root: 1497 tests, 1490 pass,
  0 fail, 7 skipped (6 Windows-only, the kernel fence test as root); all four evaluations pass (reliability
  30/30). Fence and security tests as an ordinary user: 18 pass, kernel fence test included.
- Not verified: a real Codex cloud run (needs the owner's ChatGPT account and environment set-up); that the
  server runs IMPEX as an ordinary user (the deploy files say so; if it ran as root the fence would now refuse
  and the Business OS would stay off computer control, which is the safe side).
- Open: owner creates the Codex environment for `michaelhaber0/impex` with setup script `bash scripts/codex-setup.sh`.
- State before this: everything up to ADR-0100 merged to `main` (PR #10); Saunders Business OS stays in dry
  run (nothing sent) until the owner says go live; public AI stays off until a provider's terms are reviewed.
