# Working on IMPEX

Start with [project context](docs/PROJECT_CONTEXT.md), [development status](docs/DEVELOPMENT_STATUS.md), and the relevant section of the [architecture map](docs/ARCHITECTURE.md). Use [cloud setup](docs/CLOUD_SETUP.md) for a clean checkout. Consult the accepted [ADRs](docs/decisions/) and current source for behavior.

## Shared workflow

- Both Codex and Claude use the private `MichaelHaber0/impex` repository and share `main`. Fetch before starting and again before pushing. Use a dedicated branch and a PR. Check the active PRs for overlapping work. Preserve unmerged changes and published history. Bring `origin/main` into a published branch with a merge. Keep pushes fast-forward and leave merges to the owner's review.
- Carry the task through implementation and verification. Use tools to complete authorized work, verify actual outcomes, and record remaining blockers. Ask only when a missing decision, unavailable access, or action boundary requires the owner.
- Production lives on Oracle Cloud. Use isolated development state, fake services, and loopback fixtures. Deployments, production file sync, live outreach, and changes to spending or production security require their own authorization.
- Keep the $0 owner-funded operating budget and approval, tenant isolation, and credential safeguards intact. Keep secrets, customer files, sessions, runtime stores, and machine-local configuration out of Git and test logs.

## Code and checks

- Node.js 24, npm lockfile, ESM, strict TypeScript with erasable syntax, explicit `.ts` imports, and `import type` for types. Use `npm ci` to reproduce dependencies. TypeScript runs directly under Node.
- Use `node:test` with `test/unit/helpers.ts`, `FakeProvider`, injected fetch stubs, and temporary stores. Run `npm run typecheck` and the relevant tests. Use `bash scripts/cloud-setup.sh verify` for the full credential-free verification.
- Keep model calls behind the router and tools behind the registry and governor. Classify risk honestly, mark duplicate-sensitive effects `noReplay`, and preserve third-party output provenance. Never add raw tool output or credentials to the system prompt or memory. See the [architecture map](docs/ARCHITECTURE.md) for the existing boundaries.
- Keep the prompt and always-loaded tools small. Put specialized tools in a group and register intent in `src/brain/intent.ts`. Extend the existing seams and document significant architectural decisions in an ADR.
