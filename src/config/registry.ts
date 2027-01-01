// One table of every setting IMPEX reads from its environment (S-05, docs/superpowers/plans/2026-12-04-simplify-impex.md):
// its name, where it is set, what values it takes, its default, whether it is secret, and one plain sentence. `.env.example`
// and `docs/settings.md` are generated from this table (`npm run settings:docs`), and test/unit/settings-registry.test.ts
// fails when the code reads a name this table lacks, when a live entry is read nowhere, or when the generated files are stale.
//
// Adding a setting: add its row here, read it through `loadConfig` (src/config/index.ts) rather than `process.env` (the test
// lets the list of settings read elsewhere only shrink), then run `npm run settings:docs`. Never put a real value here.
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_GROQ_MODEL } from "../models/catalog.ts";
import { FREE_PROVIDERS } from "../models/free-providers.ts";
import { isEntryPoint } from "../shared/entry.ts";

/** Where a setting is set. */
export type Where =
  | "any" // the .env of the PC or the server
  | "pc" // the PC's .env
  | "server" // the always-on server's .env
  | "unit" // a systemd unit in deploy/ (the server's network fence)
  | "public" // .env.public of the public service (npm run public)
  | "broker" // the free broker's systemd environment
  | "internal" // set by IMPEX for a process it starts; never set by hand
  | "dev"; // evaluations and development only

export type SettingType = "switch" | "choice" | "number" | "text" | "list" | "url" | "path";

export const SECTIONS = {
  models: "Models and keys",
  limits: "Money, time and size limits",
  safety: "Autonomy and safety",
  window: "Window, local API and sign-in",
  channels: "Telegram, email, SMS and push",
  voice: "Voice",
  tools: "Tools, automations and storage",
  link: "PC and server together",
  business: "Business",
  fence: "Server network fence (deploy units)",
  public: "Public service (.env.public)",
  broker: "Free broker (its systemd environment)",
  internal: "Set by IMPEX itself",
  dev: "Development and evaluations",
} as const;
export type Section = keyof typeof SECTIONS;

export interface Setting {
  readonly name: string;
  readonly section: Section;
  readonly where: Where;
  readonly type: SettingType;
  /** What a value looks like. For a setting `loadConfig` checks, this is also the text of its error message. */
  readonly values: string;
  /** The value used when it is not set, written as in .env. Absent: nothing (the feature is off or unused). */
  readonly default?: string;
  /** A key, token, password or private address: never shown, logged, committed or sent anywhere. */
  readonly secret?: true;
  /** One plain sentence. */
  readonly about: string;
  /** Nothing uses it any more (or only code nothing runs): why. Left out of .env.example. */
  readonly retired?: string;
}

/** The providers IMPEX tries, in this order unless IMPEX_MODEL_ORDER puts some first. */
export const DEFAULT_MODEL_ORDER: readonly string[] = ["gemini", "cerebras", "custom", "groq", "cloudflare", "mistral", "openrouter", "zai", "vaaya", "orcarouter", "zro", "meganova", "requesty", "nvidia", "ollama", "kilo", "zen", "ovh", "llm7", "pollinations"];

const ON_OFF = "on | off";

// One key, one model pin and one address per free provider, from the provider list itself so the two cannot drift.
const providerSettings: Setting[] = FREE_PROVIDERS.flatMap((p): Setting[] => {
  if (p.outside) {
    return [{ name: p.keyEnv!, section: "models", where: "any", type: "text", values: "name-of-the-server:password", secret: true, about: "Your own model server (docs/model-host.md): the line its setup command prints." }];
  }
  const local = p.id === "ollama";
  const up = p.id.toUpperCase();
  return [
    ...(p.keyEnv ? [{
      name: p.keyEnv, section: "models", where: "any", type: "text", values: "an API key", secret: true,
      about: p.keyless ? `Optional ${p.name} key: raises the limits of its open tier.` : `Key for ${p.name}'s free tier, from ${p.keyUrl}; setting it switches ${p.name} on.`,
    } satisfies Setting] : []),
    {
      name: local ? "OLLAMA_MODEL" : `IMPEX_${up}_MODEL`, section: "models", where: "any", type: "text", values: "a model id",
      about: local ? "One installed Ollama model to use, instead of discovering the installed ones." : `Fix one ${p.name} model instead of letting IMPEX choose from its list${p.id === "openrouter" || p.id === "kilo" ? " (a concrete free model, never a router)" : ""}.`,
    },
    {
      name: local ? "OLLAMA_BASE_URL" : `IMPEX_${up}_BASE_URL`, section: "models", where: "any", type: "url", values: "an http(s) URL", default: p.baseUrl,
      about: local ? "Address of a local Ollama; setting it lets IMPEX discover the installed chat models." : `Address of ${p.name}'s OpenAI-compatible API.`,
    },
  ];
});

// The broker's own keys for public AI (src/billing/model-broker.ts `modelTransports`): Groq and every keyed provider except the local one and those for the owner alone.
const brokerKeys: Setting[] = [{ keyEnv: "GROQ_API_KEY", name: "Groq" }, ...FREE_PROVIDERS.filter((p) => p.keyEnv && !p.keyless && !p.ownerOnly && p.id !== "ollama")]
  .map((p): Setting => ({
    name: `IMPEX_BROKER_${p.keyEnv}`, section: "broker", where: "broker", type: "text", values: "an API key", secret: true,
    about: `The broker's own ${p.name} key for public AI (ADR-0100); the owner agent's key is never used there.`,
  }));

const WHATSAPP_RETIRED = "The WhatsApp integration was retired; start-up says the old value is ignored and logs still hide it.";
const SALES_RETIRED = "Retired with the two older Saunders outreach engines (ADR-0108); a set IMPEX_SALES* line that is not off gives one start-up note naming it.";
const SALES_KEY_RETIRED = "Read only by the two older Saunders outreach engines, retired by ADR-0108; the Business OS uses each business's own connected key.";

