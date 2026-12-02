# ADR-0097: Computer use or cloud (where work runs)

Date: 2026-12-02. Status: accepted, built on `claude/project-thread-fcpkm3` (not deployed).
Ask (owner, 2026-12-02): IMPEX can run work through computer use or the cloud. It checks the machine's specs (and the
cloud server's limits) and tells Michael which is better, but he can choose computer use, cloud, both, or either alone.

Numbering: 0095 is the execution engine (PR 5, unmerged) and 0096 the multi-tenant platform (unmerged branch); this
change touches neither and is kept small so both can be rebased over it.

## Context (verified)
- Computer use already exists on the PC: the `pc` group (apps, windows, mouse, keyboard, screen, files, commands,
  Spotify), Michael's own Chrome through the Playwright MCP server (`browser__*`), the code tools' `shell`/`git`, the
  workspace sandbox (`workspace_run`) and its headless browser (`web` group).
- The cloud server already reaches the PC (`pc_do` through the bridge, ADR-0057). The PC had **no** way to hand a job to
  the server; it only used the SSH link (`IMPEX_SYNC_HOST`/`IMPEX_SYNC_KEY`) for schedules, sync and sites.
- Measured 2026-12-02 over that link (read-only): the server has 2 CPUs, 956 MB memory (about 470 MB available),
  about 82 GB disk free and **no Chrome**. The PC: 8 CPUs, 16 GB, Chrome, desktop control on.

## Decisions
1. **Specs are measured, never assumed** (`src/execution/machine.ts`): CPUs, total and free memory, free disk at the
   data folder, whether Chrome is installed, whether desktop control is on. The server is the machine with
   `IMPEX_PUBLIC_URL`, as everywhere else. The PC measures the server by running `node src/cli/cloud.ts machine` over
   the SSH link it already has; the server measures the PC through the bridge (`GET /v1/machine`, behind the API
   token). A machine that cannot be checked is reported as such, with the reason, and is never treated as able.
   The other machine's result is kept 10 minutes (a failure 1 minute); "check again" re-measures.
2. **Deterministic advice per kind of work** (`src/execution/placement.ts`): `desktop`, `signed_in` (his Chrome),
   `browser` (needs Chrome and at least 2 GB total memory: the 1 GB server cannot), `always_on` (the server; the PC only
   while it is awake), `heavy` (at least 1 GB free; the one with more free memory), `general` (either; the machine he
   is talking to, to save a hand-over). No model judgement.
3. **Michael's setting** `executionMode` in `data/settings.json`: `both` (default, unset), `computer`, `cloud`. Changed
   only by him (Settings page "Where work runs", or `POST /v1/settings`); no tool can change it. It is per machine,
   like the other runtime settings: the PC's setting governs what the PC's IMPEX does.
4. **The setting is enforced before every tool call**, in the registry guard, whoever asks and at every autonomy
   level: on a machine he ruled out, nothing runs on its host (the `pc`, `browser` and `web` groups, `shell`,
   `run_checks`, `git`, `workspace_run`, `server_shell`), and the refusal says to hand the job over; on the machine he
   chose, nothing is handed to the other one (`cloud_do` or `pc_do`). `both` refuses nothing. Model calls, web search and
   fetch, memory, reading IMPEX's own code and its self-edit tools are not "where work runs" and are never refused by
   it (the PC's own files, read through the `pc` group, are).
5. **`cloud_do`** (PC, only when the SSH link is set): the mirror of `pc_do`. The job goes on stdin (never on a command
   line), the server's `src/cli/cloud.ts task` posts it to its own IMPEX on 127.0.0.1 with its own token (which never
   leaves the server), and the reply comes back with its steps. `consequential`, `noReplay`; a time-out is reported as
   an unknown outcome, a missing or older server as "nothing was done".
6. **`execution_plan`** (group `machines`, loaded by words like cloud, server, specs, computer use): without `work` it
   is the full report (both machines, advice, setting, what the setting costs); with `work` it names the machine and
   the tool (`here`, `cloud_do`, `pc_do`). `GET /v1/execution` gives the same report to the Settings page.

7. **Review fixes** (independent review of this change, 12 findings):
   - A `cloud_do` job reaches the server's `/v1/messages` with `relayed: "computer"` and runs there as **unattended**:
     its text was written by the PC's model, not by Michael, so it sets no standing rule, changes no business
     constitution and gets the restraint on self-made work (`initiative.ts`).
   - The registry exposes its guard, and the `delegate`, `team` and `ultracode` sub-agents build their registries with
     it, so neither the placement setting nor the server fence can be bypassed through a sub-agent (the fence part was
     a pre-existing gap).
   - "Host" tools also cover `run_tool`, `install_repo`, `download_file`, `claude_fix`, `tell_claude`, `process_start` (ADR-0095) and every tool of
     a local (stdio) MCP server (`runsOnHost`); hosted connections are not host work.
   - The other machine's report must name the other place, or it is treated as not checked (a server without
     `IMPEX_PUBLIC_URL` in its `.env` would otherwise look like a second computer).
   - `cloud_do` sets `untrustedOutput`, sits in the `machines` group, says "outcome unknown" when stopped, and a refusal
     names a hand-over tool only when it exists here.
   - The texts say that "computer use only" still leaves reminders and schedules on the server.

## Honest limits
- Not changed here, noted from the review: `pc_do` (server to PC) still sends its job as an owner message and its
  output is not marked untrusted (ADR-0057 behaviour; changing it alters phone-to-PC requests, so it is its own
  change). `engineering/model.ts` builds a registry from its own snapshot tools without the guard. Code older than
  this version rejects a `settings.json` that holds `executionMode` (strict schema), so a self-undo past this change
  falls back to default settings. If the server runs with `PrivateNetwork=yes` (zero-cost drop-in), its PC probe and
  `pc_do` cannot reach the bridge port.
- Until this version is deployed on the server, the PC reports the server as "could not be checked (older IMPEX)"
  and `cloud_do` refuses; nothing pretends.
- The server cannot browse (no Chrome, 1 GB) or use a desktop; `cloud` only therefore cannot do browser, desktop,
  signed-in or heavy work, and the report says so instead of trying. Chrome is not installed there on purpose ($0
  budget, 1 GB memory).
- The setting is per machine. The server's own scheduled work (schedules, Business OS) is not moved by the PC's
  setting. Multi-tenant (ADR-0096) would make it per tenant.
- `general` work in `cloud` only goes through `cloud_do`, so it waits for the server's model calls (free-tier limits).
