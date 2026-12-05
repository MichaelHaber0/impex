# Engineering status

Where IMPEX stands for the three coding agents. Facts only; "verified" means a command someone ran, quoted with its result.
Keep it to one screen: history goes to `HANDOFF.md`, bugs to `ISSUES.md`, work to `TASKS.md`, decisions to `DECISIONS.md`.
Last updated 2026-12-04 against `main` f741137 (docs-only refresh; check numbers below are from a836902 and not re-run here). Update it whenever one of these facts changes.

## Team
| Agent | Role | Where it runs | Branch |
|-|-|-|-|
| GPT (executive manager) | Sets priorities, issues one directive per cycle, accepts results only with a passing controller check and an independent audit; read-only (ADR-0106, `docs/exec/README.md`) | owner's PC, Codex CLI with the ChatGPT sign-in, `npm run executive` | none (reads only) |
| Claude Code Cloud | Chief engineer and lead engineer, sole owner of application-code implementation: architecture, features, bug and security fixes, optimization, integrations, ADRs, final technical decisions; evaluates and acts on the others' findings | cloud | `claude/<topic>` |
| Codex Cloud | Independent verification: code review, security audits, architecture analysis, logic errors, regression and reliability findings, verification of fixes; automatic PR review is on; tests, reproductions and reports only | cloud (Linux, no internet) | `codex/<topic>` |
| OpenCode Desktop | Independent verification: regression, stress and performance tests, benchmarks, edge cases, functional checks, resource and token analysis; tests, reproductions, benchmarks and reports only | owner's Windows PC, free hosted models | `opencode-qa` (and `opencode-qa/<topic>`) |
| Owner (Michael) | owns IMPEX; merges, deploys, spending, live accounts, `.env`, `data/`; can stop or redirect everything (`docs/exec/OWNER_RULES.md`) | | |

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

## What runs where (per project notes of 2026-12-04; confirm before relying on it)
- Server (Oracle, 1 GB RAM, fence on, egress allowlist plus public web) and PC: `main` 3721275 (PRs through #49, including #51)
  deployed 2026-12-04 about 04:56Z on the owner's word, with a server backup and all checks passing (HANDOFF). No browser tool on the
  server (no Chrome). Business OS in dry run: nothing sent, not live. Public AI is off.
- Merged after that deploy, not deployed: PR #50 (E-43, Kilo and OpenRouter concrete free models only), PR #52 (executive uses the whole ChatGPT window; every task planned with Fable 5.2, fallback to Opus 5.5 only if refused or out of quota, recorded), PR #55 (E-53 vault sealer), PR #56 (free-model fallback stress fixes E-60 to E-65), PR #58 (offline end-to-end tests) and PR #57 (muted alerts, ADR-0107, E-57/E-73). The mute needs to exist on the server after deploy (see the HANDOFF entry). PR #64 (S-04, ADR-0108: the two old Saunders outreach engines retired, merged 2026-12-05): before deploying it, check that no `IMPEX_SALES*` line is on in the server's `.env`, since a retired switch no longer holds the Business OS back.
- Executive controller (ADR-0106, PR #49 plus #51, merged): a separate checkout on the PC (`impex-executive`, Claude's work in
  `impex-executive-work`), run by the scheduled task "IMPEX Executive" and watched by "IMPEX Executive Watchdog" (every 10 minutes;
  restarts a dead, hung or silent daemon, never overrides the owner's stop or pause). Never idle: when GPT cannot direct, Claude takes
  authorized work itself (`src/executive/selfdirect.ts`). Not part of the deployed app; live cycles are in `docs/exec/reports/`.
  Whether the watchdog task is registered on the PC is a PC-side fact this repo cannot show: check `scripts/executive-task.ps1` was run.
- Unconfirmed: whether the PR #20 egress units are installed on the server (steps in `docs/zero-cost-egress.md`) and whether E-34 passes on Windows; neither is recorded as checked.
- Deploys are the owner's call and are done with a backup and rollback script; never copy `.env` or `impex.mcp.json` to the server.

## Open pull requests (2026-12-04, all drafts)
| PR | What | State |
|-|-|-|
| #53 | E-09: personal contact details removed from tracked files, with a guard test | the git-history scrub (force-push) is the owner's decision |
| #59 | Security audit: dashboard crash and unscrubbed controller records (E-70, E-71) | open |
| #60 | Token audit: send less with every model call (E-74 to E-77) | open |
| #9 | `codex/cloud-migration`: 12k-line archive from an early Codex run | **do not merge**; close when the owner agrees |

## Verified capabilities vs not
Verified by offline tests and evaluations only (no real accounts): everything in `docs/capabilities.md`.
Live-verified 2026-12-03 on keyless free models (no key, mock mailbox): the eight business playbooks, 7/8 with PR #46 (`npm run eval:playbooks:live`, `docs/evals/playbooks-live-2026-12-03.md`).
Live-verified 2026-12-04/05 on keyless free models (S-01, `docs/evals/live-proof-2026-12-05.md`): 15 of 20 everyday jobs passed every run (clean a CSV into .xlsx, draft a reply, reminder, shopping list, remember and recall, mortgage, date math, plan dates, sandbox script, weather, exchange rate, fact with source, translate to Word, budget sheet, summarise a page); flaky: send-email, research-doc, inbox-triage, compare-prices; not passed: presentation (E-96); not run: PDF summary (needs the PC). Playbooks 5/8 on 2026-12-05. Web search from a datacenter IP mostly fails (E-95).
Not live-verified (owner access needed): Business OS with real Brevo/Gmail/web research, Claude and vision (the account has no
credit), studio voice, Twilio, ElevenLabs, a completed OAuth sign-in, a real sign-up, rollback after a failed self-restart,
real-provider quota wording (ISSUES E-06). Public AI for other people is **off** by design (ADR-0100): it waits for the owner's
review of one provider's free terms and for the model broker to be switched on.

## Agents (what we know about each; fill in with evidence)
- OpenCode models and their limits, privacy terms and quality: **unverified** (list in `docs/agents/opencode.md`). Record what you
  check here, with the date and the source.
- Codex: environment setup `bash scripts/codex-setup.sh`, internet off; reviews every ready PR with the rules in `AGENTS.md`.
