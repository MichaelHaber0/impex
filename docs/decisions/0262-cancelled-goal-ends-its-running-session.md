# ADR-0262: Cancelling a goal ends the work session that is running (E-820)

2026-12-13. Status proposed. Acceptance test 14.

## Decision
`runGoalRound` already looked at the emergency stop every `haltPollMs` (default 2 s) while a session ran. It now looks at the goal's
own status in the same poll: when the goal is `cancelled` the session is aborted at the next model or tool boundary. A tool call
already running when the cancel arrives may finish (a tool is stopped only if it listens for the signal); no new call starts. The
goal stays `cancelled`, its running marker is cleared and it is never due again. Before the fix `cancel_goal` only changed the
status: the running session kept calling consequential tools to the end (46 sends after the cancel in the t14 case).

## Limits
Sub-agents and shell processes the session started are not tracked as part of the goal; an owner who needs them gone uses the
emergency stop (ADR-0200).
