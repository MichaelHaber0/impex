# ADR-0511: What a note is worth after use is read from what the task did; a second failure sends IMPEX to its notes and the web

Status: accepted (2026-12-31, owner's specification, phases "learn by doing" and "automatic research when stuck"). E-2832..E-2835.

## Context
A note said "verified" because its source was official. Whether the procedure works on this computer nobody recorded, and a model
asked "did it work?" says yes. The owner: "record the actual result". He also wants IMPEX to research by itself when it is stuck
instead of guessing again.

## Decision
1. **`src/knowledge/practice.ts` watches a task's calls** through the registry's existing hooks (tool name, risk, ok). No model is asked.
2. **`knowledge_tried`** (group `knowledge`, contained) records a try on a note. Code refuses it unless the note was read or kept in
   this conversation AND a step that did something ran afterwards. "It worked" also needs that something was run or checked
   (a command, a program, a check, a click) and that the last such step did not fail. "It did not work" needs a step too. The record
   holds the tools that ran and the model's short account.
3. **A try nobody reported is still recorded**: a task that read exactly one note, then ran something that passed, with nothing
   run that failed, and finished, marks that note as tried. Never a failure (a task fails for many reasons), never with two notes read.
4. **`from: practice`** on `knowledge_keep` is refused while the task has done nothing.
5. **Standing** (ADR-0509): the last try decides, `tested` or `failed`; earlier failures stay on the note and are shown with it.
6. **Research when stuck**: when the same outside tool (command, program, check, screen step) fails a second time in a task, the
   registry adds one code-written line to the failure: read the note that fits (its id, never its words), or look the error up,
   official documentation first, and keep the cause and the fix as a troubleshooting note. Once per tool and task; not for rate limits
   or sign-in failures; not where no web search exists. `createToolRegistry` got the option `stuck` for it; `agent.ts` is untouched.

## Consequences and limits
- The line is advice in a tool result. A weak model may ignore it; nothing forces the research.
- "Tested" means: a run or check passed in a task that used the note. It does not prove the note caused it.
- Dive records its tries through `app.sharedKnowledge.tried` (ADR-0509); its session is not watched by this module.
