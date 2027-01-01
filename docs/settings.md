# Settings

Generated from src/config/registry.ts by `npm run settings:docs`: change the table there, not this file.
`npm test` fails when the code reads a setting this table lacks, when a setting is read nowhere, or when this file or
`.env.example` is out of date.

Settings go in `.env` beside `package.json` on the PC or the server (a value already in the real environment wins); free
provider keys can also be pasted on the Models page. Never commit a `.env`, and never paste a secret into a chat or a document.

317 settings in use, 19 retired. 152 are read once at start by `src/config/` (Loader: yes):
a wrong value there stops the start with a message that names the setting. The others are read where they are used, so a
typo is not reported; new settings go through the loader (the test lets the others only shrink).

Default: used when the setting is unset; empty means off or none. Secret: a key, token, password or private address that
IMPEX never shows, logs or sends.

## Models and keys

| Setting | Default | Values | Where | Loader | What it does |
|-|-|-|-|-|-|
| `GROQ_API_KEY` (secret) |  | an API key | PC or server | yes | Key for Groq's free tier (console.groq.com): fast open models and speech-to-text; the first key to get. |
| `IMPEX_GROQ_MODEL` | `openai/gpt-oss-120b` | a model id | PC or server | yes | The Groq model tried first; the other free Groq models follow. |
| `GEMINI_API_KEY` (secret) |  | an API key | PC or server | yes | Key for Gemini's free tier, from aistudio.google.com/apikey; setting it switches Gemini on. |
| `IMPEX_GEMINI_MODEL` |  | a model id | PC or server | yes | Fix one Gemini model instead of letting IMPEX choose from its list. |
| `IMPEX_GEMINI_BASE_URL` | `https://generativelanguage.googleapis.com/v1beta/openai` | an http(s) URL | PC or server | yes | Address of Gemini's OpenAI-compatible API. |
| `CEREBRAS_API_KEY` (secret) |  | an API key | PC or server | yes | Key for Cerebras's free tier, from cloud.cerebras.ai; setting it switches Cerebras on. |
| `IMPEX_CEREBRAS_MODEL` |  | a model id | PC or server | yes | Fix one Cerebras model instead of letting IMPEX choose from its list. |
| `IMPEX_CEREBRAS_BASE_URL` | `https://api.cerebras.ai/v1` | an http(s) URL | PC or server | yes | Address of Cerebras's OpenAI-compatible API. |
| `MISTRAL_API_KEY` (secret) |  | an API key | PC or server | yes | Key for Mistral's free tier, from console.mistral.ai (the free Experiment plan); setting it switches Mistral on. |
| `IMPEX_MISTRAL_MODEL` |  | a model id | PC or server | yes | Fix one Mistral model instead of letting IMPEX choose from its list. |
| `IMPEX_MISTRAL_BASE_URL` | `https://api.mistral.ai/v1` | an http(s) URL | PC or server | yes | Address of Mistral's OpenAI-compatible API. |
| `OPENROUTER_API_KEY` (secret) |  | an API key | PC or server | yes | Key for OpenRouter's free tier, from openrouter.ai/keys; setting it switches OpenRouter on. |
| `IMPEX_OPENROUTER_MODEL` |  | a model id | PC or server | yes | Fix one OpenRouter model instead of letting IMPEX choose from its list (a concrete free model, never a router). |
| `IMPEX_OPENROUTER_BASE_URL` | `https://openrouter.ai/api/v1` | an http(s) URL | PC or server | yes | Address of OpenRouter's OpenAI-compatible API. |
| `NVIDIA_API_KEY` (secret) |  | an API key | PC or server | yes | Key for NVIDIA's free tier, from build.nvidia.com; setting it switches NVIDIA on. |
| `IMPEX_NVIDIA_MODEL` |  | a model id | PC or server | yes | Fix one NVIDIA model instead of letting IMPEX choose from its list. |
| `IMPEX_NVIDIA_BASE_URL` | `https://integrate.api.nvidia.com/v1` | an http(s) URL | PC or server | yes | Address of NVIDIA's OpenAI-compatible API. |
| `OLLAMA_MODEL` |  | a model id | PC or server | yes | One installed Ollama model to use, instead of discovering the installed ones. |
| `OLLAMA_BASE_URL` | `http://127.0.0.1:11434/v1` | an http(s) URL | PC or server | yes | Address of a local Ollama; setting it lets IMPEX discover the installed chat models. |
| `IMPEX_OVH_MODEL` |  | a model id | PC or server | yes | Fix one OVHcloud AI Endpoints model instead of letting IMPEX choose from its list. |
| `IMPEX_OVH_BASE_URL` | `https://oai.endpoints.kepler.ai.cloud.ovh.net/v1` | an http(s) URL | PC or server | yes | Address of OVHcloud AI Endpoints's OpenAI-compatible API. |
| `LLM7_API_KEY` (secret) |  | an API key | PC or server | yes | Optional LLM7 key: raises the limits of its open tier. |
| `IMPEX_LLM7_MODEL` |  | a model id | PC or server | yes | Fix one LLM7 model instead of letting IMPEX choose from its list. |
| `IMPEX_LLM7_BASE_URL` | `https://api.llm7.io/v1` | an http(s) URL | PC or server | yes | Address of LLM7's OpenAI-compatible API. |
| `IMPEX_POLLINATIONS_MODEL` |  | a model id | PC or server | yes | Fix one Pollinations model instead of letting IMPEX choose from its list. |
| `IMPEX_POLLINATIONS_BASE_URL` | `https://text.pollinations.ai/openai` | an http(s) URL | PC or server | yes | Address of Pollinations's OpenAI-compatible API. |
| `IMPEX_KILO_MODEL` |  | a model id | PC or server | yes | Fix one Kilo Gateway model instead of letting IMPEX choose from its list (a concrete free model, never a router). |
| `IMPEX_KILO_BASE_URL` | `https://api.kilo.ai/api/gateway` | an http(s) URL | PC or server | yes | Address of Kilo Gateway's OpenAI-compatible API. |
| `CLOUDFLARE_API_TOKEN` (secret) |  | an API key | PC or server | yes | Key for Cloudflare Workers AI's free tier, from dash.cloudflare.com (a free account; Workers AI > Use REST API > Create a token, and the account ID shown there); setting it switches Cloudflare Workers AI on. |
| `IMPEX_CLOUDFLARE_MODEL` |  | a model id | PC or server | yes | Fix one Cloudflare Workers AI model instead of letting IMPEX choose from its list. |
| `IMPEX_CLOUDFLARE_BASE_URL` | `https://api.cloudflare.com/client/v4/accounts/{account}/ai/v1` | an http(s) URL | PC or server | yes | Address of Cloudflare Workers AI's OpenAI-compatible API. |
| `ZAI_API_KEY` (secret) |  | an API key | PC or server | yes | Key for Z.ai's free tier, from z.ai (sign in, then API Keys); setting it switches Z.ai on. |
| `IMPEX_ZAI_MODEL` |  | a model id | PC or server | yes | Fix one Z.ai model instead of letting IMPEX choose from its list. |
| `IMPEX_ZAI_BASE_URL` | `https://api.z.ai/api/paas/v4` | an http(s) URL | PC or server | yes | Address of Z.ai's OpenAI-compatible API. |
| `IMPEX_ZEN_MODEL` |  | a model id | PC or server | yes | Fix one OpenCode Zen model instead of letting IMPEX choose from its list. |
| `IMPEX_ZEN_BASE_URL` | `https://opencode.ai/zen/v1` | an http(s) URL | PC or server | yes | Address of OpenCode Zen's OpenAI-compatible API. |
| `MEGANOVA_API_KEY` (secret) |  | an API key | PC or server | yes | Key for MegaNova's free tier, from meganova.ai (free registration, no card); setting it switches MegaNova on. |
| `IMPEX_MEGANOVA_MODEL` |  | a model id | PC or server | yes | Fix one MegaNova model instead of letting IMPEX choose from its list. |
| `IMPEX_MEGANOVA_BASE_URL` | `https://api.meganova.ai/v1` | an http(s) URL | PC or server | yes | Address of MegaNova's OpenAI-compatible API. |
| `REQUESTY_API_KEY` (secret) |  | an API key | PC or server | yes | Key for Requesty's free tier, from requesty.ai (free plan, no card); setting it switches Requesty on. |
| `IMPEX_REQUESTY_MODEL` |  | a model id | PC or server | yes | Fix one Requesty model instead of letting IMPEX choose from its list. |
| `IMPEX_REQUESTY_BASE_URL` | `https://router.requesty.ai/v1` | an http(s) URL | PC or server | yes | Address of Requesty's OpenAI-compatible API. |
| `VAAYA_API_KEY` (secret) |  | an API key | PC or server | yes | Key for Vaaya's free tier, from vaaya.ai/free-llm-api/key (no card; needs a GitHub account at least 90 days old); setting it switches Vaaya on. |
| `IMPEX_VAAYA_MODEL` |  | a model id | PC or server | yes | Fix one Vaaya model instead of letting IMPEX choose from its list. |
| `IMPEX_VAAYA_BASE_URL` | `https://vaaya.ai/api/llm/v1` | an http(s) URL | PC or server | yes | Address of Vaaya's OpenAI-compatible API. |
| `ORCAROUTER_API_KEY` (secret) |  | an API key | PC or server | yes | Key for OrcaRouter's free tier, from orcarouter.ai (no card; link a GitHub account in the profile); setting it switches OrcaRouter on. |
| `IMPEX_ORCAROUTER_MODEL` |  | a model id | PC or server | yes | Fix one OrcaRouter model instead of letting IMPEX choose from its list. |
| `IMPEX_ORCAROUTER_BASE_URL` | `https://api.orcarouter.ai/v1` | an http(s) URL | PC or server | yes | Address of OrcaRouter's OpenAI-compatible API. |
| `ZRO_API_KEY` (secret) |  | an API key | PC or server | yes | Key for Zro's free tier, from zro.moonmath.ai (free account, no card, no credit); setting it switches Zro on. |
| `IMPEX_ZRO_MODEL` |  | a model id | PC or server | yes | Fix one Zro model instead of letting IMPEX choose from its list. |
| `IMPEX_ZRO_BASE_URL` | `https://zro.moonmath.ai/v1` | an http(s) URL | PC or server | yes | Address of Zro's OpenAI-compatible API. |
| `MODELHOST_API_KEY` (secret) |  | name-of-the-server:password | PC or server | yes | Your own model server (docs/model-host.md): the line its setup command prints. |
| `POLLINATIONS_API_KEY` (secret) |  | an API key | PC or server | no | Optional Pollinations key for generate_image (it can then use the Z-Image Turbo model); without it the open tier is used. |
| `OPENAI_API_KEY` (secret) |  | an API key | PC or server | yes | OpenAI key for the ask_chatgpt tool, which OpenAI bills per call, so it stays off unless IMPEX_PAID_SERVICES names openai (E-85). |
| `CLOUDFLARE_ACCOUNT_ID` |  | a 32-character account ID | PC or server | yes | The Cloudflare account Workers AI runs in, shown on its Workers AI page and not a secret; with CLOUDFLARE_API_TOKEN it switches Cloudflare Workers AI on (ADR-0160). |
| `IMPEX_KEYLESS` | `on` | on \| off | PC or server | yes | The open endpoints that need no key (Kilo, OVHcloud, LLM7, Pollinations), tried last; off removes them. |
| `IMPEX_DISCOVER` | `on` | on \| off | PC or server | yes | Ask each provider for its model list at start-up and every six hours. |
| `IMPEX_MODEL_SCOUT` | `off` | on \| off | PC or server | yes | on: test every free model once a day and use only the ones that pass (meant for the server, ADR-0089). |
| `IMPEX_SCOUT_TRIAL` | `skip` | skip \| keep | PC or server | yes | Models a provider offers free for evaluation only (NVIDIA): skip them (the scout and the production chain leave them out) or keep them on purpose. |
| `IMPEX_SWITCH_AT` | `90` | an integer from 50 to 100 (percent) | PC or server | yes | Move to the next model when one has used this share of its minute or its day; 100 waits for the limit. |
| `IMPEX_MAX_WAIT_MIN` | `3` | an integer from 0 to 720 (minutes) | PC or server | yes | When every model is at its limit, how long one model call waits for the first to free up. |
| `IMPEX_MODEL_ORDER` |  | comma-separated provider ids: gemini, cerebras, custom, groq, cloudflare, mistral, openrouter, zai, vaaya, orcarouter, zro, meganova, requesty, nvidia, ollama, kilo, zen, ovh, llm7, pollinations | PC or server | yes | Providers to try first, in this order; the others follow in the default order. |
| `IMPEX_MODEL_EFFORT` | `low` | low \| medium \| high \| xhigh \| max | PC or server | yes | Reasoning effort asked of models that support it. |
| `IMPEX_MAX_TOKENS` | `16000` | an integer from 1 to 128000 | PC or server | yes | The longest reply one model call may write, in tokens. |
| `IMPEX_TIMEOUT_MS` | `120000` | an integer from 1000 to 600000 | PC or server | yes | How long one model call may take before the next model is tried, in milliseconds. |
| `IMPEX_OLLAMA_ONLY` | `0` | 1 \| 0 | PC or server | no | 1: use only the local Ollama models. |
| `IMPEX_OLLAMA_CONTEXT` | `auto` | auto \| 0 \| an integer from 4096 to 262144 (tokens) | PC or server | yes | The most context IMPEX asks Ollama for on a long request; auto decides by this computer's memory (an Ollama on another computer keeps its own), 0 always leaves Ollama's own setting. |
| `IMPEX_CUSTOM_BASE_URL` |  | an http(s) URL ending before /chat/completions | PC or server | yes | One more OpenAI-compatible provider (a local server or a hosted one): its address. |
| `IMPEX_CUSTOM_API_KEY` (secret) |  | an API key | PC or server | yes | Key for that provider; a local server needs none. |
| `IMPEX_CUSTOM_MODEL` |  | a model id | PC or server | yes | The model id that provider expects; required with IMPEX_CUSTOM_BASE_URL. |
| `IMPEX_CUSTOM_NAME` | `Custom` | a short name (letters, digits, spaces) | PC or server | yes | The name the window shows for that provider. |
| `IMPEX_CUSTOM_VISION` | `off` | on \| off | PC or server | yes | on when that model accepts pictures. |
| `IMPEX_CUSTOM_PRICE_IN` | `0` | USD per million input tokens (0 for free) | PC or server | yes | Its input price, so the daily budget counts it. |
| `IMPEX_CUSTOM_PRICE_OUT` | `0` | USD per million output tokens (0 for free) | PC or server | yes | Its output price, so the daily budget counts it. |
| `IMPEX_CUSTOM_MAX_OUTPUT` | `8192` | an integer from 256 to 128000 | PC or server | yes | The longest reply that model may write, in tokens. |
| `IMPEX_CUSTOM_HISTORY_CHARS` | `200000` | an integer from 4000 to 4000000 | PC or server | yes | The most conversation that model is sent, in characters. |
| `IMPEX_CUSTOM_PRIVATE` | `off` | on \| off | PC or server | yes | on when nobody but you sees what that provider is sent (a model on your own computer, not an address that passes requests on to a cloud model): it may then take your mail, contacts and customer records. |

