# ADR-0402: when a paid Claude model helps, and how little it is sent

Date: 2026-12-24. Status: accepted (draft PR). Issues: E-1890 to E-1895, E-1903, E-1904, E-1907. The money itself is held by ADR-0401; nothing here can exceed it.

## Problem
The owner wants the lowest usage possible and the two models "reserved for when IMPEX deems them necessary (mainly for coding and very
hard tasks)". A model that may decide this itself asks too often, and a rule by topic ("coding") pays for work the free models do well.

## Decision: it is read from the task's record (`src/brain/paid-help.ts`), never from a model's opinion
| Reason | When | Who, how long |
|-|-|-|
| `checks` | the work was changed and its tests, type check, build or website check failed, twice in a row | Sonnet, until the check passes; Opus after 8 calls and two more failed attempts, or when Sonnet's money for the task is used up |
| `circles` | a very hard task whose progress check found no progress twice | Sonnet, 6 calls, once in a task |
| `answer` | a very hard task whose answer or file was sent back by the completion check | the same |
| `free-down` | no free model answers at all in coding or a very hard task he waits for | Sonnet at low effort, at most 6 calls |
| `asked` | he names the model ("use Opus", "ask Sonnet to ...") | the one he named, inside the same limits |

- Very hard means Deep code, Ultra code or a plan of the highest level. The same failure looked at twice is one attempt; tests that failed
  before anything was changed are none.
- The free models start every task and take it back as soon as the check passes.
- Only his own typed words name a model or say no (`src/brain/paid-words.ts`), never a page, a mail or a job's text; what he asks to be
  written to somebody else does not count. His no goes along to goals, handed-over jobs and a task carried on after a restart.
- "don't use Claude", "free models only" and the like are obeyed. A song, a sonnet and a question about the models name none.
- Only his own tasks. Schedules, reminders, background jobs, IMPEX's own repairs and the command line get nothing, also when the server hands them to the PC; a goal he set gets help only for failing checks, and all its
  runs share one task limit. Other programs (MCP), test runs and the public line cannot reach it.
- When the lane is closed (limit, credit, offline, off) the free models simply go on. A paid model is never waited for.

## How little is sent
- The compact prompt and tool list of the free models, 29 KB in a coding task, 11 KB for a plain question; earlier conversation only as its last 6,000 characters of plain
  words; no text over 16,000 characters, no conversation over 120 KB. A longer task goes as his request, the plan and the newest steps.
- The beginning of a conversation is sent again unchanged, so within five minutes Claude reads it from its cache for a twentieth of the price.
- A plain question to a model he named (his words call for no group of tools, no plan, first call of the task) goes with one small tool, `use_tools`, in place of the
  list, without the words about tools and skills in the prompt, at low effort, and without paying a quarter more for a place in the cache that nobody reads again. If Claude asks for the tools, IMPEX makes the call
  again with all of them; both calls are in the cost. (2026-12-27, on the owner's word "make requests and everything cheaper"; E-1897)
- For a repair the mail, memory, clock and calculator tools stay out unless the task used them; the list then stays the same, or the cache would be lost.
- Why: the first real call (2026-12-27, a greeting to Sonnet 5.6) cost $0.0314. Of that $0.0287 was 11,473 tokens of prompt and tools written into the cache, and
  $0.0027 the answer of 273 tokens. The sizes of prompt, tools and conversation are now in `data/usage.jsonl` for these calls too.
- Looked at and left: a shorter conversation (one file read again costs as much as it saves), low effort for repairs (a repair that fails costs more), a
  smaller reply cap (a reply cut off is paid and useless).
- Effort medium (low for `free-down`), replies up to 16,000 tokens: a smaller cap saves nothing, because a reply cut off is paid and useless.
- The model is told that each call costs him money, to think first, to send independent tool calls together and to read nothing twice.

## What it costs
Reckoned from the measured size of the requests (about 3 bytes to a token), usual replies and the price list, not measured live:

| | Sonnet 5.6 | Opus 5.6 |
|-|-|-|
| a plain question, by name | 2 cents | 4 cents |
| the first call in a coding task (70 KB) | 8 cents | 16 cents |
| each further call within five minutes | 2 cents | 4 cents |
| a failing check put right in six calls | about 20 cents | about 40 cents |

So the $2 a day are about ten such rescues, and $0.50 for each model in one task is enough for two.

## What he sees
One line under the answer: which model helped, why, how many calls, what it cost. If a limit ended the help, that is said too.
Where a paid model helped, no free model is rated by how the task ended.

## Limits
- A task may pass its own limit by one call, because a call's exact cost is known only afterwards; the lifetime limit cannot be passed that way.
- The check that fails must be one IMPEX runs. A coding task without tests gets help only when he asks for it, or when it goes in circles.
- Whether medium effort and two failed attempts are the right measure is a judgement, not a measurement: nothing here ran live (E-1892, E-1894).
