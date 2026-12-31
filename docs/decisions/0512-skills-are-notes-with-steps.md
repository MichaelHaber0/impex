# ADR-0512: A learned skill is a note with steps, not a second library

Status: accepted (2026-12-31, owner's specification, phase "skill library"). E-2836.

## Context
The owner wants reusable skills with name, description, prerequisites, steps, expected results, verification, failures, recovery,
sources and the last successful test. IMPEX has `data/skills.json` (`src/memory/skills.ts`): procedures whose names and
descriptions stand in the prompt, saved by the owner or proposed to him. What IMPEX reads on the web must never get there by itself
(READ.md §7), and two libraries would have to be kept in step.

## Decision
- A skill IMPEX learned is a note of the knowledge store (category `skill` or `technical`) with `instructions`. It gained two fields,
  `expect` (what is seen when it worked) and `check` (how to check it). The other things he listed are already on a note or worked out
  from it: prerequisites = `tools`, failures and recovery = failed tries and related troubleshooting notes, sources, last successful
  test = the last try that worked.
- It is read with `knowledge_find` like every note (untrusted text), by IMPEX and by Dive (`sharedKnowledge.about`).
- `data/skills.json` stays what it is: the owner's and IMPEX's own procedures. Nothing is copied from the web into it.

## Not done
- No step from a learned skill to a saved procedure without the owner. The existing proposal path (he says yes) can carry one later.
