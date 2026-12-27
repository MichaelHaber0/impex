# ADR-0415: More free models, three more providers behind the owner's own keys

Date: 2026-12-26. Status: accepted. Extends ADR-0160 and ADR-0175.

## Context
The owner asked for hundreds more free models. Limits: $0, no second accounts to get around a provider's limits, each provider's terms
respected, private data only to providers that do not train on it. About 60 providers named in public directories were looked at on 2026-12-26.

**Hundreds of free models that answer do not exist.** Directories count models of paid lists, one-time trial credit, the same open model
under many names, and endpoints that have closed.

## Decision
Three providers with a renewing free allowance, no card, and terms that allow the owner's own agent are added. Free models are counted from
each provider's own list by IMPEX's rules:

| Provider | Models | Allowance they state | Needs |
|-|-|-|-|
| Vaaya | 4 | 200K tokens a day | GitHub account 90 days old |
| OrcaRouter | 2 | 50 a day together | linked GitHub account |
| Zro | 1 (deepseek-v4.1-flash) | not stated | account |

- **Owner only** (`ownerOnly`): Zro. Its terms forbid offering it to others through another service without their written word, so the broker and its
  policy builder refuse it in code. Vaaya and OrcaRouter may serve the public line (owner asked 2026-12-27, terms read again: Vaaya's free page allows it
  in production for small apps, OrcaRouter's terms say nothing against an app with users). Both lines then share one account's day, the public one about half (55 percent at most).
- **No private work**: none is marked as not training on what it is sent, so ADR-0109 keeps private business data off all three.
- **Free is read from the list as well as the name**: `FREE_IDS`, and a stated price of zero where the list has prices (`freePricing`: no price, or
  only one side of a pair, is not free).
- **No card and no credit on these accounts.** Zro has one model name for free and paid use and does not say what happens after the allowance, so
  code cannot tell the two apart there.
- **A key is tried with a call that nothing can answer** (a model that does not exist, no message) where the model list is or may be open (`openList`, `keyRefused`): reading the list proved nothing (E-2181).
- OpenCode Zen: a decision model and one without a chat endpoint no longer enter the rotation (E-2180).

## Looked at and left out
| Provider | Why |
|-|-|
| AIHubMix (23 free models that take tools) | terms: the account is for personal use only, access "for any commercial purpose" needs written consent; IMPEX does business work. Built and taken out again (commit 427e1679 has the code); it can come back with their consent |
| InferaFT (1 model) | terms: free tokens are "meant to let each person try the service"; the offer runs to January 8 |
| ModelScope | needs a real-name check at Alibaba Cloud, non-commercial |
| SambaNova, NVIDIA (new use) | evaluation only by their terms |
| FreeInference (Harvard) | research, keeps every prompt and may publish it |
| Cerebras, Nous, Aion, VLM Run | want a card now |
| SiliconFlow, Zhipu, Moark, Gonka, AMD | want a phone number or a Chinese identity |
| dl.new | a new sign-in through its own program every 24 hours |
| TensorNet, Inpherio | one model without tools; 25 calls a day |
| AetherComputee, BazaarLink | offer closed models or stripped ones without saying where they come from |
| InferX, Poixe, LLMTR | terms not found or not read |

## Limits
- **None of the 7 was called**: that needs the owner's accounts. Checked live without a key: the three addresses exist and answer 401 to a wrong key, and the
  lists are as counted. The code is tested with a stub `fetch`.
- The lists change by the week; `npm run models:count` counts again, `npm run models:probe` calls each model once with the keys that are set.
- 7 names are 5 different models: DeepSeek V4.1 Flash is on all three.
- Keyless models that answered on the same day: `docs/evals/free-models-probe-2026-12-26.md`.
