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

## 2026-12-02: Free-model fallback and quota hardening (Claude Code, branch claude/project-thread-49ghdc, PR draft)
- Changed: `src/models/router.ts` (timed provider disable, new key lifts old refusal, shared-allowance rest, provider
  breaker, decaying per-kind health, persisted benches), `limits.ts` (`sharedAllowance`), `tools.ts` (shows "failing
  lately"), `src/app.ts` (a provider off for a refused key takes a new key), ADR-0101, `CLAUDE.md` status.
- Verified: Node 24, `npm run check`: 1510 tests, 0 fail, 7 skipped; all four evaluations pass (reliability 30/30).
  New: `test/unit/router-resilience.test.ts` (12), one app-level re-key test in `limits.test.ts`.
- Not verified: against live providers (no keys in a cloud session); real shared-quota wording of OpenRouter/Gemini.
- Open: owner decides on deploy. Under Node 22 the sandbox tests fail (need Node 24: `export PATH=$HOME/.local/node24/bin:$PATH`
  after `bash scripts/codex-setup.sh`).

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