export const SETTINGS: readonly Setting[] = Object.freeze([
  // ---- Models and keys
  { name: "GROQ_API_KEY", section: "models", where: "any", type: "text", values: "an API key", secret: true, about: "Key for Groq's free tier (console.groq.com): fast open models and speech-to-text; the first key to get." },
  { name: "IMPEX_GROQ_MODEL", section: "models", where: "any", type: "text", values: "a model id", default: DEFAULT_GROQ_MODEL, about: "The Groq model tried first; the other free Groq models follow." },
  ...providerSettings,
  { name: "POLLINATIONS_API_KEY", section: "models", where: "any", type: "text", values: "an API key", secret: true, about: "Optional Pollinations key for generate_image (it can then use the Z-Image Turbo model); without it the open tier is used." },
  { name: "OPENAI_API_KEY", section: "models", where: "any", type: "text", values: "an API key", secret: true, about: "OpenAI key for the ask_chatgpt tool, which OpenAI bills per call, so it stays off unless IMPEX_PAID_SERVICES names openai (E-85)." },
  { name: "CLOUDFLARE_ACCOUNT_ID", section: "models", where: "any", type: "text", values: "a 32-character account ID", about: "The Cloudflare account Workers AI runs in, shown on its Workers AI page and not a secret; with CLOUDFLARE_API_TOKEN it switches Cloudflare Workers AI on (ADR-0160)." },
  { name: "IMPEX_BROKER_TTS_MODEL", section: "broker", where: "broker", type: "text", values: "@cf/deepgram/aura-1, @cf/deepgram/aura-2-en or @cf/myshell-ai/melotts", default: "@cf/deepgram/aura-1", about: "The Cloudflare voice for the public call page (ADR-0176); aura-1 costs about 1,364 of the free 10,000 daily Neurons per 1,000 characters, and speech gets 40% of the pool." },
  { name: "IMPEX_BROKER_TTS_VOICE", section: "broker", where: "broker", type: "text", values: "an Aura speaker name, such as asteria, luna or thalia", default: "asteria", about: "Which Aura voice the public call page speaks with." },
  { name: "IMPEX_BROKER_GEMINI_VOICE", section: "broker", where: "broker", type: "text", values: "one of Google's voice names, such as Kore, Puck or Aoede; off", default: "Kore", about: "The voice of the public number where the broker has a Gemini key and no Cloudflare token (ADR-0531): Google's free text-to-speech reads voice notes and call answers. off: no text goes to Google to be spoken." },
  { name: "IMPEX_BROKER_KEYLESS", section: "broker", where: "broker", type: "text", values: "provider ids, comma separated (e.g. kilo,horde,pollinations)", about: "Open endpoints the broker may use for public AI (ADR-0175); off by default, and the reviewed provider file must still list each as allowed." },
  { name: "IMPEX_BROKER_CLOUDFLARE_ACCOUNT_ID", section: "broker", where: "broker", type: "text", values: "a 32-character account ID", about: "The broker's own Cloudflare account for public AI, with IMPEX_BROKER_CLOUDFLARE_API_TOKEN (ADR-0160)." },
  { name: "IMPEX_KEYLESS", section: "models", where: "any", type: "switch", values: ON_OFF, default: "on", about: "The open endpoints that need no key (Kilo, OVHcloud, LLM7, Pollinations), tried last; off removes them." },
  { name: "IMPEX_DISCOVER", section: "models", where: "any", type: "switch", values: ON_OFF, default: "on", about: "Ask each provider for its model list at start-up and every six hours." },
  { name: "IMPEX_MODEL_SCOUT", section: "models", where: "any", type: "switch", values: ON_OFF, default: "off", about: "on: test every free model once a day and use only the ones that pass (meant for the server, ADR-0089)." },
  { name: "IMPEX_SCOUT_TRIAL", section: "models", where: "any", type: "choice", values: "skip | keep", default: "skip", about: "Models a provider offers free for evaluation only (NVIDIA): skip them (the scout and the production chain leave them out) or keep them on purpose." },
  { name: "IMPEX_SWITCH_AT", section: "models", where: "any", type: "number", values: "an integer from 50 to 100 (percent)", default: "90", about: "Move to the next model when one has used this share of its minute or its day; 100 waits for the limit." },
  { name: "IMPEX_MAX_WAIT_MIN", section: "models", where: "any", type: "number", values: "an integer from 0 to 720 (minutes)", default: "3", about: "When every model is at its limit, how long one model call waits for the first to free up." },
  { name: "IMPEX_MODEL_ORDER", section: "models", where: "any", type: "list", values: `comma-separated provider ids: ${DEFAULT_MODEL_ORDER.join(", ")}`, about: "Providers to try first, in this order; the others follow in the default order." },
  { name: "IMPEX_MODEL_EFFORT", section: "models", where: "any", type: "choice", values: "low | medium | high | xhigh | max", default: "low", about: "Reasoning effort asked of models that support it." },
  { name: "IMPEX_MAX_TOKENS", section: "models", where: "any", type: "number", values: "an integer from 1 to 128000", default: "16000", about: "The longest reply one model call may write, in tokens." },
  { name: "IMPEX_TIMEOUT_MS", section: "models", where: "any", type: "number", values: "an integer from 1000 to 600000", default: "120000", about: "How long one model call may take before the next model is tried, in milliseconds." },
  { name: "IMPEX_OLLAMA_ONLY", section: "models", where: "any", type: "switch", values: "1 | 0", default: "0", about: "1: use only the local Ollama models." },
  { name: "IMPEX_OLLAMA_CONTEXT", section: "models", where: "any", type: "text", values: "auto | 0 | an integer from 4096 to 262144 (tokens)", default: "auto", about: "The most context IMPEX asks Ollama for on a long request; auto decides by this computer's memory (an Ollama on another computer keeps its own), 0 always leaves Ollama's own setting." },
  { name: "IMPEX_CUSTOM_BASE_URL", section: "models", where: "any", type: "url", values: "an http(s) URL ending before /chat/completions", about: "One more OpenAI-compatible provider (a local server or a hosted one): its address." },
  { name: "IMPEX_CUSTOM_API_KEY", section: "models", where: "any", type: "text", values: "an API key", secret: true, about: "Key for that provider; a local server needs none." },
  { name: "IMPEX_CUSTOM_MODEL", section: "models", where: "any", type: "text", values: "a model id", about: "The model id that provider expects; required with IMPEX_CUSTOM_BASE_URL." },
  { name: "IMPEX_CUSTOM_NAME", section: "models", where: "any", type: "text", values: "a short name (letters, digits, spaces)", default: "Custom", about: "The name the window shows for that provider." },
  { name: "IMPEX_CUSTOM_VISION", section: "models", where: "any", type: "switch", values: ON_OFF, default: "off", about: "on when that model accepts pictures." },
  { name: "IMPEX_CUSTOM_PRICE_IN", section: "models", where: "any", type: "number", values: "USD per million input tokens (0 for free)", default: "0", about: "Its input price, so the daily budget counts it." },
  { name: "IMPEX_CUSTOM_PRICE_OUT", section: "models", where: "any", type: "number", values: "USD per million output tokens (0 for free)", default: "0", about: "Its output price, so the daily budget counts it." },
  { name: "IMPEX_CUSTOM_MAX_OUTPUT", section: "models", where: "any", type: "number", values: "an integer from 256 to 128000", default: "8192", about: "The longest reply that model may write, in tokens." },
  { name: "IMPEX_CUSTOM_HISTORY_CHARS", section: "models", where: "any", type: "number", values: "an integer from 4000 to 4000000", default: "200000", about: "The most conversation that model is sent, in characters." },
  { name: "IMPEX_CUSTOM_PRIVATE", section: "models", where: "any", type: "switch", values: ON_OFF, default: "off", about: "on when nobody but you sees what that provider is sent (a model on your own computer, not an address that passes requests on to a cloud model): it may then take your mail, contacts and customer records." },

  // ---- Money, time and size limits
  { name: "IMPEX_DAILY_BUDGET_USD", section: "limits", where: "any", type: "number", values: "a number greater than or equal to 0", default: "0", about: "What IMPEX may spend on paid models in a day, apart from Claude Opus 5.6 and Sonnet 5.6, whose limits are fixed (ADR-0401); 0 keeps it free." },
  { name: "IMPEX_PAID_SERVICES", section: "limits", where: "any", type: "list", values: "comma-separated: sms, elevenlabs, openai", about: "Services billed per use that may run (ADR-0094, E-85); none by default, and a daily budget above 0 does not switch them on." },
  { name: "IMPEX_TASK_BUDGET_USD", section: "limits", where: "any", type: "number", values: "a number greater than 0", default: "0.5", about: "The most one task may spend on paid models." },
  { name: "IMPEX_TASK_TIMEOUT_MS", section: "limits", where: "any", type: "number", values: "0 (no limit) or an integer from 5000 to 86400000", default: "0", about: "How long one task may run, in milliseconds; 0 means no limit and Michael stops it himself." },
  { name: "IMPEX_MAX_STEPS", section: "limits", where: "any", type: "number", values: "an integer from 1 to 200", default: "40", about: "Model calls in one round of a task, before it checks its limits and carries on." },
  { name: "IMPEX_AUTO_CONTINUE", section: "limits", where: "any", type: "number", values: "an integer from 0 to 100000", default: "100000", about: "How often a task may extend its round by itself; the default means it keeps going until done." },
  { name: "IMPEX_COMPACT_CHARS", section: "limits", where: "any", type: "number", values: "an integer from 10000 to 2000000", default: "120000", about: "A conversation longer than this, in characters, has its older part summarized." },
  { name: "IMPEX_SESSION_LOG", section: "tools", where: "any", type: "switch", values: ON_OFF, default: "on", about: "on: your own chats are recorded (secrets and other people's contacts masked) and reviewed for defects when they end; local only (ADR-0185)." },
  { name: "IMPEX_SESSION_IDLE_MIN", section: "tools", where: "any", type: "number", values: "an integer from 5 to 1440", default: "30", about: "A conversation is over, and reviewed, after this many quiet minutes (or at /new)." },
  { name: "IMPEX_SESSION_REPORTS_DIR", section: "tools", where: "any", type: "path", values: "a folder", default: "<IMPEX_DATA_DIR>/session-reports", about: "Where conversation records, reviews and findings are kept; the executive controller reads findings.json from here." },
  { name: "IMPEX_GOAL_ROUNDS", section: "limits", where: "any", type: "number", values: "an integer from 1 to 500", default: "100", about: "Work sessions one background goal may use (ADR-0182: enough for a job of a day or more)." },
  { name: "IMPEX_GOAL_HOURS", section: "limits", where: "any", type: "number", values: "an integer from 1 to 720", default: "72", about: "Wall-clock hours one background goal may work before it pauses and asks to be resumed; sessions that wait for free models count." },
  { name: "IMPEX_GOAL_SESSION_MIN", section: "limits", where: "any", type: "number", values: "an integer from 10 to 720", default: "120", about: "The longest one goal work session may run before the watchdog stops it and the next one carries on; a scheduled task stops after the same time and reports what it has." },
  { name: "IMPEX_GOAL_PING_HOURS", section: "limits", where: "any", type: "number", values: "an integer from 1 to 168", default: "6", about: "A long background goal sends one short progress text at most this often while it works (ADR-0222); its finish or a block is always sent." },
  { name: "IMPEX_GOAL_CONCURRENCY", section: "limits", where: "any", type: "number", values: "an integer from 0 to 8", default: "0", about: "How many background goals may work at the same time (ADR-0241); each has its own conversation, so they never share context. 0: as many as this computer's memory carries, 1 to 3 (ADR-0543). There is no limit on how many he may give: the others wait for their turn." },
  { name: "IMPEX_NOTIFY_RATE", section: "channels", where: "any", type: "number", values: "an integer from 1 to 200", default: "8", about: "Pushes to Michael an hour before the rest wait for one summary (ADR-0240); urgent alerts, approvals and reminders are never limited." },
  { name: "IMPEX_DAILY_SUMMARY", section: "channels", where: "any", type: "text", values: "24-hour time, e.g. 08:00", about: "Send a daily summary of what IMPEX did and noticed at this time (ADR-0240); off when unset, and his own words (\"send me a daily summary at 8\") replace it." },
  { name: "IMPEX_WEEKLY_SUMMARY", section: "channels", where: "any", type: "text", values: "a weekday and a time, e.g. mon 08:00", about: "Send a weekly summary on this day and time (ADR-0240); off when unset, and his own words replace it." },
  { name: "IMPEX_PROACTIVE", section: "safety", where: "any", type: "switch", values: ON_OFF, default: "on", about: "The proactive opportunity engine (ADR-0242): scores what IMPEX notices against a goal or watch he already has and tells him about the worthwhile ones, and it never starts work he did not ask for." },
  { name: "IMPEX_MAINTENANCE", section: "safety", where: "any", type: "switch", values: ON_OFF, default: "on", about: "Product maintenance (ADR-0273): checks the products IMPEX delivered that he asked it to watch, and repairs a confirmed failure only under his standing permission for that product." },
  { name: "IMPEX_MAINTENANCE_MIN", section: "limits", where: "any", type: "number", values: "minutes, 5 to 1440", default: "15", about: "Minutes between two health checks of a healthy watched product." },
  { name: "IMPEX_GOAL_BUDGET_USD", section: "limits", where: "any", type: "number", values: "a number greater than 0", default: "2", about: "The most one background goal may spend on paid models." },
  { name: "IMPEX_PROCESS_MAX_MIN", section: "limits", where: "any", type: "number", values: "minutes, 1 or more", default: "120", about: "The longest a background process IMPEX started may run before it is stopped." },

  // ---- Autonomy and safety
  { name: "IMPEX_AUTONOMY", section: "safety", where: "any", type: "choice", values: "ask | auto | full", default: "ask", about: "How much IMPEX does without asking: ask confirms actions, auto asks only when a task that read web or email text wants a risky step, full never asks (ADR-0014, ADR-0087, ADR-0099)." },
  { name: "IMPEX_GRANTS", section: "safety", where: "any", type: "list", values: "comma-separated tool names", about: "Reversible tools that run without asking at autonomy ask; consequential tools still ask." },
  { name: "IMPEX_ASK", section: "safety", where: "any", type: "list", values: "comma-separated tool names", about: "Tools that always ask first." },
  { name: "IMPEX_OWN_GIT_OWNERS", section: "safety", where: "any", type: "list", values: "comma-separated Git account names", about: "Git accounts besides the owner of IMPEX's own repository whose repositories count as his; a clone from any other account is third-party text (E-03)." },
  { name: "IMPEX_INITIATIVE", section: "safety", where: "any", type: "choice", values: "never | ask | allow", default: "never", about: "A reminder, task, goal or list item Michael did not ask for: refused and suggested instead, asked about, or created and told (ADR-0086)." },
  { name: "IMPEX_INITIATIVE_MAX", section: "safety", where: "any", type: "number", values: "an integer, 0 or more", default: "3", about: "With IMPEX_INITIATIVE=allow, the most such items IMPEX gives itself in a day." },
  { name: "IMPEX_PC_CONTROL", section: "safety", where: "any", type: "switch", values: ON_OFF, default: "off", about: "PC control tools: the whole desktop on Windows (ADR-0018); on a Mac and on the Linux server, headless commands and files." },
  { name: "IMPEX_SERVER_CONTROL", section: "safety", where: "server", type: "switch", values: ON_OFF, default: "off", about: "on: the server's IMPEX may run commands on the server itself (server_shell) and use the headless PC tools there." },
  { name: "IMPEX_MEMORY_LEARNING", section: "safety", where: "any", type: "choice", values: "auto | explicit | off", default: "auto", about: "How IMPEX learns how you like to be answered (ADR-0135): auto also saves a correction you repeat; explicit only what you say outright (\"always\", \"from now on\"); off learns nothing." },
  { name: "IMPEX_CROSS_PROJECT_LINKS", section: "safety", where: "any", type: "switch", values: ON_OFF, default: "off", about: "on: recalling a note also shows your own notes about other parts of your work that share a name or website with it (ADR-0259)." },
  { name: "IMPEX_SELF_IMPROVE", section: "safety", where: "any", type: "switch", values: ON_OFF, default: "off", about: "Reflection after tasks, the skill library, self-written tools and changes to IMPEX's own code (ADR-0019)." },
  { name: "IMPEX_CLAUDE_FIX", section: "safety", where: "any", type: "switch", values: ON_OFF, default: "off", about: "on: IMPEX may hand a fix to Claude Code on this machine, which uses Michael's Claude plan." },
  { name: "IMPEX_FENCE_PROXY", section: "safety", where: "server", type: "url", values: "off, or a proxy URL", about: "Where commands and scripts IMPEX runs on the server may connect: off for nowhere, or a narrower proxy; unset, the service's egress proxy." },
  { name: "IMPEX_VAULT_CHAT_UNLOCK", section: "safety", where: "any", type: "switch", values: ON_OFF, default: "on", about: "off: Telegram's /vault create and /vault unlock are refused, so the passphrase is typed in the IMPEX window only (Settings, Vault)." },
  { name: "IMPEX_VAULT_REMEMBER", section: "safety", where: "server", type: "choice", values: "file", about: "file: after a one-time remember, the server keeps the vault key in a 0600 file so connectors come back after a restart." },

  // ---- Window, local API and sign-in
  { name: "IMPEX_API_TOKEN", section: "window", where: "any", type: "text", values: "24 or more of letters, digits, _ . ~ -", secret: true, about: "The password of the window and the local API; npm run setup makes one." },
  { name: "IMPEX_API_PORT", section: "window", where: "any", type: "number", values: "a port number from 1 to 65535", default: "7700", about: "The port of the window and the local API, on 127.0.0.1." },
  { name: "IMPEX_ACCOUNT_URL", section: "window", where: "pc", type: "url", values: "off, or an HTTPS origin", default: "https://public.theimpex.duckdns.org", about: "Where the IMPEX account of the desktop app is kept (ADR-0424); off: no account, everything stays on this computer." },
  { name: "IMPEX_LOGIN_EMAIL", section: "window", where: "server", type: "text", values: "an email address", secret: true, about: "Email-and-password sign-in to the hosted window: the address." },
  { name: "IMPEX_LOGIN_HASH", section: "window", where: "server", type: "text", values: "scrypt$salt$hash (base64url)", secret: true, about: "Email-and-password sign-in to the hosted window: the password's scrypt hash." },
  { name: "IMPEX_TRUST_PROXY", section: "window", where: "any", type: "choice", values: "cloudflare | xff | none", about: "Which proxy in front of this machine to believe for the sign-in lock-out's client address; unset, none (IMPEX_TUNNEL=on means cloudflare)." },
  { name: "IMPEX_HTTP_HOSTS", section: "window", where: "any", type: "list", values: "comma-separated host names, or *", about: "More names the window and API answer to (E-449, against DNS rebinding); this computer's name, IP addresses and the IMPEX_PUBLIC_URL host always work; * turns the check off." },
  { name: "IMPEX_WINDOW_CHECK", section: "window", where: "any", type: "switch", values: ON_OFF, default: "on", about: "on: once IMPEX knows its window, a program or browser tab here that has only the sign-in code may look and stop, not give orders (ADR-0408); off, or for a phone on IMPEX_TUNNEL: the code is enough, except to spend money." },
  { name: "IMPEX_TUNNEL", section: "window", where: "any", type: "switch", values: ON_OFF, default: "off", about: "on: a Cloudflare quick tunnel gives this copy a public address for the phone when it has no fixed one (ADR-0035)." },
  { name: "IMPEX_APP_BROWSER", section: "window", where: "pc", type: "choice", values: "chrome", about: "chrome: show the window in Chrome instead of Edge." },
  { name: "IMPEX_DESKTOP_APP", section: "window", where: "pc", type: "switch", values: ON_OFF, default: "on", about: "off: open IMPEX in a browser window instead of the desktop app." },
  { name: "IMPEX_DESKTOP_NOTIFY", section: "window", where: "pc", type: "switch", values: ON_OFF, default: "on", about: "A Windows notification when IMPEX has something to say and its window is closed." },
  { name: "IMPEX_AUTO_RESTART", section: "window", where: "pc", type: "switch", values: ON_OFF, default: "off", about: "on: the desktop app restarts IMPEX on new code by itself, instead of on Check for updates." },
  { name: "IMPEX_NODE", section: "window", where: "pc", type: "path", values: "a path to node", default: "node", about: "The Node.js the desktop app starts IMPEX with." },
  { name: "IMPEX_WEB_PUBLISH_URL", section: "window", where: "pc", type: "url", values: "an HTTPS origin", about: "The server address the desktop updater publishes the shared web app to; needs IMPEX_SYNC_HOST and IMPEX_SYNC_KEY." },
  { name: "IMPEX_WEB_PUBLISH_DIR", section: "window", where: "pc", type: "path", values: "a folder on the server", default: "/home/ubuntu/impex", about: "Where IMPEX lives on that server." },

  // ---- Telegram, email, SMS and push
  { name: "TELEGRAM_BOT_TOKEN", section: "channels", where: "any", type: "text", values: "a bot token from @BotFather", secret: true, about: "The Telegram bot IMPEX answers through." },
  { name: "IMPEX_TELEGRAM_CHAT_IDS", section: "channels", where: "any", type: "list", values: "comma-separated numeric chat ids", secret: true, about: "The chats the bot answers; empty, it only tells each sender their own id (ADR-0103)." },
  { name: "IMPEX_TELEGRAM_ROLE", section: "channels", where: "any", type: "choice", values: "primary | standby", about: "Two copies with one bot (ADR-0086): unset, the server answers and a PC with IMPEX_SYNC_HOST stands by." },
  { name: "IMPEX_SCHEDULE_TO_TELEGRAM", section: "channels", where: "any", type: "switch", values: ON_OFF, default: "off", about: "on: every scheduled result goes to Telegram too, not only reminders." },
  { name: "IMPEX_LOCK_DIR", section: "channels", where: "any", type: "path", values: "a folder", default: "~/.impex", about: "Folder outside the project for the lock that keeps one Telegram listener per bot on this machine and, on the PC, a second copy of what the paid Claude models have cost." },
  { name: "GMAIL_CLIENT_ID", section: "channels", where: "any", type: "text", values: "an OAuth client id", secret: true, about: "Gmail tools: a Google Cloud OAuth client of type Desktop app; then run npm run gmail:auth." },
  { name: "GMAIL_CLIENT_SECRET", section: "channels", where: "any", type: "text", values: "an OAuth client secret", secret: true, about: "Gmail tools: that client's secret." },
  { name: "GMAIL_REFRESH_TOKEN", section: "channels", where: "any", type: "text", values: "a refresh token", secret: true, about: "Gmail tools: the token npm run gmail:auth prints." },
  { name: "IMPEX_GOOGLE_CLIENT_ID", section: "channels", where: "any", type: "text", values: "an OAuth client id", secret: true, about: "Browser sign-in for Google Account: a Web application client with /oauth/google/callback on your IMPEX address (or enter it on the setup page)." },
  { name: "IMPEX_GOOGLE_CLIENT_SECRET", section: "channels", where: "any", type: "text", values: "an OAuth client secret", secret: true, about: "Browser sign-in for Google Account: that client's secret." },
  { name: "IMPEX_EMAIL_ADDRESS", section: "channels", where: "any", type: "text", values: "an email address", secret: true, about: "IMPEX's own address for the email interface; unset, <account>+impex@<domain>." },
  { name: "IMPEX_EMAIL_ALLOW", section: "channels", where: "any", type: "list", values: "comma-separated email addresses", secret: true, about: "Who may give IMPEX work by email; unset, only the Gmail account itself." },
  { name: "IMPEX_OWNER_NAME", section: "window", where: "any", type: "text", values: "a name", about: "What IMPEX calls the person it works for, in a copy that is not Michael's (left out in his own): the downloaded Windows app and the device install set it." },
  { name: "IMPEX_OWNER_EMAILS", section: "channels", where: "any", type: "list", values: "comma-separated email addresses", secret: true, about: "Michael's own email addresses: \"send me\", \"email me\" and \"cc me\" after IMPEX read outside text go only to these or a connected Gmail account (E-131); unset, only the connected Gmail accounts." },
  { name: "IMPEX_FEEDBACK_EMAIL", section: "channels", where: "any", type: "text", values: "an email address", secret: true, about: "Where `npm run feedback:mail` sends the digests of wishes people texted the public IMPEX (ADR-0172), from the Gmail account; unset, nothing is sent and the digests wait." },
  { name: "IMPEX_FEEDBACK_SPOOL", section: "channels", where: "any", type: "path", values: "a folder", default: "<IMPEX_DATA_DIR>/public/feedback-spool", about: "The folder the public service writes feedback digests into (its IMPEX_PUBLIC_FEEDBACK_SPOOL); `npm run feedback:mail` reads it." },
  { name: "IMPEX_EMAIL_ALERTS", section: "channels", where: "any", type: "switch", values: ON_OFF, default: "on", about: "Important new mail becomes a banner (ADR-0059); off stops it." },
  { name: "TWILIO_ACCOUNT_SID", section: "channels", where: "any", type: "text", values: "the Account SID (starts with AC)", secret: true, about: "Outbound SMS through Twilio, which bills per message (see IMPEX_PAID_SERVICES)." },
  { name: "TWILIO_AUTH_TOKEN", section: "channels", where: "any", type: "text", values: "the auth token", secret: true, about: "Outbound SMS: the Twilio auth token." },
  { name: "TWILIO_FROM", section: "channels", where: "any", type: "text", values: "a phone number with country code, e.g. +15551234567", secret: true, about: "Outbound SMS: your Twilio number." },
  { name: "IMPEX_SMS_TO", section: "channels", where: "any", type: "text", values: "a phone number with country code, e.g. +15551234567", secret: true, about: "Outbound SMS: your own mobile number." },
  { name: "IMPEX_QUIET_HOURS", section: "channels", where: "any", type: "text", values: "24-hour start-end, e.g. 22:00-07:00", about: "Quiet hours: progress texts and background results wait for the morning and arrive as one summary, never reminders, alerts or replies, and Michael's own words in any chat (\"quiet hours 10pm to 7am\") replace this." },
  { name: "IMPEX_IMESSAGE_URL", section: "channels", where: "any", type: "url", values: "off, or an HTTPS origin", default: "https://theimpex.duckdns.org", about: "The IMPEX iMessage line that reminders reach your linked phone through (ADR-0519); off: no iMessage reminders." },
  { name: "IMPEX_NTFY_TOPIC", section: "channels", where: "any", type: "text", values: "a long random topic name (letters, digits, - and _)", secret: true, about: "A private ntfy topic: free push notifications to the phone." },

  // ---- Voice
  { name: "IMPEX_VOICE", section: "voice", where: "any", type: "switch", values: ON_OFF, default: "on", about: "Speech in and out: Groq's Whisper and speech model, or the browser's voice." },
  { name: "IMPEX_CALLS", section: "voice", where: "any", type: "switch", values: ON_OFF, default: "on", about: "Live voice calls: \"call me\" on the owner's iMessage line gets a one-time link to a call page on IMPEX_PUBLIC_URL, and works only where that address is set (ADR-0320)." },
  { name: "IMPEX_STT_MODEL", section: "voice", where: "any", type: "text", values: "a speech-to-text model id", default: "whisper-large-v3", about: "Groq's speech-to-text model." },
  { name: "IMPEX_TTS_MODEL", section: "voice", where: "any", type: "text", values: "a text-to-speech model id", default: "canopylabs/orpheus-v1-english", about: "Groq's speech model; accept its terms once in the Groq console." },
  { name: "IMPEX_TTS_VOICE", section: "voice", where: "any", type: "text", values: "a voice name", default: "troy", about: "The voice of Groq's speech model." },
  { name: "IMPEX_LOCAL_STT_URL", section: "voice", where: "any", type: "url", values: "a loopback http(s) URL", about: "A local whisper.cpp-style transcription server on this machine, used before Groq." },
  { name: "IMPEX_LOCAL_STT_MODEL", section: "voice", where: "any", type: "text", values: "a model name", default: "whisper", about: "The model name that local server expects." },
  { name: "ELEVENLABS_API_KEY", section: "voice", where: "any", type: "text", values: "an API key", secret: true, about: "The ElevenLabs studio voice; it can bill beyond its free allowance, so it stays off unless IMPEX_PAID_SERVICES names elevenlabs." },
  { name: "ELEVENLABS_VOICE_ID", section: "voice", where: "any", type: "text", values: "a voice id", about: "Which ElevenLabs voice." },
  { name: "IMPEX_KOKORO_PORT", section: "voice", where: "any", type: "number", values: "a port number", default: "7790", about: "Local port of the Kokoro voice server, used when data/kokoro is installed." },
  { name: "IMPEX_EDGE_VOICE", section: "voice", where: "any", type: "text", values: "an Edge voice name, or off", default: "en-US-AvaMultilingualNeural", about: "The online voice scripts/speak.py asks first, so Microsoft gets the words it speaks (private ones are kept back, E-1481)." },
  { name: "IMPEX_MAGPIE_VOICE", section: "voice", where: "any", type: "switch", values: "off", about: "off: scripts/speak.py never tries NVIDIA's Magpie voice, even with NVIDIA_API_KEY set." },

  // ---- Tools, automations and storage
  { name: "IMPEX_DATA_DIR", section: "tools", where: "any", type: "path", values: "a directory path", default: "./data", about: "Where IMPEX keeps its state: memory, schedules, logs, keys." },
  { name: "IMPEX_BACKUP_DIR", section: "tools", where: "any", type: "path", values: "a folder", default: "<IMPEX_DATA_DIR>/backups", about: "Where backups of what IMPEX knows are kept (ADR-0419); another disk is safer." },
  { name: "IMPEX_DAILY_BACKUP", section: "tools", where: "any", type: "switch", values: ON_OFF, default: "on", about: "A backup once a day while IMPEX runs; the last 7 stay, and one a week for 4 weeks before them, at most 200 MB together, none while less than 2 GB are free." },
  { name: "IMPEX_MCP_CONFIG", section: "tools", where: "any", type: "path", values: "a file path", default: "./impex.mcp.json", about: "The MCP servers IMPEX may start (see impex.mcp.example.json)." },
  { name: "IMPEX_LOG_LEVEL", section: "tools", where: "any", type: "choice", values: "debug | info | warn | error", default: "info", about: "How much goes to data/log.jsonl." },
  { name: "IMPEX_TIMEZONE", section: "tools", where: "any", type: "text", values: "an IANA zone, e.g. America/New_York", about: "Michael's time zone for schedules and dates; unset, the machine's (New York on a UTC server)." },
  { name: "IMPEX_SHORTCUT_SIGNER", section: "tools", where: "any", type: "url", values: "an https URL or off", default: "https://sign.shortcuty.app/api/v1/sign", about: "The free service that signs iPhone shortcuts, since an iPhone takes no unsigned file (ADR-0384); it sees their words, without the numbers, addresses and keys IMPEX recognizes. off: only words for Apple's own builder." },
  { name: "IMPEX_CALENDAR_ICS", section: "tools", where: "any", type: "url", values: "your calendar's private iCal (https) address", secret: true, about: "Michael's calendar, read-only, through its private iCal address." },
  { name: "IMPEX_MEETING_ALERTS", section: "tools", where: "any", type: "switch", values: ON_OFF, default: "off", about: "on: a heads-up before each calendar event (Michael turned these off on 2026-11-25)." },
  { name: "IMPEX_MEETING_LEAD_MIN", section: "tools", where: "any", type: "number", values: "minutes", default: "15", about: "How long before an event that heads-up comes." },
  { name: "IMPEX_HEALTH", section: "tools", where: "any", type: "switch", values: ON_OFF, default: "on", about: "The daily health check, which writes only when something needs attention (ADR-0070); off stops it." },
  { name: "IMPEX_ALERT_MUTE", section: "tools", where: "any", type: "list", values: "comma-separated subjects", about: "Subjects that never raise an alert; a message cannot lift these (ADR-0107)." },
  { name: "IMPEX_INTERNAL_BROWSER", section: "tools", where: "any", type: "switch", values: ON_OFF, default: "on", about: "off: a browser MCP server starts its own browser instead of IMPEX's internal one." },
  { name: "IMPEX_BROWSER_PATH", section: "tools", where: "any", type: "path", values: "a browser executable", about: "The Chrome, Edge or Chromium IMPEX's browser runs; unset, the first one found." },
  { name: "IMPEX_WORKSPACE_BROWSERS", section: "tools", where: "any", type: "number", values: "an integer from 1 to 8", about: "How many workspace browsers may be open at once; unset, 2 (1 on a server without a display)." },
  { name: "IMPEX_WORKSPACE_PROXY", section: "tools", where: "any", type: "url", values: "a proxy URL", about: "The proxy the workspace browser's own guard proxy forwards to; unset, this process's egress proxy." },
  { name: "IMPEX_WORKSPACE_IMAGE", section: "tools", where: "any", type: "text", values: "a container image pinned with @sha256", about: "Container image for sandboxed workspace runs that need more than node --permission." },
  { name: "IMPEX_ENGINEERING_NODE_IMAGE", section: "tools", where: "any", type: "text", values: "a Docker image pinned with @sha256", about: "The pinned local Docker Node image for the engineering workspace's Node checks." },
  { name: "IMPEX_NPM_CACHE", section: "tools", where: "server", type: "path", values: "a folder", default: "/tmp/impex-npm-cache-<uid>", about: "The npm cache of commands run inside the server's fence." },
  { name: "GITHUB_TOKEN", section: "tools", where: "any", type: "text", values: "a GitHub token", secret: true, about: "Optional: raises github_search's hourly limit." },
  { name: "CLAUDE_CODE_OAUTH_TOKEN", section: "tools", where: "any", type: "text", values: "a Claude Code sign-in token", secret: true, about: "Claude Code's sign-in for IMPEX_CLAUDE_FIX, passed to that child process only." },
  { name: "CODEX_HOME", section: "tools", where: "pc", type: "path", values: "a folder", default: "~/.codex", about: "Where the Codex CLI keeps its sessions; the executive controller reads its plan usage there." },

  // ---- PC and server together
  { name: "IMPEX_SYNC_HOST", section: "link", where: "pc", type: "text", values: "an SSH destination, user@host", secret: true, about: "The server, for memory sync, its schedule, cloud_do, cloud goals and the bridge." },
  { name: "IMPEX_SYNC_KEY", section: "link", where: "pc", type: "path", values: "a path to an SSH key file", about: "The SSH private key file on this PC for that link." },
  { name: "IMPEX_SYNC_DIR", section: "link", where: "pc", type: "path", values: "a folder on the server", default: "/home/ubuntu/impex/data", about: "IMPEX's data folder on the server." },
  { name: "IMPEX_PUBLIC_URL", section: "link", where: "server", type: "url", values: "an HTTPS origin", about: "The server's own public address; set only on the always-on server, it marks that copy as the server." },
  { name: "IMPEX_SITES_URL", section: "link", where: "pc", type: "url", values: "an HTTPS origin", about: "The address websites published from the PC appear under; unset, the server's built-in address." },
  { name: "IMPEX_PC_TOKEN", section: "link", where: "server", type: "text", values: "the PC's API token", secret: true, about: "Lets the server reach the PC through the bridge (pc_do, ADR-0057)." },
  { name: "IMPEX_BRIDGE", section: "link", where: "pc", type: "switch", values: ON_OFF, default: "on", about: "off: the PC does not open the SSH tunnel through which the server reaches it." },
  { name: "IMPEX_SCHEDULE_ON_SERVER", section: "link", where: "pc", type: "switch", values: ON_OFF, default: "on", about: "off: this PC keeps its own schedule instead of the server's." },

  // ---- Business
  { name: "IMPEX_BUSINESS_OS", section: "business", where: "any", type: "switch", values: ON_OFF, default: "off", about: "on: run the businesses activated on /business (ADR-0091); set it on one computer only." },
  { name: "IMPEX_SALES", section: "business", where: "server", type: "switch", values: ON_OFF, default: "off", about: "The first old Saunders outreach engine.", retired: SALES_RETIRED },
  { name: "IMPEX_SALES_OPERATIONS", section: "business", where: "server", type: "switch", values: ON_OFF, default: "off", about: "The second old Saunders outreach engine.", retired: SALES_RETIRED },
  { name: "IMPEX_SALES_DAILY_CAP", section: "business", where: "server", type: "number", values: "an integer up to 50", default: "25", about: "The most emails a day either old outreach engine sends.", retired: SALES_RETIRED },
  { name: "IMPEX_SALES_ADDRESS", section: "business", where: "server", type: "text", values: "an address", secret: true, about: "The old outreach engines' sender address, when it is not saved on their setup page.", retired: SALES_RETIRED },
  { name: "IMPEX_SALES_GMAIL_REFRESH_TOKEN", section: "business", where: "server", type: "text", values: "a refresh token", secret: true, about: "The old outreach engines' Gmail sign-in, when it is not in the vault.", retired: SALES_RETIRED },
  { name: "IMPEX_SALES_CONSENT_TOKEN", section: "business", where: "server", type: "text", values: "a token", secret: true, about: "The old outreach engines' consent service token, when it is not in the vault.", retired: SALES_RETIRED },
  { name: "IMPEX_SALES_ORDERING_TOKEN", section: "business", where: "server", type: "text", values: "a token", secret: true, about: "The old outreach engines' ordering service token, when it is not in the vault.", retired: SALES_RETIRED },
  { name: "BREVO_API_KEY", section: "business", where: "server", type: "text", values: "an API key", secret: true, about: "Brevo key for the old outreach engines, when it is not saved on their setup page.", retired: SALES_KEY_RETIRED },
  { name: "BRAVE_SEARCH_API_KEY", section: "business", where: "server", type: "text", values: "an API key", secret: true, about: "Brave Search key for the old outreach engines' lead discovery, when it is not in the vault.", retired: SALES_KEY_RETIRED },

  // ---- Server network fence (set in deploy/*.service)
  { name: "IMPEX_EGRESS_ALLOW", section: "fence", where: "unit", type: "list", values: "comma-separated hosts", about: "Hosts the server's egress proxy always lets through (model providers, Telegram, Gmail)." },
  { name: "IMPEX_EGRESS_DENY", section: "fence", where: "unit", type: "list", values: "comma-separated hosts", about: "Hosts, and their subdomains, the egress proxy always refuses, such as paid APIs." },
  { name: "IMPEX_EGRESS_PUBLIC", section: "fence", where: "unit", type: "switch", values: "1", about: "1: any other host whose every address is public is allowed too, so IMPEX reads the web with the PC off." },
  { name: "IMPEX_RELAY_PORT", section: "fence", where: "unit", type: "number", values: "a port number", default: "3128", about: "Loopback port of the relay in front of the egress proxy's socket." },
  { name: "IMPEX_RELAY_SOCKET", section: "fence", where: "unit", type: "path", values: "a socket path", default: "/run/impex-egress.sock", about: "The egress proxy socket that relay forwards to." },

  // ---- Public service (.env.public, npm run public)
  { name: "IMPEX_PUBLIC_ACCOUNT_KEY", section: "public", where: "public", type: "text", values: "64 hex digits", secret: true, about: "Encryption key of the accounts database; required, and kept with the encrypted backups." },
  { name: "IMPEX_PUBLIC_ORIGIN", section: "public", where: "public", type: "url", values: "an HTTPS origin", about: "The public service's own address; required." },
  { name: "IMPEX_PUBLIC_PORT", section: "public", where: "public", type: "number", values: "a port number", default: "7710", about: "Its loopback port." },
  { name: "IMPEX_PUBLIC_DB", section: "public", where: "public", type: "path", values: "a file path", default: "data/public/accounts.sqlite", about: "The accounts database." },
  { name: "IMPEX_BILLING_DB", section: "public", where: "public", type: "path", values: "a file path", default: "<IMPEX_PUBLIC_DB>.billing", about: "The billing firewall's database." },
  { name: "IMPEX_BILLING_ADMIN_TOKEN", section: "public", where: "public", type: "text", values: "a long random token", secret: true, about: "Token of the billing admin endpoints, also passed to the broker." },
  { name: "IMPEX_PUBLIC_BILLING_BROKER", section: "public", where: "public", type: "switch", values: "1", about: "1: sign-up emails and billing checks go through the free broker." },
  { name: "IMPEX_PUBLIC_DAILY_CHAT", section: "public", where: "public", type: "number", values: "an integer from 1 to 100000", default: "100", about: "Chat messages one account may send in a day." },
  { name: "IMPEX_PUBLIC_PROVIDERS", section: "public", where: "public", type: "path", values: "a file path", about: "The owner's reviewed provider-terms file; without it public AI stays off (ADR-0096)." },
  { name: "IMPEX_PUBLIC_MODEL_BROKER", section: "public", where: "public", type: "switch", values: "1", about: "1: public AI calls go through the model broker, which checks each one again (ADR-0100)." },
  { name: "IMPEX_MAIL", section: "public", where: "public", type: "text", values: "on or off", default: "off", about: "on gives public accounts mailboxes and mail tools, and the inbound route also needs its secret (ADR-0171)." },
  { name: "IMPEX_MAIL_DOMAIN", section: "public", where: "public", type: "text", values: "a domain name", default: "impex.dpdns.org", about: "The domain of account addresses (name@domain)." },
  { name: "IMPEX_MAIL_INBOUND_SECRET", section: "public", where: "public", type: "text", values: "32 or more random characters", secret: true, about: "The bearer secret the Cloudflare Worker sends to the inbound route, which does not exist without it." },
  { name: "IMPEX_MAIL_INBOUND_SECRET_NEXT", section: "public", where: "public", type: "text", values: "32 or more random characters", secret: true, about: "A second accepted secret, so the Worker's secret can be replaced without a gap." },
  { name: "IMPEX_MAIL_MAX_BYTES", section: "public", where: "public", type: "number", values: "an integer up to 26214400", default: "15728640", about: "Largest raw inbound message accepted (Cloudflare's own limit is 25 MiB)." },
  { name: "IMPEX_MAIL_ACCOUNT_MB", section: "public", where: "public", type: "number", values: "an integer from 1 to 4096", default: "50", about: "Mailbox storage per account, in megabytes." },
  { name: "IMPEX_MAIL_SEND", section: "public", where: "public", type: "text", values: "broker or off", default: "off", about: "broker sends outgoing mail through the billing broker's mail route, and off leaves reading and drafting only." },
  { name: "IMPEX_MAIL_SEND_ACCOUNTS", section: "public", where: "public", type: "text", values: "comma-separated account ids", about: "Only these accounts may send email (the rest keep reading and drafting), and unset lets every account send once sending is on." },
  { name: "IMPEX_MAIL_PHOTON_PROJECT_ID", section: "public", where: "public", type: "text", values: "pho_prj_ followed by an id", about: "The Photon project that holds the email domain; with a webhook secret it turns on the signed Photon mail route (ADR-0178)." },
  { name: "IMPEX_MAIL_PHOTON_WEBHOOK_SECRET", section: "public", where: "public", type: "text", values: "whsec_ followed by base64", secret: true, about: "Signing secret of the Photon webhook destination for email events; the route does not exist without it." },
  { name: "IMPEX_MAIL_PHOTON_WEBHOOK_SECRET_NEXT", section: "public", where: "public", type: "text", values: "whsec_ followed by base64", secret: true, about: "A second accepted signing secret, so the destination's secret can be rotated without a gap." },
  { name: "IMPEX_MAIL_PHOTON_DOMAIN", section: "public", where: "public", type: "text", values: "a domain name", about: "The domain connected to Photon when it is a subdomain of IMPEX_MAIL_DOMAIN; mail to name@that-domain reaches name's mailbox." },
  { name: "IMPEX_MAIL_SEND_PER_USER_DAY", section: "public", where: "public", type: "number", values: "an integer from 1 to 1000", default: "10", about: "Messages one account may send per UTC day." },
  { name: "IMPEX_MAIL_SEND_DAY", section: "public", where: "public", type: "number", values: "an integer from 1 to 100000", default: "80", about: "Messages all accounts together may send per UTC day (Brevo, if enabled, is also limited by its shared pool of 280 and Photon by IMPEX_BROKER_PHOTON_MAIL_DAY_UNITS)." },
  { name: "IMPEX_MAIL_SEND_MONTH", section: "public", where: "public", type: "number", values: "an integer from 1 to 1000000", default: "2400", about: "Messages all accounts together may send per 30 days (Brevo Free has no monthly cap)." },
  { name: "IMPEX_PUBLIC_MEMORY_MAX_MB", section: "public", where: "public", type: "number", values: "an integer from 1 to 65536", default: "180", about: "The service's memory limit in MB, which its own memory reading is measured against." },
  { name: "IMPEX_PUBLIC_ADMIN_TOKEN", section: "public", where: "public", type: "text", values: "32 or more characters", secret: true, about: "Operator token for /admin, which shows counts only." },
  { name: "IMPEX_PUBLIC_BACKUP_DIR", section: "public", where: "public", type: "path", values: "a folder", about: "Folder for the nightly encrypted backups (the newest 7 are kept)." },
  { name: "IMPEX_PUBLIC_FEEDBACK", section: "public", where: "public", type: "switch", values: "1", about: "1: wishes people text IMPEX for something new are written down and mailed to the owner as a capped digest (ADR-0172); needs the owner side below to deliver." },
  { name: "IMPEX_PUBLIC_FEEDBACK_SPOOL", section: "public", where: "public", type: "path", values: "a folder", default: "<folder of IMPEX_PUBLIC_DB>/feedback-spool", about: "Where the public service drops each digest; the owner's side (npm run feedback:mail) turns every file into one email." },
  { name: "IMPEX_PUBLIC_FEEDBACK_DIGEST", section: "public", where: "public", type: "choice", values: "first-then-daily | daily | each", default: "first-then-daily", about: "How often the owner is mailed: the first wish of the UTC day at once and the rest as one digest after midnight, only that digest, or one email per new wish." },
  { name: "IMPEX_PUBLIC_FEEDBACK_MAX_EMAILS", section: "public", where: "public", type: "number", values: "an integer from 1 to 24", default: "3", about: "The most feedback emails the owner gets in a UTC day, whatever the digest mode." },
  { name: "IMPEX_PUBLIC_TRUST_PROXY", section: "public", where: "public", type: "switch", values: "1", about: "1: believe the client address the proxy in front forwards." },
  { name: "IMPEX_PUBLIC_IMESSAGE", section: "public", where: "public", type: "choice", values: "off | operator | public", default: "off", about: "The public iMessage line (ADR-0112, ADR-0283): operator admits only IMPEX_PUBLIC_IMESSAGE_TEST_HANDLES, and public opens Start IMPEX to visitors." },
  { name: "IMPEX_PUBLIC_CALLS", section: "public", where: "public", type: "switch", values: ON_OFF, default: "on", about: "Live voice calls on the public iMessage line: \"call me\" gets a one-time link to the /call page of IMPEX_PUBLIC_ORIGIN (ADR-0345)." },
  { name: "IMPEX_PUBLIC_LANDING_ORIGIN", section: "public", where: "public", type: "url", values: "an HTTPS origin", about: "Where the iMessage landing page is served when it is not IMPEX_PUBLIC_ORIGIN; accepted only for Start IMPEX (ADR-0112)." },
  { name: "IMPEX_PUBLIC_IMESSAGE_VERIFIED", section: "public", where: "public", type: "switch", values: "1", about: "1: the operator checked Photon billing, the fallback and a real round trip, and public iMessage refuses to start without it." },
  { name: "IMPEX_PUBLIC_IMESSAGE_CAPACITY", section: "public", where: "public", type: "number", values: "an integer from 1 to 25", default: "25", about: "Seats the iMessage line may hold at once, unpaired ones included." },
  { name: "IMPEX_PUBLIC_IMESSAGE_TEST_HANDLES", section: "public", where: "public", type: "list", values: "comma-separated phone numbers with country code", secret: true, about: "Operator mode: the only phones that may start the iMessage line." },
  { name: "IMPEX_PUBLIC_PHOTON_PROJECT_ID", section: "public", where: "public", type: "text", values: "pho_prj_ followed by an id", about: "The iMessage line's own Photon Beta project, never the owner's project." },
  { name: "IMPEX_PUBLIC_PHOTON_API_KEY", section: "public", where: "public", type: "text", values: "a project API key", secret: true, about: "Key of the line's Photon project (assignments read and write, messages send)." },
  { name: "IMPEX_PUBLIC_PHOTON_WEBHOOK_SECRET", section: "public", where: "public", type: "text", values: "whsec_ followed by base64", secret: true, about: "Signing secret of the line project's webhook at /photon/public-webhook." },
  { name: "IMPEX_PUBLIC_INSTALLER", section: "public", where: "public", type: "path", values: "a file path", about: "The Windows installer served at /download/windows." },
  { name: "IMPEX_PUBLIC_WA_SECRET", section: "public", where: "public", type: "text", values: "the Meta app secret", secret: true, about: "WhatsApp for the public service (Meta Cloud API): the app secret; set all five IMPEX_PUBLIC_WA_ settings or none." },
  { name: "IMPEX_PUBLIC_WA_VERIFY_TOKEN", section: "public", where: "public", type: "text", values: "a token", secret: true, about: "WhatsApp for the public service: the webhook verify token." },
  { name: "IMPEX_PUBLIC_WA_NUMBER_ID", section: "public", where: "public", type: "text", values: "a numeric id", about: "WhatsApp for the public service: the phone number id." },
  { name: "IMPEX_PUBLIC_WA_VERSION", section: "public", where: "public", type: "text", values: "an API version, e.g. v21.0", about: "WhatsApp for the public service: the Graph API version." },
  { name: "IMPEX_PUBLIC_WA_WABA_ID", section: "public", where: "public", type: "text", values: "a numeric id", about: "WhatsApp for the public service: the business account id." },
  { name: "IMPEX_PUBLIC_WA_DISPLAY_NUMBER", section: "public", where: "public", type: "text", values: "a phone number with country code", secret: true, about: "WhatsApp for the public service: the sender number shown to users." },
  { name: "IMPEX_PUBLIC_WA_EMERGENCY_STOP", section: "public", where: "public", type: "switch", values: "1", about: "1: WhatsApp sending stays halted, as after a billable status." },

  // ---- Free broker
  { name: "IMPEX_BROKER_SUBJECT_KEY", section: "broker", where: "broker", type: "text", values: "64 hex digits", secret: true, about: "Key the broker derives its per-person subjects with; required." },
  { name: "IMPEX_BROKER_ADMIN_TOKEN", section: "broker", where: "broker", type: "text", values: "64 hex digits", secret: true, about: "Token of the broker's admin control." },
  { name: "IMPEX_BROKER_BREVO_KEY", section: "broker", where: "broker", type: "text", values: "an API key", secret: true, about: "Brevo key for sign-up emails; with it the other three IMPEX_BROKER_BREVO_ settings are required." },
  { name: "IMPEX_BROKER_BREVO_SENDER", section: "broker", where: "broker", type: "text", values: "an email address", secret: true, about: "The sender of those emails." },
  { name: "IMPEX_BROKER_BREVO_ACCOUNT_ID", section: "broker", where: "broker", type: "text", values: "a numeric id", about: "The Brevo account the key must belong to." },
  { name: "IMPEX_BROKER_BREVO_KEY_SHA256", section: "broker", where: "broker", type: "text", values: "64 hex digits", secret: true, about: "SHA-256 of the Brevo key, so a swapped key is refused." },
  { name: "IMPEX_BROKER_BREVO_MAIL", section: "broker", where: "broker", type: "switch", values: ON_OFF, default: "off", about: "Lets public accounts send mail through Brevo's transactional API (ADR-0177); it also needs the terms reference, the domain and evidence for operation send-email in the same pool as the sign-up codes." },
  { name: "IMPEX_BROKER_BREVO_MAIL_DOMAIN", section: "broker", where: "broker", type: "text", values: "a domain name", about: "The Brevo-authenticated domain every From address must be on (impex.dpdns.org)." },
  { name: "IMPEX_BROKER_BREVO_MAIL_KEY", section: "broker", where: "broker", type: "text", values: "an API key", secret: true, about: "Optional separate Brevo key for user mail; without it the sign-up key is used." },
  { name: "IMPEX_BROKER_BREVO_MAIL_KEY_SHA256", section: "broker", where: "broker", type: "text", values: "64 hex digits", secret: true, about: "SHA-256 of the separate mail key; required with it." },
  { name: "IMPEX_BROKER_BREVO_MAIL_HEADROOM", section: "broker", where: "broker", type: "number", values: "an integer from 0 to 280", default: "100", about: "Daily sends of the shared pool kept for sign-up and reset codes; user mail stops before them." },
  { name: "IMPEX_BROKER_BREVO_TERMS_REF", section: "broker", where: "broker", type: "text", values: "8 to 128 letters, digits, . _ : -", about: "Reference to Brevo's written confirmation that this public multi-user use is allowed; without it nothing is sent." },
  { name: "IMPEX_BROKER_PHOTON_MAIL_KEY", section: "broker", where: "broker", type: "text", values: "a Photon API key", secret: true, about: "Photon key for user mail (ADR-0178); with it the broker serves the Photon mail routes and ignores the Resend ones." },
  { name: "IMPEX_BROKER_PHOTON_PROJECT_ID", section: "broker", where: "broker", type: "text", values: "pho_prj_ followed by an id", about: "The Photon project the key belongs to; required with IMPEX_BROKER_PHOTON_MAIL_KEY." },
  { name: "IMPEX_BROKER_PHOTON_MAIL_DOMAIN", section: "broker", where: "broker", type: "text", values: "a domain name", about: "The domain of account addresses; every From address must be on it." },
  { name: "IMPEX_BROKER_PHOTON_DOMAIN", section: "broker", where: "broker", type: "text", values: "a domain name", about: "The domain connected to Photon when it is a subdomain of the mail domain (the real address then becomes the Reply-To)." },
  { name: "IMPEX_BROKER_PHOTON_ORG_ID", section: "broker", where: "broker", type: "text", values: "pho_org_ followed by an id", about: "Photon organization id, used only to read the remaining promotional credit when the key is allowed to." },
  { name: "IMPEX_BROKER_PHOTON_MAIL_SEND", section: "broker", where: "broker", type: "text", values: "on or off", default: "off", about: "on lets the broker send through Photon, but only with a budget above zero; off still counts inbound mail." },
  { name: "IMPEX_BROKER_PHOTON_MAIL_BUDGET_CENTS", section: "broker", where: "broker", type: "number", values: "an integer from 0 to 1000000", default: "0", about: "Most Photon spend, in cents, that IMPEX will count against the promotional credit in total; 0 means nothing is ever sent." },
  { name: "IMPEX_BROKER_PHOTON_MAIL_RESERVE_CENTS", section: "broker", where: "broker", type: "number", values: "an integer from 0 to 1000000", default: "1500", about: "Cents of the budget kept untouched, because Photon bills inbound mail that IMPEX cannot refuse." },
  { name: "IMPEX_BROKER_PHOTON_MAIL_DAY_UNITS", section: "broker", where: "broker", type: "number", values: "an integer from 1 to 100000", default: "300", about: "Outgoing recipients all accounts together may be sent to per UTC day, enforced by the broker itself." },
  { name: "IMPEX_BROKER_PHOTON_MAIL_USER_DAY_UNITS", section: "broker", where: "broker", type: "number", values: "an integer from 1 to 1000", default: "10", about: "Outgoing recipients one account may be sent to per UTC day, enforced by the broker itself." },
  { name: "IMPEX_BROKER_PHOTON_MAIL_KILL", section: "broker", where: "broker", type: "text", values: "off or release-domain", default: "off", about: "release-domain disconnects the Photon domain at the hard stop so inbound mail stops being billed, at the cost of losing inbound mail." },
  { name: "IMPEX_BROKER_META_TOKEN", section: "broker", where: "broker", type: "text", values: "an access token", secret: true, about: "WhatsApp through the broker (Meta Cloud API): the access token; with it the other META settings are required." },
  { name: "IMPEX_BROKER_META_APP_SECRET", section: "broker", where: "broker", type: "text", values: "the Meta app secret", secret: true, about: "WhatsApp through the broker: the app secret." },
  { name: "IMPEX_BROKER_META_PHONE_NUMBER_ID", section: "broker", where: "broker", type: "text", values: "a numeric id", about: "WhatsApp through the broker: the phone number id." },
  { name: "IMPEX_BROKER_META_WABA_ID", section: "broker", where: "broker", type: "text", values: "a numeric id", about: "WhatsApp through the broker: the business account id." },
  { name: "IMPEX_BROKER_META_VERSION", section: "broker", where: "broker", type: "text", values: "an API version, e.g. v21.0", about: "WhatsApp through the broker: the Graph API version." },
  { name: "IMPEX_BROKER_META_RECIPIENT_PREFIX", section: "broker", where: "broker", type: "text", values: "+ and a country code", about: "WhatsApp through the broker: the country prefix every recipient must have." },
  { name: "IMPEX_BROKER_META_AUTHORIZED_RECIPIENT", section: "broker", where: "broker", type: "text", values: "a phone number with country code", secret: true, about: "WhatsApp through the broker: the one number it may write to." },
  { name: "IMPEX_BROKER_META_EMERGENCY_STOP", section: "broker", where: "broker", type: "switch", values: "1", about: "1: WhatsApp through the broker stays halted." },
  { name: "IMPEX_BROKER_MODELS", section: "broker", where: "broker", type: "switch", values: "1", about: "1: the broker serves public AI model calls, within its own reviewed provider file (ADR-0100)." },
  ...brokerKeys,

  // ---- Set by IMPEX itself for a process it starts
  { name: "IMPEX_ARGS", section: "internal", where: "internal", type: "text", values: "JSON", about: "A self-written tool's arguments, given to its script." },
  { name: "IMPEX_ALLOWED_HOSTS", section: "internal", where: "internal", type: "text", values: "comma list", about: "The hosts an adapter declared, given to its sandbox so its fetch can reach only those." },
  { name: "IMPEX_HOOK_EVENT", section: "internal", where: "internal", type: "text", values: "an event name", about: "Given to a lifecycle hook: which event ran it (ADR-0095)." },
  { name: "IMPEX_HOOK_INPUT", section: "internal", where: "internal", type: "text", values: "JSON", about: "Given to a lifecycle hook: its input, with secrets redacted." },
  { name: "IMPEX_PET_PARENT", section: "internal", where: "internal", type: "number", values: "a process id", about: "The desktop pet's parent process, so it closes with IMPEX." },
  { name: "IMPEX_PET_PIPE", section: "internal", where: "internal", type: "path", values: "a pipe path", about: "The pipe the desktop pet talks to IMPEX through." },
  { name: "IMPEX_PET_KEY", section: "internal", where: "internal", type: "text", values: "a random key", secret: true, about: "What the desktop pet shows on that pipe, so IMPEX listens to nobody else there (ADR-0408)." },
  { name: "IMPEX_RELAUNCH", section: "internal", where: "internal", type: "text", values: "JSON", about: "The restart job the relaunch helper carries out." },
  { name: "IMPEX_SANDBOX_PARENT", section: "internal", where: "internal", type: "number", values: "process number", about: "The IMPEX that watches a sandboxed run; the run ends when that is gone." },
  { name: "IMPEX_SANDBOX_RSS_MB", section: "internal", where: "internal", type: "number", values: "megabytes", about: "The memory limit a sandboxed run's preload enforces." },
  { name: "IMPEX_SEAL_IN", section: "internal", where: "internal", type: "text", values: "base64", about: "The input of the Windows sealer's child process." },
  { name: "IMPEX_STARTED_BY", section: "internal", where: "internal", type: "text", values: "tool", about: "Set for the programs IMPEX's tools start: an IMPEX that finds it takes no settings and no orders (ADR-0408)." },
  { name: "IMPEX_WINDOW_KEY", section: "internal", where: "internal", type: "text", values: "a random key", secret: true, about: "The key IMPEX and its desktop window share, handed over when one of them starts the other (ADR-0408)." },
  { name: "IMPEX_NO_WINDOW", section: "internal", where: "internal", type: "switch", values: "1", about: "1: start without opening the window; the desktop app and the self-check set it." },

  // ---- Development and evaluations
  { name: "IMPEX_LIVE_LIMIT_MS", section: "dev", where: "dev", type: "number", values: "milliseconds", default: "360000", about: "Time limit of each scenario in npm run eval:playbooks:live." },

  // ---- Retired: nothing uses these any more
  { name: "IMPEX_CLAUDE_MODEL", section: "models", where: "any", type: "text", values: "a model id", about: "Which Claude model to use.", retired: "Never read: the paid help from Claude (ADR-0401) is Opus 5.6 and Sonnet 5.6, and nothing else can be set." },
  { name: "IMPEX_CLAUDE_EFFORT", section: "models", where: "any", type: "text", values: "an effort", about: "Claude's effort.", retired: "Never read: how hard the paid help from Claude thinks is fixed in the code (ADR-0402)." },
  { name: "ANTHROPIC_API_KEY", section: "models", where: "any", type: "text", values: "an API key", secret: true, about: "Claude API key.", retired: "No model uses it: Opus 5.6 and Sonnet 5.6 take only the key entered on the Models page (ADR-0401). npm start reads it only to keep it out of a start-up error." },
  { name: "IMPEX_LOCAL_IMAGE_URL", section: "models", where: "any", type: "url", values: "a URL", about: "A local image server.", retired: "Listed in the old .env.example but never read: the image tool's local option is not connected to any setting." },
  { name: "IMPEX_LOCAL_IMAGE_MODEL", section: "models", where: "any", type: "text", values: "a model name", about: "A local image model.", retired: "Listed in the old .env.example but never read." },
  { name: "WHATSAPP_TOKEN", section: "channels", where: "any", type: "text", values: "a token", secret: true, about: "WhatsApp token.", retired: WHATSAPP_RETIRED },
  { name: "WHATSAPP_APP_SECRET", section: "channels", where: "any", type: "text", values: "a secret", secret: true, about: "WhatsApp app secret.", retired: WHATSAPP_RETIRED },
  { name: "WHATSAPP_VERIFY_TOKEN", section: "channels", where: "any", type: "text", values: "a token", secret: true, about: "WhatsApp verify token.", retired: WHATSAPP_RETIRED },
  { name: "IMPEX_WHATSAPP_CALLS", section: "channels", where: "any", type: "switch", values: ON_OFF, about: "WhatsApp call agent.", retired: "Read only by src/whatsapp/whatsapp.ts, which nothing imports since WhatsApp was retired." },
  { name: "IMPEX_CALL_PORT", section: "channels", where: "any", type: "number", values: "a port number", about: "WhatsApp call agent port.", retired: "Read only by src/whatsapp/whatsapp.ts, which nothing imports since WhatsApp was retired." },
] satisfies Setting[]);

