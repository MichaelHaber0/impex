# Free-model probe, 2026-12-09 (keyless, cloud container)

`npm run models:probe -- --max-per-provider 20 --max-calls 120` on `main` 314bb84 plus ADR-0175, from the cloud container (datacenter address, no keys). Each model got one plain call and one tool call. Costs $0. ADR-0175 explains what the numbers mean.

**16 models answered** (9 also made a tool call, 7 text only, 2 can see pictures; 0 on a provider whose terms rule out training).

Listed: pollinations 1, zen 116, llm7 82, kilo 476, ovh 33, horde 18.

| Provider | tried | answered | with tools | rate-limited | refused | failed |
|-|-|-|-|-|-|-|
| llm7 | 2 | 0 | 0 | 2 | 0 | 0 |
| pollinations | 1 | 1 | 0 | 0 | 0 | 0 |
| zen | 3 | 0 | 0 | 3 | 0 | 0 |
| ovh | 3 | 0 | 0 | 3 | 0 | 0 |
| horde | 11 | 9 | 3 | 0 | 1 | 1 |
| kilo | 8 | 6 | 6 | 1 | 0 | 1 |

| Model | Result | Tools | Time | Note |
|-|-|-|-|-|
| llm7/gpt-oss:20b | rate-limited | ? | 0 s | Your free token allowance has been reached. Please retry in 3600 seconds. To continue with |
| llm7/gemma4:31b | rate-limited | ? | 0 s | Your free token allowance has been reached. Please retry in 57 seconds. To continue with p |
| pollinations/openai-fast | answered | no | 5 s |  |
| zen/deepseek-v4.1-flash-free | rate-limited | ? | 0 s | Free usage limit reached. Free models work in OpenCode (https://opencode.ai); subscribe to |
| zen/mimo-v2.6-flash-free | rate-limited | ? | 0 s | Free usage limit reached. Free models work in OpenCode (https://opencode.ai); subscribe to |
| ovh/gpt-oss-120b | rate-limited | ? | 0 s | { "message":"API rate limit exceeded", "request_id":"af306319bbb59c21fc02880575197d6f" } |
| zen/big-pickle | rate-limited | ? | 0 s | Free usage limit reached. Free models work in OpenCode (https://opencode.ai); subscribe to |
| horde/koboldcpp/google/gemma-4-12b-it | answered | yes | 35 s |  |
| horde/Qwen/Qwen4-35B-A3B | answered | yes | 7 s |  |
| ovh/Qwen3.8-27B | rate-limited | ? | 0 s | { "message":"API rate limit exceeded", "request_id":"58874f2fd0f2a24a86b0540ee08c6555" } |
| kilo/google/gemma-4-31b-it:free | rate-limited | ? | 44 s | Provider returned error |
| ovh/gemma-4-26b-a4b | rate-limited | ? | 0 s | { "message":"API rate limit exceeded", "request_id":"c0ebc2347d2aca73cf89dd42d826cd5b" } |
| kilo/liquid/lfm-3-1.7b:free | answered | yes | 51 s |  |
| horde/Qwen/Qwen3.8-Flash-Next | answered | no | 86 s |  |
| horde/koboldcpp/Apertus-v1.5-8B | answered | no | 5 s |  |
| kilo/meta/muse-ember-1.1:free | answered | yes | 56 s |  |
| horde/koboldcpp/L3-8B-Stheno-v3.2 | answered | no | 110 s |  |
| horde/koboldcpp/L3-8B-Stheno-v3.2-Q4_K_S | answered | no | 46 s |  |
| horde/koboldcpp/Llama-3.1-8B-Instruct | refused | ? | 2 s | The model 'koboldcpp/Llama-3.1-8B-Instruct' is not known to this horde: the text model ref |
| kilo/recursive/flint-v1.1:free | answered | yes | 114 s |  |
| horde/koboldcpp/gemma-4-E4B-it | failed | ? | 90 s | The operation was aborted due to timeout |
| kilo/scaledown/toolcall:free | failed | ? | 57 s | The toolcall model requires a non-empty 'tools' array; it can only respond with a tool cho |
| horde/koboldcpp/Llama-3.2-3B-Instruct | answered | no | 15 s |  |
| horde/koboldcpp/Qwen3-0.6B | answered | yes | 10 s |  |
| kilo/particle-ai/particle-1:free | answered | yes | 44 s |  |
| kilo/reflection/beam-contributor | answered | yes | 2 s |  |
| kilo/stealth/glyph-cluster | answered | yes | 5 s |  |
| horde/koboldcpp/Qwen_Qwen3-0.6B-IQ4_XS | answered | no | 97 s |  |

Skipped without a call (the provider had answered 429 three times): 23 models, all OVH and Zen.

Limits of this run: made from one datacenter address (OVH, Zen and LLM7 key their free allowance to the address and had none left); it ran before the final avoid-list edits (Zen NVIDIA models, role-play tunes and sub-1B models on Horde are now left out); keyed providers were not tried because the container holds no keys. Re-run on the PC or server with the keys to count those.
