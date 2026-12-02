# IMPEX development status

Updated December 2, 2026. This is the cloud-development handoff. See the linked release and audit records for evidence and unresolved items.

## Available in the shared repository

- Agent loop, model routing, durable memory, skills, preferences, sessions, web and Electron interfaces, channel adapters, scheduling, approval, and owner directives.
- Durable engineering queue and evaluation fixtures. Its long-running and Docker-backed execution still needs live validation in a suitable development environment.
- Universal workspace and connectors, execution evidence, steering and threads, and PC versus cloud placement. The existing Claude PRs for these release increments were merged into `main` before the migration.
- Business OS and the newer sales operations work, including guarded Brevo setup and offline evaluation. The [sales guide](sales-operations.md) documents the required live switches and consent gates. Use a read-only operational check before relying on an old production status note.
- Public account isolation, memory, queues, backups, and a public $0 model gate. Deployment and public inference depend on separate operator and provider decisions.

## Prior evidence

- The Codex engineering work exercised isolated snapshots, lease recovery, budget gates, and mocked jobs. It reported five scripted engineering cases and four recovery cases. Multi-hour live work and Docker execution were outside that check.
- The Codex connector and memory audit used fake connectors for lifecycle, approvals, compaction, and persistence. The repo's tests and ADRs carry the regression surfaces forward.
- The Saunders eval exercised the newer workflows with synthetic data. Its small classification sample and configured mocks do not establish live sending, provider access or production accuracy.
- [Desktop Hermes bench notes](hermes-agent.md#historical-desktop-notes), [reliability baselines](evals/), and the [execution-engine matrix](audit/2026-12-02-execution-engine-capability-matrix.md) describe the scope of earlier observations.

## Follow-up in order

1. Keep code and tests in sync across agents by using the [shared branch workflow](CLOUD_SETUP.md#git-workflow).
2. Review [current follow-ups](FOLLOW-UPS-2026-12-02.md), [release criteria](STATUS-done-definition.md), and the [December review](REVIEW-2026-12-02.md). The earlier release note's open-merge list is historical. The Full Access changes and vault conflict handling are in the shared baseline.
3. Verify platform-dependent browser and Windows behaviors in their target environments. Review the [bug list](BUGS-2026-12-01.md) and existing tests before changing those paths.
4. Keep public inference, production deployments and live business activation behind their documented owner and provider decisions. See [multi-tenancy](multi-tenancy.md), [zero-cost policy](zero-cost-policy.md), and [sales operations](sales-operations.md).

## Transfer boundary

The migration is based on `origin/main` at `7b84bc9`. Published Claude tips and the local ADR-0097 commit are ancestors of that revision. The earlier dirty Full Access worktree is represented by ADR-0099 and its later safeguards. Its older duplicate edits remain in the local worktree. Older scheduled-panel, server-parity and UI branches have patch-equivalent ancestors. Older branding files are preserved under [logo/archive](../logo/archive/).

The development branch contains the selected source and project knowledge. Local runtime state, customer exports, raw logs, chat history, device and connector settings, third-party checkouts, and generated executables stay out of source control. The standalone [v6.0 prototype](../archive/impex-v6.0/) and [engineering exercises](../archive/engineering-exercises/) are preserved as historical source. Machine-specific previews, unrelated generated projects, and third-party checkouts in the ignored workspace remain local. Unpushed edits inside a Claude cloud session are only recoverable from that session unless its tracked changes already reached another checkout.
