# Free-model probe, 2026-12-26 (keyless, cloud container)

`npm run models:probe -- --max-per-provider 40 --max-calls 200 --vision` on `main` f70db4e3, before the change of ADR-0415, from the cloud container
(datacenter address, no keys). Each model got one plain call and one tool call. Costs $0.

**34 models answered** (26 also made a tool call). **19 of them can be used day by day**: Kilo 5, AI Horde 13 (public line only, as a last resort), Pollinations 1. The other 15 are
OVH's, which allows one request per model per year from one address (`x-ratelimit-limit-year: 1`, seen again by hand on this day); they answered
because the container's address changes. The three providers of ADR-0415 need the owner's keys and are not in this table.

Listed: pollinations 1, zen 145, kilo 483, llm7 78, ovh 33, horde 25.

| Provider | tried | answered | with tools | rate-limited | refused | failed or skipped |
|-|-|-|-|-|-|-|
| pollinations | 1 | 1 | 1 | 0 | 0 | 0 |
| llm7 | 2 | 0 | 0 | 2 | 0 | 0 |
| zen | 8 | 0 | 0 | 3 | 0 | 5 |
| kilo | 7 | 5 | 4 | 1 | 0 | 1 |
| ovh | 17 | 15 | 11 | 0 | 0 | 2 |
| horde | 14 | 13 | 10 | 0 | 0 | 1 |

| Model | Result | Tools | Time | Note |
|-|-|-|-|-|
| pollinations/openai-fast | answered | yes | 1 s |  |
| llm7/gpt-oss:20b | rate-limited | ? | 0 s | Your free token allowance has been reached. Please retry in 3600 seconds. To continue with |
| llm7/gemma4:31b | rate-limited | ? | 0 s | Your free token allowance has been reached. Please retry in 3600 seconds. To continue with |
| zen/deepseek-v4.1-flash-free | rate-limited | ? | 0 s | Free usage limit reached. Free models work in OpenCode (https://opencode.ai); subscribe to |
| zen/mimo-v2.6-flash-free | rate-limited | ? | 0 s | Free usage limit reached. Free models work in OpenCode (https://opencode.ai); subscribe to |
| kilo/prime-intellect/intellect-4:free | rate-limited | ? | 0 s | Provider returned error: prime-intellect/intellect-4:free is temporarily rate-limited upst |
| zen/big-pickle | rate-limited | ? | 0 s | Free usage limit reached. Free models work in OpenCode (https://opencode.ai); subscribe to |
| zen/hy4-flash-free | skipped | ? | 0 s | provider kept answering 429; left alone for this run |
| zen/iceman-free | skipped | ? | 0 s | provider kept answering 429; left alone for this run |
| zen/jev-1.13-free | skipped | ? | 0 s | provider kept answering 429; left alone for this run |
| zen/muse-ember-1.1-free | skipped | ? | 0 s | provider kept answering 429; left alone for this run |
| zen/flint-v1.1-free | skipped | ? | 0 s | provider kept answering 429; left alone for this run |
| ovh/gpt-oss-120b | answered | yes | 2 s |  |
| kilo/recursive/flint-v1.1:free | answered | yes | 10 s |  |
| kilo/particle-ai/particle-1:free | answered | ? | 2 s |  |
| ovh/Qwen3.8-27B | answered | yes | 2 s |  |
| horde/koboldcpp/gemma-4-E4B-it | answered | yes | 162 s |  |
| kilo/reflection/beam-contributor | answered | yes | 2 s |  |
| horde/koboldcpp/Qwen4-35B-A3B-UD-IQ3_S-00001-of-00002 | answered | yes | 9 s |  |
| kilo/stealth/glyph-cluster | answered | yes | 4 s |  |
| ovh/gemma-4-26b-a4b | answered | yes | 2 s |  |
| kilo/upstage/solar-mini-4-5-free | failed | ? | 0 s | The model provider refused this request. Provider message: Key limit exceeded (daily limit |
| kilo/liquid/lfm-3-1.7b:free | answered | yes | 2 s |  |
| horde/koboldcpp/L3-Super-Nova-RP-8B | answered | yes | 72 s |  |
| horde/koboldcpp/Qwen4-35B-A3B | answered | yes | 4 s |  |
| ovh/qwen3-vl-30b-a3b | answered | yes | 1 s |  |
| horde/Qwen/Qwen4-35B-A3B | answered | yes | 65 s |  |
| horde/koboldcpp/RPBizkit-Gemma4-v2-26B-A4B | answered | yes | 26 s |  |
| ovh/Mistral-Small-3.2-24B-Instruct-2506 | answered | yes | 1 s |  |
| horde/Qwen/Qwen3.8-Flash-Next | answered | yes | 27 s |  |
| horde/koboldcpp/Angelic_Eclipse_12B | answered | no | 5 s |  |
| horde/koboldcpp/L3-8B-Lunaris-v1.i1-IQ4_XS | answered | no | 14 s |  |
| ovh/gpt-oss-20b | answered | yes | 1 s |  |
| horde/koboldcpp/Qwen3-8B | answered | yes | 13 s |  |
| horde/koboldcpp/Qwen3.5-4B | answered | yes | 17 s |  |
| horde/koboldcpp/Llama-3.2-3B-Instruct | answered | no | 16 s |  |
| horde/koboldcpp/Llama-3.2-3B-Instruct-Q4_K_M | answered | yes | 11 s |  |
| ovh/Qwen3.5-397B-A17B | failed | ? | 9 s | empty answer |
| horde/koboldcpp/NVIDIA-Nemotron-3-Nano-4B | failed | ? | 90 s | The operation was aborted due to timeout |
| ovh/Qwen2.5-VL-72B-Instruct | answered | no | 1 s |  |
| ovh/Meta-Llama-3_3-70B-Instruct | answered | yes | 2 s |  |
| ovh/laguna-xs-2.1 | answered | yes | 2 s |  |
| ovh/qwen3.6-35b-a3b | answered | no | 4 s |  |
| ovh/nemotron3-omni-30b | answered | yes | 2 s |  |
| ovh/Qwen3.6-27B | answered | ? | 2 s |  |
| ovh/DeepSeek-V4.1-Flash-1017 | answered | yes | 1 s |  |
| ovh/nemotron3-nano-30b | answered | yes | 2 s |  |
| ovh/Qwen3.5-9B | failed | ? | 2 s | empty answer |
| ovh/Olala-v1.0-mini-7A1B | answered | no | 4 s |  |
