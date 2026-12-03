# Engineering status

Where IMPEX stands for the three coding agents. Facts only; "verified" means a command someone ran, quoted with its result.
Keep it to one screen: history goes to `HANDOFF.md`, bugs to `ISSUES.md`, work to `TASKS.md`, decisions to `DECISIONS.md`.
Last updated 2026-12-03 against `main` a836902 . Update it whenever one of these facts changes.

## Team
| Agent | Role | Where it runs | Branch |
|-|-|-|-|
| Claude Code Cloud | Lead engineer, sole owner of application-code implementation: architecture, features, bug and security fixes, optimization, integrations, ADRs, final technical decisions; evaluates and acts on the others' findings | cloud | `claude/<topic>` |
| Codex Cloud | Independent verification: code review, security audits, architecture analysis, logic errors, regression and reliability findings, verification of fixes; automatic PR review is on; tests, reproductions and reports only | cloud (Linux, no internet) | `codex/<topic>` |
| OpenCode Desktop | Independent verification: regression, stress and performance tests, benchmarks, edge cases, functional checks, resource and token analysis; tests, reproductions, benchmarks and reports only | owner's Windows PC, free hosted models | `opencode-qa` (and `opencode-qa/<topic>`) |
| Owner (Michael) | merges, deploys, spending, live accounts, `.env`, `data/` | | |

Structure since 2026-12-03 (owner's Permanent Lead Engineer Directive, `CLAUDE.md`, `AGENTS.md`): one implementation owner,
two independent verifiers. It replaced the earlier split where Codex was tester and then reliability engineer who fixed bugs.
Neither verifier changes application code without the owner's written exception (none granted so far; see `DECISIONS.md`).
Not covered by anyone: live-provider checks and anything needing real keys or accounts (owner only).

## Build and checks (verified 2026-12-03, Node 24.23, Linux as root, `main` a836902 merged into this branch)
- `npm run check`: 1548 tests, 1541 pass, 0 fail, 0 cancelled, 7 skipped (about 2 min); engineering, sales, business evaluations pass;
  reliability 31/31; playbooks 8/8.
- The 7 skips: 5 Windows-only (`handy`, `coding` x2, `pc`, `vault-sync` sealer), 1 Windows-only `.cmd` shim in `mcp.test.ts`,
  1 kernel-fence test that needs a non-root Linux user. None of the 6 Windows ones has run in CI or Codex (both Linux). Node 22 cancels
  many tests: use 24.
- CI: `.github/workflows/check.yml` runs `npm run check` on every PR and push to `main` (ubuntu, Node 24). No Windows job.

## What runs where (per project notes of 2026-12-03; confirm before relying on it)
- Server (Oracle, 1 GB RAM, fence on, egress allowlist plus public web): `main` as of 20ca8bc, deployed 2026-12-03 00:03Z.
  No browser tool (no Chrome). Business OS in dry run: nothing sent, not live.
- PC: deployed with PR #16; whether #17 is on the PC is not recorded. PR #19 (tests and evidence fix) merged 00:10Z after the server deploy.
- Deploys are the owner's call and are done with a backup and rollback script; never copy `.env` or `impex.mcp.json` to the server.

## Merged, not deployed
PR #37 (OpenCode audit fixes E-26 to E-34) merged 2026-12-03; not deployed. E-34 needs a Windows `npm run check` to confirm.
PR #20 (fence egress proxy, Chrome without keys: ISSUES E-01, E-02) merged 2026-12-03; the server units are not installed (steps in `docs/zero-cost-egress.md`), owner's deploy.
PR #36 (E-25: a payment is never sent twice after HTTP 503; 503 is an unknown outcome for actions, ADR-0094 addendum) merged 2026-12-03, not deployed.

## Open pull requests (2026-12-03)
| PR | What | State |
|-|-|-|
| #9 | `codex/cloud-migration`: 12k-line archive from an early Codex run | **do not merge**; close when the owner agrees |

Other threads in flight (no PR yet when this was written): goals durability, onboarding, security.

## Verified capabilities vs not
Verified by offline tests and evaluations only (no real accounts): everything in `CLAUDE.md` "Status".
Live-verified 2026-12-03 on keyless free models (no key, mock mailbox): the eight business playbooks, 7/8 with PR #46 (`npm run eval:playbooks:live`, `docs/evals/playbooks-live-2026-12-03.md`).
Not live-verified (owner access needed): Business OS with real Brevo/Gmail/web research, Claude and vision (the account has no
credit), studio voice, Twilio, ElevenLabs, a completed OAuth sign-in, a real sign-up, rollback after a failed self-restart,
real-provider quota wording (ISSUES E-06). Public AI for other people is **off** by design (ADR-0100): it waits for the owner's
review of one provider's free terms and for the model broker to be switched on.

## Agents (what we know about each; fill in with evidence)
- OpenCode models and their limits, privacy terms and quality: **unverified** (list in `docs/agents/opencode.md`). Record what you
  check here, with the date and the source.
- Codex: environment setup `bash scripts/codex-setup.sh`, internet off; reviews every ready PR with the rules in `AGENTS.md`.
