# ADR-0111: The local Ollama is reached through its own API, with a context sized to each request

Status: accepted (2026-12-08)

## Context

ADR-0027 has every free and open-model provider speak the OpenAI chat API, Ollama included (`/v1/chat/completions`).
That API cannot set a context size: Ollama's own documentation says "The OpenAI API does not have a way of setting the
context size" (docs.ollama.com/api/openai-compatibility). Ollama's default is 4,096 tokens on a computer with under
24 GiB of graphics memory (docs.ollama.com/context-length). IMPEX's fixed part, its instructions and tool list, is
about 51,000 characters. After S-02 (ADR-0109) a step that carries private mail may go only to a private-safe model,
and on the PC that is the local `qwen3.5:4b`: it refused every mail step as too long (E-109 field result,
2026-12-06; E-129). The documented ways out set the size for every model on the computer (`OLLAMA_CONTEXT_LENGTH`
and a restart, the app's slider) or create a second model (`ollama create` with `PARAMETER num_ctx`), all outside IMPEX.

## Decision

`src/models/providers/ollama.ts` reaches Ollama through its native `/api/chat` (`stream: false`), the one API that
takes `options.num_ctx` per request. The context asked for is the smallest of 8K, 16K, 32K, 64K, 128K and 256K tokens
that holds the fitted request (at 2.5 characters a token), its pictures (1,600 tokens each) and its reply. The steps are
few, so a model loaded at one size takes most requests without a reload. IMPEX reserves 4,096 tokens for a reply, so in
practice a size is always sent, also over a larger default of Ollama's own. A request longer than its context is refused,
never cut silently (`truncate: false`). The cap is `IMPEX_OLLAMA_CONTEXT`:

- `auto` (the default): 64K from 16 GiB of memory, 32K from 6 GiB, and none below that, where Ollama's own setting
  stays. The 1 GB server sends what it sent before. `auto` judges only this computer's memory, so an Ollama on another
  computer keeps its own setting unless a number is set.
- `0`: never send a size.
- A number: that cap.

Ollama's refusals keep their meaning:

- a missing model: 404;
- a request longer than its context: 413;
- not enough memory for the context IMPEX asked: 413, with the size asked for (without a size asked, a shorter request
  cannot fix it, so it stays the model's failure);
- anything else: its own status.

Thinking stays each model's default; only gpt-oss is given a level. The model list still comes from `/v1/models`, and
embeddings still use `/api/embed`. The other providers keep the OpenAI API.

## Consequences

- The PC's local model can take a private mail step without an owner choice, an `.env` change or an Ollama restart.
- A computer without a capable graphics card reads a 21K-token first step slowly. It may pass `IMPEX_TIMEOUT_MS`
  (2 minutes); later steps reuse Ollama's prompt cache. This has not been measured live.
- A second wire format to keep: `toNative` and the response mapping are covered by `test/unit/ollama-native.test.ts`
  (mocked; a stub `fetch` refuses a prompt longer than its context, as Ollama does).
