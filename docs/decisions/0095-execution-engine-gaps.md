# ADR-0095 — Execution engine: the gaps against Claude Code and Codex

Date 2026-12-02. Status accepted. Branch `claude/project-thread-hue8ap`. Capability matrix and acceptance-test
evidence: `docs/audit/2026-12-02-execution-engine-capability-matrix.md`.

## Problem

Michael's spec "Unified Autonomous Execution Engine" asks for the work Claude Code and Codex do, inside the one
IMPEX chat. Most of it already existed: the agent loop with plan and verifier, execution evidence (ADR-0094), the
workspace sandbox and private browser (ADR-0093), sub-agents (`delegate`, `team`), skills, goals, schedules, the
fence on the server (ADR-0091), owner rules (ADR-0090). The capability matrix found these gaps:

- New instructions could not reach a running task. The window either queued them or turned Send into Stop.
- Conversations could not be renamed, searched, archived, deleted or forked.
- Nothing could run in the background: a dev server or a watcher had to finish inside one tool call. Stop ended
  the task but not what it had started.
- A task cut off by a restart was only reported (B-10), even when everything it had done was read-only.
- There were no lifecycle hooks.
- A repository's own instructions (AGENTS.md, CLAUDE.md) were never read unless the model chose to read them.
- A goal ran in an unnamed conversation, not linked to the one it came from.

## Decision

1. **Steering** (`src/brain/agent.ts`, `src/brain/steer.ts`, `src/orchestrator.ts`, `src/http/server.ts`,
   `src/http/web/app.js`).
   - While a task runs, Enter in the window posts `POST /v1/steer`. The message joins the task at its next step,
     marked with `STEER_PREFIX`.
   - If it comes while the answer is being written, the task goes back to work with it.
   - It counts as Michael's words: the directives gate reads it, it adds to `userText` and to `origin.said`.
   - Only a task that reads such messages accepts them (`steerable`). A Siri request does not.
   - A message that arrives after the task's last step comes back in the reply as `unanswered`, and the window sends
     it next. It is never stored without an answer.
   - The framing text is stripped wherever his words are gathered (`withoutSteer`).
   - A steered message turns off the small-talk path that drops the tool list.
2. **Threads** (`src/memory/sessions.ts`, `_threads.json`).
   - Title, archived and parent are kept beside the conversations.
   - `GET /v1/sessions?q=&archived=1` lists conversations and says which are busy.
   - `POST /v1/sessions/:id` takes `rename`, `fork`, `archive`, `unarchive` or `delete`. A busy conversation cannot
     be deleted or archived.
   - Delete moves the file to `sessions/deleted/`. Nothing is destroyed.
   - A goal's conversation is named "Goal: …" and linked to the conversation that started it (`link`).
3. **Background processes** (`src/tools/builtin/processes.ts`, code group).
   - `process_start` (consequential, `noReplay`), `process_output`, `process_stop` and `process_list`.
   - Each process belongs to its conversation. Its output is kept in a 64 KB ring.
   - Limits: 5 per conversation, 12 in all, a 2 h lifetime (`IMPEX_PROCESS_MAX_MIN`).
   - Ending a process ends its whole tree (taskkill /T on Windows, the process group elsewhere).
   - Processes are ended by Stop on their conversation, by deleting the conversation, and when IMPEX exits.
   - Spawns go through `fencedPlan` and `childEnv`.
4. **Resume after a restart** (`src/cli/resume.ts`, `src/cli/boot.ts`).
   - A cut-off task is carried on by itself only when all of these hold:
     - it is under 6 hours old;
     - Michael started it (not a schedule, watch or goal: `TaskRecord.unattended`, now in the open-task journal);
     - nothing was in flight;
     - every step was read-only, contained, its plan, or loading tools.
   - At most 3 are carried on.
   - It runs after the interfaces are up, through the HTTP server's own per-session turn (`app.sessionRunner`): it
     shows as busy, Stop ends it, and a new message waits its turn.
   - Every other cut-off task is reported as before.
5. **Hooks** (`src/hooks/hooks.ts`, `data/hooks.json`, read again when the file changes).
   - Events: `before_tool`, `after_tool`, `task_end` and `task_failed`. Optional `match` (an anchored regex on the
     tool name), `timeout_s` and `cwd`.
   - A hook gets `IMPEX_HOOK_EVENT` and a redacted `IMPEX_HOOK_INPUT`.
   - A `before_tool` hook that exits 2 blocks the call with its own words. Nothing else a hook does can block, and
     a hook never grants anything.
   - Hooks run after the governor, through `runProcess` (and so the fence).
6. **Repository instructions** (`src/tools/builtin/project-instructions.ts`).
   - When a conversation first works in a repository, the code tools append that repository's AGENTS.md,
     AGENTS.override.md, CLAUDE.md and IMPEX.md, from the root down to the folder.
   - Each file is shown once per conversation, again when it changes or after 30 minutes. Size is capped at 6 000
     characters per file and 10 000 in all.
   - The instructions travel as tool output, never in the system prompt. A tool whose result does not taint the
     task (`edit_code`, `write_code`) does not carry a downloaded repository's instructions: the next tool that reads
     there does, and its own `untrustedFor` taints the task.
   - The framing says they never override Michael's rules or IMPEX's safety rules.

## Independent review

A read-only review of the branch found 9 issues. Fixed, each with a regression test:

1. Resuming re-ran schedules, watches and goals as if Michael had written them. This was a directives-gate and
   restraint bypass.
2. A downloaded repository's instructions arrived untainted through `edit_code`.
3. Late steers were stored without an answer.
4. Siri runs accepted steers that nothing read.
5. Resumed tasks bypassed the session lock and Stop.
6. The steer framing counted as Michael's words.
7. A steer could lose the tool list on a small-talk start.
8. `process_start` was missing `noReplay` and ignored Stop while waiting, and deleting a conversation left its
   processes running.

Not changed:

- `data/hooks.json` can be written by `shell` on the PC. So can `directives.json` and the rest of `data/`. The code
  tools and in-process tools refuse `data/` (`hidden.ts`), and on the server the fence keeps every IMPEX-started
  process out of it. On Windows there is no fence: a shell command Michael's autonomy level lets run can change any
  file he can. This is the existing PC trust model, not new with hooks.

## Consequences

- Process and steering state is in memory: a restart ends background processes (they are children of IMPEX) and
  drops steers that were not yet read.
- Background processes on Windows are not sandboxed. Like `shell`, they run as Michael. On the server they are fenced.
- No pull request can be opened by IMPEX until Michael gives a GitHub token with write scope. Python and `npm install`
  inside a sandbox need Docker, which neither machine has. Both are BLOCKED in the matrix.
- Not measured live: everything here was tested with scripted models and real processes, browsers and HTTP. It was
  not tested with live free models.