## Money, time and size limits

| Setting | Default | Values | Where | Loader | What it does |
|-|-|-|-|-|-|
| `IMPEX_DAILY_BUDGET_USD` | `0` | a number greater than or equal to 0 | PC or server | yes | What IMPEX may spend on paid models in a day, apart from Claude Opus 5.6 and Sonnet 5.6, whose limits are fixed (ADR-0401); 0 keeps it free. |
| `IMPEX_PAID_SERVICES` |  | comma-separated: sms, elevenlabs, openai | PC or server | yes | Services billed per use that may run (ADR-0094, E-85); none by default, and a daily budget above 0 does not switch them on. |
| `IMPEX_TASK_BUDGET_USD` | `0.5` | a number greater than 0 | PC or server | yes | The most one task may spend on paid models. |
| `IMPEX_TASK_TIMEOUT_MS` | `0` | 0 (no limit) or an integer from 5000 to 86400000 | PC or server | yes | How long one task may run, in milliseconds; 0 means no limit and Michael stops it himself. |
| `IMPEX_MAX_STEPS` | `40` | an integer from 1 to 200 | PC or server | yes | Model calls in one round of a task, before it checks its limits and carries on. |
| `IMPEX_AUTO_CONTINUE` | `100000` | an integer from 0 to 100000 | PC or server | yes | How often a task may extend its round by itself; the default means it keeps going until done. |
| `IMPEX_COMPACT_CHARS` | `120000` | an integer from 10000 to 2000000 | PC or server | yes | A conversation longer than this, in characters, has its older part summarized. |
| `IMPEX_GOAL_ROUNDS` | `100` | an integer from 1 to 500 | PC or server | yes | Work sessions one background goal may use (ADR-0182: enough for a job of a day or more). |
| `IMPEX_GOAL_HOURS` | `72` | an integer from 1 to 720 | PC or server | yes | Wall-clock hours one background goal may work before it pauses and asks to be resumed; sessions that wait for free models count. |
| `IMPEX_GOAL_SESSION_MIN` | `120` | an integer from 10 to 720 | PC or server | yes | The longest one goal work session may run before the watchdog stops it and the next one carries on; a scheduled task stops after the same time and reports what it has. |
| `IMPEX_GOAL_PING_HOURS` | `6` | an integer from 1 to 168 | PC or server | yes | A long background goal sends one short progress text at most this often while it works (ADR-0222); its finish or a block is always sent. |
| `IMPEX_GOAL_CONCURRENCY` | `0` | an integer from 0 to 8 | PC or server | yes | How many background goals may work at the same time (ADR-0241); each has its own conversation, so they never share context. 0: as many as this computer's memory carries, 1 to 3 (ADR-0543). There is no limit on how many he may give: the others wait for their turn. |
| `IMPEX_MAINTENANCE_MIN` | `15` | minutes, 5 to 1440 | PC or server | yes | Minutes between two health checks of a healthy watched product. |
| `IMPEX_GOAL_BUDGET_USD` | `2` | a number greater than 0 | PC or server | yes | The most one background goal may spend on paid models. |
| `IMPEX_PROCESS_MAX_MIN` | `120` | minutes, 1 or more | PC or server | no | The longest a background process IMPEX started may run before it is stopped. |

