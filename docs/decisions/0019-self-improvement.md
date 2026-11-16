# ADR-0019: Self-improvement: reflection, skill outcomes, self-written tools, on-demand tool groups

Date: 2026-11-11. Status: accepted.

## Context
Michael asked for IMPEX to improve itself with everything it can do, including studying other AI agents and models.
Until now learning was deliberately narrow: deterministic lessons from failed tool calls (Phase 5) and skills saved
only when the model chose to call `save_skill` (ADR-0017). Separately, ADR-0018 showed that the tool list alone had
outgrown the free Groq tier's per-minute token limit, which blocks any further capability.

## Decision
All of it is off unless `IMPEX_SELF_IMPROVE=on` (except skill outcomes and tool groups, which are deterministic).

1. **Reflection** (`src/brain/reflect.ts`). After a task that finished, took at least three real tool steps and
   neither used nor saved a skill, one small model call with no tools decides whether the procedure is worth keeping.
   It sees the request, tool names and tool inputs, never tool output. It runs after the reply and cannot delay or
   fail it. The result is a proposal in `data/skill-proposals.json`, shown in the chat window; it becomes a skill only
   when Michael accepts (`GET`/`POST /v1/proposals`). Nothing a model wrote reaches the prompt without him.
2. **Skill outcomes.** Each skill counts the tasks that loaded it and finished or did not. A skill with two or more
   failures and more failures than successes is flagged in the prompt so the model revises it.
3. **Self-written tools** (`src/tools/custom.ts`), which also need `IMPEX_PC_CONTROL=on` because they run code here.
   `create_tool` takes a Node.js or PowerShell script plus a test (arguments and expected output); the script is run
   once and kept only if it exits 0 and prints the expected text, so a failed test is feedback the model can act on.
   `run_tool` runs a kept script, `delete_tool` removes one. Creating and running are consequential: Michael sees the
   code and approves, and approves each run. Scripts get the minimal MCP-child environment (no keys, no token) and
   their arguments in `IMPEX_ARGS`. Their names and descriptions are listed in the prompt; a tool that fails most of
   its runs is flagged.
4. **The improve-yourself skill** is seeded once (Michael's edits to it are kept) and is what the chat window's
   "Improve yourself" button runs: review recent failures; research other agents, models and published guidance on
   the web; turn findings into skills, tools and memories; and for changes to IMPEX's own source work on a
   `self-improve/<topic>` git branch with tests, never merging, pushing, changing approval rules or touching `.env`.
5. **On-demand tool groups.** A tool may belong to a group (`pc`, `toolmaker`, and any MCP server with `deferred`
   in `impex.mcp.json`, here `browser`). Grouped tools are not sent to the model until it calls `load_tools`, a spec
   the agent loop adds when groups exist. A group stays loaded for the rest of the conversation: the loop reads
   earlier `load_tools` and grouped-tool calls back from the history, so no new state is stored.

## What stays fixed
The default autonomy is still `ask`. Self-improvement adds skills, scripts and proposals; it does not change the
governor, the approval rules, or code on `main`. Web pages read during research taint the task as always, so every
change made after reading them asks Michael.

## Consequences
- The base request is back to the core tools plus one `load_tools` spec, well under the free tier's limit, and new
  capabilities no longer cost tokens on every call.
- Reflection is one extra model call per qualifying task. On the free tier that call competes with the next request
  for the per-minute allowance.
- Proposals are visible only in the chat window; Telegram, WhatsApp and email do not show them yet.
- A scheduled improvement run needs an interface that can deliver results and approvals (Telegram, email or
  WhatsApp); with the desktop app alone it runs when Michael presses the button.
- Self-edits to source rely on the model following the skill's branch rule; the hard guarantee is that
  `run_command` and `write_file` outside the workspace always ask.

## Verified
425 unit tests; live on 2026-11-11 with Groq: IMPEX loaded `toolmaker`, wrote `word_count`, passed its own test,
ran it and answered 4, with both approvals given through `/v1/approvals`.
