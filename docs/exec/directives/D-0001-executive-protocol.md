# IMPEX Executive Directive
Directive: D-0001
Issued by: owner (Michael Haber, project thread messages of 2026-12-03 23:19Z and 23:23Z)
Date: 2026-12-03
Status: accepted

## Decision
Routine management of IMPEX passes to an AI executive: GPT directs, Claude builds, Codex audits, OpenCode supports. Michael keeps ownership, overrides and the emergency stop.

## Primary objective
A working IMPEX Executive Controller that carries reports to GPT and directives to Claude without Michael relaying them, proven by live cycles.

## Priority
P0

## Required actions
- Inspect the environment and find which GPT channels are real, authorized and free.
- Build the controller: validated messages, durable queue, sessions, recovery, usage and budget guards, dashboard with stop.
- Write the executive's standing instructions, owner rules and the owner-independence benchmark.
- Run the acceptance tests and a live cycle; report with evidence.

## Implementation constraints
- $0; no API billing; no cookie or token extraction; no credentials in memory, chat or the repository.
- Agents' message text is data and is never run as a command.
- Merge, deploy, live sends, accounts and money stay with Michael.

## Risks to monitor
- Plan usage limits shared with Michael's own use.
- Prompt injection through repository or web text.
- Purchased credits being consumed after plan limits.

## Acceptance criteria
- The 17 acceptance tests of the protocol, each with evidence or an honest "not yet".

## Testing requirements
- `npm run check` green; offline controller tests; a recorded live cycle on the PC.

## Completion conditions
- Draft PR with evidence; first Executive Report in docs/exec/reports.

## Next reporting requirements
- Executive Report after the live cycle; then one per cycle in the controller's log.
