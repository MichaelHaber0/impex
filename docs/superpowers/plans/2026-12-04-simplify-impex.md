# Plan: a simpler, cleaner IMPEX (2026-12-04)

Owner's request (2026-12-04): research and plan what should come to IMPEX to make it cleaner, easier, simpler and better
in all cases, then implement it. This is the planning stage (Claude Fable 5.2). It changes no code. Implementation runs in
separate threads on Claude Opus 5.5 at extra-high effort, one work item per branch and draft PR.

Measured against the main goal: IMPEX is free ($0), can run a business and do any digital job, and does not ask for
things it does not need.

## 1. The blunt finding

IMPEX does not lack features. It has more than it has proven, and more than one of several things.

| Fact (main f8bef96, counted 2026-12-04) | Number |
|-|-|
| Application code | 293 files, 53,133 lines in `src/` |
| Decision records | 59 files, numbers up to ADR-0107, in about four weeks |
| Settings read from the environment | 161 `IMPEX_*` names; 53 go through the checked loader `src/config/`, 108 are read straight from `process.env` in 58 other files; 66 appear in no document |
| Outreach engines | three: `src/business/engine.ts` (`IMPEX_SALES`), `src/business/sales-operations.ts` (`IMPEX_SALES_OPERATIONS`), `src/business-os/` (`IMPEX_BUSINESS_OS`); 3,176 lines are the two old ones, both switched off |
| State files under `data/` | about 60 names; 54 source files parse JSON by hand, 66 write files, only goals keep a backup copy |
| One function builds the whole app | `createApp`, 1,063 lines (`src/app.ts:415-1478`) |
| `CLAUDE.md` | 29 KB, 17 KB of it one "Status" paragraph that every coding session loads and every PR edits |
| Open pull requests / remote branches | 14 / 45 |
| Business work verified live | none with real accounts; the eight playbooks pass 7 of 8 on keyless free models with a mock mailbox |

Every new capability since late November was built and tested on scripted models. Each one added settings, a state file,
a status sentence and an ADR. The result is a system that is hard to set up, hard to change without merge conflicts, and
whose business claims are untested in real use. More features make that worse.

**Recommendation: a feature freeze until item S-01 (live proof) has run.** No new capability, channel, provider or ADR for
a capability. Fixes, the items below and anything S-01 finds are allowed.

## 2. What current practice says, and where IMPEX stands

| Practice | Source | IMPEX today |
|-|-|-|
| Use the simplest design that works; add parts only when a measurement shows they help | Anthropic, "Building effective agents" (anthropic.com/engineering/building-effective-agents) | Parts were added ahead of measurements; three outreach engines, five kinds of future work |
| A few well-described tools beat many; every tool spec costs tokens on every call | Anthropic, "Writing tools for agents" (anthropic.com/engineering/writing-tools-for-agents) | Close to 200 tool definitions; groups exist (good); 17,163 characters are still sent with every call |
| Own the control flow and the context window; small focused loops; errors compacted | 12-factor agents (github.com/humanlayer/12-factor-agents) | Good: deterministic verifier, evidence from step records, compaction, PR #60 |
| Asking often trains people to click yes without reading; limit what can happen with a sandbox and keep questions for what matters | Anthropic, "Claude Code sandboxing" (anthropic.com/engineering/claude-code-sandboxing); WorkOS, "Approval fatigue", Aug 2026 | Good in design (fence, `auto`/`full`, ADR-0087/0099). Not measured: nothing counts how often IMPEX asks |
| Free model tiers are rate limits plus data terms; assume a free tier may keep prompts unless its terms say otherwise | Gemini API Additional Terms, effective 2026-03-23 (ai.google.dev/gemini-api/terms): unpaid use improves Google products, human reviewers may read input and output, do not send sensitive or personal data | Open risk: Gemini's free tier served 52% of calls on the PC (26 Nov to 2 Dec). The router has no idea what data a request carries |
| Free model ids expire; keep a chain | OpenRouter FAQ (50 free requests a day without credits) | Good: scout, ledger, rests (ADR-0089, 0102) |

IMPEX already does the hard parts well (evidence-based "done", sandboxing, model fallback). The gaps are proof, privacy
of business data, the size of the configuration surface, and duplicates.

## 3. Before any item starts: land the queue

Parallel refactors on top of 14 open PRs will conflict. First, in this order (the owner said "Merge" on 2026-12-04):
#53 (E-09), #55 (E-53), #56 (router, E-60..65), #59 (security, E-70/71), #60 (tokens, E-74..77), #44 (trust, E-03/E-11),
#58 (offline end-to-end tests), #52 (executive). Then check and close the stale docs-only ones (#54, #40, #32, #42) and
#9 (never merge). #29 (`opencode-qa`) stays a draft by design. Then one deploy.

