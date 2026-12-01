# ADR-0082 — Durable engineering queue

Date 2026-11-26. Status accepted.

## Audit and implementation plan

- The chat agent has a mutable plan, bounded verification nudges, provider fallback and inter-turn compaction. The background worker resumes by appending notes to a session and trusts a `GOAL: done` marker. Both paths can exhaust their work allowance before reaching a verified result. Engineering jobs need their own persisted status and completion rule.
- The existing goal store is a process-local JSON cache. The existing code tools can execute repository scripts on the host, and high-autonomy chat can authorize consequential tools. Engineering jobs need atomic work claims and a narrower execution surface.
- The model router, provider credentials, tool registry and logging redaction are reusable. Adding a coding-agent SDK would duplicate routing and tool execution for this workload.

1. **Durability.** Persist objectives, owner checks, staged edits, evidence, budgets and dependencies in SQLite. Acceptance requires simultaneous workers to obtain a single claim and a restarted worker to reject a stale checkpoint.
2. **Lifecycle.** Gate writes on a valid milestone plan. For complex work, critique the plan and use a fresh reviewer with access to the actual change. Require every owner check to execute successfully against the final snapshot before delivery.
3. **Execution boundary.** Scope work to a bounded text snapshot. Acceptance requires path-escape and credential tests, immutable owner validation scripts, and explicit export to a new directory.
4. **Integration.** Run through the existing provider router and the public engineering CLI. Exercise the normal command path and benchmark replay, repair, context recovery and conflicting work offline.

## Decisions

- The queue checkpoints one stage at a time. A worker reserves model attempts durably, renews a short SQLite lease and commits with a lease token. Cancellation, pause and an expired claim invalidate stale writes. A failed or interrupted invocation discards its private draft. Delivery is tied to the hash of the checked snapshot.
- The dispatcher owns progression through understand, research, plan, critique, execute, test, review, repair, verify, learn and deliver. Jobs with supplied references inspect them in a research stage. Simple jobs skip critique and review, while complex jobs require both. A milestone can request a replan when its assumptions change. Dependencies, repair limits and the final check run stay under application control.
- Model calls use roles and task/effort routing, fresh bounded context per stage, and a restricted tool registry. Provider retries consume the attempt budget. Zero-cost jobs select free-priced models and engineering jobs exclude public keyless endpoints. Reported token and dollar budgets stop subsequent calls after usage is recorded. A response already in flight may exceed those budgets.
- Workspace imports are snapshots of a selected text directory. Symlinks, hardlinks, dependency directories, common secret locations and detected credentials are excluded. The engine can edit only its draft. Owner-provided reference files and Node check scripts are protected. Export is the only project write to the host filesystem and requires a new directory.
- Static checks cover path existence and literal content. Node checks use a local, pinned, operator-configured Linux Docker image, a read-only snapshot, no network, no passed credentials and resource limits. Git, dependency installations, deployment and external writes are owner operations.
- Retrieval is limited to recent verified jobs from the same canonical source path and data directory. Prior decisions are model-authored context. Verified checks are observed results for the snapshot they ran against. The operator owns access to the SQLite data directory, which stores the objective and source text.

## Run

Keep the manifest outside the imported directory. Paths under `checks` and `references` are relative to the workspace. The optional `workspace` is relative to the manifest location. Omit it to start with an empty workspace.

```json
{
  "objective": "Add a small command-line program that normalizes whitespace",
  "workspace": "./scoped-project",
  "checks": [
    { "id": "cli-file", "kind": "exists", "path": "cli.mjs" },
    { "id": "behavior", "kind": "node", "path": "acceptance.mjs" }
  ]
}
```

Add an owner-written `acceptance.mjs` to the source directory for the sample. Set `IMPEX_ENGINEERING_NODE_IMAGE` to the ID or digest of a trusted local Linux image with `/usr/local/bin/node` and GNU `/usr/bin/timeout`. The job blocks if the sandbox is unavailable. Use `resume` after restoring it. References are owner-supplied local files, and `contains` checks accept a literal `text` field.

```powershell
npm run engineering -- submit manifest.json
npm run engineering -- work <job-id>
npm run engineering -- status <job-id>
npm run engineering -- export <job-id> ./verified-output
npm run eval:engineering
```

`work` without an ID drains available jobs and waits for new ones. Run another worker for independent jobs. `pause`, `resume` and `cancel` take a job ID. `maxMinutes` defaults to 240 minutes from submission, including paused time. The other overrides are `maxAttempts`, `maxCalls`, `maxTokens` and `maxCostUsd`. Configured providers receive the objective and any workspace content the job reads. Use a dedicated data directory and credentials for each operator.

The offline benchmark reports lifecycle and recovery results with scripted provider responses. The prior live word-count build in [Engineering](../ENGINEERING.md) used a different workload and stopping condition. Quantitative comparison requires a matching live evaluation.

## Verification on 2026-11-26

- The scripted benchmark passed 5 of 5 scenarios and 4 of 4 recovery cases. The scenarios use static acceptance checks.
- A zero-budget live smoke test created, verified and exported a synthetic Markdown checklist in 16 provider attempts, with 13,452 input tokens and 2,206 output tokens reported. An earlier run stopped at schema-invalid planning replies. The successful rerun used explicit plan field requirements and field-specific retry feedback.
- CLI integration tests exercise repair, review, final verification and export through a loopback provider. This host lacked Docker. Node checks were exercised for unavailable-sandbox behavior.
