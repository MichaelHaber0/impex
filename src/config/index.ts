import path from "node:path";
import { z } from "zod";
import { DEFAULT_GROQ_MODEL, findModel, modelIds } from "../models/catalog.ts";
import { FREE_PROVIDERS, gatewayRefusal, isClaudeModel, isFreeOpenRouterModel, type FreeProviderId } from "../models/free-providers.ts";
import { isEmailAddress } from "../shared/address.ts";
import { AUTONOMY_LEVELS, type Autonomy } from "../governor.ts";

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export type Effort = (typeof EFFORTS)[number];
export type LogLevel = (typeof LOG_LEVELS)[number];

export interface Config {
  secrets: {
    groqApiKey?: string;
    apiToken?: string;
    telegramToken?: string;
    /** OAuth client for npm run gmail:auth (ADR-0009). */
    gmailClient?: { clientId: string; clientSecret: string };
    /** Set only when Gmail is fully connected (client + refresh token). */
    gmail?: { clientId: string; clientSecret: string; refreshToken: string };
    /** Former WhatsApp credentials, kept only for log redaction. */
    retiredWhatsApp?: { token?: string; appSecret?: string; verifyToken?: string };
    /** Key for the custom OpenAI-compatible provider; a local server needs none. */
    customApiKey?: string;
    /** OpenAI, for ask_chatgpt (ADR-0041). */
    openaiApiKey?: string;
    /** Twilio account for outbound SMS (ADR-0020). */
    twilio?: { accountSid: string; authToken: string };
    elevenLabsApiKey?: string;
  };
  /** A third, OpenAI-compatible model provider (ADR-0020): Gemini, OpenRouter, a local Ollama... */
  custom?: { baseUrl: string; model: string; name: string; vision: boolean; priceIn: number; priceOut: number; maxOutputTokens: number; historyChars: number };
  /** Free and open-model providers switched on by their key (ADR-0027); `model` only when Michael fixed one. */
  freeProviders: Array<{ id: FreeProviderId; apiKey?: string; model?: string; baseUrl: string }>;
  /** The open endpoints that need no key are in use (IMPEX_KEYLESS, default on). */
  keyless: boolean;
  /** Ask each provider for its model list at start-up and every few hours (IMPEX_DISCOVER, default on). */
  discover: boolean;
  /** Test the free models once a day and use the ones that pass (IMPEX_MODEL_SCOUT, default off; on for the server, ADR-0089). */
  modelScout: boolean;
  /** Models whose provider allows free use for trial / evaluation only: left out (skip, default) or kept (IMPEX_SCOUT_TRIAL). */
  scoutTrial: "skip" | "keep";
  /** Switch to the next model when one has used this share of its minute or its day (IMPEX_SWITCH_AT percent, default 90; 100 waits for the limit). */
  switchAt: number;
  /** Michael's calendar as a private iCal address (IMPEX_CALENDAR_ICS). */
  calendarIcs?: string;
  /** A private ntfy topic: free push notifications to Michael's phone (IMPEX_NTFY_TOPIC). */
  ntfyTopic?: string;
  /** When every model is at its limit, how long one model call may wait for the first to free up (IMPEX_MAX_WAIT_MIN, default 3). */
  maxWaitMs: number;
  /** The order in which configured providers are tried (IMPEX_MODEL_ORDER). */
  modelOrder: string[];
  /**
   * Per-use paid services Michael allowed although the daily budget is $0 (IMPEX_PAID_SERVICES: "sms", "elevenlabs").
   * At a $0 budget the others stay off even when their keys are set (ADR-0094); with a budget above $0 they are on.
   */
  paidServices: string[];
  /** Outbound SMS: IMPEX's Twilio number and Michael's number, both with country code. */
  sms?: { from: string; to: string };
  /** A Windows notification when IMPEX has something to say and the chat window is not open. */
  desktopNotify: boolean;
  /** Background goals (ADR-0020): work sessions per goal and total spend per goal. */
  goals: { maxRounds: number; maxCostUsd: number };
  /** Speech in and out on the server (Groq Whisper and Orpheus, or ElevenLabs for the voice). */
  voice: { enabled: boolean; sttModel: string; ttsModel: string; ttsVoice: string; elevenLabsVoiceId?: string; localStt?: { url: string; model: string } };
  telegramChats: number[];
  /** Email interface (npm run email): IMPEX's address (default <account>+impex@…) and allowed senders (default: the account). */
  email: { address?: string; allow: string[] };
  /** How much IMPEX may do without asking (ADR-0014): ask (default) | auto | full. */
  autonomy: Autonomy;
  /** Autonomy (READ.md §7): reversible tools that may run without asking (add) or must always ask (remove). */
  grants: { add: string[]; remove: string[] };
  apiPort: number;
  /** "auto" (default) = chosen by remaining credit (ADR-0015); anything else is used exactly as given. */
  modelEffort: Effort;
  groq: { model: string };
  maxTokens: number;
  timeoutMs: number;
  dailyBudgetUsd: number;
  dataDir: string;
  mcpConfigFile: string;
  limits: { maxSteps: number; maxTimeMs: number; maxCostUsd: number; autoContinueMax: number };
  /** Summarize the older part of a conversation once its history exceeds this many characters (ADR-0017). */
  compactChars: number;
  /** PC control tools (ADR-0018): IMPEX_PC_CONTROL=on. Off by default. */
  pcControl: boolean;
  /** Reflection after tasks, the improve-yourself skill and self-written tools (ADR-0019): IMPEX_SELF_IMPROVE=on. */
  selfImprove: boolean;
  logLevel: LogLevel;
  warnings: string[];
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

const int = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

// Each entry: schema + the human-readable expected format (never echoes the value).
const FIELDS = {
  IMPEX_MODEL_EFFORT: { schema: z.enum(EFFORTS), expected: EFFORTS.join(" | ") },
  IMPEX_GROQ_MODEL: { schema: z.string(), expected: "a model id" },
  IMPEX_MAX_TOKENS: { schema: int(1, 128_000), expected: "an integer from 1 to 128000" },
  IMPEX_TIMEOUT_MS: { schema: int(1_000, 600_000), expected: "an integer from 1000 to 600000" },
  IMPEX_DAILY_BUDGET_USD: { schema: z.coerce.number().nonnegative(), expected: "a number greater than or equal to 0" },
  IMPEX_DATA_DIR: { schema: z.string(), expected: "a directory path" },
  IMPEX_MCP_CONFIG: { schema: z.string(), expected: "a file path" },
  IMPEX_API_PORT: { schema: int(1, 65_535), expected: "a port number from 1 to 65535" },
  IMPEX_LOG_LEVEL: { schema: z.enum(LOG_LEVELS), expected: LOG_LEVELS.join(" | ") },
  IMPEX_SELF_IMPROVE: { schema: z.enum(["on", "off"]), expected: "on | off" },
  IMPEX_PC_CONTROL: { schema: z.enum(["on", "off"]), expected: "on | off" },
  IMPEX_AUTONOMY: { schema: z.enum(AUTONOMY_LEVELS), expected: AUTONOMY_LEVELS.join(" | ") },
  IMPEX_COMPACT_CHARS: { schema: int(10_000, 2_000_000), expected: "an integer from 10000 to 2000000" },
  IMPEX_MAX_STEPS: { schema: int(1, 200), expected: "an integer from 1 to 200" },
  IMPEX_AUTO_CONTINUE: { schema: int(0, 100_000), expected: "an integer from 0 to 100000" },
  // 0 (the default): no time limit at all; Michael stops a task himself when he wants to.
  IMPEX_TASK_TIMEOUT_MS: { schema: z.coerce.number().int().refine((n) => n === 0 || (n >= 5_000 && n <= 86_400_000)), expected: "0 (no limit) or an integer from 5000 to 86400000" },
  IMPEX_TASK_BUDGET_USD: { schema: z.coerce.number().positive(), expected: "a number greater than 0" },
  IMPEX_CUSTOM_BASE_URL: { schema: z.string().regex(/^https?:\/\/\S+$/), expected: "an http(s) URL ending before /chat/completions" },
  IMPEX_CUSTOM_MODEL: { schema: z.string().min(1).max(200), expected: "a model id" },
  IMPEX_CUSTOM_NAME: { schema: z.string().regex(/^[\w .-]{1,24}$/), expected: "a short name (letters, digits, spaces)" },
  IMPEX_CUSTOM_VISION: { schema: z.enum(["on", "off"]), expected: "on | off" },
  IMPEX_CUSTOM_PRICE_IN: { schema: z.coerce.number().min(0), expected: "USD per million input tokens (0 for free)" },
  IMPEX_CUSTOM_PRICE_OUT: { schema: z.coerce.number().min(0), expected: "USD per million output tokens (0 for free)" },
  IMPEX_CUSTOM_MAX_OUTPUT: { schema: int(256, 128_000), expected: "an integer from 256 to 128000" },
  IMPEX_CUSTOM_HISTORY_CHARS: { schema: int(4_000, 4_000_000), expected: "an integer from 4000 to 4000000" },
  IMPEX_DESKTOP_NOTIFY: { schema: z.enum(["on", "off"]), expected: "on | off" },
  IMPEX_GOAL_ROUNDS: { schema: int(1, 40), expected: "an integer from 1 to 40" },
  IMPEX_GOAL_BUDGET_USD: { schema: z.coerce.number().positive(), expected: "a number greater than 0" },
  IMPEX_VOICE: { schema: z.enum(["on", "off"]), expected: "on | off" },
  IMPEX_STT_MODEL: { schema: z.string().min(1).max(100), expected: "a speech-to-text model id" },
  IMPEX_TTS_MODEL: { schema: z.string().min(1).max(100), expected: "a text-to-speech model id" },
  IMPEX_CALENDAR_ICS: { schema: z.string().regex(/^https:\/\/\S+$/), expected: "your calendar's private iCal (https) address" },
  IMPEX_NTFY_TOPIC: { schema: z.string().regex(/^[\w-]{12,64}$/), expected: "a long random topic name (letters, digits, - and _)" },
  IMPEX_KEYLESS: { schema: z.enum(["on", "off"]), expected: "on | off" },
  IMPEX_DISCOVER: { schema: z.enum(["on", "off"]), expected: "on | off" },
  IMPEX_MODEL_SCOUT: { schema: z.enum(["on", "off"]), expected: "on | off" },
  IMPEX_SCOUT_TRIAL: { schema: z.enum(["skip", "keep"]), expected: "skip | keep" },
  IMPEX_SWITCH_AT: { schema: int(50, 100), expected: "an integer from 50 to 100 (percent)" },
  IMPEX_MAX_WAIT_MIN: { schema: int(0, 720), expected: "an integer from 0 to 720 (minutes)" },
  IMPEX_TTS_VOICE: { schema: z.string().regex(/^[\w -]{1,40}$/), expected: "a voice name" },
} as const;

type FieldName = keyof typeof FIELDS;

function clean(value: string | undefined): string | undefined {
  const v = value?.trim();
  return v ? v : undefined;
}

// Placeholder values like "sk-ant-your-key-here" count as unset, not as a key to try.
function cleanKey(value: string | undefined): string | undefined {
  const v = clean(value);
  return v && !/your[-_]?key/i.test(v) ? v : undefined;
}

function isLoopbackEndpoint(value: string): boolean {
  const url = URL.parse(value);
  return Boolean(url && ["http:", "https:"].includes(url.protocol) && ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)
    && !url.username && !url.password && !url.search && !url.hash);
}

