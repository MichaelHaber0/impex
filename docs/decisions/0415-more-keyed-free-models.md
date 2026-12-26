# ADR-0415: More free models, five more providers behind the owner's own keys

Date: 2026-12-26. Status: accepted. Extends ADR-0160 and ADR-0175.

## Context
The owner asked for hundreds more free models. Limits: $0, no second accounts to get around a provider's limits, each provider's terms
respected, private data only to providers that do not train on it. About 60 providers named in public directories were looked at on 2026-12-26.

**Hundreds of free models that answer do not exist.** Directories count models of paid lists, one-time trial credit, the same open model
under many names, and endpoints that have closed.

## Decision
Five providers with a renewing free allowance and no card are added. Free models are counted from each provider's own list by IMPEX's rules:

| Provider | Models | Allowance they state | Needs |
|-|-|-|-|
| AIHubMix | 23 that take tools | 5 a minute, 100 a day per model | account |
| Vaaya | 4 | 200K tokens a day | GitHub account 90 days old |
| OrcaRouter | 2 | 50 a day together | linked GitHub account |
| InferaFT | 1 (deepseek-v4.1-flash) | tokens per day, free until March 2027 | account |
| Zro | 1 (deepseek-v4.1-flash) | not stated | account |

- **Owner only** (`ownerOnly`): keys of these five never serve the public line. AIHubMix forbids sharing an account and commercial access without
  written consent; the others say nothing that allows it. The broker and its policy builder refuse them in code.
- **No private work**: none is marked as not training on what it is sent, so ADR-0109 keeps private business data off all five.
- **Free is read from the list, not from the name** (`FREE_IDS`, price 0): AIHubMix prices six `:free` names above zero; only `-free` at price 0 counts.
- **A key is checked with an empty call** where the model list is open to anybody (`openList`, `keyRefused`): the list accepted any key (E-2181).
- OpenCode Zen: a decision model and one without a chat endpoint no longer enter the rotation (E-2180).

## Looked at and left out
| Provider | Why |
|-|-|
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
- **None of the 31 was called**: that needs the owner's accounts. Checked live without a key: the five addresses exist and answer 401, and the
  lists are as counted. The code is tested with a stub `fetch`.
- The lists change by the week; `npm run models:count` counts again, `npm run models:probe` calls each model once with the keys that are set.
- 31 names are fewer different models: several providers carry the same open model.
- Keyless models that answered on the same day: `docs/evals/free-models-probe-2026-12-26.md`.
