# ADR-0242: The proactive opportunity engine

2026-12-13. Status proposed. Owner directive section 4. Related: ADR-0086 (IMPEX's own ideas are restrained).

## Decision
`src/proactive/engine.ts` decides whether something IMPEX noticed is worth his attention. A signal must belong to a mission,
scheduled task or connected source he already has, or it is dropped (and counted): "every proactive action must serve a known
objective". Score = (.40 urgency + .35 benefit + .25 confidence) x (.6 + .4 relevance) x (.3 + .7 preference) - .20 risk - .10 resources;
below .25 ignore, below .5 digest (waits for the summary), else notify, or **ask** when it carries a proposed action. At most
five interruptions a day; the rest wait. It is told once (key, 24 h), through the courier (so quiet hours, mutes, rate limit
and retry apply), and written to `data/opportunities.json` before it is told, so a kill duplicates nothing and loses nothing.
It **never starts work**: "I can pick it back up. Say Continue." and his "Continue." is then him asking (ADR-0086, the default
`IMPEX_INITIATIVE=never` is untouched). Producers are events, not loops: a deadline timer (one `setTimeout` to the nearest due
date minus a lead, re-armed when goals change), a webhook event arriving on a connected source (counted, never read: its text is
untrusted), and his question "what else can you improve?" (`improvements` tool), which scans the real state (stalled or overdue
missions, missions waiting on him, tasks that keep failing) and messages nobody. `IMPEX_PROACTIVE=off` turns it off.

## Limits
No live verification. Market or competitor opportunities need a source he has connected; none are invented.