## Autonomy and safety

| Setting | Default | Values | Where | Loader | What it does |
|-|-|-|-|-|-|
| `IMPEX_PROACTIVE` | `on` | on \| off | PC or server | yes | The proactive opportunity engine (ADR-0242): scores what IMPEX notices against a goal or watch he already has and tells him about the worthwhile ones, and it never starts work he did not ask for. |
| `IMPEX_MAINTENANCE` | `on` | on \| off | PC or server | yes | Product maintenance (ADR-0273): checks the products IMPEX delivered that he asked it to watch, and repairs a confirmed failure only under his standing permission for that product. |
| `IMPEX_AUTONOMY` | `ask` | ask \| auto \| full | PC or server | yes | How much IMPEX does without asking: ask confirms actions, auto asks only when a task that read web or email text wants a risky step, full never asks (ADR-0014, ADR-0087, ADR-0099). |
| `IMPEX_GRANTS` |  | comma-separated tool names | PC or server | yes | Reversible tools that run without asking at autonomy ask; consequential tools still ask. |
| `IMPEX_ASK` |  | comma-separated tool names | PC or server | yes | Tools that always ask first. |
| `IMPEX_OWN_GIT_OWNERS` |  | comma-separated Git account names | PC or server | yes | Git accounts besides the owner of IMPEX's own repository whose repositories count as his; a clone from any other account is third-party text (E-03). |
| `IMPEX_INITIATIVE` | `never` | never \| ask \| allow | PC or server | no | A reminder, task, goal or list item Michael did not ask for: refused and suggested instead, asked about, or created and told (ADR-0086). |
| `IMPEX_INITIATIVE_MAX` | `3` | an integer, 0 or more | PC or server | no | With IMPEX_INITIATIVE=allow, the most such items IMPEX gives itself in a day. |
| `IMPEX_PC_CONTROL` | `off` | on \| off | PC or server | yes | PC control tools: the whole desktop on Windows (ADR-0018); on a Mac and on the Linux server, headless commands and files. |
| `IMPEX_SERVER_CONTROL` | `off` | on \| off | server | no | on: the server's IMPEX may run commands on the server itself (server_shell) and use the headless PC tools there. |
| `IMPEX_MEMORY_LEARNING` | `auto` | auto \| explicit \| off | PC or server | yes | How IMPEX learns how you like to be answered (ADR-0135): auto also saves a correction you repeat; explicit only what you say outright ("always", "from now on"); off learns nothing. |
| `IMPEX_CROSS_PROJECT_LINKS` | `off` | on \| off | PC or server | yes | on: recalling a note also shows your own notes about other parts of your work that share a name or website with it (ADR-0259). |
| `IMPEX_SELF_IMPROVE` | `off` | on \| off | PC or server | yes | Reflection after tasks, the skill library, self-written tools and changes to IMPEX's own code (ADR-0019). |
| `IMPEX_CLAUDE_FIX` | `off` | on \| off | PC or server | no | on: IMPEX may hand a fix to Claude Code on this machine, which uses Michael's Claude plan. |
| `IMPEX_FENCE_PROXY` |  | off, or a proxy URL | server | no | Where commands and scripts IMPEX runs on the server may connect: off for nowhere, or a narrower proxy; unset, the service's egress proxy. |
| `IMPEX_VAULT_CHAT_UNLOCK` | `on` | on \| off | PC or server | yes | off: Telegram's /vault create and /vault unlock are refused, so the passphrase is typed in the IMPEX window only (Settings, Vault). |
| `IMPEX_VAULT_REMEMBER` |  | file | server | no | file: after a one-time remember, the server keeps the vault key in a 0600 file so connectors come back after a restart. |

## Window, local API and sign-in

| Setting | Default | Values | Where | Loader | What it does |
|-|-|-|-|-|-|
| `IMPEX_API_TOKEN` (secret) |  | 24 or more of letters, digits, _ . ~ - | PC or server | yes | The password of the window and the local API; npm run setup makes one. |
| `IMPEX_API_PORT` | `7700` | a port number from 1 to 65535 | PC or server | yes | The port of the window and the local API, on 127.0.0.1. |
| `IMPEX_ACCOUNT_URL` | `https://public.theimpex.duckdns.org` | off, or an HTTPS origin | PC | yes | Where the IMPEX account of the desktop app is kept (ADR-0424); off: no account, everything stays on this computer. |
| `IMPEX_LOGIN_EMAIL` (secret) |  | an email address | server | no | Email-and-password sign-in to the hosted window: the address. |
| `IMPEX_LOGIN_HASH` (secret) |  | scrypt$salt$hash (base64url) | server | no | Email-and-password sign-in to the hosted window: the password's scrypt hash. |
| `IMPEX_TRUST_PROXY` |  | cloudflare \| xff \| none | PC or server | yes | Which proxy in front of this machine to believe for the sign-in lock-out's client address; unset, none (IMPEX_TUNNEL=on means cloudflare). |
| `IMPEX_HTTP_HOSTS` |  | comma-separated host names, or * | PC or server | yes | More names the window and API answer to (E-449, against DNS rebinding); this computer's name, IP addresses and the IMPEX_PUBLIC_URL host always work; * turns the check off. |
| `IMPEX_WINDOW_CHECK` | `on` | on \| off | PC or server | yes | on: once IMPEX knows its window, a program or browser tab here that has only the sign-in code may look and stop, not give orders (ADR-0408); off, or for a phone on IMPEX_TUNNEL: the code is enough, except to spend money. |
| `IMPEX_TUNNEL` | `off` | on \| off | PC or server | yes | on: a Cloudflare quick tunnel gives this copy a public address for the phone when it has no fixed one (ADR-0035). |
| `IMPEX_APP_BROWSER` |  | chrome | PC | no | chrome: show the window in Chrome instead of Edge. |
| `IMPEX_DESKTOP_APP` | `on` | on \| off | PC | no | off: open IMPEX in a browser window instead of the desktop app. |
| `IMPEX_DESKTOP_NOTIFY` | `on` | on \| off | PC | yes | A Windows notification when IMPEX has something to say and its window is closed. |
| `IMPEX_AUTO_RESTART` | `off` | on \| off | PC | no | on: the desktop app restarts IMPEX on new code by itself, instead of on Check for updates. |
| `IMPEX_NODE` | `node` | a path to node | PC | no | The Node.js the desktop app starts IMPEX with. |
| `IMPEX_WEB_PUBLISH_URL` |  | an HTTPS origin | PC | yes | The server address the desktop updater publishes the shared web app to; needs IMPEX_SYNC_HOST and IMPEX_SYNC_KEY. |
| `IMPEX_WEB_PUBLISH_DIR` | `/home/ubuntu/impex` | a folder on the server | PC | no | Where IMPEX lives on that server. |
| `IMPEX_OWNER_NAME` |  | a name | PC or server | yes | What IMPEX calls the person it works for, in a copy that is not Michael's (left out in his own): the downloaded Windows app and the device install set it. |

