# Open models for the owner's own server: what each one really did (2026-12-27)

**129 models answer rightly; 55 of them did all four tasks, tool call included.** ADR-0416. Together 434 GB, so not all fit on the free disk at once: the server fetches the rest when asked.

How: GitHub's Arm machines (Ubuntu 24.04, 4 cores), Ollama held to 10.5 GB of memory and a context of 16,384 tokens, each model downloaded and asked through IMPEX's
own adapter (`.github/workflows/model-host.yml`, `scripts/probe-own-models.ts`, `src/models/own-probe.ts`). Code judged, no model. Real models, nothing mocked.
Four tasks: a sum (17 + 25), a number read from a note, a customer's mood, a tool call with the right arguments. "useful": all four. "answers": two or three of the three text tasks.

What it does not show: these are easy tasks, one try each; a small model that passes them is still weak at long or hard work. Oracle's free machine has 2 cores,
not 4, so expect about half this speed. No Oracle machine was used.

Tested and left out: smollm (135m), smollm2 (135m), tinydolphin, qwen2 (0.5b), yi-coder (1.5b), qwen2-math (7b), qwen3:4b (thinks in its answer; qwen3:4b-instruct is in), JanusCoder 8B, Seed-Coder 8B Reasoning, Hy-MT2 1.8B
(wrong answers); rnj-1:8b (does not start); olmo2:13b and bonsai-2:27b (too big or too slow for 12 GB); phi:2.7b and granite-code:3b (do not start with this
server's memory setting); Qwen2.5-Math 1.5B (right once, wrong the second time); Qwen3-4B-Thinking (could not be downloaded).
Not tested, because the licence forbids or limits business use: Llama, Gemma 1 to 3, Falcon, EXAONE, Aya, Command R, Stable LM, Qwen2.5 3B, LFM and others.

| Model | Licence | GB | Result | Tool call | Tokens a second | Short answer |
|-|-|-|-|-|-|-|
| bonsai-2:2b | Apache-2.0 | 0.91 | answers | yes | 3.5 | 5 s |
| bonsai-2:4b | Apache-2.0 | 1.58 | useful | yes | 1.4 | 12 s |
| bonsai-2:9b | Apache-2.0 | 3.18 | useful | yes | 0.7 | 23 s |
| deepcoder:1.5b | MIT | 1.12 | answers | no | 37 | 7 s |
| deepscaler:1.5b | MIT | 3.56 | answers | no | 7.6 | 26 s |
| deepseek-r1:1.5b | MIT | 1.12 | answers | no | 35.3 | 3 s |
| deepseek-r1:7b | MIT | 4.68 | answers | no | 9.4 | 23 s |
| deepseek-r1:8b | MIT | 5.23 | answers | no | 7.8 | 20 s |
| dolphin-mistral:7b | Apache-2.0 | 4.11 | answers | no | 2.9 | 2 s |
| gemma4:12b | Apache-2.0 | 8.02 | useful | yes | 1.6 | 6 s |
| gemma4:e2b | Apache-2.0 | 4.59 | useful | yes | 12.7 | 1 s |
| gemma4:e4b | Apache-2.0 | 6.58 | useful | yes | 5 | 2 s |
| granite-code:8b | Apache-2.0 | 4.59 | answers | no | 3.5 | 2 s |
| granite3-dense:2b | Apache-2.0 | 1.6 | answers | no | 6.6 | 1 s |
| granite3-dense:8b | Apache-2.0 | 4.94 | answers | no | 2.6 | 4 s |
| granite3-moe:1b | Apache-2.0 | 0.82 | answers | no | 31.3 | 1 s |
| granite3-moe:3b | Apache-2.0 | 2.06 | answers | no | 22.9 | 1 s |
| granite3.1-dense:2b | Apache-2.0 | 1.57 | answers | no | 10.8 | 1 s |
| granite3.1-dense:8b | Apache-2.0 | 4.99 | answers | no | 3.1 | 4 s |
| granite3.1-moe:1b | Apache-2.0 | 1.42 | answers | no | 45.4 | 1 s |
| granite3.1-moe:3b | Apache-2.0 | 2.04 | answers | no | 17.7 | 1 s |
| granite3.2-vision:2b | Apache-2.0 | 2.44 | answers | no | 17.6 | 39 s |
| granite3.2:2b | Apache-2.0 | 1.55 | answers | no | 9.4 | 1 s |
| granite3.2:8b | Apache-2.0 | 4.94 | answers | no | 2.7 | 4 s |
| granite3.3:2b | Apache-2.0 | 1.55 | answers | no | 9.6 | 1 s |
| granite3.3:8b | Apache-2.0 | 4.94 | answers | no | 2.4 | 3 s |
| granite4.1:3b | Apache-2.0 | 2.1 | useful | yes | 4.9 | 2 s |
| granite4.1:8b | Apache-2.0 | 5.35 | useful | yes | 2.1 | 5 s |
| granite4.2:3b | Apache-2.0 | 2.24 | useful | yes | 9.6 | 6 s |
| granite4.2:8b | Apache-2.0 | 5.35 | useful | yes | 2 | 8 s |
| granite4:1b | Apache-2.0 | 3.27 | useful | yes | 0.5 | 21 s |
| granite4:1b-h | Apache-2.0 | 1.56 | useful | yes | 10.3 | 1 s |
| granite4:350m | Apache-2.0 | 0.71 | useful | yes | 2.8 | 4 s |
| granite4:3b | Apache-2.0 | 2.1 | useful | yes | 4.9 | 2 s |
| granite4:3b-h | Apache-2.0 | 1.94 | useful | yes | 4.1 | 2 s |
| bartowski/ai9stars_G9v3-3B-GGUF | Apache-2.0 | 1.9 | useful | yes | 4.1 | 2 s |
| bartowski/allenai_DR-Tulu2-4B-GGUF | Apache-2.0 | 2.74 | useful | yes | 4.1 | 4 s |
| bartowski/AminiTech_Soma-1X-lite-GGUF | Apache-2.0 | 1.24 | answers | no | 9.4 | 2 s |
| bartowski/Dolphin3.0-Qwen2.5-1.5B-GGUF | Apache-2.0 | 0.99 | answers | no | 12.8 | 1 s |
| bartowski/EuroLLM-9B-Instruct-GGUF | Apache-2.0 | 5.58 | answers | no | 1.6 | 3 s |
| bartowski/FrogNano-4B-2609-GGUF | MIT | 2.8 | useful | yes | 4 | 4 s |
| bartowski/InternScience_Agents-A1-4B-GGUF | Apache-2.0 | 2.88 | useful | yes | 3.7 | 4 s |
| bartowski/K2-Horizon-7B-GGUF | Apache-2.0 | 5.78 | useful | yes | 5.4 | 11 s |
| bartowski/Ling-3.0-tiny-GGUF | MIT | 4.92 | useful | yes | 6 | 2 s |
| bartowski/Lythri_Lythri-4B-A2B-GGUF | Apache-2.0 | 3.17 | answers | no | 20.7 | 5 s |
| bartowski/MiniCPM5-2B-GGUF | Apache-2.0 | 1.62 | useful | yes | 5.3 | 2 s |
| bartowski/Nanbeige_Nanbeige4.2-3B-GGUF | Apache-2.0 | 2.68 | useful | yes | 2.7 | 8 s |
| bartowski/occ-ai_OCC-4B-GGUF | Apache-2.0 | 2.8 | useful | yes | 4 | 4 s |
| bartowski/OLMoE-1B-7B-0924-Instruct-GGUF | Apache-2.0 | 4.21 | answers | no | 7.5 | 1 s |
| bartowski/Ornith-1.5-9B-GGUF | MIT | 5.91 | useful | yes | 2.1 | 8 s |
| bartowski/Phi-3.1-mini-128k-instruct-GGUF | MIT | 2.39 | answers | no | 3.7 | 1 s |
| bartowski/Qwen2.5-Math-7B-Instruct-GGUF | Apache-2.0 | 4.68 | answers | no | 8.5 | 89 s |
| bartowski/Spark-X2.6-4B-GGUF | Apache-2.0 | 2.62 | useful | yes | 4.2 | 2 s |
| bartowski/Tesslate_OmniCoder-9B-GGUF | Apache-2.0 | 5.91 | useful | yes | 2.2 | 7 s |
| bartowski/THUDM_GLM-4-9B-0414-GGUF | MIT | 6.17 | answers | no | 1.9 | 6 s |
| bartowski/THUDM_GLM-Z1-9B-0414-GGUF | MIT | 6.17 | answers | no | 6.1 | 26 s |
| bartowski/Zyphra_ZR1-1.5B-GGUF | MIT | 1.12 | answers | no | 35.2 | 3 s |
| ggml-org/InternVL3-2B-Instruct-GGUF | Apache-2.0 | 1.12 | useful | yes | 12.8 | 1 s |
| ggml-org/SmolLM3-3B-GGUF | Apache-2.0 | 1.92 | answers | no | 10.4 | 1 s |
| ibm-granite/granite-4.0-h-350m-GGUF | Apache-2.0 | 0.22 | answers | yes | 32.9 | 1 s |
| ibm-granite/granite-4.0-h-tiny-GGUF | Apache-2.0 | 4.23 | useful | yes | 6.8 | 2 s |
| lmstudio-community/AMD-OLMo-1B-SFT-DPO-GGUF | Apache-2.0 | 0.73 | answers | no | 15.2 | 1 s |
| lmstudio-community/OREAL-DeepSeek-R1-Distill-Qwen-7B-GGUF | Apache-2.0 | 4.68 | answers | no | 9.2 | 65 s |
| lmstudio-community/Qwen2.5-7B-Instruct-1M-GGUF | Apache-2.0 | 4.68 | useful | yes | 3 | 4 s |
| mradermacher/h2o-lightning-4b-GGUF | Apache-2.0 | 2.71 | useful | yes | 3.9 | 4 s |
| openbmb/MiniCPM-V-4.6-gguf | Apache-2.0 | 0.53 | useful | yes | 14 | 1 s |
| tencent/Hy-MT2-7B-GGUF | Apache-2.0 | 4.62 | answers | no | 2.2 | 2 s |
| unsloth/Apertus-8B-Instruct-2509-GGUF | Apache-2.0 | 5.06 | answers | no | 4.3 | 3 s |
| unsloth/GLM-4.6V-Flash-GGUF | MIT | 6.17 | answers | no | 1.2 | 3 s |
| unsloth/InternVL3-1B-Instruct-GGUF | Apache-2.0 | 0.49 | answers | no | 21.4 | 1 s |
| unsloth/Jan-nano-128k-GGUF | Apache-2.0 | 2.5 | answers | yes | 13.2 | 11 s |
| unsloth/Ministral-3-8B-Reasoning-2512-GGUF | Apache-2.0 | 5.2 | useful | yes | 2.8 | 3 s |
| unsloth/Seed-Coder-8B-Instruct-GGUF | MIT | 5.07 | answers | no | 1.9 | 2 s |
| internlm2:1.8b | Apache-2.0 | 1.11 | answers | no | 15.9 | 1 s |
| internlm2:7b | Apache-2.0 | 4.45 | answers | no | 4.2 | 2 s |
| llava:7b | Apache-2.0 | 4.73 | answers | no | 3.6 | 2 s |
| marco-o1:7b | Apache-2.0 | 4.68 | answers | no | 2.2 | 2 s |
| mathstral:7b | Apache-2.0 | 4.11 | answers | no | 2.4 | 1 s |
| mimo-v2.6:9b | MIT | 6.55 | useful | yes | 2.7 | 5 s |
| ministral-3:3b | Apache-2.0 | 2.95 | useful | yes | 7.2 | 1 s |
| ministral-3:8b | Apache-2.0 | 6.02 | useful | yes | 3 | 3 s |
| mistral-nemo:12b | Apache-2.0 | 7.07 | useful | yes | 3 | 4 s |
| mistral:7b | Apache-2.0 | 4.37 | useful | yes | 3.7 | 3 s |
| nemotron-3.5-bolt:e2b | Apache-2.0 | 4.09 | useful | yes | 11.5 | 1 s |
| notus:7b | MIT | 4.11 | answers | no | 3.3 | 2 s |
| nous-hermes2:10.7b | Apache-2.0 | 6.07 | answers | no | 1.9 | 2 s |
| olmo-3:7b | Apache-2.0 | 4.47 | answers | no | 8.5 | 36 s |
| olmo2:7b | Apache-2.0 | 4.47 | answers | no | 1.8 | 2 s |
| openchat:7b | Apache-2.0 | 4.11 | answers | no | 2.7 | 1 s |
| openthinker:7b | Apache-2.0 | 4.68 | answers | no | 8.8 | 44 s |
| ornith:9b | MIT | 5.63 | useful | yes | 2.2 | 8 s |
| phi3.5:3.8b | MIT | 2.18 | answers | no | 5.5 | 1 s |
| phi3:14b | MIT | 7.9 | answers | no | 1.5 | 3 s |
| phi3:3.8b | MIT | 2.18 | answers | no | 5.7 | 1 s |
| phi4-mini-reasoning:3.8b | MIT | 3.15 | answers | no | 10.3 | 30 s |
| phi4-mini:3.8b | MIT | 2.49 | answers | no | 11.3 | 3 s |
| qwen2-math:1.5b | Apache-2.0 | 0.93 | answers | no | 32.4 | 2 s |
| qwen2.5-coder:0.5b | Apache-2.0 | 0.4 | answers | no | 18.5 | 1 s |
| qwen2.5-coder:1.5b | Apache-2.0 | 0.99 | answers | no | 16.6 | 1 s |
| qwen2.5-coder:7b | Apache-2.0 | 4.68 | answers | no | 2.9 | 4 s |
| qwen2.5:0.5b | Apache-2.0 | 0.4 | answers | no | 21.4 | 1 s |
| qwen2.5:1.5b | Apache-2.0 | 0.99 | useful | yes | 13.3 | 1 s |
| qwen2.5:7b | Apache-2.0 | 4.68 | useful | yes | 3.1 | 4 s |
| qwen2.5vl:3b | Apache-2.0 | 3.2 | answers | no | 4.9 | 1 s |
| qwen2.5vl:7b | Apache-2.0 | 5.97 | answers | no | 2.3 | 2 s |
| qwen2:1.5b | Apache-2.0 | 0.93 | answers | no | 12.6 | 1 s |
| qwen2:7b | Apache-2.0 | 4.43 | useful | yes | 4.3 | 3 s |
| qwen3-vl:2b | Apache-2.0 | 1.89 | useful | yes | 30.3 | 6 s |
| qwen3-vl:2b-instruct | Apache-2.0 | 1.93 | useful | yes | 10.5 | 1 s |
| qwen3-vl:4b | Apache-2.0 | 3.34 | useful | yes | 13.2 | 14 s |
| qwen3-vl:4b-instruct | Apache-2.0 | 3.34 | useful | yes | 4.3 | 3 s |
| qwen3-vl:8b | Apache-2.0 | 6.19 | useful | yes | 8.1 | 33 s |
| qwen3-vl:8b-instruct | Apache-2.0 | 6.19 | useful | yes | 2.6 | 5 s |
| qwen3.5:0.8b | Apache-2.0 | 1.32 | useful | yes | 16.7 | 1 s |
| qwen3.5:2b | Apache-2.0 | 2.68 | useful | yes | 12.1 | 1 s |
| qwen3.5:4b | Apache-2.0 | 3.32 | useful | yes | 3.8 | 4 s |
| qwen3.5:9b | Apache-2.0 | 6.55 | useful | yes | 2.1 | 8 s |
| qwen3:0.6b | Apache-2.0 | 0.52 | answers | yes | 16.8 | 1 s |
| qwen3:1.7b | Apache-2.0 | 1.36 | useful | yes | 8.2 | 1 s |
| qwen3:4b-instruct | Apache-2.0 | 2.5 | useful | yes | 4.4 | 3 s |
| qwen3:8b | Apache-2.0 | 5.23 | useful | yes | 2.2 | 5 s |
| smollm2:1.7b | Apache-2.0 | 1.82 | answers | yes | 10.4 | 1 s |
| smollm2:360m | Apache-2.0 | 0.73 | answers | no | 7.2 | 1 s |
| smollm:1.7b | Apache-2.0 | 0.99 | answers | no | 15.4 | 1 s |
| smollm:360m | Apache-2.0 | 0.23 | answers | no | 56.5 | 1 s |
| yi-coder:9b | Apache-2.0 | 5.04 | answers | no | 3.1 | 3 s |
| yi:6b | Apache-2.0 | 3.48 | answers | no | 3.1 | 1 s |
| yi:9b | Apache-2.0 | 5.04 | answers | no | 2.1 | 2 s |
| zephyr:7b | MIT | 4.11 | answers | no | 3 | 2 s |
