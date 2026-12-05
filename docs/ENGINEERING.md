# IMPEX as its own engineer

Written 2026-11-16 in answer to `docs/archive/IMPEX_AUTONOMOUS_ENGINEERING_MISSION.md`. Short on purpose: the detail is in
`docs/decisions/0028-models-coding-self-edit.md` (ADR-0028 to 0033) and in the code.

## Architecture map
- **Language and runtime:** TypeScript run directly by Node 24 (no build step), ESM, three runtime dependencies
  (`@anthropic-ai/sdk`, `groq-sdk`, `zod`). Tests: `node:test` in `test/unit/` (offline; `npm run check` prints the current count).
- **Entry points:** `src/cli/app.ts` (desktop window), `src/cli/agent.ts` (all interfaces; the Oracle service),
  `src/cli/serve.ts` (HTTP only), `src/cli/relaunch.ts` (the restart helper).
- **Interfaces:** `src/http/` (local API and the chat website), `src/telegram/`, `src/whatsapp/`, `src/email/`, `src/cli/`.
- **Agent loop:** `src/orchestrator.ts` (prompt) -> `src/brain/agent.ts` (plan, execute, verify, learn), with
  `plan.ts`, `verifier.ts`, `postmortem.ts`, `reflect.ts`, `intent.ts`.
- **Models:** `src/models/router.ts` (fallback, waiting, switching by usage), `limits.ts` (the usage ledger),
  `free-providers.ts`, `providers/` (Anthropic, Groq, one OpenAI-compatible adapter for the rest).
- **Tools and permissions:** `src/tools/registry.ts`, `src/tools/builtin/`, gated by `src/governor.ts`
  (read-only, reversible, consequential; third-party text taints a task).
- **Memory:** `src/memory/` (notes, sessions, skills, lessons, task history) as JSON files under `data/`.
- **MCP:** `src/mcp/` (stdio and HTTP clients, OAuth), `src/connections/`.
- **Deployment:** the PC (desktop icon) and an Oracle Ubuntu server (systemd service `impex`).

## The engineering subsystem and where each mission item lives
| Mission item | Where |
|-|-|
| Understand a codebase | `code_search`, `code_outline`, `read_code` (`src/tools/builtin/code.ts`) |
| Research documentation | `web_search`, `fetch_url`, the Context7 connection |
| Plan | `update_plan`; the coding method in `CODING_PROMPT` |
| Create and edit files | `edit_code` (exact replacement), `write_code` |
| Run tools and terminals | `shell`, `run_checks` (test, typecheck, lint, build, audit), `git` |
| Debug from real output | the loop feeds every command's output back; identical failing calls are refused |
| Project technical memory | `project_memory` (a notes file kept with each project) |
| Learn from failures | post-mortems and lessons (`src/memory/insights.ts`), seeded coding skills |
| Persist across restarts | background goals (`src/goals/`), sessions, the undo journal |
| Strongest model for code | `task: "code"` in the router puts the coding families first (`CODE_FAMILIES`) |
| Self-modification | `src/self/`: `self_info`, undo journal, `self_check`, `self_restart`, `self_undo` |
| Recovery | `src/cli/relaunch.ts` puts the journalled files back when changed code does not start |
| Approval for risky actions | the governor: writes outside the workspace, the network, restarts and keys ask |

## Biggest limitations (honest)
1. **The brain.** IMPEX runs on free models. They handle small and medium changes; large designs and subtle
   bugs are where a paid frontier model still does better. Adding Anthropic credit changes this at once.
2. **Context.** The best free models allow about 8,000 tokens a minute, so IMPEX reads code in slices.
3. **No sandbox.** Code IMPEX writes runs on this PC as Michael. Tests and commands outside its workspace ask
   first; there is no container isolation.
4. **Git checkpoints are not automatic.** Undo is the file journal; commits are Michael's to ask for.
5. **Gemini's tool calls** are refused by Google's OpenAI-compatible endpoint (thought signatures), so Gemini
   answers plain questions only.

## Results
See the "Verified" sections of the ADR file. Self-modification was proven on a copy of this repository
(edit, check, restart, report). The independent build test is recorded below when it has run.

## Independent build test, 2026-11-16: not passed
Asked in one message to build a word-count command-line program with tests in `workspace/phase6-wordcount`,
a test copy of IMPEX on the free models wrote a working `wc.js` and `package.json` in 12 model calls, then
stalled: it re-sent `write_code` for files that already existed, lost time to rate limits and timeouts on the
keyless models, and the task was cut off at five minutes when the test client disconnected. No test file was
written and `wc.js` counts one line too many for a file ending in a newline. Fixed since: `write_code` may now
rewrite files inside IMPEX's workspace. Not re-run. The honest reading: on free models IMPEX finishes small
edits (the self-edit test) but not yet a whole small project unattended.