## Telegram, email, SMS and push

| Setting | Default | Values | Where | Loader | What it does |
|-|-|-|-|-|-|
| `IMPEX_NOTIFY_RATE` | `8` | an integer from 1 to 200 | PC or server | yes | Pushes to Michael an hour before the rest wait for one summary (ADR-0240); urgent alerts, approvals and reminders are never limited. |
| `IMPEX_DAILY_SUMMARY` |  | 24-hour time, e.g. 08:00 | PC or server | yes | Send a daily summary of what IMPEX did and noticed at this time (ADR-0240); off when unset, and his own words ("send me a daily summary at 8") replace it. |
| `IMPEX_WEEKLY_SUMMARY` |  | a weekday and a time, e.g. mon 08:00 | PC or server | yes | Send a weekly summary on this day and time (ADR-0240); off when unset, and his own words replace it. |
| `TELEGRAM_BOT_TOKEN` (secret) |  | a bot token from @BotFather | PC or server | yes | The Telegram bot IMPEX answers through. |
| `IMPEX_TELEGRAM_CHAT_IDS` (secret) |  | comma-separated numeric chat ids | PC or server | yes | The chats the bot answers; empty, it only tells each sender their own id (ADR-0103). |
| `IMPEX_TELEGRAM_ROLE` |  | primary \| standby | PC or server | no | Two copies with one bot (ADR-0086): unset, the server answers and a PC with IMPEX_SYNC_HOST stands by. |
| `IMPEX_SCHEDULE_TO_TELEGRAM` | `off` | on \| off | PC or server | no | on: every scheduled result goes to Telegram too, not only reminders. |
| `IMPEX_LOCK_DIR` | `~/.impex` | a folder | PC or server | no | Folder outside the project for the lock that keeps one Telegram listener per bot on this machine and, on the PC, a second copy of what the paid Claude models have cost. |
| `GMAIL_CLIENT_ID` (secret) |  | an OAuth client id | PC or server | yes | Gmail tools: a Google Cloud OAuth client of type Desktop app; then run npm run gmail:auth. |
| `GMAIL_CLIENT_SECRET` (secret) |  | an OAuth client secret | PC or server | yes | Gmail tools: that client's secret. |
| `GMAIL_REFRESH_TOKEN` (secret) |  | a refresh token | PC or server | yes | Gmail tools: the token npm run gmail:auth prints. |
| `IMPEX_GOOGLE_CLIENT_ID` (secret) |  | an OAuth client id | PC or server | no | Browser sign-in for Google Account: a Web application client with /oauth/google/callback on your IMPEX address (or enter it on the setup page). |
| `IMPEX_GOOGLE_CLIENT_SECRET` (secret) |  | an OAuth client secret | PC or server | no | Browser sign-in for Google Account: that client's secret. |
| `IMPEX_EMAIL_ADDRESS` (secret) |  | an email address | PC or server | yes | IMPEX's own address for the email interface; unset, <account>+impex@<domain>. |
| `IMPEX_EMAIL_ALLOW` (secret) |  | comma-separated email addresses | PC or server | yes | Who may give IMPEX work by email; unset, only the Gmail account itself. |
| `IMPEX_OWNER_EMAILS` (secret) |  | comma-separated email addresses | PC or server | yes | Michael's own email addresses: "send me", "email me" and "cc me" after IMPEX read outside text go only to these or a connected Gmail account (E-131); unset, only the connected Gmail accounts. |
| `IMPEX_FEEDBACK_EMAIL` (secret) |  | an email address | PC or server | yes | Where `npm run feedback:mail` sends the digests of wishes people texted the public IMPEX (ADR-0172), from the Gmail account; unset, nothing is sent and the digests wait. |
| `IMPEX_FEEDBACK_SPOOL` | `<IMPEX_DATA_DIR>/public/feedback-spool` | a folder | PC or server | yes | The folder the public service writes feedback digests into (its IMPEX_PUBLIC_FEEDBACK_SPOOL); `npm run feedback:mail` reads it. |
| `IMPEX_EMAIL_ALERTS` | `on` | on \| off | PC or server | no | Important new mail becomes a banner (ADR-0059); off stops it. |
| `TWILIO_ACCOUNT_SID` (secret) |  | the Account SID (starts with AC) | PC or server | yes | Outbound SMS through Twilio, which bills per message (see IMPEX_PAID_SERVICES). |
| `TWILIO_AUTH_TOKEN` (secret) |  | the auth token | PC or server | yes | Outbound SMS: the Twilio auth token. |
| `TWILIO_FROM` (secret) |  | a phone number with country code, e.g. +15551234567 | PC or server | yes | Outbound SMS: your Twilio number. |
| `IMPEX_SMS_TO` (secret) |  | a phone number with country code, e.g. +15551234567 | PC or server | yes | Outbound SMS: your own mobile number. |
| `IMPEX_QUIET_HOURS` |  | 24-hour start-end, e.g. 22:00-07:00 | PC or server | yes | Quiet hours: progress texts and background results wait for the morning and arrive as one summary, never reminders, alerts or replies, and Michael's own words in any chat ("quiet hours 10pm to 7am") replace this. |
| `IMPEX_IMESSAGE_URL` | `https://theimpex.duckdns.org` | off, or an HTTPS origin | PC or server | yes | The IMPEX iMessage line that reminders reach your linked phone through (ADR-0519); off: no iMessage reminders. |
| `IMPEX_NTFY_TOPIC` (secret) |  | a long random topic name (letters, digits, - and _) | PC or server | yes | A private ntfy topic: free push notifications to the phone. |

## Voice

| Setting | Default | Values | Where | Loader | What it does |
|-|-|-|-|-|-|
| `IMPEX_VOICE` | `on` | on \| off | PC or server | yes | Speech in and out: Groq's Whisper and speech model, or the browser's voice. |
| `IMPEX_CALLS` | `on` | on \| off | PC or server | yes | Live voice calls: "call me" on the owner's iMessage line gets a one-time link to a call page on IMPEX_PUBLIC_URL, and works only where that address is set (ADR-0320). |
| `IMPEX_STT_MODEL` | `whisper-large-v3` | a speech-to-text model id | PC or server | yes | Groq's speech-to-text model. |
| `IMPEX_TTS_MODEL` | `canopylabs/orpheus-v1-english` | a text-to-speech model id | PC or server | yes | Groq's speech model; accept its terms once in the Groq console. |
| `IMPEX_TTS_VOICE` | `troy` | a voice name | PC or server | yes | The voice of Groq's speech model. |
| `IMPEX_LOCAL_STT_URL` |  | a loopback http(s) URL | PC or server | yes | A local whisper.cpp-style transcription server on this machine, used before Groq. |
| `IMPEX_LOCAL_STT_MODEL` | `whisper` | a model name | PC or server | yes | The model name that local server expects. |
| `ELEVENLABS_API_KEY` (secret) |  | an API key | PC or server | yes | The ElevenLabs studio voice; it can bill beyond its free allowance, so it stays off unless IMPEX_PAID_SERVICES names elevenlabs. |
| `ELEVENLABS_VOICE_ID` |  | a voice id | PC or server | yes | Which ElevenLabs voice. |
| `IMPEX_KOKORO_PORT` | `7790` | a port number | PC or server | no | Local port of the Kokoro voice server, used when data/kokoro is installed. |
| `IMPEX_EDGE_VOICE` | `en-US-AvaMultilingualNeural` | an Edge voice name, or off | PC or server | no | The online voice scripts/speak.py asks first, so Microsoft gets the words it speaks (private ones are kept back, E-1481). |
| `IMPEX_MAGPIE_VOICE` |  | off | PC or server | no | off: scripts/speak.py never tries NVIDIA's Magpie voice, even with NVIDIA_API_KEY set. |

