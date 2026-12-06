# ADR-0028 to ADR-0030: never out of models, a software engineer, and changing itself

Date: 2026-11-15. Status: accepted. One file for three decisions made in one session; code comments cite them by number.

## Context
Michael asked for three things: that IMPEX find and use every free model and never stop for a usage limit,
learning each model's limits itself; that it be a coding expert that can change its own code, so he tells IMPEX
to edit IMPEX; and that it do things by itself on the PC, down to signing up for a service and getting its API
key. He also reported that the window had no way to scroll. No runtime dependency was added, and the default
autonomy is still `ask`.

## ADR-0028: the usage ledger, more models, keyless endpoints
- **Ledger** (`src/models/limits.ts`, `data/model-limits.json`). Nothing about a free tier is a table of
  promises. The ledger reads what each provider says: the rate-limit headers of every reply (Groq/OpenAI,
  Cerebras, OVH, the IETF draft and OpenRouter dialects become one shape) and the words of every refusal
  (which allowance ran out, how big it is, when to come back). It counts what IMPEX sent, learns how many
  characters make a token for each model, and remembers all of it across restarts.
- **The router asks first.** Before a call: can this model take this request now, and if not, when? A model
  without room is skipped instead of asked and refused (on some providers a refused call counts against the
  day). A token bucket is taken to refill steadily; a model seen refusing while that arithmetic said it had
  room is waited out in full from then on. "Out for the day, retry in a minute", repeated, makes the rest grow.
- **Requests sized to the model.** One request takes at most 70% of a model's tokens per minute (so the next
  step need not wait a whole minute), as measured for that model. A 413 makes its next requests smaller.
- **Waiting instead of failing.** With every model resting, a call waits for the first to free up, up to
  `IMPEX_MAX_WAIT_MIN` (15; the code had 0 until 2026-12-03, now 3: ISSUES E-44). That time is not counted against the task. A background goal that still finds
  nothing is not failed: it goes on when a model is back. The error says when that is.
- **More models.** Every provider contributes several models, each with its own allowance, chosen from the
  provider's own list at start-up and every six hours. An unknown model is ranked from its name (size in
  billions of parameters, "ultra", "mini"). A model its provider retired (404) is dropped alone; before, it
  switched the whole provider off. A model that hangs is cut at a short limit and left alone for three minutes.
- **Keyless endpoints**: OVHcloud AI Endpoints, LLM7 and Pollinations answer without a key. They are on by
  default and tried last (`IMPEX_KEYLESS=off` removes them). They are public services run by others: what is
  sent to them leaves this PC, as with any hosted model, and their quality and limits are theirs.
- **Keys from the window.** The Models page lists the rotation with what was learned, and takes a pasted key
  for a free provider: it is checked against the provider, kept in `data/model-keys.json` (unencrypted, like
  the other state), and the provider joins the rotation at once. A key is never sent back or logged.
- Tools (group `models`): `model_status`, `refresh_models`, `find_free_models` (reads public lists of free
  model APIs; third-party text), `add_model_key`.

## ADR-0029: software engineering, and IMPEX changing its own code
- **Code tools** (`src/tools/builtin/code.ts`, group `code`): `code_search`, `code_outline`, `read_code`,
  `edit_code` (exact replacement that must match once), `write_code`, `run_checks` (the project's own tests,
  typecheck, lint or build, worked out from its folder), `shell`, `git`. Reading and editing are plain Node.
  Writing is reversible inside IMPEX's workspace and consequential elsewhere; git looking is read-only, the
  network always asks. A task that touches code gets a short engineering method added to its prompt.
- **Its own source is trusted text**: reading `src/`, `test/`, `docs/` does not taint a task (a per-call
  judgement, `untrustedFor`). Its state and secrets (`data/`, `.env`, `.git`, `node_modules`, the lock file)
  are never written by the code tools, whoever approves.
- **Self-editing** (`src/self/`, group `self`, needs `IMPEX_SELF_IMPROVE=on` and PC control):
  - every source file is copied aside before its first change (the undo journal, `data/self-backups`);
  - `self_check` is the gate: typecheck, the whole unit suite, then a start of the changed program alone on a
    spare port with an empty data folder and no `.env`;
  - The owner can restart IMPEX with the app's Restart button, `/restart`, or an explicit restart message in
    authenticated chat. Claude and other authorized operators can restart it through their existing controls.
    The model has no restart tool. Self-edits and Claude fixes remain on disk until an operator restarts IMPEX.
    The manual hand-over helper in `src/cli/relaunch.ts` still checks that the new process answers and can restore
    journalled source if startup fails.
  - `self_undo` restores the last change. `self_info` gives the layout and the rules.
