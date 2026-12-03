# OpenCode automatic pull request review

A second reviewer next to Codex. It reads the diff of a pull request, posts **one advisory comment** with
findings, and rewrites that comment when the pull request changes. It runs on GitHub Actions with the official
OpenCode GitHub action and **free models only**. It never merges, never pushes, never edits code.

Status: shipped **inert**. Until you add a free-provider key (below) every run ends in its first step with the log
line `OpenCode review skipped: no free-provider key is configured`. Merging the pull request that adds it cannot
break CI.

Files: `.github/workflows/opencode-review.yml`, `scripts/opencode-review/` (`providers.ts`, `lib.ts`, `github.ts`,
`cli.ts`), `test/unit/opencode-review.test.ts`.

## How a run goes

1. **Precheck** (shell, nothing checked out yet): stops with a clear log line when the repository variable
   `OPENCODE_REVIEW_DISABLED` is `true`, when the pull request comes from a fork, or when no provider secret exists.
2. **Plan** (`cli.ts plan`): skips docs-only changes, bot-authored pull requests, drafts (unless allowed), a commit that
   was already reviewed, and a pull request already reviewed 10 times today. Otherwise it picks the providers, cuts
   the diff to what each provider's free tier can take (source first, tests next, lockfiles never) and builds the
   prompt. The prompt includes the findings **other reviewers (Codex, people) already posted** with an order not to
   repeat them, and the "Code Review Rules" section of `AGENTS.md`.
3. **Attempts**, one official `anomalyco/opencode/github` step per provider, in this order: Groq, Cerebras, then the
   opt-in ones (Gemini, Mistral). A step runs only if the earlier ones failed or posted nothing. After each attempt
   `cli.ts attempt` checks that a usable comment really appeared; a failed attempt's comment is deleted at once.
