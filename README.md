# IMPEX Core

IMPEX is an autonomous AI agent: it takes an objective, plans the steps, carries them out, checks the results and learns from them.

- Vision and roadmap: [READ.md](READ.md)
- Working notes for contributors: [CLAUDE.md](CLAUDE.md); rules for every coding agent (Codex, Claude Code): [AGENTS.md](AGENTS.md)
- Decisions: [docs/decisions/](docs/decisions/)

## Quick start

**Windows, no terminal knowledge needed:** double-click `start-impex.cmd`. It installs Node.js if it is missing, installs
IMPEX's parts the first time, makes its own settings (a private sign-in code, no keys) and opens the window. IMPEX works
straight away on open endpoints that need no sign-up; open **Settings → Setup status** (or `/status`) to see what works,
what is only assumed, and to paste a free key (two minutes) when you want it reliable.

**Anywhere with Node.js 24 or later:**

```
npm install
npm run setup     # makes .env with a private sign-in code and the recommended defaults; asks for no key
npm run app       # the chat window (or: npm run agent for every channel, npm start for the terminal)
npm run doctor    # checks the whole setup in plain words
```

Keys, tokens and runtime data live in `.env` and `data/`, which are never committed.
