# IMPEX Core

IMPEX is an autonomous AI agent: it takes an objective, plans the steps, carries them out, checks the results and learns from them.

- Vision and roadmap: [READ.md](READ.md); what is built, area by area: [docs/capabilities.md](docs/capabilities.md)
- Working notes for contributors: [CLAUDE.md](CLAUDE.md); rules for every coding agent (Codex, Claude Code): [AGENTS.md](AGENTS.md)
- Decisions: [docs/decisions/](docs/decisions/); setup guides: [docs/IMPEX-GUIDE.txt](docs/IMPEX-GUIDE.txt) (PC),
  [docs/ORACLE-CLOUD-SETUP.txt](docs/ORACLE-CLOUD-SETUP.txt) (server), [docs/dive.md](docs/dive.md) (talk to your PC); old reports: [docs/archive/](docs/archive/)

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

## Download, licence, code signing policy

- Download for Windows and Mac: [the newest release](https://github.com/MichaelHaber0/impex/releases/latest). It keeps itself up to date.
- IMPEX is open source under the [GNU AGPL, version 3 or later](LICENSE): anyone may use, change and share it, and has to share changes under the same licence, also
  when they run it as a service for others. [Parts made by others](THIRD-PARTY-NOTICES.md) keep their own licence.
- [Code signing policy](docs/code-signing.md) and [privacy](docs/store/privacy.md).
