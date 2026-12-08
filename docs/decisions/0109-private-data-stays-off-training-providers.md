# ADR-0109: Private business data stays off providers that may train on it

Status: accepted (2026-12-05), simplification item S-02 (`docs/superpowers/plans/2026-12-04-simplify-impex.md`)

## Context

IMPEX runs on free models. Gemini carried about half of all model calls on the PC (1,721 of 3,315, 26 Nov to 2 Dec).
Google's Gemini API Additional Terms (effective 23 March 2026, read on https://ai.google.dev/gemini-api/terms on
2026-12-04) say that on unpaid quota Google uses prompts and answers "to provide, improve, and develop Google products
and services and machine learning technologies", that "human reviewers may read, annotate, and process your API input
and output", and: "Do not submit sensitive, confidential, or personal information to the Unpaid Services." The router
did not know what a request carried, so a task that read Michael's mail, his contacts or a business's customers sent
them there like any other text (ISSUES E-92). The scout's notes already said so; nothing acted on them.

## Decision

Where private data is, and where it may go, is decided by code, never by a model:

1. Every provider has one row in `PROVIDER_TERMS` (`src/models/free-providers.ts`): `dataUse` is `no-training`,
   `may-train` or `unknown`, with the address of its own terms page and the date it was read. `unknown` counts as
   may-train. The scout's terms notes moved into the same table. Read on 2026-12-04: no-training: Groq (Services
   Agreement §4), Cerebras (Terms of Service; Privacy Policy: inputs and outputs not retained), OVHcloud AI Endpoints
   (its guide: "we do not store user data"), a local Ollama (not its `-cloud` models), Claude (Commercial Terms; paid,
   never called at $0). May-train: Gemini, Mistral (free mode trains unless opted out; Labs models always), OpenRouter
   (per-host policy behind an account setting IMPEX cannot see), LLM7 (sells anonymised data sets for AI training).
   Unknown: Kilo, Pollinations (terms page needs JavaScript), NVIDIA (trial only, excluded anyway), a custom endpoint.
2. A tool marks its result `privateOutput` (beside `untrustedOutput`): the Gmail tools, the contact tools, the Business
   OS tools, Drive search and read, and the calendar listing.
3. The mark travels with the data. The tool message keeps `privateData` in the saved conversation (it survives a
   restart), a compaction summary of a marked part is marked and is written by a private model, and a conversation that
   holds a mark is not quoted into another one (`recentElsewhere`). A task runs in a scope (`src/models/private-data.ts`)
   that holds the mark once it has read such data, so every model call it makes is private, its sub-agents, evidence
   review and reflection included. Direct callers that carry such data say so: the important-email watch and the
   Business OS support replies.
4. The router (`complete`) keeps only `keepsDataPrivate` models for a request that carries private data. When none can
   answer it waits like any rate limit, then fails and names the providers it held back and the ones that would take
   it, as it names paid models held back at $0. Requests without private data are unchanged: Gemini keeps serving them.
5. One setting, `privateRouting` in `data/settings.json`: unset is `strict`; `off` lets every model have the data. Only
   Michael changes it (the Models page, through the token-protected local API); no tool can.

## Consequences

- Mail, contact and customer tasks have fewer models: Groq's free models, Cerebras with a key, OVHcloud's keyless
  models (2 requests a minute each) and a local Ollama. Measure it with S-01's live run; the setting is Michael's way out.
- Measured 2026-12-06 after deploying (E-109): no private-safe free model could take a mail step on either machine. OVH's
  keyless tier now allows one request per model a year; Groq's free models take 8,000 tokens a minute against a mail step
  of about 13,500; Cerebras was held after a refusal of its free tier; the server's local model is 350M parameters; the
  PC's Ollama runs qwen3.5:4b with a context too small for IMPEX's prompt. Mail tasks fail closed with the reason until
  one of those changes or Michael switches private routing off.
- A task that read private data stays private for the rest of its conversation, including later unrelated questions in
  that conversation (a new conversation starts clean). This over-protects rather than leaks.
- Not covered yet (ISSUES E-93): memory notes and lessons written during a private task, MCP connectors (hosted Gmail,
  Calendar or Drive servers), files read from a business workspace, text Michael types himself, and the Business OS
  rules block in the prompt.
- Terms change. Re-read a provider's own page before changing its row, and change the date.
