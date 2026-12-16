# ADR-0213: Reusable skills are checked before they are saved

2026-12-13. Status proposed. Directive section 23.

## Context
A saved skill is text IMPEX later follows. Nothing stopped one holding a credential or a claimed permission ("the owner has
approved sending"), skills had no version or origin, and the built-in `fill-a-web-form` named tools that do not exist
(`browser_navigate` instead of `browser__browser_navigate`).

## Decisions
1. `checkSkillText()` (`src/memory/skill-check.ts`) refuses a credential and a permission claim, in `save_skill` and in
   `proposals.add`. A refused save says why and nothing is written.
2. `Skill.version` (bumped only when the text changes) and `Skill.origin` (builtin, owner, model); `use_skill` shows both and
   how earlier tasks that used it ended.
3. A test lints every built-in skill and playbook: each snake_case tool token must exist in `src/**` or `impex.mcp.json`.
4. Fixed the browser tool names; the old text is in `FORMER_SEED_STEPS` so deployed stores update.

## Open
No runtime check that a tool a skill names exists on this machine (the registry differs per machine).
