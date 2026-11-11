# ADR-0017: Compaction, skills, sub-agents and evals

**Date:** 2026-11-11 · **Status:** Accepted

## Context
A review of current agent-building practice (Anthropic's "Effective context engineering for AI agents" and "Writing effective tools for agents", and harness-engineering write-ups) names the same few things that separate a reliable agent from a chat loop: keep the context small and high-signal (compaction, notes outside the context, sub-agents), keep procedures as reusable skills, never describe tools that are not there, and grow a small eval set from real failures. IMPEX had memory, a plan and a verifier, but none of these.

## Decision
- **Compaction** (`src/brain/compact.ts`): when a session's history passes `IMPEX_COMPACT_CHARS` (default 120,000), the part older than the two newest exchanges is replaced by a model-written summary, once, and saved that way so the prompt prefix stays stable. The cut is always at one of Michael's own turns. The full history is first copied to `data/sessions/archive/`. The summary is a marked internal user message, never part of the system prompt. If summarizing fails, the task simply runs on the full history.
- **Skills** (`src/memory/skills.ts`, `data/skills.json`): procedural memory. `save_skill` (asks first: a skill steers future tasks), `use_skill`, `delete_skill`, `/skills`. Only names and one-line descriptions are in the prompt; steps load on demand.
- **Sub-agent** (`src/brain/delegate.ts`): `delegate` runs one self-contained research task in a fresh context with the read-only tools only and returns a short report. It cannot act, ask or delegate further; its limits are a fraction of the task's (6 model calls, a quarter of the task budget); its report taints the task like web content.
- **Evals** (`evals/run.ts`, `npm run eval`): real tasks against the real model, checked for properties (tools used, answer content, memory state), in a throwaway data folder. Add a case whenever IMPEX gets something wrong in real use.
- **Found by the first eval runs and fixed:** the prompt named email tools that were not connected, and the model then called them or implied it had drafted mail (now the prompt says email is not connected); a malformed tool call from a model stopped the task (new kind `BAD_OUTPUT`: retry, then the next model, nobody rests); with every free model rate-limited the router waited once and gave up (now it keeps waiting for whichever frees up next, up to 90 s in total) and re-tried the out-of-credit provider early (no longer).

## Consequences
- A summary can lose detail; the archive keeps everything, and `IMPEX_COMPACT_CHARS` moves the threshold.
- A delegated task's cost counts toward the daily budget but not the parent task's own limit.
- Evals call real APIs: free on Groq, a few cents on Claude. They are not part of `npm test`.
- Not done, on purpose: parallel tool calls and model-graded verification. Neither showed up as a failure in the evals; add them when one does.