- Fourteen coding skills and ten lessons are seeded. The settings page has a Restart button (the same hand-over).
- What it does not do: commit or push for Michael, change a setting or a key, or weaken an approval. Those are
  not code, and the tests that pin the safety model are part of the gate.

- **Owner rule (2026-12-06)**: keep the running process in place during automated work. The data-folder chore
  prepares the copy and switches folders on the next operator restart. The desktop and web clients keep the
  open window in place when files or commits change. The isolated boot used in `self_check`
  is a test of a separate process and does not restart the running application.

## ADR-0030: getting a key by itself, trusted sites, dictation, scrolling
- `add_model_key` lets IMPEX store a key it obtained on a provider's page; it is consequential, and the key is
  redacted from the saved conversation, the task log and the log file.
- The seeded skill `get-a-free-api-key` drives the browser to a provider's key page and signs in with Google.
  A password, a phone code, a robot check or a card is always Michael's step: IMPEX stops and asks.
- **Trusted sites** (`trustedHosts` on a server in `impex.mcp.json`): a browser result that shows only https
  pages on those hosts does not taint the task, so at `auto` the sign-in and key pages of the model providers
  can be worked without a question at every click. Every address in a result must be trusted, and the
  address line comes before page content, so a page cannot vouch for itself.
- Dictation: text that arrives in the message box all at once (Wispr Flow pastes what was said; Windows voice
  typing inserts phrases) can be sent after a short pause (Settings, off by default). Wispr Flow has no API to
  connect to and was not installed on this PC; this is what makes the window work with it.
- The window's long pages could not scroll: the layout's one grid row grew with its content. It is now fixed
  to the window's height, and scrollbars are drawn in the theme's colours.
- Higgsfield could not be used for artwork: the account is on the free plan with 0.25 credits, and each image
  model either needs a paid plan or costs more. The orb, glow and panel edges were redone in CSS instead.

## Consequences
- Free capacity is wide but uneven: the keyless models are weaker and slower than Groq or Gemini, and one of
  them hung on large requests in both live runs.
- A provider key IMPEX reads from a page passes through the model that read it.
- Self-editing is as good as the model doing it. The gate stops code that does not typecheck, fails a test or
  does not start; it cannot judge whether the change is what Michael meant.

## Verified
570 offline tests and typecheck. Live on 2026-11-15 with the free models: discovery put 13 free models in the
rotation (Groq 3, OVHcloud 5, LLM7 4, Pollinations 1); limits were learned from Groq's headers; the keyless
endpoints answered tool calls and the rotation moved between providers on rate limits. On a throwaway copy of
the source, asked in one sentence, IMPEX found the code, edited it, failed and then passed `self_check`
(typecheck, 565 tests, start-up), restarted itself in five seconds and reported in the window. The code tools
ran for real (PowerShell, npm, git). Scrolling and the Models page were checked in a browser.
Michael pasted a Gemini key on the Models page of the running program: it was accepted, three Gemini models
joined the rotation at once, and they were there again after a restart.
Not verified live: a sign-up done by IMPEX, a rollback after a change that does not start (unit-tested only),
the other keyed providers, Wispr Flow itself.

---

# ADR-0031: switching models by usage, before the limit

Date: 2026-11-15. Status: accepted.

## Context
Michael asked for IMPEX to switch to another model by itself as usage goes up. It already moved on when a
model had no room left (ADR-0028), but only at the limit itself, silently, and the window showed no usage.

## Decision
- The ledger reports how much of each model's minute and day is used, from the provider's own gauge where it
  sends one and from IMPEX's count otherwise (`ledger.usage`). Groq states its daily token allowance in no
  header, so its published 200,000 is the first guess until a refusal corrects it.
- **The switching point** (`IMPEX_SWITCH_AT`, percent, default 90). A model that the next request would take
  past that share of its minute or its day is tried after the models with more room. It is not dropped: when
  the others fail or rest, the saved part is used, so no allowance is lost. At 100 a model is used to its limit.
- The reply says once per task that the model changed and why. The Models page shows a bar for each model's
  minute and day, which model answers next and which is being saved; the status line names the current model.
- A model that a provider IMPEX already uses starts offering is announced in the window (`data/model-rotation.json`
  remembers the lists); it joins the rotation by itself, as before.

## Consequences
- Fewer refused calls near a limit, and the best model keeps a small reserve for when the others are out.
- The answer may come from the second-best model slightly earlier than strictly needed.

## Verified
576 offline tests. Live with Groq at a low switching point: the second request was answered by the next
model with the notice, and the usage figures and the current model were served to the window.
