# Cost architecture

What IMPEX can do at $0, what depends on a limited free quota, what depends on an account or money Michael supplies, and which
code enforces each. Written 2026-12-13 against `main` a1ed6ad plus ADR-0214. Where a price or quota is the provider's, this
file says so and does not repeat the number: provider terms change faster than this file does (`docs/zero-cost-policy.md`
and `docs/free-services.md` carry the dated reviews). "Enforced" means a test fails if the rule is broken; "verified live"
means someone ran it against the real service and the result is in `docs/engineering/STATUS.md`.

## The rules in code

| Rule | Where | Enforced by |
|-|-|-|
| `IMPEX_DAILY_BUDGET_USD` defaults to 0: every request is limited to models priced at exactly zero | `src/models/router.ts` (`freeOnly`) | `test/unit/router-free-tier.test.ts`, `trial-routing.test.ts` |
| `IMPEX_TASK_BUDGET_USD` (default 0.5): a task stops at its limit, and a paid model whose worst case for the next request is more than what is left is not asked (ADR-0214, E-524) | `src/brain/agent.ts`, `src/models/router.ts` | `test/unit/router-task-budget.test.ts` |
| `IMPEX_PAID_SERVICES` lists the per-use services that may run (`sms`, `elevenlabs`, `openai`); none by default, and a budget above 0 never opens one | `src/config/paid.ts`, the tool registry | `test/unit/paid-services-e85.test.ts` |
| The public platform has no override: a model passes only with a known price of exactly 0, reviewed terms, and room in the user's and the provider's daily pool | `src/public/model-gate.ts` | `docs/zero-cost-policy.md`, model-gate tests |
| The ledger records every model call with its cost; `cost_report` and `GET /v1/costs` read it and call out a breach (spend while the budget is $0) | `data/usage.jsonl`, `src/models/cost-report.ts` | `test/unit/cost-report.test.ts` |

## Capabilities by what they cost

**Free, no account (no key):** the offline checks (`npm run check`), the web chat and the CLI on a machine Michael already owns,
local models through Ollama (the PC's own hardware), reading the web (`fetch_url`, `web_search`), the Business OS in dry run,
memory, skills, schedules and goals. Keyless model endpoints (ovh, llm7, pollinations, kilo, zen) answer at no charge but with
tight shared limits and, for some, terms that allow them to read or train on prompts; IMPEX keeps private business data off them
(ADR-0109).

**Free with a limited quota (needs a free key or sign-in):** the free model providers with a key: gemini, cerebras, mistral,
openrouter, nvidia, cloudflare, zai, meganova, requesty (and ollama when pointed at a cloud host). Each has per-model and
per-day allowances that change; IMPEX learns them from the replies (`src/models/limits.ts`) and rests a model that is used up.
There is no pool of unlimited free computation: when every free model is resting, a task waits (within `IMPEX_MAX_WAIT_MIN`) or
fails with the reason. It never falls back to a paid model on its own.

**Needs money or an account of Michael's, and is off until he names it:**

| Capability | Switch | Billed by |
|-|-|-|
| Claude models | `IMPEX_DAILY_BUDGET_USD` above 0 and `ANTHROPIC_API_KEY` | Anthropic, per token, metered in the ledger |
| Text messages to a phone | `sms` in `IMPEX_PAID_SERVICES` and the Twilio keys | Twilio, per message |
| Studio voice | `elevenlabs` in `IMPEX_PAID_SERVICES` and its key | ElevenLabs, beyond its free allowance |
| `ask_chatgpt` | `openai` in `IMPEX_PAID_SERVICES` and `OPENAI_API_KEY` | OpenAI, per call |
| Email over Photon (ADR-0178) | its own broker credit and a hard stop | Photon; inbound junk is billed before IMPEX sees it |

**Hosting:** the PC is Michael's; the Oracle server is an Always Free instance (1 GB RAM). Never upgrade the Oracle account; check
its console for any paid resource before a deployment (`docs/zero-cost-policy.md`).

## What this file does not claim

- Provider quotas and prices are not measured here; the keyed providers were not run from the cloud container that wrote this.
- `cost_report` sees model calls only. The paid services above are refused at $0, so they leave no cost; a service Michael switches
  on bills in its own account, and the ledger does not see it.
- Photon's inbound billing cannot be prevented by IMPEX, only counted and cut off (ADR-0178).
- A breach is reported after the fact by `cost_report`; the router's `freeOnly` gate is what prevents it.
