# ADR-0175: More free capacity for the iMessage lines: per-model allowances, rotation, a plain-text fallback, and what 100+ free models really is

2026-12-09. Status accepted (draft PR). Builds on ADR-0160 (free model coverage), ADR-0100 (model broker), ADR-0096
(`ModelGate`), ADR-0109 (private data stays off training providers). Offline tests; the live numbers below are from
`npm run models:probe` run from the cloud container on 2026-12-09 (keyless providers only: that container holds no keys).

## Context

The owner asked for 100+ free models so the public and owner iMessage lines never run out of credits. Two things were
true on 2026-12-09:

1. The public line's broker pool for Gemini filled up (357k tokens, 141 requests) and turns failed with "I couldn't
   produce an answer". The pool is **per provider**, while Google's free allowances are **per model**, and small: from
   the lists that track them, the Flash models allow about 20 requests a day each, Flash-Lite about 400, Gemma about 14,400.
   One model's 429 also excluded the whole provider for the turn.
2. **100+ usable free model endpoints do not exist at $0 today**, and this thread cannot make them exist. ADR-0160
   measured about 60 listed and 14 passing a live tool call. Since then (read 2026-12-09): Cerebras, Ollama Cloud, GitHub
   Models and Hugging Face free access ended or became credit-only; Mistral's free plan trains on prompts; OpenRouter has
   12 `:free` models sharing 50 requests a day; OVH's anonymous tier is one request per model per year per address.

## Measured today (keyless, this container, 2026-12-09)

