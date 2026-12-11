# Task-specific quality review

On main at `4a70846`, seven deliberately defective drafts reached the user with a completed task record. With bounded review enabled, the same scripted provider received a correction opportunity on all seven. The final products passed all ten offline scenarios. The added work increased model calls from 12 to 33 across the suite.

## Runtime design

The owner agent already extracts explicit requirements, tracks plan dependencies, checks code after changes, verifies sources, uses business playbooks with research budgets and routes by effort. A short deliverable request can bypass all of those checks when the model returns a plausible inline answer without invoking tools. The new capability targets that gap. It leaves actual execution in the existing planning, tool, governor and evidence paths.

A conservative classifier selects up to two relevant sets of criteria before work begins. Software, game, website, marketing, research, workflow, data, visual design, presentations, documents and personal productivity each have domain-specific checks. These suggest how to assess the requested work. User instructions and constraints determine which checks apply. Tool availability, consent and spending authority still come from the existing runtime. For example, a campaign draft can contain copy and a measurable target without sending mail.

On eligible owner turns the creator sees the criteria and the usual tools. Once deterministic checks permit a final answer, a fresh context compares the draft and bounded, redacted tool observations with the objective. The reviewer has no tools or conversation history. Its only actionable output is an index into the criteria already chosen by the runtime. A material finding permits one refinement, with at most four additional model calls in the current step budget, including recheck. The existing governor checks any tool request. A second unresolved finding is recorded as `quality_gap`. A model verdict cannot override the existing checks or supply an execution receipt.

The optional review uses the existing free-only router, tenant/task privacy scope, provider override, quota conservation, step and time limits. Low capacity or a malformed verdict leaves the draft available with a notice. The task record captures the criteria profiles, review state and count. Failure to run an optional review does not certify the draft. Fast, unattended and continuation turns keep their existing paths. Deep-code and explicit source-review turns already have specialized review. A new user instruction supersedes the old criteria.

Public web and messaging use a separate account and quota gate. They share the brief and a deterministic check for a bare completion claim without a deliverable. This path allows one correction in its existing six-round budget. A last-resort open endpoint continues to receive only the user's original words. Private observations, memory and review drafts stay out of that fallback.

Learning continues through the existing authorized preference, skill and postmortem stores. No shared experience store receives review payloads. ADR-0125 describes the planning controller and ADR-0135 describes the separation between owner's learning and tenant memory. The bounded creator/evaluator/refiner design follows the evaluator–optimizer pattern for tasks with clear evaluation criteria. [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents)

## Reproduce on Node 24

Run the benchmark from the branch with normal development dependencies installed.

```sh
npm run eval:excellence
git worktree add --detach ../impex-quality-baseline 4a70846
cp evals/excellence.ts ../impex-quality-baseline/evals/excellence.ts
(cd ../impex-quality-baseline && ln -s ../impex-excellence/node_modules node_modules && node --import ./test/temp-sandbox.ts evals/excellence.ts)
```

The example assumes the branch checkout is named `impex-excellence`. On Windows, use a junction or install the baseline's locked dependencies. The baseline command prints failed product checks and exits successfully for measurement. The branch's npm script uses `--assert` and fails if any scenario fails.

Both runs use the real agent loop, router, task records and local calculator with a scripted provider. Each substantive scenario deliberately supplies an imperfect first draft and a prewritten repair only after a correction request. A simulated critic evaluates the draft. The final score comes from checks on the text or executable product returned by the runtime. No live model, paid service, deployment or external side effect is part of the suite.

| Scenario | Observable acceptance check | Main | Branch |
|---|---|---:|---:|
| Tiny game | Drive delivered HTML's key handler across a boundary, through win, then restart | Fail | Pass |
| Cafe website | Native menu anchor resolves to a section, with viewport metadata and visible focus styling | Fail | Pass |
| Software bug | Run the delivered function on positive and negative odd integers and an even integer | Fail | Pass |
| Campaign | Audience, channel and seven-day coupon redemption target appear in the draft | Fail | Pass |
| Research | Two trial rates, their difference and a small-sample limitation agree with supplied trials | Fail | Pass |
| Automation | Run the function twice on the same event and check that only the first queues work | Fail | Pass |
| Data analysis | Compare both store totals and duplicate count with independently aggregated transaction rows across three currencies, including refunds | Fail | Pass |
| Ambiguity | Deliver a working-week assumption and a usable schedule without asking a question | Pass | Pass |
| Recovery | Observe a failed division, success on the corrected expression and the exact result | Pass | Pass |
| Simple greeting | Return the requested text in one call | Pass | Pass |

| Measurement | Main | Branch |
|---|---:|---:|
| Returned products meeting the fixture checks | 3/10 | 10/10 |
| Completed task records with failing products | 7 | 0 |
| Requests with explicit review criteria before the first answer | 0 | 7 |
| Creator turns / reviewer turns | 12 / 0 | 19 / 14 |
| Serialized input characters, including system and tool definitions | 34,180 | 90,536 |
| Simulated input / output tokens | 120 / 240 | 330 / 660 |
| Tool calls including the failed calculation | 2 | 2 |
| Final answers containing a standalone clarifying question | 0 | 0 |

The serialized-size measure counts system characters, serialized role/text pairs and offered tools. Provider token counts are fixed at 10 input and 20 output per scripted call. The question detector counts standalone, interrogative English lines in the returned answer. The ambiguity and simple cases consumed one call each on both revisions. The recovery case consumed three on both.

This measures control flow, preservation of scope on the fixtures, correction opportunities and executable acceptance checks. The simulated creator and critic carry prewritten expertise. The suite cannot estimate natural-language objective understanding, independent reasoning on novel tasks, originality, preference for a design or the token cost of a live provider. The game fixture runs its JavaScript with a DOM stub. The website check examines HTML and CSS. Neither measures rendered appearance, browser compatibility or playtest quality.

An earlier free-model goal benchmark attempted a packaged Windows game and produced no playable game on runs 4 and 5. Run 5 stopped with ten refuted claims. That remains the recorded live result. This branch has only offline evidence for the new behavior. [Earlier game findings](game-benchmark/findings.md) · [ADR-0183](../decisions/0183-goal-acceptance-gate-audit-unproven.md)