/** Names that look like settings but are not read from the environment. */
export const NOT_SETTINGS: ReadonlyMap<string, string> = new Map([
  ["IMPEX_HEADER", "the X-IMPEX mail header constant in src/email/gmail.ts"],
]);

const BY_NAME = new Map(SETTINGS.map((s) => [s.name, s]));

/** The table's row for a name, or undefined when IMPEX does not know that setting. */
export function settingNamed(name: string): Setting | undefined {
  return BY_NAME.get(name);
}

// ---- Generated files

const GENERATED = "Generated from src/config/registry.ts by `npm run settings:docs`: change the table there, not this file.";
/** Settings a person writes into .env (not unit files, the separate services, IMPEX's own child processes or evaluations). */
const inEnvFile = (s: Setting) => !s.retired && (s.where === "any" || s.where === "pc" || s.where === "server");

export function renderEnvExample(): string {
  const out = [
    `# ${GENERATED}`,
    "# You do not need this file: `npm run setup` (or the first `npm run app`) makes a .env for you, and IMPEX starts without any key.",
    "# A free key makes it reliable: paste it on the Models page of the window, or put it here. Every setting is explained in docs/settings.md.",
    "GROQ_API_KEY=",
  ];
  for (const [section, title] of Object.entries(SECTIONS)) {
    const rows = SETTINGS.filter((s) => s.section === section && inEnvFile(s) && s.name !== "GROQ_API_KEY");
    if (rows.length === 0) continue;
    out.push("", `# ---- ${title} ----`);
    for (const s of rows) {
      const only = s.where === "pc" ? " PC only." : s.where === "server" ? " Server only." : "";
      out.push(`# ${s.name}=${s.secret ? "" : s.default ?? ""}  # ${s.about}${only} [${s.values}]`);
    }
  }
  return out.join("\n") + "\n";
}

