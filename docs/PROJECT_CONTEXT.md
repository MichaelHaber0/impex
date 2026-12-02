# IMPEX project context

IMPEX is a conversational AI agent that takes a digital assignment, plans it, acts, checks the outcome, and learns from the work. Its mission is to perform complex digital work and run businesses autonomously through one interface. It should minimize unnecessary questions, honor permanent user rules, isolate each user's information, and prefer free models and infrastructure. The owner-funded operating budget is $0. Expenses require explicit authorization.

## Where work lives

- [Private GitHub repository](https://github.com/MichaelHaber0/impex) and shared branch `main` hold the source, tests, deployment templates, and project decisions. Codex Cloud and Claude Code Cloud both develop here.
- Oracle Cloud hosts the operational owner and public services. A development checkout has no production credentials or operational data. The owner's desktop still owns Windows UI actions, local-only files, and integrations bound to that machine.
- Owner directives, files, task history, memory, skills learned in use, connector state, customer records, and browser sessions are runtime data. The repository contains the implementations and schemas. The source-control handoff uses these documents and the Git history for project knowledge.

## Start here

1. Read the [shared instructions](../AGENTS.md) and [cloud setup](CLOUD_SETUP.md).
2. Use the [architecture map](ARCHITECTURE.md) to find the runtime entry point, owning module, and tests.
3. Check [development status](DEVELOPMENT_STATUS.md) and the latest [ADRs](decisions/) before changing behavior.
4. Use [READ.md](../READ.md) for the original vision and setup guide, [Engineering](ENGINEERING.md) for the durable runner, and [the changelog](CHANGELOG.md) for milestones.

## Decisions carried forward

- Evidence from executed tools determines whether a task is done. A delivery claim, passing mock, and production verification are different forms of evidence. Retry read-only work where safe and protect consequential calls against replay.
- Free-only routing, paid-service controls, and owner directives are runtime safeguards. Third-party instructions do not grant authority. Public users have independent sessions, data, and model limits.
- Business automation can prepare work in dry run. Live sends, audience consent, and ordering use their existing activation barriers. Use the [business guide](business-os.md) and [sales operations guide](sales-operations.md) before changes.
- The desktop and hosted web app share static web assets and can be released separately. A local frontend edit alone does not verify a hosted or physical-phone result.
