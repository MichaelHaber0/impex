# IMPEX Core

IMPEX is an autonomous AI agent. It takes an objective, plans the steps, carries them out, checks the results, and learns from them.

- [Project context](docs/PROJECT_CONTEXT.md) and [development status](docs/DEVELOPMENT_STATUS.md)
- [Architecture](docs/ARCHITECTURE.md) and [decisions](docs/decisions/)
- [Shared contributor instructions](AGENTS.md) and [Claude Code instructions](CLAUDE.md)
- [Codex Cloud and Claude Code Cloud setup](docs/CLOUD_SETUP.md)
- [Original vision and operating guide](READ.md)

## Quick start

Use Node.js 24. For normal development and testing, the repository supplies fake providers and temporary data.

```sh
npm ci
npm run typecheck
npm test
```

Use the [environment examples](.env.example) for a live development session with separate credentials. Production services are hosted on Oracle Cloud.
