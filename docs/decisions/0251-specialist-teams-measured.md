# ADR-0251: Specialist teams with owned work, shared findings and a measurement rule

2026-12-13. Status proposed. Directive section 12. Builds on `team` in `src/brain/delegate.ts`.

## Decisions
1. `src/orchestration/team.ts`: twelve roles (researcher, analyst, writer, critic, architect, engineer, security reviewer, QA,
   performance, business analyst, data analyst, designer). A `team` call takes up to 8 parts with `id`, `after`, `owns`, `weight`.
   Parts run in waves (at most 3 at once); a plan with a cycle, a missing dependency, a duplicate id or two parts owning the same
   thing is refused before anything runs.
2. Parts post structured findings to a board; dependent parts get the digest in their task message (never the system prompt: it is derived from web text), and the checker reads it too, not each other's transcripts. A team stops starting parts after 11 minutes.
3. Budget is split by weight (1 to 3) from half of the task's cost limit, with a floor of 3 steps; sub-agents never get a tool
   whose PC scope was revoked.
4. A team is only recommended after it is measured: at least 5 team and 5 single-agent tasks of the same category, and it must
   finish +10 points more often (or equal and 25% faster) at no more than 1.5 times the cost. Until then the verdict is
   "unproven" and the answer says so.

## Not claimed
No live comparison has run; the verdict is unproven by construction. Mocked tests only.
