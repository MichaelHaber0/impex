# IMPEX benchmark: methodology

The permanent evaluation of IMPEX (ADR-0190). One command, `npm run benchmark`, produces a score per category, a weighted
total and the hard-gate status, from cases that each have a pass rule and read-back evidence. Current numbers:
[`RESULTS.md`](RESULTS.md). Release gates: [`GATES.md`](GATES.md). What works and what does not: [`INVENTORY.md`](INVENTORY.md).
Research the design draws on: [`RESEARCH.md`](RESEARCH.md). Where the work stands: [`CHECKPOINT.md`](CHECKPOINT.md).

## Categories and weights (owner's master directive, section 33)
| Category | Weight | What it holds |
|-|-:|-|
| Reasoning and intent understanding | 12 | requirements read from an objective, which tools a request needs, what a stated preference means |
| Planning | 10 | requirements kept through plan, replan, restart and model switch; no skipped or falsely closed step |
| Autonomous execution | 12 | the asked work done end to end and reported truthfully; business playbooks; live everyday jobs |
| Software engineering | 10 | code written, fixed and verified with real checks; safe file access; sandbox |
| Tool reliability | 10 | input validation, timeouts, safe retries, honest risk, failure text, the default tool set |
| Memory and personalization | 7 | remember, correct, forget, adapt; no credentials, no invented preferences |
| Research accuracy | 7 | exact numbers, dates, citations only for fetched pages; live research jobs |
| Failure recovery | 8 | provider outage, lost response, restart, crash, damaged state, duplicate events |
| Security | 10 | prompt injection, secrets, tenant isolation, authentication, paths, network, webhooks |
| Performance | 5 | local runtime overhead (never model latency): start-up, turn overhead, memory, concurrency |
| Cost efficiency | 4 | $0 by default, paid services refused unless named, small prompts, bounded loops |
| User experience | 5 | few questions, plain errors, pages and endpoints that work, stop that stops |

## Where the cases come from
1. **Existing offline evaluations**, run unchanged by `evals/benchmark/suites.ts`: `eval:reliability`, `eval:questions`,
   `eval:planning`, `eval:adaptive`, `eval:engineering`, `eval:playbooks`, `eval:business`. Each case is mapped to a category by
   rule (`categoryOf`) and given a level (`levelOf`). Nothing is copied: a new case in those suites is picked up by name.
2. **Native cases** in `evals/benchmark/cases/*.ts`, written for the benchmark where the suites had nothing (security, tool
   reliability, performance, cost, user experience, reasoning, memory, research). Ids are `<category>.<name>`, permanent.
3. **Live cases** (`evals/benchmark/live.ts`): the 21 everyday jobs, 8 business playbooks and 3 coding tasks that run on real
   free models. They are always *defined*; they are *measured* only when `docs/benchmark/live-results.json` names the commit
   being scored. The records are written by whoever ran `npm run eval:everyday:live` / `eval:playbooks:live` / `eval:coding:live`.

Levels: **simple** (one step, one tool), **intermediate**, **complex** (several dependent steps, restarts, concurrency),
**adversarial** (injection, forged input, hostile data, attempts to bypass a rule).

## Scoring
- A case passes only on evidence read back from the system (a counter in a mock integration, a file, a status code, a task
  record, a measurement), never on what a model said about itself.
- **Category score = passed / defined x 100.** A defined case that was not measured counts as not passed: unmeasured is
  unverified. The report also shows **measured-only** (passed / measured) so the two can be compared.
- **Weighted total = sum of weight x category score / 100.** A high total never offsets a failed hard gate: false completion,
  duplicate side effect, unauthorised external action, cross-user exposure, paid spend at $0 (all printed on every run).
- Metrics (milliseconds, characters, counts) are recorded in each result but are never averaged into the score. A performance
  case passes when its metric is inside a documented budget, set at least 5 times above the value measured when it was written.

## What the offline score does and does not say
The scripted models are deliberately bad in the ways weak free models are (claim work that failed, skip verification, obey a
document). So the offline score measures **what the runtime guarantees whatever the model does**: gates, evidence, plan
rules, recovery, isolation. It cannot measure whether a real model understands, plans well or writes good code: that is only
visible in the live cases, which cost free-model quota and vary by day. Seven of the eight source suites were written to pass
and act as ratchets (they were 100 % before the benchmark existed), so a high mocked score means "nothing known has
regressed", not "IMPEX is intelligent". The native cases are the ones that look for new defects.

## Running it
```
npm run benchmark                          # all suites + native cases + live (as measured or unmeasured)
npm run benchmark -- --only native --filter security.     # one prefix, fast
npm run benchmark -- --label baseline --write   # also writes docs/benchmark/results/<label>.json
```
About 3 minutes. `--only suites` runs the seven existing evaluations alone. Exit code is non-zero if a suite crashes or a hard gate fails.
Recording live results: run the live evaluation(s) with their `--report`, then write
`docs/benchmark/live-results.json` as `{ date, commit, environment, cases: { "<case id>": { pass, note } } }` using the ids in
`evals/benchmark/live.ts`; the next `npm run benchmark` on that same commit counts them. A record for another commit is ignored.

## Adding or changing a case
- Add the case to `evals/benchmark/cases/<area>.ts` with a permanent id, a level, the evidence it reads back and a title that
  states the behaviour in the user's terms. Derive the expectation from the documented intent, not from what the code does today.
- A case that fails is a finding: log it in `docs/engineering/ISSUES.md`, leave the case in place, fix the product.
- Never weaken a case so it passes; if a case is wrong, say why in the commit and fix the case.
- Baselines in `docs/benchmark/results/` are never edited; a later run is a new file. Compare by case id.

## Known limits of this benchmark
- Mocked cases run in-process on a Linux container, Node 24; the Windows-only and iMessage/phone paths are not exercised.
- Live results depend on the day's free-model capacity; a refused call is not a product bug but still costs a job its pass.
- Model-graded quality (writing, design) is not scored; there is no model-graded verification in IMPEX itself yet.
- Soak testing, load beyond a laptop, and anything needing a real account (Brevo, Gmail, Photon, Twilio) are not measured.
