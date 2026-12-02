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

## 2026-12-02: Business playbooks, ADR-0101 (Claude Code, branch claude/project-thread-vlyisk, PR #PRNUM)
- Changed: `src/playbooks/` (8 playbooks as built-in skills, calculators `receivables_aging`, `compare_periods`,
  `plan_dates`, drafts-first hold composed into the app's gate), `data_table` `categorize` step, `data` intent words,
  `HandleOptions.request` / `TaskOrigin.objective` for unattended runs, `evals/playbooks.ts` added to `npm run check`.
- Verified: `npm run check` on Linux (Node 24): 1512 tests, 1505 pass, 0 fail, 7 skipped (Windows-only and root);
  engineering, sales, business, reliability (30/30) and playbooks (8/8) evaluations pass. With the hold switched
  off, 3 of the 8 playbook scenarios fail.
- Not verified / assumed: real Gmail drafts, real accounting or bank exports, live lead research; the reply quality of
  a free model following a playbook (only scripted models run offline).
- Open: playbooks are seeded only with `IMPEX_SELF_IMPROVE=on`; if the server runs without it, the calculators and the
  hold still work but the playbook steps are not offered there.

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
