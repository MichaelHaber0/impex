# Owner independence benchmark

How much IMPEX's development still needs Michael. Measured numbers only; each row says where it came from. Updated by
Claude after live executive cycles (the controller's `status` gives the live figures: `npm run executive -- status`).

## Baseline: before the executive controller (2026-12-03)
| Measure | Value | Source |
|-|-|-|
| Merged PRs on 2026-12-03 | 24, every one merged on Michael's own word | GitHub, `main` history |
| Work threads started on 2026-12-03 | 20, each started by the coordinator from Michael's messages | project thread list |
| Messages Michael wrote | 25 in a 2.5-hour sample of the project chat | project chat (sample, not a full count) |
| Routine decisions he made | every task choice and priority, and every merge | same |
| Codex PR reviews vs refusals on 2026-12-03 | 16 review summaries, 13 "usage limits" replies | GitHub PR comments |
| IMPEX's own tasks on the PC (owner app, not development) | 197 of 237 done since 2026-11-26; 17 of 20 since 2026-12-01 | PC `data/tasks.jsonl` |
| Model calls with a fallback | 3,759 of 3,817 calls logged a `fallbackFrom` | PC `data/usage.jsonl` |
| Additional spending | $0 | `data/usage.jsonl` costs; no paid service added |

## With the controller
| Measure | Value | Source |
|-|-|-|
| AI-to-AI cycles completed without Michael | see the newest report in `reports/` | `data/executive/messages.jsonl` |
| GPT answers valid on the first try | see the newest report | same |
| Tasks finished by Claude and accepted by GPT | see the newest report | `data/executive/queue.json` |
| Owner prompts needed for those cycles | 0 for routine work; owner-only requests are batched | messages to `owner` |
| ChatGPT plan use (5-hour window used before each reset) | baseline 37% of the window that reset 2026-12-04 04:37Z (fixed daily caps, GPT idle while Claude built); now paced to use up to 95% | `plan-usage.json`, dashboard "ChatGPT plan" |
| GPT and Codex work beside Claude | research notes and reviews of main per day | `sidecar.json`, dashboard "Beside Claude" |
| Additional spending | $0 (`costUsd` 0; children never get API keys) | controller status |

## How to read it
- An owner action that only Michael may take (merge, deploy, money, credentials, live sends) is not a failure of autonomy;
  it is counted separately as "owner-only open" in the queue.
- A cycle counts as autonomous only when GPT's directive, Claude's work, the controller's check and the audit all ran
  without a message from Michael.
