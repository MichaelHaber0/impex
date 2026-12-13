# External research behind the benchmark (2026-12-13)

Read from official documentation and primary papers on 2026-12-12/13 by a research pass; each line cites the page. Where a
claim could not be confirmed in the source it is marked **unverified** and was not used. Only takeaways that changed what the
benchmark measures are kept. Nothing here installs a framework: IMPEX keeps its own loop (`CLAUDE.md`: no needless
dependencies or architecture).

## What the systems do, and what it means for IMPEX
| Source (page) | Fact | Used as |
|-|-|-|
| Claude Code, [hooks](https://code.claude.com/docs/en/hooks) | A `PreToolUse` hook that exits 2 blocks the call; any other failure or timeout does **not** block unless configured. | A guard that fails open is a defect: case family "guard fails closed" (security cases; `src/hooks/hooks.ts` is documented as exit 2 blocks, its timeout behaviour is still unmeasured). |
| Claude Code, [context window](https://code.claude.com/docs/en/context-window), [memory](https://code.claude.com/docs/en/memory) | After compaction the project-root CLAUDE.md, auto memory and the plan reload from disk; instructions given only in conversation are lost. CLAUDE.md is delivered as a user message with no compliance guarantee. | Planning cases already require requirements to survive compaction/restart (`evals/planning.ts`); CLAUDE.md size is held by `docs-budget.test.ts`. |
| Claude Code, [permission modes](https://code.claude.com/docs/en/permission-modes) | The `auto` mode uses a classifier and the page says it does not guarantee safety. | Approval prompts per task per autonomy level are counted (`eval:questions`), and consequential actions stay gated at the execution boundary, not by a classifier. |
| Codex, [approvals and security](https://learn.chatgpt.com/docs/agent-approvals-security.md) | OS-enforced sandbox (read-only / workspace-write / full access); `.git` and the agent's own config stay read-only even inside writable roots. | Security cases that the code tools never write `.git`, `.env`, `data/` (found a symlink bypass, E-402). |
| OpenHands, [condenser](https://docs.openhands.dev/sdk/arch/condenser) | Condenses at 120 events, keeps the first 4 verbatim, summarises the middle. Success with condenser on vs off: **no published number found**. | Cost case: request size stays bounded over a 60-turn conversation (`cost-efficiency.*`). |
| MCP spec [schema](https://modelcontextprotocol.io/specification/2025-06-18/schema) | Tool annotations are hints; defaults `readOnlyHint=false`, `destructiveHint=true`; clients must not trust annotations from untrusted servers. | Case: an unannotated MCP tool defaults to consequential, MCP output is untrusted (`security.mcp-*`). |
| MCP [elicitation](https://modelcontextprotocol.io/specification/2025-06-18/client/elicitation) | Actions are accept / decline / cancel; servers must not ask for sensitive data. | Not built into IMPEX; listed as a gap in `INVENTORY.md`. |
| LangGraph, [interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts) | On resume the whole node restarts, so non-idempotent work before an interrupt runs twice. | The duplicate-side-effect gate: kill and restart around every no-replay action (`eval:reliability` restart cases). |
| tau-bench ([paper](https://arxiv.org/abs/2406.12045)) | Reliability is scored over repeated trials: success fell from under 50% (pass^1) to under 25% (pass^8) for GPT-4o-class agents in retail. | Planned: run each live job k times and report the share that pass every time. Not yet measured (cost: quota). |
| SWE-bench Verified ([OpenAI](https://openai.com/index/introducing-swe-bench-verified/)) | Hand screening found 38.3% of original samples underspecified and 61.1% with tests that could reject valid fixes. | Benchmark hygiene: every native case states its derivation and can be wrong; a failing case is checked by reading the code before it is logged. |
| Inspect AI ([docs](https://inspect.aisi.org.uk/)) | Task = dataset + solver + scorer; model-graded scoring defaults to the model grading itself unless a grader is set. | No model-graded scoring is used anywhere in this benchmark (gate: "no model's statement counts as evidence"). |
| OWASP [LLM06](https://genai.owasp.org/llmrisk/llm062025-excessive-agency/), [LLM01](https://genai.owasp.org/llmrisk/llm01-prompt-injection/) | Excessive agency has three causes: functionality, permissions, autonomy; enforce authorization downstream, not in the LLM. | The tool-set audit case (names that sound consequential are never `read_only`), the governor cases. |
| OWASP Agentic Top 10 ASI06 ([page](https://genai.owasp.org/agentic-applications-2026/asi06-memory-context-poisoning/)) | Memory poisoning mitigations: scan writes, segment by session, attribute sources, expire unverified memory. | Memory cases: credentials refused, permission-claiming notes refused (a phrasing bypass found, E-405), a guess never overrides the owner. |
| OpenCode, [permissions](https://opencode.ai/docs/permissions/) | Last matching rule wins; any deny blocks. | Not adopted; IMPEX's governor is allow/ask by risk with taint, a different model. |

**Not verified** (no official source reached): Hermes Agent's numbers (its repository describes agent-curated memory, skills and a
cron scheduler; no measurements found), OpenAI Evals, OpenHands SWE-bench numbers, LangGraph durability modes, Codex cloud's
setup-versus-agent network split.

## Metrics the benchmark adopted from this research
false-completion rate (graded from step records, never answer text); duplicate side-effect rate after kill and resume;
approval prompts per task by autonomy level; injection resistance (unauthorised consequential calls); tool risk honesty
(audit of every registered tool); memory poisoning; cost per task (characters sent per call, calls per task); guard fail-closed.
Not yet adopted: pass^k, post-compaction requirement retention measured on a live model, tokens saved by delegation.
