# ADR-0210: A tool's result is checked, its contract is listed, and a failure names the alternatives

2026-12-13. Status proposed (draft PR, mocked tests only). Directive section 13. Builds on ADR-0094 (what a task did comes
from step records), `src/tools/outcome.ts` (error classes, breaker) and the registry's paid and idempotency flags.

## Context
Measured on `main`: a tool that returned something other than text (an object, an array, no value) reached the model as a
confusing `TypeError`, classed `permanent` even when the action had run, so a send that returned garbage looked "not done".
Five `consequential` tools declared neither `noReplay` nor `repeatSafe`. There was no single place that listed every tool's
permission, cost, timeout, retry and idempotency, and a failed tool gave the model no hint that another authorized tool
could do the same job.

## Decisions
1. **Output is checked** (`src/tools/manifest.ts`): text, or an object with `text`, `urls`, `source`, `artifact`, `images`,
   `failed`. Empty becomes the visible text `(the tool returned no output)`. Anything else is a `MalformedOutput`: for a
   read-only tool `permanent`, for an action `ambiguous` and "outcome unknown" (unless `repeatSafe`), and the message says
   what it did was not confirmed. Never turned into a success. Not added: a generic size cap (some schemas allow 100 MB).
2. **`ToolRegistry.manifest()`** lists name, group, risk, permission, side effects, idempotency, retry, timeout, cost, whether
   it is available now (breaker, paid refusal), input and output schema. `auditManifest()` is a test over the real app: every
   consequential tool must declare `noReplay` or `repeatSafe`; every description must be at least 25 characters.
3. **Alternatives, never automatic.** `Tool.alternatives` names registered tools; on service trouble or auth failure of a
   read-only or `repeatSafe` tool (or one that certainly did nothing) the error text adds "Other tools that can do this job".
   IMPEX never runs them for the model: an alternative may read other data or have other limits, and nothing is simulated.
4. Fixed the five idempotency declarations and two short descriptions the audit found.

## Not decided here
No schema is generated for every tool's output (most return text). Multi-agent: not added; no measurement shows it beating
the single loop plus tool groups on tasks this project runs.