export function loadConfig(env: Record<string, string | undefined>): Config {
  const problems: string[] = [];
  const groqApiKey = cleanKey(env.GROQ_API_KEY);
  const openaiApiKey = cleanKey(env.OPENAI_API_KEY);

  // A free provider is on when its key is there. An explicitly configured Ollama endpoint can discover local models.
  // The keyless ones (open endpoints, ADR-0028) are on unless Michael switched them off.
  const keyless = (clean(env.IMPEX_KEYLESS) ?? "on").toLowerCase() !== "off";
  const freeProviders: Config["freeProviders"] = [];
  const ignoredModels: string[] = [];
  for (const p of FREE_PROVIDERS) {
    const upper = p.id.toUpperCase();
    const apiKey = p.keyEnv ? cleanKey(env[p.keyEnv]) : undefined;
    const modelEnv = p.id === "ollama" ? "OLLAMA_MODEL" : `IMPEX_${upper}_MODEL`;
    const requestedModel = clean(env[modelEnv]);
    // Kilo and OpenRouter never serve production from a router or an nvidia/ endpoint (E-43), also when one is set
    // here. It is left out with a note instead of stopping the start: IMPEX's own message used to suggest
    // openrouter/free, and the provider's models are then chosen from its list as if nothing was set.
    const refusal = requestedModel ? gatewayRefusal(p.id, requestedModel) : undefined;
    if (refusal) {
      ignoredModels.push(`${modelEnv}=${requestedModel!.slice(0, 80)} is not used: ${refusal === "router" ? "it is a router that picks the model for each request and can answer from trial-only endpoints" : "NVIDIA's free endpoints are for trial use only"}. IMPEX chooses ${p.name}'s free models from its list itself; set a concrete model id to fix one.`);
    } else if (p.id === "openrouter" && requestedModel && !isFreeOpenRouterModel(requestedModel)) {
      problems.push("IMPEX_OPENROUTER_MODEL: choose a :free model (a concrete one, not the openrouter/free router)");
    }
    const model = requestedModel && !refusal && !isClaudeModel(requestedModel) ? requestedModel : undefined;
    const configuredUrl = clean(env[p.id === "ollama" ? "OLLAMA_BASE_URL" : `IMPEX_${upper}_BASE_URL`]);
    const baseUrl = configuredUrl ?? p.baseUrl;
    if (!/^https?:\/\/\S+$/.test(baseUrl)) problems.push(`${p.id === "ollama" ? "OLLAMA_BASE_URL" : `IMPEX_${upper}_BASE_URL`}: expected an http(s) URL`);
    const localOllamaDiscovery = p.id === "ollama" && configuredUrl && isLoopbackEndpoint(configuredUrl);
    if (p.keyless ? keyless : p.keyEnv ? apiKey : model || localOllamaDiscovery) freeProviders.push({ id: p.id, baseUrl, ...(apiKey ? { apiKey } : {}), ...(model ? { model } : {}) });
  }
  const DEFAULT_ORDER = ["gemini", "cerebras", "custom", "groq", "mistral", "openrouter", "nvidia", "ollama", "kilo", "ovh", "llm7", "pollinations"];
  const modelOrder = (clean(env.IMPEX_MODEL_ORDER) ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (modelOrder.some((id) => !DEFAULT_ORDER.includes(id))) problems.push(`IMPEX_MODEL_ORDER: expected a comma-separated list of ${DEFAULT_ORDER.join(", ")}`);
  const customConfigured = Boolean(clean(env.IMPEX_CUSTOM_BASE_URL)) && !isClaudeModel(clean(env.IMPEX_CUSTOM_MODEL) ?? "");
  const keyedBrain = Boolean(groqApiKey) || customConfigured || freeProviders.some((p) => !FREE_PROVIDERS.find((f) => f.id === p.id)?.keyless);
  // First run (ADR-0103): the open endpoints that need no key are enough to start with, so a new person gets a working
  // window and is walked to a free key afterwards. Only with them switched off is a key truly required.
  if (!keyedBrain && freeProviders.length === 0) {
    problems.push("No model provider key set: IMPEX_KEYLESS is off, so set GROQ_API_KEY (free, console.groq.com) or another provider's key.");
  }

  function read<N extends FieldName>(name: N, fallback: z.infer<(typeof FIELDS)[N]["schema"]>) {
    const raw = clean(env[name]);
    if (raw === undefined) return fallback;
    const parsed = FIELDS[name].schema.safeParse(raw);
    if (parsed.success) return parsed.data as typeof fallback;
    problems.push(`${name}: expected ${FIELDS[name].expected}`);
    return fallback;
  }

  const effort = read("IMPEX_MODEL_EFFORT", "low");
  const groqModel = read("IMPEX_GROQ_MODEL", DEFAULT_GROQ_MODEL);
  const maxTokens = read("IMPEX_MAX_TOKENS", 16_000);
  const timeoutMs = read("IMPEX_TIMEOUT_MS", 120_000);
  const dailyBudgetUsd = read("IMPEX_DAILY_BUDGET_USD", 0);
  // Services that bill per use outside the model budget (ADR-0094): off at a $0 budget unless named here.
  const paidServices = (env.IMPEX_PAID_SERVICES ?? "").split(",").map((s) => s.trim().toLowerCase()).filter((s) => s === "sms" || s === "elevenlabs");
  const dataDir = read("IMPEX_DATA_DIR", "./data");
  const mcpConfigFile = read("IMPEX_MCP_CONFIG", "./impex.mcp.json");
  const apiPort = read("IMPEX_API_PORT", 7700);
  const telegramToken = clean(env.TELEGRAM_BOT_TOKEN);
  // Empty unless set (ADR-0103): a new install must not allow someone else's chat. Until set, the bot only tells each sender their own chat id.
  const chatIdsRaw = clean(env.IMPEX_TELEGRAM_CHAT_IDS) ?? "";
  const telegramChats = chatIdsRaw ? chatIdsRaw.split(",").map((s) => s.trim()).filter(Boolean).map(Number) : [];
  if (telegramChats.some((n) => !Number.isSafeInteger(n))) problems.push("IMPEX_TELEGRAM_CHAT_IDS: expected comma-separated numeric chat ids");
  const apiToken = clean(env.IMPEX_API_TOKEN);
  // URL-safe only: redaction runs on JSON text, where quotes/backslashes would be escaped and missed.
  if (apiToken && !/^[A-Za-z0-9_.~-]+$/.test(apiToken)) problems.push("IMPEX_API_TOKEN: expected letters, digits, _ . ~ - only");
  else if (apiToken && apiToken.length < 24) problems.push("IMPEX_API_TOKEN: expected at least 24 characters");
  const gmailClientId = clean(env.GMAIL_CLIENT_ID);
  const gmailClientSecret = clean(env.GMAIL_CLIENT_SECRET);
  const gmailRefreshToken = clean(env.GMAIL_REFRESH_TOKEN);
  const isAddr = isEmailAddress;
  const emailAddress = clean(env.IMPEX_EMAIL_ADDRESS)?.toLowerCase();
  if (emailAddress && !isAddr(emailAddress)) problems.push("IMPEX_EMAIL_ADDRESS: expected an email address");
  const emailAllow = (clean(env.IMPEX_EMAIL_ALLOW) ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (emailAllow.some((a) => !isAddr(a))) problems.push("IMPEX_EMAIL_ALLOW: expected comma-separated email addresses");
  const toolList = (name: "IMPEX_GRANTS" | "IMPEX_ASK") => {
    const names = (clean(env[name]) ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (names.some((n) => !/^[\w-]{1,64}$/.test(n))) problems.push(`${name}: expected comma-separated tool names`);
    return names;
  };
  const retiredWhatsApp = {
    token: clean(env.WHATSAPP_TOKEN), appSecret: clean(env.WHATSAPP_APP_SECRET), verifyToken: clean(env.WHATSAPP_VERIFY_TOKEN),
  };
  const grantsAdd = toolList("IMPEX_GRANTS");
  const grantsRemove = toolList("IMPEX_ASK");
  const logLevel = read("IMPEX_LOG_LEVEL", "info");
  const autonomy = read("IMPEX_AUTONOMY", "ask");
  const pcControl = read("IMPEX_PC_CONTROL", "off") === "on";
  const selfImprove = read("IMPEX_SELF_IMPROVE", "off") === "on";
  const maxSteps = read("IMPEX_MAX_STEPS", 40);
  const autoContinueMax = read("IMPEX_AUTO_CONTINUE", 100_000); // in practice: keep going until done (no "Continue")
  const compactChars = read("IMPEX_COMPACT_CHARS", 120_000);
  read("IMPEX_KEYLESS", "on");
  const discover = read("IMPEX_DISCOVER", "on") === "on";
  const modelScout = read("IMPEX_MODEL_SCOUT", "off") === "on";
  const scoutTrial = read("IMPEX_SCOUT_TRIAL", "skip");
  // E-44: a short wait when every model rests (often under a minute on the free tiers) beats failing a task halfway.
  const maxWaitMs = read("IMPEX_MAX_WAIT_MIN", 3) * 60_000;
  const switchAt = read("IMPEX_SWITCH_AT", 90) / 100;
  const calendarIcs = read("IMPEX_CALENDAR_ICS", "");
  const ntfyTopic = read("IMPEX_NTFY_TOPIC", "");
  const maxTimeMs = read("IMPEX_TASK_TIMEOUT_MS", 0); // 0: no time limit
  const maxCostUsd = read("IMPEX_TASK_BUDGET_USD", 0.5);
  const customUrl = read("IMPEX_CUSTOM_BASE_URL", "");
  const customModel = read("IMPEX_CUSTOM_MODEL", "");
  const customName = read("IMPEX_CUSTOM_NAME", "Custom");
  const customVision = read("IMPEX_CUSTOM_VISION", "off") === "on";
  const customPriceIn = read("IMPEX_CUSTOM_PRICE_IN", 0);
  const customPriceOut = read("IMPEX_CUSTOM_PRICE_OUT", 0);
  const customMaxOutput = read("IMPEX_CUSTOM_MAX_OUTPUT", 8192);
  const customHistory = read("IMPEX_CUSTOM_HISTORY_CHARS", 200_000);
  if (customUrl && !customModel) problems.push("IMPEX_CUSTOM_MODEL: required when IMPEX_CUSTOM_BASE_URL is set");
  const customApiKey = cleanKey(env.IMPEX_CUSTOM_API_KEY);
  const desktopNotify = read("IMPEX_DESKTOP_NOTIFY", "on") === "on";
  const goalRounds = read("IMPEX_GOAL_ROUNDS", 10);
  const goalBudget = read("IMPEX_GOAL_BUDGET_USD", 2);
  const voiceOn = read("IMPEX_VOICE", "on") === "on";
  const sttModel = read("IMPEX_STT_MODEL", "whisper-large-v3");
  const localSttUrl = clean(env.IMPEX_LOCAL_STT_URL);
  const localSttModel = clean(env.IMPEX_LOCAL_STT_MODEL) ?? "whisper";
  if (localSttUrl && !isLoopbackEndpoint(localSttUrl)) problems.push("IMPEX_LOCAL_STT_URL: expected a loopback transcription endpoint");
  const ttsModel = read("IMPEX_TTS_MODEL", "canopylabs/orpheus-v1-english");
  const ttsVoice = read("IMPEX_TTS_VOICE", "troy");
  const elevenLabsApiKey = cleanKey(env.ELEVENLABS_API_KEY);
  const elevenLabsVoiceId = clean(env.ELEVENLABS_VOICE_ID);
  if (elevenLabsVoiceId && !/^[\w-]{6,64}$/.test(elevenLabsVoiceId)) problems.push("ELEVENLABS_VOICE_ID: expected a voice id (letters and digits)");
  const phone = (v: string | undefined) => v?.replace(/[\s()-]/g, "");
  const twilioSid = clean(env.TWILIO_ACCOUNT_SID);
  const twilioToken = clean(env.TWILIO_AUTH_TOKEN);
  const smsFrom = phone(clean(env.TWILIO_FROM));
  const smsTo = phone(clean(env.IMPEX_SMS_TO));
  if (smsFrom && !/^\+\d{7,15}$/.test(smsFrom)) problems.push("TWILIO_FROM: expected a phone number with country code, e.g. +15551234567");
  if (smsTo && !/^\+\d{7,15}$/.test(smsTo)) problems.push("IMPEX_SMS_TO: expected a phone number with country code, e.g. +15551234567");
  if (twilioSid && !/^AC[0-9a-fA-F]{32}$/.test(twilioSid)) problems.push("TWILIO_ACCOUNT_SID: expected the Account SID from the Twilio console (starts with AC)");

  if (!findModel("groq", groqModel)) {
    problems.push(`IMPEX_GROQ_MODEL: expected one of ${modelIds("groq").join(", ")}`);
  }

  if (problems.length > 0) {
    throw new ConfigError(`Invalid configuration:\n  - ${problems.join("\n  - ")}`);
  }

  const warnings: string[] = [...ignoredModels];
  if (!keyedBrain) warnings.push("No free model key yet: IMPEX runs on open endpoints that need no sign-up. They are slower, can be busy, and your messages go to those services. A free key from Google (Gemini) takes two minutes: paste it on the Models page of the window.");
  if (Object.entries(env).some(([name, value]) => /^(?:IMPEX_)?WHATSAPP_/.test(name) && clean(value))) {
    warnings.push("The IMPEX WhatsApp integration has been retired. Its old settings are ignored.");
  }
  // The two older Saunders outreach engines were retired (ADR-0108): their settings start nothing. Names only, never values.
  const retiredSales = Object.keys(env).filter((name) => /^IMPEX_SALES(?:_|$)/.test(name) && clean(env[name]) && clean(env[name])!.toLowerCase() !== "off").sort();
  if (retiredSales.length) {
    warnings.push(`The older Saunders outreach has been retired, so ${retiredSales.join(", ")} ${retiredSales.length > 1 ? "are" : "is"} ignored and can be deleted. Businesses run in the Business OS now (IMPEX_BUSINESS_OS, docs/business-os.md).`);
  }
  const smsSet = [twilioSid, twilioToken, smsFrom, smsTo].filter(Boolean).length;
  if (smsSet === 4 && dailyBudgetUsd === 0 && !paidServices.includes("sms")) warnings.push("SMS is off: Twilio bills per message and the daily budget is $0. Set IMPEX_PAID_SERVICES=sms to allow it.");
  if (elevenLabsApiKey && dailyBudgetUsd === 0 && !paidServices.includes("elevenlabs")) warnings.push("The ElevenLabs voice is off: it can bill beyond its free allowance and the daily budget is $0. Set IMPEX_PAID_SERVICES=elevenlabs to allow it.");
  if (smsSet > 0 && smsSet < 4) warnings.push("SMS not connected: set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM and IMPEX_SMS_TO.");
  if ((gmailClientId || gmailClientSecret || gmailRefreshToken) && !(gmailClientId && gmailClientSecret && gmailRefreshToken)) {
    warnings.push(gmailClientId && gmailClientSecret
      ? "Gmail not connected yet: run npm run gmail:auth and put GMAIL_REFRESH_TOKEN in .env."
      : "Gmail not connected: set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET, then run npm run gmail:auth.");
  }

  const secrets: Config["secrets"] = {};
  if (groqApiKey) secrets.groqApiKey = groqApiKey;
  if (apiToken) secrets.apiToken = apiToken;
  if (telegramToken) secrets.telegramToken = telegramToken;
  if (Object.values(retiredWhatsApp).some(Boolean)) {
    secrets.retiredWhatsApp = Object.freeze(retiredWhatsApp);
  }
  if (customApiKey) secrets.customApiKey = customApiKey;
  if (openaiApiKey) secrets.openaiApiKey = openaiApiKey;
  if (elevenLabsApiKey) secrets.elevenLabsApiKey = elevenLabsApiKey;
  if (twilioSid && twilioToken) secrets.twilio = Object.freeze({ accountSid: twilioSid, authToken: twilioToken });
  if (gmailClientId && gmailClientSecret) {
    secrets.gmailClient = Object.freeze({ clientId: gmailClientId, clientSecret: gmailClientSecret });
    if (gmailRefreshToken) secrets.gmail = Object.freeze({ clientId: gmailClientId, clientSecret: gmailClientSecret, refreshToken: gmailRefreshToken });
  }

  return Object.freeze({
    secrets: Object.freeze(secrets),
    modelEffort: effort,
    groq: Object.freeze({ model: groqModel }),
    maxTokens,
    timeoutMs,
    dailyBudgetUsd,
    paidServices: Object.freeze(paidServices) as string[],
    dataDir: path.resolve(dataDir),
    mcpConfigFile: path.resolve(mcpConfigFile),
    apiPort,
    telegramChats: Object.freeze(telegramChats) as number[],
    autonomy,
    grants: Object.freeze({ add: Object.freeze(grantsAdd) as string[], remove: Object.freeze(grantsRemove) as string[] }),
    email: Object.freeze({ ...(emailAddress ? { address: emailAddress } : {}), allow: Object.freeze(emailAllow) as string[] }),
    // Michael never presses Continue (2026-11-18): the step budget extends itself until the time or cost limit.
    limits: Object.freeze({ maxSteps, maxTimeMs, maxCostUsd, autoContinueMax }),
    ...(customUrl && customModel && !isClaudeModel(customModel)
      ? { custom: Object.freeze({ baseUrl: customUrl, model: customModel, name: customName, vision: customVision, priceIn: customPriceIn, priceOut: customPriceOut, maxOutputTokens: customMaxOutput, historyChars: customHistory }) }
      : {}),
    ...(secrets.twilio && smsFrom && smsTo ? { sms: Object.freeze({ from: smsFrom, to: smsTo }) } : {}),
    freeProviders: Object.freeze(freeProviders) as Config["freeProviders"],
    keyless,
    discover,
    modelScout,
    scoutTrial,
    maxWaitMs,
    switchAt,
    ...(calendarIcs ? { calendarIcs } : {}),
    ...(ntfyTopic ? { ntfyTopic } : {}),
    // Whatever Michael listed comes first, in his order; the rest follow in the default order.
    modelOrder: Object.freeze([...modelOrder, ...DEFAULT_ORDER.filter((id) => !modelOrder.includes(id))]) as string[],
    desktopNotify,
    goals: Object.freeze({ maxRounds: goalRounds, maxCostUsd: goalBudget }),
    voice: Object.freeze({ enabled: voiceOn, sttModel, ttsModel, ttsVoice, ...(elevenLabsVoiceId ? { elevenLabsVoiceId } : {}), ...(localSttUrl ? { localStt: Object.freeze({ url: localSttUrl, model: localSttModel }) } : {}) }),
    compactChars,
    pcControl,
    selfImprove,
    logLevel,
    warnings: Object.freeze(warnings) as string[],
  });
}