`npm run models:probe`: 16 models answered a plain call (9 also made a tool call, 7 text only, 2 can see pictures); none
of them is on a provider whose terms rule out training. By provider: Kilo 6 of 8 tried (it takes 40 to 110 seconds
a call, upstream limits), AI Horde 9 of 11 (volunteers' machines, 5 to 110 seconds), Pollinations 1. Not answering from
this address: OVH (429 "rate limit exceeded", the one-a-year rule), OpenCode Zen (429 "Free usage limit reached"), LLM7
(its free-token allowance was already used, 429). That run is `docs/evals/free-models-probe-2026-12-09.md`.

So the honest count of free endpoints that answered with no key and no account is **16**. It is not a number to build a
public service on: they are slow, shared by address, and Horde's volunteers can read every prompt.

## Decision

Capacity comes from using each free allowance fully and in turn, not from a bigger model count:

1. **Per-model allowance** (`Candidate.pool`, optional, in the broker's provider file and `ModelGate`). A model is taken
   from its own daily pool and the provider's together, in one all-or-nothing step, in the gate (accounts database) and in
   the broker (`ModelPool.takeModel`). A used-up model answers `busy` for itself only (never `pool-limit`, which benches
   the whole provider for the day).
2. **Rotation.** Same-tier candidates are tried least-full first, then least-asked, so no pool is emptied while another sits
   idle (before: the first listed candidate until its provider pool ended).
3. **Cooldown on 429.** The broker rests a model for the provider's own `Retry-After` (an hour at least when the message says
   per-day), and the gate does the same (`coolDown`). In a turn a 429 excludes `provider/model`, a second failure on one
   provider excludes the provider. Before: one failure excluded the provider.
4. **Plain-text fallback.** When every model that takes tool calls is resting (pool used up, no free model) and the turn has
   used no tool and holds no picture, the gate is asked again for a text-only model, and the model is sent no tools and told
   so. A plain answer beats "couldn't produce an answer". No tool is ever run in that mode.
5. **Open endpoints in the broker, opt-in.** `IMPEX_BROKER_KEYLESS=horde,kilo,...` makes the broker able to call named open
   endpoints (Horde with its published anonymous key). The reviewed provider file still has to list each as `allowed`
   (nothing is served from an unreviewed provider), and `trainsOnPrompts` stays the file's word. Off by default.
6. **New providers** (`src/models/free-providers.ts`): `zen` (OpenCode Zen's `-free` models, keyless, may train, last in the
   order), `meganova` (key `MEGANOVA_API_KEY`, 50 requests a day on each model tagged free), `requesty` (key
   `REQUESTY_API_KEY`, 200 a day across all free models; NVIDIA's trial-only models never used), and `horde` in
   `TEXT_ONLY_PROVIDERS` (the owner's agent always sends tools, so it never uses a text-only endpoint; only the broker and
   the probe do). `probeAlso` lets the probe measure Gemma on Gemini instead of assuming either way.
7. **Probe and file builder.** `npm run models:probe` (lists, calls each model once, then once with a tool; paced by each
   provider's rate; a provider answering 429 three times is left alone; `--json`). `npm run models:policy -- --probe ...
   --existing <file>` proposes the broker's provider file: new providers are written `unreviewed`, an existing review, pool
   and price are never changed, tools and pictures come from the measurement, every model is $0. Nothing writes over the file.
8. Found on the way (E-322): LLM7's model before its list is read was `glm-5.3-flash`, which answers 401 without a token;
   it is `gpt-oss:20b` now (answered keyless in the probe).

Private routing (ADR-0109) is unchanged: `keepsDataPrivate` still rules; Horde, Zen, MegaNova, Requesty and Kilo are
may-train or unknown and never get private data, and the broker refuses a private request on any provider whose file
entry says `trainsOnPrompts` other than false.

## What the owner can add (free signup, no card) and what it gains

| Key | Where | What it adds | Terms |
|-|-|-|-|
| `GEMINI_API_KEY` (held) | aistudio.google.com | Flash, Flash-Lite and Gemma: each model has its own allowance, so each is a separate pool | trains on prompts (not private) |
| `GROQ_API_KEY` (held) | console.groq.com | gpt-oss-120b/20b, Qwen3-32B, Llama 3.1 8B (14,400 a day), Whisper speech | no training |
| `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` | dash.cloudflare.com | about 10 tool-calling open models; 10,000 Neurons a day for all | no training; may take private work |
| `OPENROUTER_API_KEY` | openrouter.ai | up to 12 `:free` models, 50 requests a day for all (1,000 only after a $10 purchase: not done) | host-dependent |
| `ZAI_API_KEY` | z.ai | GLM-4.7-Flash, GLM-4.5-Flash | unknown |
| `MEGANOVA_API_KEY` | meganova.ai | about 6 usable models x 50 a day each | unknown |
| `REQUESTY_API_KEY` | requesty.ai | one usable model (Gemma 4 31B), 200 a day | unknown |
| `LLM7_API_KEY` (free token) | token.llm7.io | lifts the keyless limits on 3 models | may train |
| `MISTRAL_API_KEY` | console.mistral.ai | only if the free Experiment plan is still open (not re-checked) | trains unless switched off |

Never: NVIDIA (trial terms), Cohere trial (evaluation only), anything that needs a card or a purchase (Cerebras now,
Together, Fireworks credits, OpenRouter's $10).

## Consequences

- The broker's capacity is only as good as the provider file the server holds (root-owned, off git). It is not changed by
  this PR. The deploy thread must: install this release; run `npm run models:probe -- --json probe.json` on the server
  (keys through `.env` or the environment, egress allowlist including the new hosts); run `npm run models:policy --
  --probe probe.json --existing <current file> --out proposed.json`; read the notes, review and rename unreviewed providers
  the owner approves, raise the Gemini provider pool to the sum of its models' pools (the proposal does), install the file, and
  set `IMPEX_BROKER_KEYLESS` only if the owner reviewed Horde or Kilo for end users. Per-model pool numbers in the builder are
  starting points from the providers' pages and third-party trackers, not measured here.
- Tool-free fallback replies are shorter in ability, not unsafe: no tools run in that mode.
- Rotation changes which model a user meets first: the least used, not the first listed. One existing test was changed for it.
- Not live-verified: every keyed provider (no keys here), the whole path through the real broker, the Gemma tools answer.