4. **Settle** (`cli.ts settle`, always runs): scrubs for credentials, keeps **one** comment (rewrites the earlier review
   comment in place, deletes the action's duplicate), and writes the job summary. If every provider failed it posts
   nothing, keeps the old review and ends with a warning annotation (not a red X: free quotas run out, that is not a
   broken pull request).

The reviewer looks for: bugs and regressions, security problems, performance problems, **missing regression tests**,
incomplete implementations, edge cases. It skips style and docs. It answers `NO_FINDINGS` when it has nothing new,
which becomes the one-line comment "no new findings" (that line is also how a commit is remembered as reviewed).

## Security model

| Risk | What stops it |
| --- | --- |
| A fork's pull request runs with secrets | Trigger is `pull_request`, never `pull_request_target`: GitHub gives forks no secrets. The precheck also skips forks and says so. Dependabot runs get no repository secrets either, so they skip as "no key". |
| Untrusted PR code runs with a key | Nothing from the pull request is executed. The model can only read, grep, glob and list files; `bash`, `edit`, `webfetch`, `websearch`, `task` and every other tool are denied by an inline config (`OPENCODE_CONFIG_CONTENT`, which outranks project config; project config is switched off too). A test asserts the deny list. |
| Prompt injection in the diff or comments | The prompt tells the model the pull request is data. Its tools are read-only, so the worst case is a wrong review, not an action. A review that contains a credential-looking string is deleted before posting and fails the run. |
| The key leaks | Each key is in the environment of **its own provider step only** (a test checks no step holds another provider's key). Keys come only from GitHub Secrets; the config and prompt hold no key. Known upstream bug [anomalyco/opencode#11166](https://github.com/anomalyco/opencode/issues/11166): the action once echoed environment variables into a PR comment. That is why the settle step scrubs every comment for known key shapes, the exact secret values and the git credential header, and why `bash` is denied. `.git`, `.env`, `data/` and key files are read-denied. |
| Overreach by the token | `contents: read`, `pull-requests: read`, `issues: write` (comments), exactly the official example. It cannot push or merge. Branch protection is not touched. |
| Supply chain | The OpenCode action is pinned to a commit (`77fc88c8...`, identical to the `latest` ref when checked), and the CLI it installs is pinned to `1.19.6` through `VERSION` (its installer refuses OpenCode 2.x). GitHub's own actions are at `@v5` like `check.yml`. |
| Anyone with write access edits the workflow | A same-repository pull request runs **its own** copy of the workflow with the secrets. That is how every `pull_request` workflow works; the repository is private and single-owner. Do not give write access to people you would not trust with the keys. |

## $0

- Only free tiers that work with a key and **no card**. A key you did not add is a provider that does not run.
- Data privacy matters because the repository is private: Groq and Cerebras are the default. **Gemini (unpaid quota)
  and Mistral (Experiment plan) may use prompts to train**, so they run only if you list them in
  `OPENCODE_REVIEW_PROVIDERS`. OpenRouter and NVIDIA are not wired (free hosts that log prompts; evaluation-only trial).
- OpenCode's own hosted free models ("Zen") are not used (`enabled_providers` limits each run to one provider).
- Limits per pull request run: 7 minutes per attempt, 3 attempts, 8 model steps per attempt, 30 minutes for the job,
  10 reviews a day per pull request, one run at a time per pull request (a newer push cancels the older run).
- GitHub Actions minutes: a run takes about 2 to 8 minutes. A private repository on the free plan has 2,000 minutes
  a month; keep the account's Actions spending limit at $0 (**Settings > Billing and licensing > Budgets and alerts**) so
  GitHub stops runs instead of billing. `check.yml` also uses minutes.
- Model ids were checked against the models.dev catalogue OpenCode reads (2026-12-03). Whether your key's free tier
  serves them today is checked on the first real run; if one is retired, set a repository variable (below), no code change.

## Turn it on (click by click)

You need one free key. **Never paste a key into a chat, an issue or a pull request.** Paste it only into GitHub's secret box.

1. **Get a Groq key** (free, no card). Open <https://console.groq.com/keys>, sign in (Google, GitHub or email),
   click **Create API Key**, name it `impex-github-review`, click **Submit**, and copy the key now (it is shown once).
2. **Add it to GitHub.** Open <https://github.com/michaelhaber0/impex/settings/secrets/actions> (or: repository
   **Settings** > left menu **Secrets and variables** > **Actions** > tab **Secrets**). Click **New repository secret**.
   - Name: `GROQ_API_KEY` (exactly)
   - Secret: paste the key
   - Click **Add secret**.
3. **Recommended second provider** (so a Groq rate limit does not mean no review): get a free Cerebras key at
   <https://cloud.cerebras.ai/platform> (**API Keys** > **Generate**), and add it the same way as secret
   `CEREBRAS_API_KEY`.
4. **Create the trigger label once** (so you can force a review of any pull request, even a draft): repository
   **Issues** or **Pull requests** tab > **Labels** > **New label** > name `opencode-review`.
5. **First activation test.** Open a pull request that changes code, or add the `opencode-review` label to an
   existing one. Open the **Actions** tab > workflow **opencode-review** > the run > **Summary**. You should see the
   plan lines (provider, model, coverage), an attempt line, and within a few minutes the single comment on the
   pull request. Look at the first review critically before trusting it.

### Optional settings (repository **Variables**, same page, tab **Variables** > **New repository variable**)

| Variable | Meaning |
| --- | --- |
| `OPENCODE_REVIEW_DISABLED` = `true` | Kill switch. Every run skips with a log line. (Deleting the secrets does the same.) |
| `OPENCODE_REVIEW_DRAFTS` = `true` | Also review draft pull requests (default: only ready ones, like Codex). The label forces a review of any pull request that changes more than docs (docs-only changes never start the workflow). |
| `OPENCODE_REVIEW_PROVIDERS` | Comma list, e.g. `groq,cerebras,gemini`. Turns opt-in providers on (they may train on your private code) and may narrow the defaults. Order is fixed: groq, cerebras, gemini, mistral. |
| `OPENCODE_REVIEW_MAX_ATTEMPTS` | 1 to 4, default 3. |
| `OPENCODE_REVIEW_MAX_PER_DAY` | Reviews per pull request per UTC day, default 10. |
| `OPENCODE_REVIEW_MODEL_GROQ`, `..._CEREBRAS`, `..._GEMINI`, `..._MISTRAL` | Replace a model, as `provider/model` (`groq/...`, `cerebras/...`, `google/...`, `mistral/...`). A value for another provider is ignored. |

Opt-in keys: Gemini <https://aistudio.google.com/apikey> as secret `GEMINI_API_KEY`; Mistral
<https://console.mistral.ai/api-keys> as secret `MISTRAL_API_KEY` (free Experiment plan; switch off training in the
Mistral console). Then set `OPENCODE_REVIEW_PROVIDERS`.

