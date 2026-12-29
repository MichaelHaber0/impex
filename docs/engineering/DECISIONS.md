# Decisions

Architecture decisions live as one ADR per decision in `docs/decisions/`; this file is the index and the place for decisions
about how the agents work together. Read the ADR of the area you touch before you change it. A decision that changes a rule
in `AGENTS.md` or a safety default needs an ADR and the owner's word; say in the PR when an earlier decision looks wrong.

## Adding a decision
- Next free ADR number: **0106** (0103 to 0105 are taken; 0101 and 0102, then 0103, once collided and were renumbered: check
  open PRs for a number before you take it). File `docs/decisions/<number>-<topic>.md`, first line `# ADR-<number>: <title>`,
  then status and date, the problem with evidence, the decision, what was not done on purpose, how it was verified.
- A new runtime dependency, a paid path, a weaker safety default or a new outbound host needs an ADR first.
- Add the row below in the same PR.

## Decisions about how we work (not product ADRs)
| Date | Decision | Why |
|-|-|-|
| 2026-12-23 | **One exception to $0** (owner): IMPEX may use Claude Opus 5.6 and Claude Sonnet 5.6 on his organization's API key, never $100 in total, ever, as little as possible, mainly for coding and very hard tasks. Everything else stays at $0 ([ADR-0401](../decisions/0401-paid-claude-under-a-lifetime-limit.md), [ADR-0402](../decisions/0402-when-a-paid-model-helps.md)) | His words are quoted in ADR-0401 |
| 2026-12-06 | Owner exception: Codex may implement the public landing page, its sample workflow preview, and related documentation. Existing enrollment and approval behavior applies. | Owner requested a marketing page for IMPEX |
| 2026-12-07 | **Owner's exception for this branch:** Michael asked OpenCode in writing in the live session ("fix them and merge when your done") to fix the defects in `docs/audit/2026-12-07-impex-build-exercise.md` and merge. Scope: the one application-code defect that exercise found — the code tools' workspace containment (`src/tools/builtin/code.ts`) and its test — plus the report, an `ISSUES.md` row and this entry; the three built artifacts live under `data/` and are not changed. Branch `opencode-qa-build-containment` | The verifier boundary must stay auditable; a named, dated, owner-requested exception keeps it so without weakening the rule for the next change |
| 2026-12-07 | Owner exception for Codex to enable Photon Beta owner messaging, remove its billing gate, and prepare the public landing split. [ADR-0146](../decisions/0146-photon-beta-inbound-contract.md) | Owner requested Photon replies and an owner-only web dashboard |
| 2026-12-06 | Owner exception for Codex to implement the Photon Beta integration under the strict $0 and tenant isolation requirements. See proposed [ADR-0146](../decisions/0146-photon-beta-inbound-contract.md). | Owner requested native iMessage support |
| 2026-12-06 | **Owner's exception for this branch:** Michael asked OpenCode, in writing in the live session and again on the command line ("i want you to fix all of them and add it to the github"), to fix the bugs in `docs/audit/2026-12-06-webui-live-audit.md` and push them. Scope: `src/http/server.ts`, `src/http/web/app.js`, `src/http/web/app.css`, `src/memory/sessions.ts` and their tests; branch `opencode-qa-live-ui-fixes`, draft PR; nothing else. EXP-1 in that report is the record of what changed and how it was verified | The verifier boundary must stay auditable; a named, dated, owner-requested exception keeps it so without weakening the rule for the next change |
| 2026-12-05 | **Nothing goes above $0** (owner, in the E-85 thread): IMPEX spends nothing. Services billed per use run only when `IMPEX_PAID_SERVICES` names them; a daily budget above $0 no longer switches them on (E-89, ADR-0094 addendum, PR #69) | Nothing meters those services, so a budget could not bound them; the owner's main goal is $0 |
| 2026-12-03 | **Executive protocol** (owner): GPT is executive manager (priorities, one directive per cycle, accepts only work with a passing controller check), Claude Code chief engineer (owns the code, may challenge with evidence), Codex independent auditor, OpenCode support; Michael owns and can stop everything. Runs through `npm run executive` on the PC at $0 (ADR-0106, `docs/exec/`) | Michael was the bridge between the agents; the Codex CLI's ChatGPT sign-in is the one free, authorized channel to GPT |
| 2026-12-03 | **Permanent Lead Engineer Directive** (owner): Claude Code is the sole implementer of application code and makes the final technical decisions; Codex (review, security audit, architecture analysis, regression and reliability findings, verification of fixes) and OpenCode (regression, stress, performance, edge cases, token and resource analysis) are independent verifiers who add only tests, reproductions, benchmarks and reports on `codex/*` and `opencode-qa*` branches. Replaces the same day's split where Codex was the reliability engineer who fixed bugs. Findings live in `ISSUES.md`; disagreements are settled by code, reproducible tests and measurements (`CLAUDE.md`, `AGENTS.md`) | One accountable implementer plus independent challenge gives better quality than three agents changing the same code; the repository is the only shared memory |
| 2026-12-03 | Exceptions to the directive (a verifier changing application code) need the owner's explicit written word and are listed here with scope and date. None granted. (Codex's earlier evidence fix, PR #19, predates the directive.) | The boundary must be auditable |
| 2026-12-03 | The hand-off log moved from `docs/agents/HANDOFF.md` to `docs/engineering/HANDOFF.md`, next to STATUS, TASKS, ISSUES and DECISIONS | One folder for shared engineering state, no second copy |
| 2026-12-03 | Agents run on free hosted models (OpenCode) get no secrets, `.env`, `data/` or customer data, work in a clean clone and use their own provider keys (`docs/agents/opencode.md`) | Free hosted models may log or train on prompts; shared keys would eat IMPEX's own free-tier allowance |
| 2026-12-02 | Codex automatic PR review is on, using the "Code Review Rules" in `AGENTS.md`; the file stays under 6000 characters | PR #14; IMPEX's own instruction reader cuts files at 6000 characters |
| 2026-12-02 | `npm run check` is the one check every agent runs, and CI runs it on every PR | PR #11, #12 |
| 2026-12-02 | Merging and deploying are the owner's call; deploys need a backup and a rollback script and never copy `.env` or `impex.mcp.json` | Repeated incidents (ADR-0100 deploy turned the server browser into an unpinned `npx` call) |

## Architecture decisions (ADRs)
| ADR | Title |
|-|-|
| [0146](../decisions/0146-photon-beta-inbound-contract.md) | Verify Photon Beta webhooks before enabling iMessage |
| [0001](../decisions/0001-stack.md) | Runtime, language and tooling |
| [0002](../decisions/0002-model-provider-registry.md) | Model provider registry and fallback |
| [0003](../decisions/0003-agent-loop.md) | Agent loop, tools and governor (Phase 2) |
| [0004](../decisions/0004-mcp-client.md) | MCP client and approvals (Phase 3) |
| [0005](../decisions/0005-sessions-and-http-api.md) | Persistent sessions and the local HTTP API |
| [0006](../decisions/0006-telegram.md) | Telegram interface |
| [0007](../decisions/0007-scheduled-tasks.md) | Scheduled tasks |
| [0008](../decisions/0008-planner-verifier.md) | Planner and verifier |
| [0009](../decisions/0009-gmail.md) | Gmail over its REST API |
| [0010](../decisions/0010-email-interface.md) | Email interface |
| [0011](../decisions/0011-configurable-autonomy.md) | Configurable autonomy |
| [0012](../decisions/0012-one-process-agent.md) | One process for every interface |
| [0013](../decisions/0013-whatsapp.md) | WhatsApp interface |
| [0014](../decisions/0014-autonomy-levels.md) | Autonomy levels |
| [0015](../decisions/0015-credit-aware-models.md) | Credit-aware model choice |
| [0016](../decisions/0016-mcp-server-and-handy-tools.md) | IMPEX as an MCP server; calculator, weather and a files workspace |
| [0017](../decisions/0017-context-skills-subagents-evals.md) | Compaction, skills, sub-agents and evals |
| [0018](../decisions/0018-desktop-app-pc-and-browser-control.md) | Desktop app, PC control and browser control |
| [0019](../decisions/0019-self-improvement.md) | Self-improvement: reflection, skill outcomes, self-written tools, on-demand tool groups |
| [0020-0026](../decisions/0020-jarvis-release.md) | the 1.0 ("JARVIS") release |
| [0028-0030](../decisions/0028-models-coding-self-edit.md) | never out of models, a software engineer, and changing itself |
| [0062, 0063](../decisions/0062-barge-in-and-0063-internal-browser.md) | interrupting IMPEX, and IMPEX's own browser |
| [0064](../decisions/0064-saunders-outreach.md) | Saunders Wholesale outreach, run by IMPEX on the server (superseded by 0108) |
| [0065](../decisions/0065-hey-siri-and-dynamic-island.md) | "Hey Siri, IMPEX" and the Dynamic Island |
| [0066](../decisions/0066-triggers.md) | triggers ("when X happens, do Y") |
| [0067](../decisions/0067-data-tool.md) | the data tool |
| [0068-0071](../decisions/0068-0071-team-contacts-health-sites.md) | team of agents, relationship memory, health check, publishing |
| [0076](../decisions/0076-no-time-limit-and-the-internet.md) | no time limit, no "Continue", and the whole internet |
| [0077](../decisions/0077-contacts-from-email-and-security-check.md) | contacts from sent email, and security in the health check |
| [0078](../decisions/0078-self-knowledge.md) | self-knowledge |
| [0079](../decisions/0079-free-lookups-and-shorter-history.md) | free lookup tools, shorter conversations, pasted keys |
| [0080](../decisions/0080-smarter-routing-agent-guards-telegram-reminders.md) | smarter model routing, agent guards, reminders by Telegram |
| [0081](../decisions/0081-aurora-glass-ui-ultra-and-deep-code.md) | Aurora glass UI, Ultra code and Deep code |
| [0082](../decisions/0082-durable-engineering-queue.md) | Durable engineering queue |
| [0083](../decisions/0083-server-egress-allowlist.md) | Server egress allowlist (applied 2026-12-02) |
| [0084](../decisions/0084-vault-remember-and-sync.md) | the vault is remembered per device and synced across devices |
| [0085](../decisions/0085-multiple-gmail-accounts.md) | Several Gmail accounts without mix-ups |
| [0086](../decisions/0086-architecture-stage.md) | Stage 4 architecture: restarts, one Telegram listener, honest connectors, stronger models, restraint, no as... |
| [0087](../decisions/0087-user-directed-actions-are-not-asked-about.md) | What Michael asked for is not asked about again |
| [0088](../decisions/0088-failed-call-memory.md) | Failed-call memory survives harmless changes |
| [0089](../decisions/0089-model-scout.md) | The model scout: free models tested daily, kept or dropped on evidence |
| [0090](../decisions/0090-owner-directives-and-durable-done.md) | Owner directives, verified "done", saved-as-it-goes tasks, no repeat sends, a restart that comes back |
| [0091](../decisions/0091-business-os.md) | Business OS, IMPEX operating businesses inside the owner's permanent rules |
| [0092](../decisions/0092-universal-connect.md) | Universal connect — API first, sign-ins per computer, only Michael signs in |
| [0093](../decisions/0093-universal-workspace.md) | Universal workspace (projects with files, sandboxed runs, artifacts, isolated browser) |
| [0094](../decisions/0094-execution-evidence.md) | The runtime, not the model, decides what happened |
| [0095](../decisions/0095-execution-engine-gaps.md) | Execution engine: the gaps against Claude Code and Codex |
| [0096](../decisions/0096-multi-tenant-platform.md) | The multi-tenant platform grows out of Public IMPEX |
| [0097](../decisions/0097-computer-use-or-cloud.md) | Computer use or cloud (where work runs) |
| [0098](../decisions/0098-pc-off-delivery.md) | A reminder reaches the phone while the PC is off |
| [0099](../decisions/0099-full-access-never-asks.md) | At full access nothing asks |
| [0100](../decisions/0100-model-broker-cloud-goals-telegram-standby.md) | Model broker for public AI, goals on the cloud server, a quiet Telegram standby |
| [0101](../decisions/0101-business-playbooks.md) | Business playbooks, the recurring jobs of a small business on the existing engine |
| [0102](../decisions/0102-free-model-resilience.md) | Free-model resilience: no provider is written off for good, shared allowances rest together, outages are no... |
| [0103](../decisions/0103-zero-config-first-run.md) | Zero-config first run: start without a key, one-step setup, a status page that says what is proven |
| [0104](../decisions/0104-durable-goals.md) | Durable background goals: a cut-off work session is carried on, never redone |
| [0105](../decisions/0105-playbook-go-aheads.md) | Standing go-aheads: Michael's own message lets a playbook's routine sends run, a few a day, never payments |
| [0106](../decisions/0106-executive-controller.md) | The executive controller: GPT directs, Claude builds, Codex audits |
| [0108](../decisions/0108-retire-old-outreach-engines.md) | The two older Saunders outreach engines are retired; the Business OS is the one business system |
| [0184](../decisions/0184-backlog-sweep-2026-12-11.md) | Backlog sweep: start with Windows, private memory notes, old opt-outs carried over, hermetic git tests, iMessage status in the web chat |
| [0190](../decisions/0190-benchmark-and-inventory.md) | The IMPEX benchmark: 12 weighted categories, unmeasured counts as unverified, mocked and live kept apart, a capability inventory by evidence |
| [0366](../decisions/0366-conversations-a-new-user-would-call-good.md) | The public number is judged by the conversation a new person has with it: what a turn must end with, keep, delete and be able to prove |
| [0367](../decisions/0367-the-weather-from-met-norway.md) | The public number's weather comes from MET Norway, its towns from a list of its own |
| [0368](../decisions/0368-a-free-search-engine-behind-the-big-ones.md) | Mwmbl, a small non-profit search engine, is asked when the big ones refuse (both lines) |
| [0372](../decisions/0372-what-a-message-points-at-is-not-his-words.md) | A quoted or reacted-to message travels beside the owner's words, never inside them; a "yes" to one message approves nothing else |
| [0373](../decisions/0373-the-other-ways-private-data-left.md) | Connected services, webmail in the browser, files of private tasks and jobs on the PC carry the private mark; spoken words too |
| [0374](../decisions/0374-the-vault-is-harder-to-guess.md) | Vault: a random key opened by a stretched passphrase, upgraded when it is typed, and a field for it in the window |
| [0401](../decisions/0401-paid-claude-under-a-lifetime-limit.md) | Claude Opus 5.6 and Sonnet 5.6 on the owner's organization key: one door, counted before sending, never $100 in total |
| [0402](../decisions/0402-when-a-paid-model-helps.md) | When a paid model helps: read from the task's record, never a model's opinion; how little it is sent |
| [0461](../decisions/0461-impex-is-open-source.md) | IMPEX is open source (AGPL-3.0-or-later), so that its Windows download can be signed for free |
