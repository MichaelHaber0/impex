# ADR-0001: Runtime, language and tooling

**Date:** 2026-11-09 · **Status:** Accepted

## Context
READ.md fixes Node.js + TypeScript as a modular monolith and asks for few dependencies, low cost, and tested components.

## Decision
- **Node.js ≥ 24**, running `.ts` files directly through Node's built-in type stripping. No build step, no tsx/ts-node.
- **TypeScript strict, ESM.** `erasableSyntaxOnly` (no enums, namespaces, parameter properties: Node can't strip them). Imports use explicit `.ts` extensions; type-only imports use `import type`.
- **Type checking:** `tsc --noEmit` (`npm run typecheck`). Node runs code without checking types, so this must stay green.
- **Tests:** built-in `node:test`. `npm test` = offline unit tests ($0, no network). `npm run test:live` = real APIs, opt-in.
- **Config:** `.env` loaded with `process.loadEnvFile` (shell variables win); validated with `zod` into a frozen `Config`.
- **Runtime dependencies (3):** `@anthropic-ai/sdk`, `groq-sdk`, `zod`. **Dev (2):** `typescript`, `@types/node`.
- **Storage:** append-only JSONL under `data/` (gitignored) until Phase 4 chooses a database.

## Consequences
- Fast edit-run loop, nothing to compile.
- Some TS syntax is off-limits (see above); `tsc` flags it.
- Adding a dependency is a deliberate decision; record it here.
