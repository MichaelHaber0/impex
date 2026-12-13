# ADR-0259: Notes connected across the owner's projects, off unless he switches it on; personalization stays as it is

2026-12-13. Status accepted (mocked tests only; not deployed). Directive sections 14, 20H and 20M.

## Decision
1. `src/memory/links.ts`: two notes are connected when they share a proper name or a web domain (`entitiesOf`), and are about a
   different topic (a same-topic note is a near-duplicate, not a connection). When `IMPEX_CROSS_PROJECT_LINKS=on` (default **off**),
   `recall` appends up to three "Connected notes" lines with their own doubt text and the shared name. No new tool: the
   always-sent tool list has no room (E-419).
2. Permission-aware: owner's own memory only (the public platform never calls it, and a test fails if `src/public` imports it);
   a note that is an assumption, private (E-93), replaced or expired is never offered.
3. **Personalization (14)** is the seven preference dimensions of ADR-0135 (length, technical, format, emoji, tone, questions,
   progress) and was not changed. "Risk tolerance" and "decision style" are deliberately **not** learned: learning how much risk
   to take from conversation is learning authority, which the owner sets (`IMPEX_AUTONOMY`, the Business OS constitution).

## Not done
Links are by shared name, so two unrelated "Apollo"s will connect: the line says it is not proof. No embeddings. No project
entity exists in memory, so "project" is approximated by topic.