## Working with Codex

Codex stays the tester and QA reviewer (`AGENTS.md` "Roles"). OpenCode is told to add only what is new: regression
tests, performance, edge cases, incomplete implementations. It receives every inline comment, review body and plain
comment other people and bots posted on the pull request (never its own) and must not repeat them. Claude answers
both reviewers' findings on the pull request, as before. A skipped docs-only pull request costs neither reviewer anything.

## Limits you should know

- One summary comment, not inline suggestions: findings carry `path:line` in the text.
- The model cannot run tests or the code; it reads the diff in the prompt and may read files. It can be wrong or miss
  things. Treat it as a cheap extra pair of eyes, never as a gate (the workflow is not a required check).
- Groq's free token allowance is small: large pull requests are cut to the most important files, and the comment says
  how many files were covered. Cerebras takes more.
- Free model availability changes. If every provider fails, nothing is posted and the run ends with a warning.

## Changing the OpenCode version

`OPENCODE_VERSION` at the top of the workflow pins the CLI. To bump it: pick a `1.x` release from
<https://github.com/anomalyco/opencode/releases>, change the value, open a pull request, check the first run, merge.
To move the action itself, replace the commit in each `uses:` line (the test `workflow: every action is ...` enforces a
40-character commit for it).

## Verified and not verified (2026-12-03)

Verified here:
- The action's `action.yml` was read at the pinned commit (same bytes as `latest`): inputs `model, agent, share,
  prompt, use_github_token, mentions, variant, oidc_base_url`; it installs the CLI and runs `opencode github run`.
  The official docs' own review example uses the same permissions and `use_github_token: true`.
- The OpenCode 1 installer honours `VERSION` and refuses 2.x; release `v1.19.6` has a linux-x64 asset.
- The inline config validates against `https://opencode.ai/config.json` (0 errors); `OPENCODE_CONFIG_CONTENT`
  outranks project config in the v1 docs.
- 30 unit tests (`test/unit/opencode-review.test.ts`): skip rules, provider choice, diff cutting, prompt, deny list,
  leak scrubbing, one-comment settlement, fallback, the workflow's security shape. The three CLI steps also ran as real
  processes against a local fake GitHub; the precheck's shell ran for six scenarios (no key, key, fork, disabled, ...).
  `npm run check` passes.

Not verified (needs the first run on GitHub with a real key):
- The action's handler source at that version could not be read (only `action.yml`), so these are assumptions from the
  docs and issues: it posts the model's reply as an issue comment, exits non-zero when the model call fails, does not push
  with a read-only token and a read-only agent, and passes the step's `VERSION` to its installer.
- That the free tiers serve the default models for your account today, and the review quality of free models.
- `actionlint` was not run (this environment refused to download and run the binary). The YAML parses, expressions were
  checked by hand and by tests; CI or a local `actionlint .github/workflows/opencode-review.yml` is a cheap extra check.

## Hand-off entry (for `docs/agents/HANDOFF.md`)

> 2026-12-03: OpenCode automatic PR review (Claude Code, `claude/project-thread-s6pn2g`). New:
> `.github/workflows/opencode-review.yml`, `scripts/opencode-review/`, `test/unit/opencode-review.test.ts`,
> `docs/engineering/opencode-review.md`. Inert until the owner adds `GROQ_API_KEY` (and optionally `CEREBRAS_API_KEY`) as
> repository secrets. Verified: 30 unit tests, `npm run check`, real-process runs against a fake GitHub. Not verified:
> a real GitHub run, the action handler's own behaviour, actionlint. Open: owner adds the key and the `opencode-review`
> label, then judges the first review.
