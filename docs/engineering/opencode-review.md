# OpenCode automatic pull request review

A second reviewer next to Codex. It reads the diff of a pull request, posts **one advisory comment** with
findings, and rewrites that comment when the pull request changes. It runs on GitHub Actions with the official
OpenCode GitHub action and **free models only**. It never merges, never pushes, never edits code.

Status: **needs no key or secret.** With nothing configured it uses OpenCode's own free models (OpenCode Zen free),
which the OpenCode CLI serves with a public credential: no account, no card, no GitHub secret. Adding a Groq or Cerebras
key (below) is optional and makes those run first. It is advisory only: a failed review is a warning, never a red
check on your pull request.

Files: `.github/workflows/opencode-review.yml`, `scripts/opencode-review/` (`providers.ts`, `lib.ts`, `github.ts`,
`cli.ts`), `test/unit/opencode-review.test.ts`.

## How a run goes

1. **Precheck** (shell, nothing checked out yet): stops with a clear log line when the repository variable
   `OPENCODE_REVIEW_DISABLED` is `true`, or when the pull request comes from a fork.
2. **Plan** (`cli.ts plan`): skips docs-only changes, bot-authored pull requests, drafts (unless allowed), a commit that
   was already reviewed, and a pull request already reviewed 10 times today. Otherwise it picks the providers, cuts
   the diff to what each provider's free tier can take (source first, tests next, lockfiles never) and builds the
   prompt. The prompt includes the findings **other reviewers (Codex, people) already posted** with an order not to
   repeat them, and the "Code Review Rules" section of `AGENTS.md`.
