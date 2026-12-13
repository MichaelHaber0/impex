# ADR-0253: The computer worker is scoped, time-limited and revocable by plain words

2026-12-13. Status proposed. Directive section 17 and the security rules for the local worker. Builds on ADR-0181.

## Decisions
1. Six scopes: files, apps, input, screen, shell, browser (`src/pc-scopes.ts`). Every tool in a machine group (pc, code, self, toolmaker, adapters, workspace) has a scope or is on a short reviewed `SCOPE_FREE` list; a test over the real registry fails on a new tool with neither. A connected program's tool (`server__tool`) counts as `apps`.
2. The owner changes them from the phone by whole-message words: "turn off pc shell", "allow pc files for 30 minutes",
   "pc permissions". A grant can expire; the audit entry records the scopes in force.
3. The bridge sends the narrowed list with each request; the PC side enforces it before the tool runs. An older PC that does
   not know `scopes` answers 400, and IMPEX then refuses the call (never drops the limit).
4. Nothing here adds remote shell access, reads unrelated files, or touches credentials.

## Not claimed
Enforcement on the PC needs the updated PC build; not deployed, not tried on a real PC.

Also not covered: the agent may ask Michael to approve a call before the scope refusal is reached; a goal or schedule created in a narrowed job runs later with no scopes; revoking does not stop a job already running (the reply says so).
