# IMPEX Core

IMPEX is an autonomous AI agent: it takes an objective, plans the steps, carries them out, checks the results and learns from them.

- Vision and roadmap: [READ.md](READ.md)
- Working notes for contributors: [CLAUDE.md](CLAUDE.md); rules for every coding agent (Codex, Claude Code): [AGENTS.md](AGENTS.md)
- Decisions: [docs/decisions/](docs/decisions/)

## Quick start

Requires Node.js 24 or later.

```
npm install
cp .env.example .env   # then fill in your own keys
npm test
npm start
```

Keys, tokens and runtime data live in `.env` and `data/`, which are never committed.