3. **Attempts**, one official `anomalyco/opencode/github` step per provider, in this order: Groq and Cerebras (only if
   their secret exists), OpenCode Zen free (always, no secret), then the opt-in ones you list (AIHubMix, Gemini, Mistral,
   NVIDIA). A step runs only if the earlier ones failed or posted nothing. After each attempt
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
| The key leaks | Each key is in the environment of **its own provider step only** (a test checks no step holds another provider's key). Keys come only from GitHub Secrets; the config and prompt hold no key. Known upstream bug [anomalyco/opencode#11166](https://github.com/anomalyco/opencode/issues/11166): the action once echoed environment variables into a PR comment. That is why every attempt (right after the provider's step, `cli.ts attempt`) and the settle step scrub the answer for known key shapes, the provider's exact secret value and the git credential header, and why `bash` is denied. The upstream action posts the model's answer before any code of ours runs, so the comment is visible for the seconds between that post and the attempt step; the attempt step deletes a leaking one, and the run ends red (ISSUES E-19). The window cannot be zero without replacing the action. |
| The model reads a secret from the checkout | OpenCode 1.19.6 matches a `grep` or `glob` permission against the *pattern searched for*, never a path (its docs: "grep: Requested regular expression, not the search path"), so `read`'s deny list (`.git/*`, `.env`, `data/*`, key files) does not bind `grep`. What grep can reach is therefore decided by what is in the folder: `actions/checkout@v5` stores this job's token in `.git/config`, so the workflow moves the git directory to `$RUNNER_TEMP` and leaves `.git` as a one-line pointer (step "Move the git directory out of the workspace"; git and the action's own fetch follow the pointer). `plan` refuses to run, with an error annotation, if `.git` is still a directory holding that header. `.env` and `data/` are not tracked, so a checkout has none. `external_directory` is denied, which `grep`, `glob` and `read` honour (checked in the 1.19.6 source). Test: `E-18` in `test/unit/opencode-review.test.ts`. |
| Overreach by the token | `contents: read`, `pull-requests: write`, `issues: write` (comments and the action's reaction). `contents` stays read, so it cannot push or merge; branch protection is not touched. `pull-requests: write` was needed: the first real run (PR #31) was refused with 403 on the action's reaction and comment under `pull-requests: read`. The model itself has no tool that can call GitHub (`bash` and `webfetch` are denied), and the reviewer's own scripts only edit and delete comments. |
| Supply chain | The OpenCode action is pinned to a commit (`77fc88c8...`, identical to the `latest` ref when checked), and the CLI it installs is pinned to `1.19.6` through `VERSION` (its installer refuses OpenCode 2.x). GitHub's own actions are at `@v5` like `check.yml`. |
| Anyone with write access edits the workflow | A same-repository pull request runs **its own** copy of the workflow with the secrets. That is how every `pull_request` workflow works; the repository is private and single-owner. Do not give write access to people you would not trust with the keys. |

## $0

- Only free tiers that work with a key and **no card**, or with no key at all (OpenCode Zen free). A key you did not add is a provider that does not run.
- Data privacy matters because the repository is private: Groq, Cerebras and OpenCode Zen's default free model (its host states zero retention and no training) are the default. Every other provider is
  **opt-in**: a secret alone does nothing, you must also list the provider in `OPENCODE_REVIEW_PROVIDERS`
  (see the table). OpenRouter is not wired (its free hosts log prompts).
- Each run is limited to one provider (`enabled_providers`), so a run can never wander onto another host.
- Limits per pull request run: 7 minutes per attempt, 3 attempts, 8 model steps per attempt, 30 minutes for the job,
  10 reviews a day per pull request, one run at a time per pull request (a newer push cancels the older run).
- GitHub Actions minutes: a run takes about 2 to 8 minutes. A private repository on the free plan has 2,000 minutes
  a month; keep the account's Actions spending limit at $0 (**Settings > Billing and licensing > Budgets and alerts**) so
  GitHub stops runs instead of billing. `check.yml` also uses minutes.
- Model ids were checked against the models.dev catalogue OpenCode reads (2026-12-03). Whether your key's free tier
  serves them today is checked on the first real run; if one is retired, set a repository variable (below), no code change.

## Turn it on (click by click)

**You do not need to do anything for it to work**: it runs with OpenCode's free models and no secret. Do the steps below
only if you want a faster or larger-context first choice (Groq, Cerebras). **Never paste a key into a chat, an issue or a
pull request.** Paste it only into GitHub's secret box.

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
| `OPENCODE_REVIEW_DISABLED` = `true` | Kill switch. Every run skips with a log line. |
| `OPENCODE_REVIEW_DRAFTS` = `true` | Also review draft pull requests (default: only ready ones, like Codex). The label forces a review of any pull request that changes more than docs (docs-only changes never start the workflow). |
| `OPENCODE_REVIEW_PROVIDERS` | Comma list of provider ids from the table, e.g. `groq,cerebras,opencode,nvidia`. Turns opt-in providers on and may narrow the defaults (a list without `opencode` switches the keyless free model off). The order of attempts is fixed (table order), not the order you write. |
| `OPENCODE_REVIEW_MAX_ATTEMPTS` | 1 to 7, default 3. |
| `OPENCODE_REVIEW_MAX_PER_DAY` | Reviews per pull request per UTC day, default 10. |
| `OPENCODE_REVIEW_MODEL_<ID>` (`GROQ`, `CEREBRAS`, `OPENCODE`, `AIHUBMIX`, `GEMINI`, `MISTRAL`, `NVIDIA`) | Replace a model, as `provider/model` (`groq/...`, `cerebras/...`, `opencode/...`, `aihubmix/...`, `google/...`, `mistral/...`, `nvidia/...`). A value for another provider is ignored. |

## Providers

| Id (use in `OPENCODE_REVIEW_PROVIDERS`) | GitHub secret | Default model | Default? | What to know |
| --- | --- | --- | --- | --- |
| `groq` | `GROQ_API_KEY` | `groq/openai/gpt-oss-120b` | yes | Free, no card, small token allowance: large diffs are cut. Does not train on API data. |
| `cerebras` | `CEREBRAS_API_KEY` | `cerebras/gpt-oss-120b` | yes | Free, no card, about 1M tokens a day. |
| `opencode` | none (keyless) | `opencode/deepseek-v4.1-flash-free` | yes | OpenCode Zen free models: with no credential the CLI sends its public key and the server serves only zero-price models, so no account or secret is needed (the workflow deliberately passes no key). Free "for a limited time", the list changes. This default's host states zero retention and no training; some other free Zen models collect prompts as feedback, so check before overriding the model. |
| `aihubmix` | `AIHUBMIX_API_KEY` | `aihubmix/coding-glm-5.3-free` | opt-in | Gateway with a free GLM tier. Its free-tier data terms are unreviewed. |
| `gemini` | `GEMINI_API_KEY` | `google/gemini-2.5-flash` | opt-in | Free quota; Google may use prompts to improve its products. Your private code would be sent there. |
| `mistral` | `MISTRAL_API_KEY` | `mistral/mistral-small-latest` | opt-in | Free Experiment plan; prompts may train unless switched off in the Mistral console. |
| `nvidia` | `NVIDIA_API_KEY` | `nvidia/moonshotai/kimi-k3.1-pro` | opt-in, last | NVIDIA API **trial**: terms allow internal testing and evaluation only, and prompts are logged. IMPEX itself excludes it for that reason. Use only if you accept those terms. |

Owner decision (Mr Haber, 2026-12-03): the keyless OpenCode free model is a default provider, not opt-in, because he wants the reviewer to work with no keys. It sends the trimmed private diff to OpenCode's host; the default model's documented terms are zero retention and no training, but those are the host's statements, not something checked here. To switch it off, set `OPENCODE_REVIEW_PROVIDERS` to a list without `opencode` (for example `groq,cerebras`), or `OPENCODE_REVIEW_DISABLED=true`.

All of these ids exist in the models.dev catalogue OpenCode reads with price 0 (2026-12-03). Whether each account's free
tier serves them is only known on a real run.

## Reusing the keys you already have in OpenCode

GitHub Actions cannot read the keys stored in your OpenCode app: a key must be a GitHub **secret**. Two ways; the first is
better because the key is revocable on its own:

**A. Make a new key just for GitHub (recommended).** At each provider's key page create a key named
`impex-github-review`, copy it, and paste it straight into the GitHub secret box (step 2 above, with the secret name from the
table). NVIDIA: <https://build.nvidia.com> > your profile > **API Keys** > **Generate Key**. AIHubMix:
<https://aihubmix.com> > **Dashboard** > **API Keys** > **Create**. Gemini: <https://aistudio.google.com/apikey> > **Create API key**.
(OpenCode Zen free needs no key at all.) If a key is ever shown in a log or a comment, delete it at the
provider and make another.

**B. Copy the existing key from your own PC, without printing it anywhere.**
1. Open File Explorer and paste `%USERPROFILE%\.local\share\opencode` in the address bar. Open `auth.json` with Notepad.
   (OpenCode stores keys added with `/connect` there. If the file is not there, your app version keeps them elsewhere: use way A.)
2. Find the entry named after the provider (`nvidia`, `aihubmix`, `google`, `opencode`). The long string next to `"key"` is the key.
3. Select just that string, copy it, open GitHub > repository **Settings** > **Secrets and variables** > **Actions** > **New repository secret**,
   type the secret name from the table, paste, **Add secret**. Close Notepad without saving. Do not paste the key anywhere else, and do not
   send the file to anyone (including this chat).

Then turn the providers on: **Variables** tab > **New repository variable** > name `OPENCODE_REVIEW_PROVIDERS`, value for example
`groq,cerebras,opencode,aihubmix` (add `gemini` or `nvidia` only if you accept the data terms in the table). A suggested set for you,
since you have those keys: `groq,cerebras,opencode,aihubmix` first; keep `gemini` and `nvidia` for last, if at all.
With only the keys you listed, the order of attempts is the table order, and the next provider runs only if the one before it failed.

## Working with Codex

Codex stays the independent reviewer and security auditor (`AGENTS.md` "Hierarchy"); both reviewers are advisory, only Claude Code changes application code. OpenCode is told to add only what is new: regression
tests, performance, edge cases, incomplete implementations. It receives every inline comment, review body and plain
comment other people and bots posted on the pull request (never its own) and must not repeat them. Claude Code evaluates both reviewers' findings on the pull request, verifies each one (code, reproducible test, measurement), fixes the legitimate ones and records the rest in `ISSUES.md`. A skipped docs-only pull request costs neither reviewer anything.

## Limits you should know

- One summary comment, not inline suggestions: findings carry `path:line` in the text.
- The model cannot run tests or the code; it reads the diff in the prompt and may read files. It can be wrong or miss
  things. Treat it as a cheap extra pair of eyes, never as a gate (the workflow is not a required check).
- Groq's free token allowance is small: large pull requests are cut to the most important files, and the comment says
  how many files were covered. Cerebras takes more. The action adds the pull request's whole description, every comment and
  every review to our prompt (`buildPromptDataForPR` in 1.19.6; it cannot be shortened), so `plan` subtracts an estimate of
  that from the diff budget, drops a provider whose budget it would eat (under 3,000 characters left), and skips the review
  with a reason when none is left (ISSUES E-21). Keep descriptions and bot comments short.
- Free model availability changes. If every provider fails, nothing is posted and the run ends with a warning.

## Changing the OpenCode version

`OPENCODE_VERSION` at the top of the workflow pins the CLI. The action's own cache key is the *latest release tag*, not the
pin (action.yml at the pinned commit), so a cached older binary can survive a bump. Every attempt therefore runs
`opencode --version` and rejects the review (red annotation "OpenCode version mismatch", comment deleted) when it differs from
the pin; the fix is to delete the Actions caches named `opencode-Linux-*` (repository **Actions > Caches**) and re-run (ISSUES E-20).
To bump it: pick a `1.x` release from
<https://github.com/anomalyco/opencode/releases>, change the value, open a pull request, check the first run, merge.
To move the action itself, replace the commit in each `uses:` line (the test `workflow: every action is ...` enforces a
40-character commit for it).

## Verified and not verified (2026-12-03)

Verified here:
- The action's `action.yml` was read at the pinned commit (same bytes as `latest`): inputs `model, agent, share,
  prompt, use_github_token, mentions, variant, oidc_base_url`; it installs the CLI and runs `opencode github run`.
  `use_github_token: true` makes the action act with the workflow token, so that token needs write on pull requests and issues.
- The OpenCode 1 installer honours `VERSION` and refuses 2.x; release `v1.19.6` has a linux-x64 asset.
- The inline config validates against `https://opencode.ai/config.json` (0 errors); `OPENCODE_CONFIG_CONTENT`
  outranks project config in the v1 docs.
- 30 unit tests (`test/unit/opencode-review.test.ts`): skip rules, provider choice, diff cutting, prompt, deny list,
  leak scrubbing, one-comment settlement, fallback, the workflow's security shape. The three CLI steps also ran as real
  processes against a local fake GitHub; the precheck's shell ran for its scenarios (fork, disabled, ...).
  `npm run check` passes.

Not verified (needs the first run on GitHub with a real key):
- The action's handler (`packages/opencode/src/cli/cmd/github.handler.ts` at `v1.19.6`) was read on 2026-12-03 by the
  findings thread: with `use_github_token: true` it does not rewrite git credentials, so the checkout's own token in
  `.git/config` is the one in the folder; it posts the model's reply as a new issue comment after the model finishes; it
  appends the PR description, comments and reviews to the prompt. Still assumed: it exits non-zero when the model call fails,
  and passes the step's `VERSION` to its installer.
- That the free tiers serve the default models for your account today, and the review quality of free models.
- That the OpenCode 1.19.6 binary bundles the AIHubMix provider package (models.dev lists it, the v1 docs do not mention it). If
  it does not, that attempt fails and the next provider runs.
- That the keyless OpenCode Zen free path works from a GitHub runner. OpenCode's source (public key `public`, zero-price models only) and third-party runs confirm the mechanism, but free tiers can rate-limit shared IPs; if it fails, the next provider runs, and with none the review is skipped with a warning.
- Where the OpenCode desktop app stores keys: `~/.local/share/opencode/auth.json` is what the v1 docs say.
- `actionlint` was not run (this environment refused to download and run the binary). The YAML parses, expressions were
  checked by hand and by tests; CI or a local `actionlint .github/workflows/opencode-review.yml` is a cheap extra check.

## Hand-off entry (for `docs/agents/HANDOFF.md`)

> 2026-12-03: OpenCode automatic PR review (Claude Code, `claude/project-thread-s6pn2g`). New:
> `.github/workflows/opencode-review.yml`, `scripts/opencode-review/`, `test/unit/opencode-review.test.ts`,
> `docs/engineering/opencode-review.md`. Needs no secret (OpenCode Zen free is keyless); `GROQ_API_KEY` and
> `CEREBRAS_API_KEY` are optional. Verified: 30 unit tests, `npm run check`, real-process runs against a fake GitHub. Not verified:
> a real GitHub run, the action handler's own behaviour, actionlint. Open: owner adds the key and the `opencode-review`
> label, then judges the first review.
