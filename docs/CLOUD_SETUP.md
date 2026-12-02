# IMPEX cloud development

Use the existing private [MichaelHaber0/impex](https://github.com/MichaelHaber0/impex) repository. Use `codex/cloud-migration` to verify the handoff before the PR is merged. Use `main` for new work after it is merged.

## Runtime and commands

Use Linux, Git, Bash, Node.js 24 (reference version **24.12.0**, see [the runtime pin](../.nvmrc)), and npm (verified reference version **11.12.0**). The lockfile pins dependency versions. The Linux install skips Electron's desktop binary. Chrome or Chromium is optional for browser-backed tests, and Python 3 plus a writable fixture directory outside shared scratch paths are needed for the Linux Landlock test. Docker is optional for executing real engineering sandbox workloads.

From the repository root:

```sh
bash scripts/cloud-setup.sh
npm run typecheck
npm test
```

To install and run all credential-free migration checks in one command, use:

```sh
bash scripts/cloud-setup.sh verify
```

If the image has a different version and provides nvm, run `nvm install && nvm use` from the repo root. On a runner with npm and no nvm, npm can supply the pinned tools for a single command:

```sh
npm exec --yes --package=node@24.12.0 --package=npm@11.12.0 -- bash scripts/cloud-setup.sh verify
```

For a full Linux run, use a runner where headless Chromium can launch normally and an init process reaps orphaned children. A restricted container can fail the browser startup and process-cleanup checks even after the HTTP and TypeScript checks pass. Use the actual failures to distinguish an environment prerequisite from an application regression.

The app executes TypeScript directly in Node. The build check is `npm run typecheck`. The repository has no standalone lint command. `git diff --check` catches whitespace errors. Desktop packaging uses a Windows runner and the platform-specific commands in [scripts](../scripts/).

`test/unit/helpers.ts` uses the [fake model provider](../src/models/providers/fake.ts), injected fetch and temporary data. For a fast HTTP smoke check, run `node --import ./test/temp-sandbox.ts --test test/unit/http.test.ts`. Use the checked-in fake MCP server for MCP tests. Standard verification requires zero credentials. Tests involving real APIs, `npm run test:live`, and the provider-backed evaluation are opt-in.

## Open IMPEX in Codex Cloud

In a new chat choose **Work in → Cloud → IMPEX**. The private environment defaults to `main`. Until PR #9 is merged, ask Codex to fetch and check out `origin/codex/cloud-migration` in its isolated checkout. After the merge a fresh chat can use `main` directly.

### Recreate the environment if needed

1. Sign in to ChatGPT. In the web or desktop app go to **Settings → Codex Cloud → Environments → Create environment**. Select only `MichaelHaber0/impex` from your GitHub connection and choose **Get started**. If the repository is missing, grant the OpenAI GitHub integration access to this repository from your GitHub settings.
2. Name the environment **IMPEX**, with **Private** access. Set Node to the version in `.nvmrc` and enable package-manager domains so installs can reach the npm registry. Leave environment variables and HTTP secrets empty for offline development. Use `bash scripts/cloud-setup.sh` as the install command from the repo root. Use the pinned npm wrapper above if the runner has no Node 24 selector.
3. Run `bash scripts/cloud-setup.sh verify` against the branch under review, check the setup report, save and **Publish**. Set the reusable checkout to the shared `main` when it contains the handoff.
4. From a new chat choose **Work in → Cloud → IMPEX**. On mobile open Codex and select the published environment. Ask the agent to fetch the intended branch, read `AGENTS.md`, and run the HTTP smoke check on the first task.

[OpenAI Cloud environment configuration](https://learn.chatgpt.com/docs/environments/cloud-environments)

## Synchronize Claude Code Cloud

1. In [Claude Code on the web](https://claude.ai/code), select the existing `MichaelHaber0/impex` repository. If needed, authorize the Claude GitHub App for this specific repo. Select `codex/cloud-migration` as the starting branch for review, then use `main` once the PR is merged.
2. Use the existing environment or create a private **IMPEX** environment. Enable **Limited** networking with **Allow package managers**. Leave secrets and environment variables empty for offline development. Run the shared setup command in the checked-out repository at the start of a session. The environment-level setup script is for VM toolchains, so project setup runs after the repository is available.
3. Ask Claude to read `CLAUDE.md` and `AGENTS.md`, then run the verification command. In any older session with unpushed work, commit and push its branch, then open or update that PR. Compare the published changes with `main` before starting a successor task.

[Claude cloud setup](https://code.claude.com/docs/en/claude-code-on-the-web) · [Environment configuration](https://code.claude.com/docs/en/cloud-environments)

## Git workflow

```sh
git fetch origin --prune
git switch -c <agent>/<topic> origin/main
```

Use one branch and PR per topic. Codex uses `codex/`, and Claude can retain its generated `claude/` branch. Tell the other agent the PR and touched areas when work overlaps. Before publishing, fetch again, merge `origin/main` into the feature branch if needed, resolve overlap with both authors' intent, run checks, and push normally. Submit the PR to `main`. For a cross-agent handoff point the other session at the pushed branch or PR and the relevant ADR or status entry.

## Credentials and production separation

- **Offline setup, build and tests** require no application secrets. GitHub access comes from the respective cloud coding integration. Use empty temporary runtime directories and a development-only setup.
- **Optional owner chat smoke with actual model calls** needs an approved free provider, for example a separate `GROQ_API_KEY`, and `IMPEX_API_TOKEN` for the HTTP interface. Keep `IMPEX_DAILY_BUDGET_USD=0`, `IMPEX_PAID_SERVICES` empty, and `IMPEX_AUTONOMY=ask`. Set `IMPEX_KEYLESS=off` for a deliberately chosen provider. `IMPEX_DATA_DIR` and `IMPEX_MCP_CONFIG` can point at isolated development state and test MCP configuration. `npm run serve` binds to loopback.
- **Other provider and integration tests** use dedicated test identities where authorized. [Owner env example](../.env.example) lists model, Gmail, web OAuth, Telegram, WhatsApp, voice, vault, connector, and sales settings. [Public env example](../.env.public.example) lists the separate account-key, database, listener, admin, and broker settings. The isolated public service needs a distinct `IMPEX_PUBLIC_ACCOUNT_KEY` for a local manual run.
- Keep production SSH access, provider secrets, OAuth materials, live customer data, and service env files in their existing private systems. Use host secrets for any authorized test integration. The cloud coding environments do not run Oracle deployment commands or real outreach during setup.