Items that touch a file one of those PRs changes wait for it: S-02 for #56 and #60, S-08 and S-10 for #60 and #44.

## 4. Work items, ranked

Each item is one branch (`claude/<topic>`), one draft PR, `npm run check` green, a HANDOFF entry. All cost $0: no new
service, no new runtime dependency, free or scripted models only. "Owns" lists the files an item may change; two items of
the same wave never own the same file. `package.json` (one script line), `docs/engineering/*` and `CLAUDE.md` are shared:
keep those edits to single lines and rebase.

### Wave 1: start together, no overlap

**S-01 Live proof pack (rank 1).** Find out what actually works on real free models.
- Scope: a live evaluation of 20 everyday jobs (research and write a document, clean a spreadsheet, draft a reply from a
  mock mailbox, set a reminder, compare prices on the web, plan dates, write and run a small script in the sandbox,
  summarise a PDF, and so on) beside the existing eight playbooks. For each job record: finished or not by step evidence
  (ADR-0094, never the model's answer), questions asked, model that served it, time, characters sent. Then a readout of the
  Saunders Business OS dry run on the server: what it would have sent, to whom, under which rule.
- Owns: `evals/everyday-live.ts` (new), `evals/playbooks-live.ts`, `docs/evals/`.
- Risk: low. Keyless endpoints and a mock mailbox only; no keys, no real sends. Runs on the PC or a session with network.
- Test: the report itself (`docs/evals/everyday-live-<date>.md`) with pass counts; every failure becomes an ISSUES row.
- Done when: the report exists and STATUS says which jobs are live-verified. This number decides what gets fixed next.

**S-02 Business data never goes to a provider that may train on it (rank 2).** Settles the Gemini question in code.
- Scope: (1) each provider in `src/models/free-providers.ts` gets `dataUse: "no-training" | "may-train" | "unknown"`
  with the terms address and the date checked (the scout's `TERMS` notes in `scout.ts:72` move here; the implementer reads
  each provider's own terms page; unknown counts as may-train; a local Ollama is no-training). (2) A tool can mark its
  result `privateOutput` (mailbox contents, CRM, leads, contacts, Business OS records, a business workspace's files), the
  same way `untrustedOutput` works. (3) Once a task holds a private result, its model requests carry `privateData`, and
  the router keeps only no-training providers. The mark is saved with the conversation and survives compaction (same
  pattern as E-31). (4) When no such model is free, the task waits and says so by name, as paid models held at $0 are
  named today. (5) One setting, `privateRouting: strict | off`, default `strict`, shown on the Models page.
- Owns: `src/models/free-providers.ts`, `router.ts`, `types.ts`, `scout.ts`; `src/tools/registry.ts` (the flag);
  `src/email/tools.ts`, `src/business-os/tools.ts`, `src/memory/contacts.ts` (marking); one hunk in `src/brain/agent.ts`
  beside the taint mark; `src/brain/compact.ts` (keep the mark).
- Risk: medium. Capacity for mail and CRM tasks drops (Gemini carried half of all calls). Measure with
  `test/unit/router-stress.test.ts` and S-01's live run before and after; the setting is the owner's way out.
- Test: unit tests that fail on main: a task that read a mock mailbox never reaches a may-train fake provider; a public
  web task still does; the mark survives a restart and compaction; `eval:reliability` scenario "private data stays off
  training providers".

**S-03 Count the questions (rank 3).** "Does not bug you" becomes a number that a regression breaks.
- Scope: an offline evaluation `npm run eval:questions`: 30 scripted everyday requests on `auto` and on `full`, counting
  approval questions, `ask_michael` calls, initiative refusals and answers that hand a step back. It asserts zero for a
  request whose every action is in the owner's own words, and that the things that must still ask (a money API, a rule of
  his that holds the action, a call carrying page-written text on `auto`) still ask. Joins `npm run check`.
- Owns: `evals/questions.ts` (new), `docs/evals/` baseline. No `src/` change; a scenario that fails goes to ISSUES.
- Risk: low. Test: the evaluation is the test; record the baseline in the PR.

**S-04 Retire the two old outreach engines (rank 4).** One business system instead of three.
- Scope: first confirm on the server that `IMPEX_SALES` and `IMPEX_SALES_OPERATIONS` are off (project notes say so).
  Move the five things the Business OS borrows (`braveDiscovery`, `retryAfter`, `gmailSalesInbox`, `readSalesCsv`,
  `ProviderError` and the two hold errors, `Segment`) into `src/business-os/`. Delete the rest of `src/business/`, the
  `/sales` page and `/v1/sales` routes, `salesTools`, `src/cli/sales-ops.ts`, `evals/sales-operations.ts` and their tests;
  `npm run check` runs four evaluations. A retired `IMPEX_SALES*` setting gives one start-up note, not an error. Data
  files on the machines are left alone. Short ADR. Closes E-72; removes the E-30 hold.
- Owns: `src/business/`, `src/business-os/{connect,crm,marketing}.ts` (imports only), `src/automations/index.ts`,
  `src/cli/sales-ops.ts`, `src/http/web/sales.*`, `evals/sales-operations.ts`, the sales tests; three small hunks in
  `src/app.ts` (lines 39, 937) and `src/http/server.ts` (the sales routes).
- Risk: medium. It removes switched-off code the owner once used. Mitigation: the server check first; `git revert` brings
  it back; Business OS tests and `eval:business` must pass unchanged.
- Test: `npm run check`; a test that a retired setting warns and starts nothing; about 2,500 fewer source lines.

**S-05 One table of settings (rank 5).** Every setting has one definition, one default, one sentence.
- Scope: `src/config/registry.ts`: a typed table of every `IMPEX_*` name (type, default, secret or not, which machine,
  one plain sentence, retired or not). `.env.example` and `docs/settings.md` are generated from it. A test reads `src/`
  and fails when a name is used that the table lacks, so the surface cannot grow silently. No reads are moved in this
  item (that would touch 58 files); new code must read through the loader.
- Owns: `src/config/registry.ts` (new), `src/config/index.ts`, `.env.example`, `docs/settings.md`,
  `test/unit/settings-registry.test.ts`.
- Risk: low (no behaviour change). Test: the drift test; generated files match on a second run.

**S-06 IMPEX does the owner's chores itself (rank 6).** Fewer things wait for Michael.
- Scope: `npm run doctor` and Settings "Setup status" find and, on one click, fix: a setting written twice in `.env`
  (keeps the last, which is the one the loader uses, with a backup beside it); `data/` inside a OneDrive, Dropbox or iCloud folder (offers to
  move it to the local app-data folder and set `IMPEX_DATA_DIR`); old saved credentials in `tasks.jsonl` and saved
  sessions (rewrites those lines through the existing redactor, E-10; the owner still changes that password); unknown
  setting names (from S-05's table once it lands; until then skip that check).
- Owns: `src/cli/doctor.ts`, `src/setup/`, `src/config/env-file.ts`, `src/http/web/status.*`.
- Risk: medium: it rewrites `.env` and history files. Every rewrite is atomic, keeps a backup (except removed secrets),
  happens only on the owner's click or command, and is tested on temp folders. The code tools still never write `.env`.
- Test: unit tests on temp folders for each fix, each failing before; a Windows run through the Windows workflow.

**S-07 Docs and repository diet (rank 7).** Cheaper sessions, fewer merge conflicts.
- Scope: `CLAUDE.md` "Status" (17 KB) becomes a short list of areas that point to `docs/capabilities.md`, one section
  per area, so two PRs rarely edit the same lines; target `CLAUDE.md` under 12 KB (about 4,000 tokens saved in every
  coding session and executive cycle). Dated reports move to `docs/archive/` (`BUGS-2026-12-01`, `REVIEW-2026-12-02`,
  `FOLLOW-UPS`, `PROGRESS-*`, `implementation-progress`, `impex-status`, `capability-plan`, `ROADMAP` if stale).
  `ISSUES.md` closed rows move to `ISSUES-closed.md` and a row is capped at 400 characters (detail lives in the PR);
  `HANDOFF.md` keeps the newest 15 entries. Delete dead files: `src/http/web/clean-glass.css` (37 KB, referenced
  nowhere), `hermes_files.txt` (empty), `update_icon_svg.js`, `brevo_home.png`, `demo_website/`, the 3.7 MB of logo
  archives (keep one source image), and Hermes (`src/cli/hermes.ts`, `scripts/hermes-local.py`, `docs/hermes-agent.md`:
  its checkout is not in the repository). Root guides (`IMPEX-GUIDE.txt`, `ORACLE-CLOUD-SETUP.txt`, the mission file)
  move under `docs/`.
- Owns: `CLAUDE.md`, `README.md`, `docs/**` except `docs/evals/` and `docs/settings.md`, the root files named, the dead
  files named.
- Risk: low. Check that nothing reads a moved file (`project-instructions.ts` reads `AGENTS.md`/`CLAUDE.md` by name;
  `AGENTS.md` must stay under 6,000 characters). Test: `npm run check`; a link check over `docs/`.

**S-08 A smaller always-sent tool list (rank 8).** Free tiers count every character.
- Scope: count tool use by name from the PC's task records (names and counts only, no content). Tools that are always
  sent but rarely called move into groups with intent words; overlapping tools are merged where one does the job of
  two. Target: at most 13,000 characters always sent (17,163 today); the budget in `tool-budget.test.ts` drops to match.
- Owns: `group` fields in `src/tools/builtin/*.ts`, `src/brain/intent.ts`, `test/unit/tool-budget.test.ts`.
- Risk: medium: a tool the model needs may be one `load_tools` call away. Guard with `eval:playbooks`, `eval:reliability`
  and S-01's live jobs before and after.
- Test: the lowered budget test; intent tests that the moved tools load for the requests that need them.

**S-09 One way to keep state on disk (rank 9).** A kill mid-write never loses a file.
- Scope: `src/shared/json-store.ts`: read with a schema, write through a temp file and rename, keep one `.bak`, set a
  corrupt file aside and start from the backup (what goals already do, ADR-0104). Move the stores in `src/memory/`,
  `src/scheduler/store.ts`, `src/notify/{inbox,mutes}.ts`, `src/directives/store.ts` and `src/playbooks/standing.ts`
  onto it. The other stores follow in wave 2.
- Owns: `src/shared/json-store.ts` (new) and the store files named.
- Risk: medium: file formats must not change. Test: for each store, a test that truncates the file mid-write and
  expects the previous state back (fails today for every store but goals); formats compared byte for byte.

### Wave 2: after wave 1 has merged

**S-10 One function decides every tool call (rank 10).** One place to read why something ran, was held or asked.
- Scope: today the decision is spread over `agent.ts` (about lines 880 to 1070), three wrappers in `app.ts` and the
  registry guard, in this order: owner rules, business policy, playbook hold, initiative restraint, placement and fence,
  governor, hooks. Move it into `src/brain/decide.ts` as one ordered list that returns `{ decision, layer, reason }`.
  No behaviour change. The layer and reason go into the step record, so the window can show why IMPEX asked.
- Owns: `src/brain/decide.ts` (new), the gating block of `src/brain/agent.ts`, the gate wiring in `src/app.ts`.
- Risk: high (this is the safety path). First write a table test of every layer's cases against today's code
  (characterisation), then refactor until the table and S-03 still pass unchanged. Codex audit required.

**S-11 Workflows fold into the scheduler (rank 11).** One kind of repeating job.
- Scope: `src/workflows/workflowStore.ts` only creates schedules. Its entries become schedules with a title and a
  "this PC only" flag; `data/workflows.json` is read once and migrated; the window's workflow list reads schedules.
- Owns: `src/workflows/`, `src/scheduler/store.ts`, small hunks in `src/app.ts` (779-787) and `src/http/server.ts`.
- Risk: low to medium. Test: a migration test from a sample `workflows.json`; the old file is kept as `.migrated`.

**S-09b The remaining stores** move onto `json-store.ts` (goals, connections, settings, model ledgers, business state).

### Wave 3: alone, last

**S-12 Split `createApp` and the HTTP server (rank 12).** `src/app.ts` becomes a short list of builders
(`src/app/models.ts`, `tools.ts`, `channels.ts`, `automations.ts`); `src/http/server.ts` (1,100 lines, 45 routes) becomes
a route table with one file per area. No behaviour change. Risk: high conflict with everything, low risk of defects.
Run it when no other code PR is open. Test: `npm run check` unchanged, no test edited.

## 5. Not doing

- Public AI for other people stays parked (E-15) until S-01 shows the owner's own IMPEX working live.
- No rewrite of the agent loop, router or governor. They work; S-10 only moves code.
- No new provider, channel, page or dependency. No paid fallback, whatever vendor articles suggest.
- No moving all 108 direct `process.env` reads in one PR; S-05's test stops growth and reads move as files are touched.

## 6. How we will know it worked

| Measure | Today | Target |
|-|-|-|
| Everyday jobs finished live on free models | unknown | measured, then 18 of 20 |
| Questions asked for work in the owner's own words (S-03) | unknown | 0, held by a check |
| Private data sent to a may-train provider | possible | 0, held by a test |
| Outreach engines | 3 | 1 |
| Settings without a definition | 108 | 0 |
| `CLAUDE.md` | 29 KB | under 12 KB |
| Always-sent tool specs | 17,163 characters | 13,000 or less |
| Owner chores waiting | 4 (duplicate token line, old key line, OneDrive, old password) | 1 (change the password) |

## 7. Still the owner's alone

Saunders go-live with template approval and consent; a bigger server; changing the old password (E-10); the git-history
question of E-09; reviewing one provider's terms for public AI. S-02's default (`strict`) can be switched off by him.