## Tools, automations and storage

| Setting | Default | Values | Where | Loader | What it does |
|-|-|-|-|-|-|
| `IMPEX_SESSION_LOG` | `on` | on \| off | PC or server | yes | on: your own chats are recorded (secrets and other people's contacts masked) and reviewed for defects when they end; local only (ADR-0185). |
| `IMPEX_SESSION_IDLE_MIN` | `30` | an integer from 5 to 1440 | PC or server | yes | A conversation is over, and reviewed, after this many quiet minutes (or at /new). |
| `IMPEX_SESSION_REPORTS_DIR` | `<IMPEX_DATA_DIR>/session-reports` | a folder | PC or server | yes | Where conversation records, reviews and findings are kept; the executive controller reads findings.json from here. |
| `IMPEX_DATA_DIR` | `./data` | a directory path | PC or server | yes | Where IMPEX keeps its state: memory, schedules, logs, keys. |
| `IMPEX_BACKUP_DIR` | `<IMPEX_DATA_DIR>/backups` | a folder | PC or server | yes | Where backups of what IMPEX knows are kept (ADR-0419); another disk is safer. |
| `IMPEX_DAILY_BACKUP` | `on` | on \| off | PC or server | yes | A backup once a day while IMPEX runs; the last 7 stay, and one a week for 4 weeks before them, at most 200 MB together, none while less than 2 GB are free. |
| `IMPEX_MCP_CONFIG` | `./impex.mcp.json` | a file path | PC or server | yes | The MCP servers IMPEX may start (see impex.mcp.example.json). |
| `IMPEX_LOG_LEVEL` | `info` | debug \| info \| warn \| error | PC or server | yes | How much goes to data/log.jsonl. |
| `IMPEX_TIMEZONE` |  | an IANA zone, e.g. America/New_York | PC or server | yes | Michael's time zone for schedules and dates; unset, the machine's (New York on a UTC server). |
| `IMPEX_SHORTCUT_SIGNER` | `https://sign.shortcuty.app/api/v1/sign` | an https URL or off | PC or server | yes | The free service that signs iPhone shortcuts, since an iPhone takes no unsigned file (ADR-0384); it sees their words, without the numbers, addresses and keys IMPEX recognizes. off: only words for Apple's own builder. |
| `IMPEX_CALENDAR_ICS` (secret) |  | your calendar's private iCal (https) address | PC or server | yes | Michael's calendar, read-only, through its private iCal address. |
| `IMPEX_MEETING_ALERTS` | `off` | on \| off | PC or server | no | on: a heads-up before each calendar event (Michael turned these off on 2026-11-25). |
| `IMPEX_MEETING_LEAD_MIN` | `15` | minutes | PC or server | no | How long before an event that heads-up comes. |
| `IMPEX_HEALTH` | `on` | on \| off | PC or server | no | The daily health check, which writes only when something needs attention (ADR-0070); off stops it. |
| `IMPEX_ALERT_MUTE` |  | comma-separated subjects | PC or server | no | Subjects that never raise an alert; a message cannot lift these (ADR-0107). |
| `IMPEX_INTERNAL_BROWSER` | `on` | on \| off | PC or server | no | off: a browser MCP server starts its own browser instead of IMPEX's internal one. |
| `IMPEX_BROWSER_PATH` |  | a browser executable | PC or server | no | The Chrome, Edge or Chromium IMPEX's browser runs; unset, the first one found. |
| `IMPEX_WORKSPACE_BROWSERS` |  | an integer from 1 to 8 | PC or server | no | How many workspace browsers may be open at once; unset, 2 (1 on a server without a display). |
| `IMPEX_WORKSPACE_PROXY` |  | a proxy URL | PC or server | no | The proxy the workspace browser's own guard proxy forwards to; unset, this process's egress proxy. |
| `IMPEX_WORKSPACE_IMAGE` |  | a container image pinned with @sha256 | PC or server | no | Container image for sandboxed workspace runs that need more than node --permission. |
| `IMPEX_ENGINEERING_NODE_IMAGE` |  | a Docker image pinned with @sha256 | PC or server | no | The pinned local Docker Node image for the engineering workspace's Node checks. |
| `IMPEX_NPM_CACHE` | `/tmp/impex-npm-cache-<uid>` | a folder | server | no | The npm cache of commands run inside the server's fence. |
| `GITHUB_TOKEN` (secret) |  | a GitHub token | PC or server | no | Optional: raises github_search's hourly limit. |
| `CLAUDE_CODE_OAUTH_TOKEN` (secret) |  | a Claude Code sign-in token | PC or server | no | Claude Code's sign-in for IMPEX_CLAUDE_FIX, passed to that child process only. |
| `CODEX_HOME` | `~/.codex` | a folder | PC | no | Where the Codex CLI keeps its sessions; the executive controller reads its plan usage there. |

## PC and server together

| Setting | Default | Values | Where | Loader | What it does |
|-|-|-|-|-|-|
| `IMPEX_SYNC_HOST` (secret) |  | an SSH destination, user@host | PC | no | The server, for memory sync, its schedule, cloud_do, cloud goals and the bridge. |
| `IMPEX_SYNC_KEY` |  | a path to an SSH key file | PC | no | The SSH private key file on this PC for that link. |
| `IMPEX_SYNC_DIR` | `/home/ubuntu/impex/data` | a folder on the server | PC | no | IMPEX's data folder on the server. |
| `IMPEX_PUBLIC_URL` |  | an HTTPS origin | server | yes | The server's own public address; set only on the always-on server, it marks that copy as the server. |
| `IMPEX_SITES_URL` |  | an HTTPS origin | PC | yes | The address websites published from the PC appear under; unset, the server's built-in address. |
| `IMPEX_PC_TOKEN` (secret) |  | the PC's API token | server | no | Lets the server reach the PC through the bridge (pc_do, ADR-0057). |
| `IMPEX_BRIDGE` | `on` | on \| off | PC | no | off: the PC does not open the SSH tunnel through which the server reaches it. |
| `IMPEX_SCHEDULE_ON_SERVER` | `on` | on \| off | PC | no | off: this PC keeps its own schedule instead of the server's. |

## Business

| Setting | Default | Values | Where | Loader | What it does |
|-|-|-|-|-|-|
| `IMPEX_BUSINESS_OS` | `off` | on \| off | PC or server | no | on: run the businesses activated on /business (ADR-0091); set it on one computer only. |

## Server network fence (deploy units)

| Setting | Default | Values | Where | Loader | What it does |
|-|-|-|-|-|-|
| `IMPEX_EGRESS_ALLOW` |  | comma-separated hosts | deploy unit | no | Hosts the server's egress proxy always lets through (model providers, Telegram, Gmail). |
| `IMPEX_EGRESS_DENY` |  | comma-separated hosts | deploy unit | no | Hosts, and their subdomains, the egress proxy always refuses, such as paid APIs. |
| `IMPEX_EGRESS_PUBLIC` |  | 1 | deploy unit | no | 1: any other host whose every address is public is allowed too, so IMPEX reads the web with the PC off. |
| `IMPEX_RELAY_PORT` | `3128` | a port number | deploy unit | no | Loopback port of the relay in front of the egress proxy's socket. |
| `IMPEX_RELAY_SOCKET` | `/run/impex-egress.sock` | a socket path | deploy unit | no | The egress proxy socket that relay forwards to. |

## Public service (.env.public)

| Setting | Default | Values | Where | Loader | What it does |
|-|-|-|-|-|-|
| `IMPEX_PUBLIC_ACCOUNT_KEY` (secret) |  | 64 hex digits | .env.public | no | Encryption key of the accounts database; required, and kept with the encrypted backups. |
| `IMPEX_PUBLIC_ORIGIN` |  | an HTTPS origin | .env.public | no | The public service's own address; required. |
| `IMPEX_PUBLIC_PORT` | `7710` | a port number | .env.public | no | Its loopback port. |
| `IMPEX_PUBLIC_DB` | `data/public/accounts.sqlite` | a file path | .env.public | no | The accounts database. |
| `IMPEX_BILLING_DB` | `<IMPEX_PUBLIC_DB>.billing` | a file path | .env.public | no | The billing firewall's database. |
| `IMPEX_BILLING_ADMIN_TOKEN` (secret) |  | a long random token | .env.public | no | Token of the billing admin endpoints, also passed to the broker. |
| `IMPEX_PUBLIC_BILLING_BROKER` |  | 1 | .env.public | no | 1: sign-up emails and billing checks go through the free broker. |
| `IMPEX_PUBLIC_DAILY_CHAT` | `100` | an integer from 1 to 100000 | .env.public | no | Chat messages one account may send in a day. |
| `IMPEX_PUBLIC_PROVIDERS` |  | a file path | .env.public | no | The owner's reviewed provider-terms file; without it public AI stays off (ADR-0096). |
| `IMPEX_PUBLIC_MODEL_BROKER` |  | 1 | .env.public | no | 1: public AI calls go through the model broker, which checks each one again (ADR-0100). |
| `IMPEX_MAIL` | `off` | on or off | .env.public | no | on gives public accounts mailboxes and mail tools, and the inbound route also needs its secret (ADR-0171). |
| `IMPEX_MAIL_DOMAIN` | `impex.dpdns.org` | a domain name | .env.public | no | The domain of account addresses (name@domain). |
| `IMPEX_MAIL_INBOUND_SECRET` (secret) |  | 32 or more random characters | .env.public | no | The bearer secret the Cloudflare Worker sends to the inbound route, which does not exist without it. |
| `IMPEX_MAIL_INBOUND_SECRET_NEXT` (secret) |  | 32 or more random characters | .env.public | no | A second accepted secret, so the Worker's secret can be replaced without a gap. |
| `IMPEX_MAIL_MAX_BYTES` | `15728640` | an integer up to 26214400 | .env.public | no | Largest raw inbound message accepted (Cloudflare's own limit is 25 MiB). |
| `IMPEX_MAIL_ACCOUNT_MB` | `50` | an integer from 1 to 4096 | .env.public | no | Mailbox storage per account, in megabytes. |
| `IMPEX_MAIL_SEND` | `off` | broker or off | .env.public | no | broker sends outgoing mail through the billing broker's mail route, and off leaves reading and drafting only. |
| `IMPEX_MAIL_SEND_ACCOUNTS` |  | comma-separated account ids | .env.public | no | Only these accounts may send email (the rest keep reading and drafting), and unset lets every account send once sending is on. |
| `IMPEX_MAIL_PHOTON_PROJECT_ID` |  | pho_prj_ followed by an id | .env.public | no | The Photon project that holds the email domain; with a webhook secret it turns on the signed Photon mail route (ADR-0178). |
| `IMPEX_MAIL_PHOTON_WEBHOOK_SECRET` (secret) |  | whsec_ followed by base64 | .env.public | no | Signing secret of the Photon webhook destination for email events; the route does not exist without it. |
| `IMPEX_MAIL_PHOTON_WEBHOOK_SECRET_NEXT` (secret) |  | whsec_ followed by base64 | .env.public | no | A second accepted signing secret, so the destination's secret can be rotated without a gap. |
| `IMPEX_MAIL_PHOTON_DOMAIN` |  | a domain name | .env.public | no | The domain connected to Photon when it is a subdomain of IMPEX_MAIL_DOMAIN; mail to name@that-domain reaches name's mailbox. |
| `IMPEX_MAIL_SEND_PER_USER_DAY` | `10` | an integer from 1 to 1000 | .env.public | no | Messages one account may send per UTC day. |
| `IMPEX_MAIL_SEND_DAY` | `80` | an integer from 1 to 100000 | .env.public | no | Messages all accounts together may send per UTC day (Brevo, if enabled, is also limited by its shared pool of 280 and Photon by IMPEX_BROKER_PHOTON_MAIL_DAY_UNITS). |
| `IMPEX_MAIL_SEND_MONTH` | `2400` | an integer from 1 to 1000000 | .env.public | no | Messages all accounts together may send per 30 days (Brevo Free has no monthly cap). |
| `IMPEX_PUBLIC_MEMORY_MAX_MB` | `180` | an integer from 1 to 65536 | .env.public | no | The service's memory limit in MB, which its own memory reading is measured against. |
| `IMPEX_PUBLIC_ADMIN_TOKEN` (secret) |  | 32 or more characters | .env.public | no | Operator token for /admin, which shows counts only. |
| `IMPEX_PUBLIC_BACKUP_DIR` |  | a folder | .env.public | no | Folder for the nightly encrypted backups (the newest 7 are kept). |
| `IMPEX_PUBLIC_FEEDBACK` |  | 1 | .env.public | no | 1: wishes people text IMPEX for something new are written down and mailed to the owner as a capped digest (ADR-0172); needs the owner side below to deliver. |
| `IMPEX_PUBLIC_FEEDBACK_SPOOL` | `<folder of IMPEX_PUBLIC_DB>/feedback-spool` | a folder | .env.public | no | Where the public service drops each digest; the owner's side (npm run feedback:mail) turns every file into one email. |
| `IMPEX_PUBLIC_FEEDBACK_DIGEST` | `first-then-daily` | first-then-daily \| daily \| each | .env.public | no | How often the owner is mailed: the first wish of the UTC day at once and the rest as one digest after midnight, only that digest, or one email per new wish. |
| `IMPEX_PUBLIC_FEEDBACK_MAX_EMAILS` | `3` | an integer from 1 to 24 | .env.public | no | The most feedback emails the owner gets in a UTC day, whatever the digest mode. |
| `IMPEX_PUBLIC_TRUST_PROXY` |  | 1 | .env.public | no | 1: believe the client address the proxy in front forwards. |
| `IMPEX_PUBLIC_IMESSAGE` | `off` | off \| operator \| public | .env.public | no | The public iMessage line (ADR-0112, ADR-0283): operator admits only IMPEX_PUBLIC_IMESSAGE_TEST_HANDLES, and public opens Start IMPEX to visitors. |
| `IMPEX_PUBLIC_CALLS` | `on` | on \| off | .env.public | no | Live voice calls on the public iMessage line: "call me" gets a one-time link to the /call page of IMPEX_PUBLIC_ORIGIN (ADR-0345). |
| `IMPEX_PUBLIC_LANDING_ORIGIN` |  | an HTTPS origin | .env.public | no | Where the iMessage landing page is served when it is not IMPEX_PUBLIC_ORIGIN; accepted only for Start IMPEX (ADR-0112). |
| `IMPEX_PUBLIC_IMESSAGE_VERIFIED` |  | 1 | .env.public | no | 1: the operator checked Photon billing, the fallback and a real round trip, and public iMessage refuses to start without it. |
| `IMPEX_PUBLIC_IMESSAGE_CAPACITY` | `25` | an integer from 1 to 25 | .env.public | no | Seats the iMessage line may hold at once, unpaired ones included. |
| `IMPEX_PUBLIC_IMESSAGE_TEST_HANDLES` (secret) |  | comma-separated phone numbers with country code | .env.public | no | Operator mode: the only phones that may start the iMessage line. |
| `IMPEX_PUBLIC_PHOTON_PROJECT_ID` |  | pho_prj_ followed by an id | .env.public | no | The iMessage line's own Photon Beta project, never the owner's project. |
| `IMPEX_PUBLIC_PHOTON_API_KEY` (secret) |  | a project API key | .env.public | no | Key of the line's Photon project (assignments read and write, messages send). |
| `IMPEX_PUBLIC_PHOTON_WEBHOOK_SECRET` (secret) |  | whsec_ followed by base64 | .env.public | no | Signing secret of the line project's webhook at /photon/public-webhook. |
| `IMPEX_PUBLIC_INSTALLER` |  | a file path | .env.public | no | The Windows installer served at /download/windows. |
| `IMPEX_PUBLIC_WA_SECRET` (secret) |  | the Meta app secret | .env.public | no | WhatsApp for the public service (Meta Cloud API): the app secret; set all five IMPEX_PUBLIC_WA_ settings or none. |
| `IMPEX_PUBLIC_WA_VERIFY_TOKEN` (secret) |  | a token | .env.public | no | WhatsApp for the public service: the webhook verify token. |
| `IMPEX_PUBLIC_WA_NUMBER_ID` |  | a numeric id | .env.public | no | WhatsApp for the public service: the phone number id. |
| `IMPEX_PUBLIC_WA_VERSION` |  | an API version, e.g. v21.0 | .env.public | no | WhatsApp for the public service: the Graph API version. |
| `IMPEX_PUBLIC_WA_WABA_ID` |  | a numeric id | .env.public | no | WhatsApp for the public service: the business account id. |
| `IMPEX_PUBLIC_WA_DISPLAY_NUMBER` (secret) |  | a phone number with country code | .env.public | no | WhatsApp for the public service: the sender number shown to users. |
| `IMPEX_PUBLIC_WA_EMERGENCY_STOP` |  | 1 | .env.public | no | 1: WhatsApp sending stays halted, as after a billable status. |

## Free broker (its systemd environment)

| Setting | Default | Values | Where | Loader | What it does |
|-|-|-|-|-|-|
| `IMPEX_BROKER_TTS_MODEL` | `@cf/deepgram/aura-1` | @cf/deepgram/aura-1, @cf/deepgram/aura-2-en or @cf/myshell-ai/melotts | broker | no | The Cloudflare voice for the public call page (ADR-0176); aura-1 costs about 1,364 of the free 10,000 daily Neurons per 1,000 characters, and speech gets 40% of the pool. |
| `IMPEX_BROKER_TTS_VOICE` | `asteria` | an Aura speaker name, such as asteria, luna or thalia | broker | no | Which Aura voice the public call page speaks with. |
| `IMPEX_BROKER_GEMINI_VOICE` | `Kore` | one of Google's voice names, such as Kore, Puck or Aoede; off | broker | no | The voice of the public number where the broker has a Gemini key and no Cloudflare token (ADR-0531): Google's free text-to-speech reads voice notes and call answers. off: no text goes to Google to be spoken. |
| `IMPEX_BROKER_KEYLESS` |  | provider ids, comma separated (e.g. kilo,horde,pollinations) | broker | no | Open endpoints the broker may use for public AI (ADR-0175); off by default, and the reviewed provider file must still list each as allowed. |
| `IMPEX_BROKER_CLOUDFLARE_ACCOUNT_ID` |  | a 32-character account ID | broker | no | The broker's own Cloudflare account for public AI, with IMPEX_BROKER_CLOUDFLARE_API_TOKEN (ADR-0160). |
| `IMPEX_BROKER_SUBJECT_KEY` (secret) |  | 64 hex digits | broker | no | Key the broker derives its per-person subjects with; required. |
| `IMPEX_BROKER_ADMIN_TOKEN` (secret) |  | 64 hex digits | broker | no | Token of the broker's admin control. |
| `IMPEX_BROKER_BREVO_KEY` (secret) |  | an API key | broker | no | Brevo key for sign-up emails; with it the other three IMPEX_BROKER_BREVO_ settings are required. |
| `IMPEX_BROKER_BREVO_SENDER` (secret) |  | an email address | broker | no | The sender of those emails. |
| `IMPEX_BROKER_BREVO_ACCOUNT_ID` |  | a numeric id | broker | no | The Brevo account the key must belong to. |
| `IMPEX_BROKER_BREVO_KEY_SHA256` (secret) |  | 64 hex digits | broker | no | SHA-256 of the Brevo key, so a swapped key is refused. |
| `IMPEX_BROKER_BREVO_MAIL` | `off` | on \| off | broker | no | Lets public accounts send mail through Brevo's transactional API (ADR-0177); it also needs the terms reference, the domain and evidence for operation send-email in the same pool as the sign-up codes. |
| `IMPEX_BROKER_BREVO_MAIL_DOMAIN` |  | a domain name | broker | no | The Brevo-authenticated domain every From address must be on (impex.dpdns.org). |
| `IMPEX_BROKER_BREVO_MAIL_KEY` (secret) |  | an API key | broker | no | Optional separate Brevo key for user mail; without it the sign-up key is used. |
| `IMPEX_BROKER_BREVO_MAIL_KEY_SHA256` (secret) |  | 64 hex digits | broker | no | SHA-256 of the separate mail key; required with it. |
| `IMPEX_BROKER_BREVO_MAIL_HEADROOM` | `100` | an integer from 0 to 280 | broker | no | Daily sends of the shared pool kept for sign-up and reset codes; user mail stops before them. |
| `IMPEX_BROKER_BREVO_TERMS_REF` |  | 8 to 128 letters, digits, . _ : - | broker | no | Reference to Brevo's written confirmation that this public multi-user use is allowed; without it nothing is sent. |
| `IMPEX_BROKER_PHOTON_MAIL_KEY` (secret) |  | a Photon API key | broker | no | Photon key for user mail (ADR-0178); with it the broker serves the Photon mail routes and ignores the Resend ones. |
| `IMPEX_BROKER_PHOTON_PROJECT_ID` |  | pho_prj_ followed by an id | broker | no | The Photon project the key belongs to; required with IMPEX_BROKER_PHOTON_MAIL_KEY. |
| `IMPEX_BROKER_PHOTON_MAIL_DOMAIN` |  | a domain name | broker | no | The domain of account addresses; every From address must be on it. |
| `IMPEX_BROKER_PHOTON_DOMAIN` |  | a domain name | broker | no | The domain connected to Photon when it is a subdomain of the mail domain (the real address then becomes the Reply-To). |
| `IMPEX_BROKER_PHOTON_ORG_ID` |  | pho_org_ followed by an id | broker | no | Photon organization id, used only to read the remaining promotional credit when the key is allowed to. |
| `IMPEX_BROKER_PHOTON_MAIL_SEND` | `off` | on or off | broker | no | on lets the broker send through Photon, but only with a budget above zero; off still counts inbound mail. |
| `IMPEX_BROKER_PHOTON_MAIL_BUDGET_CENTS` | `0` | an integer from 0 to 1000000 | broker | no | Most Photon spend, in cents, that IMPEX will count against the promotional credit in total; 0 means nothing is ever sent. |
| `IMPEX_BROKER_PHOTON_MAIL_RESERVE_CENTS` | `1500` | an integer from 0 to 1000000 | broker | no | Cents of the budget kept untouched, because Photon bills inbound mail that IMPEX cannot refuse. |
| `IMPEX_BROKER_PHOTON_MAIL_DAY_UNITS` | `300` | an integer from 1 to 100000 | broker | no | Outgoing recipients all accounts together may be sent to per UTC day, enforced by the broker itself. |
| `IMPEX_BROKER_PHOTON_MAIL_USER_DAY_UNITS` | `10` | an integer from 1 to 1000 | broker | no | Outgoing recipients one account may be sent to per UTC day, enforced by the broker itself. |
| `IMPEX_BROKER_PHOTON_MAIL_KILL` | `off` | off or release-domain | broker | no | release-domain disconnects the Photon domain at the hard stop so inbound mail stops being billed, at the cost of losing inbound mail. |
| `IMPEX_BROKER_META_TOKEN` (secret) |  | an access token | broker | no | WhatsApp through the broker (Meta Cloud API): the access token; with it the other META settings are required. |
| `IMPEX_BROKER_META_APP_SECRET` (secret) |  | the Meta app secret | broker | no | WhatsApp through the broker: the app secret. |
| `IMPEX_BROKER_META_PHONE_NUMBER_ID` |  | a numeric id | broker | no | WhatsApp through the broker: the phone number id. |
| `IMPEX_BROKER_META_WABA_ID` |  | a numeric id | broker | no | WhatsApp through the broker: the business account id. |
| `IMPEX_BROKER_META_VERSION` |  | an API version, e.g. v21.0 | broker | no | WhatsApp through the broker: the Graph API version. |
| `IMPEX_BROKER_META_RECIPIENT_PREFIX` |  | + and a country code | broker | no | WhatsApp through the broker: the country prefix every recipient must have. |
| `IMPEX_BROKER_META_AUTHORIZED_RECIPIENT` (secret) |  | a phone number with country code | broker | no | WhatsApp through the broker: the one number it may write to. |
| `IMPEX_BROKER_META_EMERGENCY_STOP` |  | 1 | broker | no | 1: WhatsApp through the broker stays halted. |
| `IMPEX_BROKER_MODELS` |  | 1 | broker | no | 1: the broker serves public AI model calls, within its own reviewed provider file (ADR-0100). |
| `IMPEX_BROKER_GROQ_API_KEY` (secret) |  | an API key | broker | no | The broker's own Groq key for public AI (ADR-0100); the owner agent's key is never used there. |
| `IMPEX_BROKER_GEMINI_API_KEY` (secret) |  | an API key | broker | no | The broker's own Gemini key for public AI (ADR-0100); the owner agent's key is never used there. |
| `IMPEX_BROKER_CEREBRAS_API_KEY` (secret) |  | an API key | broker | no | The broker's own Cerebras key for public AI (ADR-0100); the owner agent's key is never used there. |
| `IMPEX_BROKER_MISTRAL_API_KEY` (secret) |  | an API key | broker | no | The broker's own Mistral key for public AI (ADR-0100); the owner agent's key is never used there. |
| `IMPEX_BROKER_OPENROUTER_API_KEY` (secret) |  | an API key | broker | no | The broker's own OpenRouter key for public AI (ADR-0100); the owner agent's key is never used there. |
| `IMPEX_BROKER_NVIDIA_API_KEY` (secret) |  | an API key | broker | no | The broker's own NVIDIA key for public AI (ADR-0100); the owner agent's key is never used there. |
| `IMPEX_BROKER_CLOUDFLARE_API_TOKEN` (secret) |  | an API key | broker | no | The broker's own Cloudflare Workers AI key for public AI (ADR-0100); the owner agent's key is never used there. |
| `IMPEX_BROKER_ZAI_API_KEY` (secret) |  | an API key | broker | no | The broker's own Z.ai key for public AI (ADR-0100); the owner agent's key is never used there. |
| `IMPEX_BROKER_MEGANOVA_API_KEY` (secret) |  | an API key | broker | no | The broker's own MegaNova key for public AI (ADR-0100); the owner agent's key is never used there. |
| `IMPEX_BROKER_REQUESTY_API_KEY` (secret) |  | an API key | broker | no | The broker's own Requesty key for public AI (ADR-0100); the owner agent's key is never used there. |
| `IMPEX_BROKER_VAAYA_API_KEY` (secret) |  | an API key | broker | no | The broker's own Vaaya key for public AI (ADR-0100); the owner agent's key is never used there. |
| `IMPEX_BROKER_ORCAROUTER_API_KEY` (secret) |  | an API key | broker | no | The broker's own OrcaRouter key for public AI (ADR-0100); the owner agent's key is never used there. |

## Set by IMPEX itself

| Setting | Default | Values | Where | Loader | What it does |
|-|-|-|-|-|-|
| `IMPEX_ARGS` |  | JSON | IMPEX | no | A self-written tool's arguments, given to its script. |
| `IMPEX_ALLOWED_HOSTS` |  | comma list | IMPEX | no | The hosts an adapter declared, given to its sandbox so its fetch can reach only those. |
| `IMPEX_HOOK_EVENT` |  | an event name | IMPEX | no | Given to a lifecycle hook: which event ran it (ADR-0095). |
| `IMPEX_HOOK_INPUT` |  | JSON | IMPEX | no | Given to a lifecycle hook: its input, with secrets redacted. |
| `IMPEX_PET_PARENT` |  | a process id | IMPEX | no | The desktop pet's parent process, so it closes with IMPEX. |
| `IMPEX_PET_PIPE` |  | a pipe path | IMPEX | no | The pipe the desktop pet talks to IMPEX through. |
| `IMPEX_PET_KEY` (secret) |  | a random key | IMPEX | no | What the desktop pet shows on that pipe, so IMPEX listens to nobody else there (ADR-0408). |
| `IMPEX_RELAUNCH` |  | JSON | IMPEX | no | The restart job the relaunch helper carries out. |
| `IMPEX_SANDBOX_PARENT` |  | process number | IMPEX | no | The IMPEX that watches a sandboxed run; the run ends when that is gone. |
| `IMPEX_SANDBOX_RSS_MB` |  | megabytes | IMPEX | no | The memory limit a sandboxed run's preload enforces. |
| `IMPEX_SEAL_IN` |  | base64 | IMPEX | no | The input of the Windows sealer's child process. |
| `IMPEX_STARTED_BY` |  | tool | IMPEX | no | Set for the programs IMPEX's tools start: an IMPEX that finds it takes no settings and no orders (ADR-0408). |
| `IMPEX_WINDOW_KEY` (secret) |  | a random key | IMPEX | no | The key IMPEX and its desktop window share, handed over when one of them starts the other (ADR-0408). |
| `IMPEX_NO_WINDOW` |  | 1 | IMPEX | no | 1: start without opening the window; the desktop app and the self-check set it. |

## Development and evaluations

| Setting | Default | Values | Where | Loader | What it does |
|-|-|-|-|-|-|
| `IMPEX_LIVE_LIMIT_MS` | `360000` | milliseconds | evaluations | no | Time limit of each scenario in npm run eval:playbooks:live. |

## Retired

Left in the table so an old `.env` line is explained. Nothing needs them; delete them from `.env`.

| Setting | Why |
|-|-|
| `IMPEX_SALES` | Retired with the two older Saunders outreach engines (ADR-0108); a set IMPEX_SALES* line that is not off gives one start-up note naming it. |
| `IMPEX_SALES_OPERATIONS` | Retired with the two older Saunders outreach engines (ADR-0108); a set IMPEX_SALES* line that is not off gives one start-up note naming it. |
| `IMPEX_SALES_DAILY_CAP` | Retired with the two older Saunders outreach engines (ADR-0108); a set IMPEX_SALES* line that is not off gives one start-up note naming it. |
| `IMPEX_SALES_ADDRESS` | Retired with the two older Saunders outreach engines (ADR-0108); a set IMPEX_SALES* line that is not off gives one start-up note naming it. |
| `IMPEX_SALES_GMAIL_REFRESH_TOKEN` | Retired with the two older Saunders outreach engines (ADR-0108); a set IMPEX_SALES* line that is not off gives one start-up note naming it. |
| `IMPEX_SALES_CONSENT_TOKEN` | Retired with the two older Saunders outreach engines (ADR-0108); a set IMPEX_SALES* line that is not off gives one start-up note naming it. |
| `IMPEX_SALES_ORDERING_TOKEN` | Retired with the two older Saunders outreach engines (ADR-0108); a set IMPEX_SALES* line that is not off gives one start-up note naming it. |
| `BREVO_API_KEY` | Read only by the two older Saunders outreach engines, retired by ADR-0108; the Business OS uses each business's own connected key. |
| `BRAVE_SEARCH_API_KEY` | Read only by the two older Saunders outreach engines, retired by ADR-0108; the Business OS uses each business's own connected key. |
| `IMPEX_CLAUDE_MODEL` | Never read: the paid help from Claude (ADR-0401) is Opus 5.6 and Sonnet 5.6, and nothing else can be set. |
| `IMPEX_CLAUDE_EFFORT` | Never read: how hard the paid help from Claude thinks is fixed in the code (ADR-0402). |
| `ANTHROPIC_API_KEY` | No model uses it: Opus 5.6 and Sonnet 5.6 take only the key entered on the Models page (ADR-0401). npm start reads it only to keep it out of a start-up error. |
| `IMPEX_LOCAL_IMAGE_URL` | Listed in the old .env.example but never read: the image tool's local option is not connected to any setting. |
| `IMPEX_LOCAL_IMAGE_MODEL` | Listed in the old .env.example but never read. |
| `WHATSAPP_TOKEN` | The WhatsApp integration was retired; start-up says the old value is ignored and logs still hide it. |
| `WHATSAPP_APP_SECRET` | The WhatsApp integration was retired; start-up says the old value is ignored and logs still hide it. |
| `WHATSAPP_VERIFY_TOKEN` | The WhatsApp integration was retired; start-up says the old value is ignored and logs still hide it. |
| `IMPEX_WHATSAPP_CALLS` | Read only by src/whatsapp/whatsapp.ts, which nothing imports since WhatsApp was retired. |
| `IMPEX_CALL_PORT` | Read only by src/whatsapp/whatsapp.ts, which nothing imports since WhatsApp was retired. |

## Not settings

Names that look like settings but are not read from the environment.

| Name | What it is |
|-|-|
| `IMPEX_HEADER` | the X-IMPEX mail header constant in src/email/gmail.ts |