const cell = (text: string) => text.replace(/\|/g, "\\|");
const WHERE_TEXT: Record<Where, string> = {
  any: "PC or server", pc: "PC", server: "server", unit: "deploy unit", public: ".env.public", broker: "broker", internal: "IMPEX", dev: "evaluations",
};

/** docs/settings.md. `loader`: the names loadConfig reads (index.ts `loaderNames()`). */
export function renderSettingsDoc(loader: ReadonlySet<string>): string {
  const live = SETTINGS.filter((s) => !s.retired);
  const retired = SETTINGS.filter((s) => s.retired);
  const out = [
    "# Settings",
    "",
    GENERATED,
    "`npm test` fails when the code reads a setting this table lacks, when a setting is read nowhere, or when this file or",
    "`.env.example` is out of date.",
    "",
    "Settings go in `.env` beside `package.json` on the PC or the server (a value already in the real environment wins); free",
    "provider keys can also be pasted on the Models page. Never commit a `.env`, and never paste a secret into a chat or a document.",
    "",
    `${live.length} settings in use, ${retired.length} retired. ${live.filter((s) => loader.has(s.name)).length} are read once at start by \`src/config/\` (Loader: yes):`,
    "a wrong value there stops the start with a message that names the setting. The others are read where they are used, so a",
    "typo is not reported; new settings go through the loader (the test lets the others only shrink).",
    "",
    "Default: used when the setting is unset; empty means off or none. Secret: a key, token, password or private address that",
    "IMPEX never shows, logs or sends.",
  ];
  for (const [section, title] of Object.entries(SECTIONS)) {
    const rows = live.filter((s) => s.section === section);
    if (rows.length === 0) continue;
    out.push("", `## ${title}`, "", "| Setting | Default | Values | Where | Loader | What it does |", "|-|-|-|-|-|-|");
    for (const s of rows) {
      const def = s.default === undefined ? "" : `\`${cell(s.default)}\``;
      out.push(`| \`${s.name}\`${s.secret ? " (secret)" : ""} | ${def} | ${cell(s.values)} | ${WHERE_TEXT[s.where]} | ${loader.has(s.name) ? "yes" : "no"} | ${cell(s.about)} |`);
    }
  }
  out.push("", "## Retired", "", "Left in the table so an old `.env` line is explained. Nothing needs them; delete them from `.env`.", "", "| Setting | Why |", "|-|-|");
  for (const s of retired) out.push(`| \`${s.name}\` | ${cell(s.retired!)} |`);
  out.push("", "## Not settings", "", "Names that look like settings but are not read from the environment.", "", "| Name | What it is |", "|-|-|");
  for (const [name, what] of NOT_SETTINGS) out.push(`| \`${name}\` | ${cell(what)} |`);
  return out.join("\n") + "\n";
}

/** The generated files, relative to the repository root. */
export async function generatedFiles(): Promise<Record<string, string>> {
  const { loaderNames } = await import("./index.ts");
  return { ".env.example": renderEnvExample(), "docs/settings.md": renderSettingsDoc(loaderNames()) };
}

// No top-level await: src/config/index.ts imports this module, and an async module could not be require()d.
if (isEntryPoint(import.meta.url)) {
  const root = path.resolve(import.meta.dirname, "../..");
  void generatedFiles().then((files) => {
    for (const [file, text] of Object.entries(files)) {
      fs.writeFileSync(path.join(root, file), text, "utf8");
      console.log(`wrote ${file}`);
    }
  });
}
