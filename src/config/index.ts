import path from "node:path";
import { z } from "zod";
import { AUTO, DEFAULT_GROQ_MODEL, findModel, modelIds } from "../models/catalog.ts";
import { FREE_PROVIDERS, type FreeProviderId } from "../models/free-providers.ts";
import { isEmailAddress } from "../shared/address.ts";
import { AUTONOMY_LEVELS, type Autonomy } from "../governor.ts";

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export type Effort = (typeof EFFORTS)[number];
export type LogLevel = (typeof LOG_LEVELS)[number];

export interface Config {
  secrets: {
    anthropicApiKey?: string;
    groqApiKey?: string;
    apiToken?: string;
    telegramToken?: string;
    /** OAuth client for npm run gmail:auth (ADR-0009). */
    gmailClient?: { clientId: string; clientSecret: string };
    /** Set only when Gmail is fully connected (client + refresh token). */
    gmail?: { clientId: string; clientSecret: string; refreshToken: string };
    /** Set only when WhatsApp is fully configured (ADR-0013). */
    whatsapp?: { token: string; phoneNumberId: string; appSecret: string; verifyToken: string };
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
  /** Switch to the next model when one has used this share of its minute or its day (IMPEX_SWITCH_AT percent, default 90; 100 waits for the limit). */
  switchAt: number;
  /** Michael's calendar as a private iCal address (IMPEX_CALENDAR_ICS). */
  calendarIcs?: string;
  /** A private ntfy topic: free push notifications to Michael's phone (IMPEX_NTFY_TOPIC). */
  ntfyTopic?: string;
  /** When every model is at its limit, how long one model call may wait for the first to free up (IMPEX_MAX_WAIT_MIN, default 15). */
  maxWaitMs: number;
  /** The order in which the free providers are tried (IMPEX_MODEL_ORDER); Claude is always first while it has budget. */
  modelOrder: string[];
  /** Outbound SMS: IMPEX's Twilio number and Michael's number, both with country code. */
  sms?: { from: string; to: string };
  /** A Windows notification when IMPEX has something to say and the chat window is not open. */
  desktopNotify: boolean;
  /** Background goals (ADR-0020): work sessions per goal and total spend per goal. */
  goals: { maxRounds: number; maxCostUsd: number };
  /** Speech in and out on the server (Groq Whisper and Orpheus, or ElevenLabs for the voice). */
  voice: { enabled: boolean; sttModel: string; ttsModel: string; ttsVoice: string; elevenLabsVoiceId?: string };
  telegramChats: number[];
  /** WhatsApp interface: allowed sender numbers (digits), local webhook port, Graph API version. */
  whatsapp: { numbers: string[]; port: number; host: string; version: string };
  /** Email interface (npm run email): IMPEX's address (default <account>+impex@…) and allowed senders (default: the account). */
  email: { address?: string; allow: string[] };
  /** How much IMPEX may do without asking (ADR-0014): ask (default) | auto | full. */
  autonomy: Autonomy;
  /** Autonomy (READ.md §7): reversible tools that may run without asking (add) or must always ask (remove). */
  grants: { add: string[]; remove: string[] };
  apiPort: number;
  /** "auto" (default) = chosen by remaining credit (ADR-0015); anything else is used exactly as given. */
  claude: { model: string; effort: Effort | "auto" };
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
  IMPEX_CLAUDE_MODEL: { schema: z.string(), expected: "a model id" },
  IMPEX_CLAUDE_EFFORT: { schema: z.enum(["auto", ...EFFORTS]), expected: ["auto", ...EFFORTS].join(" | ") },
  IMPEX_GROQ_MODEL: { schema: z.string(), expected: "a model id" },
  IMPEX_MAX_TOKENS: { schema: int(1, 128_000), expected: "an integer from 1 to 128000" },
  IMPEX_TIMEOUT_MS: { schema: int(1_000, 600_000), expected: "an integer from 1000 to 600000" },
  IMPEX_DAILY_BUDGET_USD: { schema: z.coerce.number().positive(), expected: "a number greater than 0" },
  IMPEX_DATA_DIR: { schema: z.string(), expected: "a directory path" },
  IMPEX_MCP_CONFIG: { schema: z.string(), expected: "a file path" },
  IMPEX_API_PORT: { schema: int(1, 65_535), expected: "a port number from 1 to 65535" },
  IMPEX_WHATSAPP_PORT: { schema: int(1, 65_535), expected: "a port number from 1 to 65535" },
  IMPEX_WHATSAPP_HOST: { schema: z.enum(["127.0.0.1", "0.0.0.0"]), expected: "127.0.0.1 (this computer only) | 0.0.0.0 (cloud host)" },
  WHATSAPP_API_VERSION: { schema: z.string().regex(/^v\d+\.\d+$/), expected: "a Graph API version like v24.0" },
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

export function loadConfig(env: Record<string, string | undefined>): Config {
  const problems: string[] = [];
  const anthropicApiKey = cleanKey(env.ANTHROPIC_API_KEY);
  const groqApiKey = cleanKey(env.GROQ_API_KEY);
  const openaiApiKey = cleanKey(env.OPENAI_API_KEY);

  // A free provider is on when its key is there; Ollama (no key) when a model is named for it.
  // The keyless ones (open endpoints, ADR-0028) are on unless Michael switched them off.
  const keyless = (clean(env.IMPEX_KEYLESS) ?? "on").toLowerCase() !== "off";
  const freeProviders: Config["freeProviders"] = [];
  for (const p of FREE_PROVIDERS) {
    const upper = p.id.toUpperCase();
    const apiKey = p.keyEnv ? cleanKey(env[p.keyEnv]) : undefined;
    const model = clean(env[p.id === "ollama" ? "OLLAMA_MODEL" : `IMPEX_${upper}_MODEL`]);
    const baseUrl = clean(env[p.id === "ollama" ? "OLLAMA_BASE_URL" : `IMPEX_${upper}_BASE_URL`]) ?? p.baseUrl;
    if (!/^https?:\/\/\S+$/.test(baseUrl)) problems.push(`${p.id === "ollama" ? "OLLAMA_BASE_URL" : `IMPEX_${upper}_BASE_URL`}: expected an http(s) URL`);
    if (p.keyless ? keyless : p.keyEnv ? apiKey : model) freeProviders.push({ id: p.id, baseUrl, ...(apiKey ? { apiKey } : {}), ...(model ? { model } : {}) });
  }
  const DEFAULT_ORDER = ["gemini", "cerebras", "custom", "groq", "mistral", "openrouter", "nvidia", "ollama", "ovh", "llm7", "pollinations"];
  const modelOrder = (clean(env.IMPEX_MODEL_ORDER) ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (modelOrder.some((id) => !DEFAULT_ORDER.includes(id))) problems.push(`IMPEX_MODEL_ORDER: expected a comma-separated list of ${DEFAULT_ORDER.join(", ")}`);
  if (!anthropicApiKey && !groqApiKey && !clean(env.IMPEX_CUSTOM_BASE_URL) && freeProviders.every((p) => FREE_PROVIDERS.find((f) => f.id === p.id)?.keyless)) {
    problems.push("No model provider key set: set ANTHROPIC_API_KEY and/or GROQ_API_KEY.");
  }

  function read<N extends FieldName>(name: N, fallback: z.infer<(typeof FIELDS)[N]["schema"]>) {
    const raw = clean(env[name]);
    if (raw === undefined) return fallback;
    const parsed = FIELDS[name].schema.safeParse(raw);
    if (parsed.success) return parsed.data as typeof fallback;
    problems.push(`${name}: expected ${FIELDS[name].expected}`);
    return fallback;
  }

  const claudeModel = read("IMPEX_CLAUDE_MODEL", AUTO);
  const effort = read("IMPEX_CLAUDE_EFFORT", "auto");
  const groqModel = read("IMPEX_GROQ_MODEL", DEFAULT_GROQ_MODEL);
  const maxTokens = read("IMPEX_MAX_TOKENS", 16_000);
  const timeoutMs = read("IMPEX_TIMEOUT_MS", 120_000);
  const dailyBudgetUsd = read("IMPEX_DAILY_BUDGET_USD", 5);
  const dataDir = read("IMPEX_DATA_DIR", "./data");
  const mcpConfigFile = read("IMPEX_MCP_CONFIG", "./impex.mcp.json");
  const apiPort = read("IMPEX_API_PORT", 7700);
  const telegramToken = clean(env.TELEGRAM_BOT_TOKEN);
  const chatIdsRaw = clean(env.IMPEX_TELEGRAM_CHAT_IDS) || "3473307461";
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
  const wa = {
    token: clean(env.WHATSAPP_TOKEN), phoneNumberId: clean(env.WHATSAPP_PHONE_NUMBER_ID),
    appSecret: clean(env.WHATSAPP_APP_SECRET), verifyToken: clean(env.WHATSAPP_VERIFY_TOKEN),
  };
  const waNumbers = (clean(env.IMPEX_WHATSAPP_NUMBERS) ?? "").split(",").map((s) => s.replace(/[\s+()-]/g, "")).filter(Boolean);
  if (waNumbers.some((x) => !/^\d{6,15}$/.test(x))) problems.push("IMPEX_WHATSAPP_NUMBERS: expected comma-separated phone numbers with country code");
  const waPort = read("IMPEX_WHATSAPP_PORT", 7701);
  const waHost = read("IMPEX_WHATSAPP_HOST", "127.0.0.1");
  const waVersion = read("WHATSAPP_API_VERSION", "v24.0");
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
  const maxWaitMs = read("IMPEX_MAX_WAIT_MIN", 15) * 60_000;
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

  if (claudeModel !== AUTO && !findModel("anthropic", claudeModel)) {
    problems.push(`IMPEX_CLAUDE_MODEL: expected one of ${[AUTO, ...modelIds("anthropic")].join(", ")}`);
  }
  if (!findModel("groq", groqModel)) {
    problems.push(`IMPEX_GROQ_MODEL: expected one of ${modelIds("groq").join(", ")}`);
  }

  if (problems.length > 0) {
    throw new ConfigError(`Invalid configuration:\n  - ${problems.join("\n  - ")}`);
  }

  const warnings: string[] = [];
  if (!anthropicApiKey) warnings.push("ANTHROPIC_API_KEY not set: Claude is disabled.");
  if (!groqApiKey) warnings.push("GROQ_API_KEY not set: Groq fallback is disabled.");
  const waSet = Object.values(wa).filter(Boolean).length;
  if (waSet > 0 && waSet < 4) warnings.push("WhatsApp not connected: set WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_APP_SECRET and WHATSAPP_VERIFY_TOKEN.");
  const smsSet = [twilioSid, twilioToken, smsFrom, smsTo].filter(Boolean).length;
  if (smsSet > 0 && smsSet < 4) warnings.push("SMS not connected: set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM and IMPEX_SMS_TO.");
  if ((gmailClientId || gmailClientSecret || gmailRefreshToken) && !(gmailClientId && gmailClientSecret && gmailRefreshToken)) {
    warnings.push(gmailClientId && gmailClientSecret
      ? "Gmail not connected yet: run npm run gmail:auth and put GMAIL_REFRESH_TOKEN in .env."
      : "Gmail not connected: set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET, then run npm run gmail:auth.");
  }

  const secrets: Config["secrets"] = {};
  if (anthropicApiKey) secrets.anthropicApiKey = anthropicApiKey;
  if (groqApiKey) secrets.groqApiKey = groqApiKey;
  if (apiToken) secrets.apiToken = apiToken;
  if (telegramToken) secrets.telegramToken = telegramToken;
  if (wa.token && wa.phoneNumberId && wa.appSecret && wa.verifyToken) {
    secrets.whatsapp = Object.freeze({ token: wa.token, phoneNumberId: wa.phoneNumberId, appSecret: wa.appSecret, verifyToken: wa.verifyToken });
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
    claude: Object.freeze({ model: claudeModel, effort }),
    groq: Object.freeze({ model: groqModel }),
    maxTokens,
    timeoutMs,
    dailyBudgetUsd,
    dataDir: path.resolve(dataDir),
    mcpConfigFile: path.resolve(mcpConfigFile),
    apiPort,
    telegramChats: Object.freeze(telegramChats) as number[],
    whatsapp: Object.freeze({ numbers: Object.freeze(waNumbers) as string[], port: waPort, host: waHost, version: waVersion }),
    autonomy,
    grants: Object.freeze({ add: Object.freeze(grantsAdd) as string[], remove: Object.freeze(grantsRemove) as string[] }),
    email: Object.freeze({ ...(emailAddress ? { address: emailAddress } : {}), allow: Object.freeze(emailAllow) as string[] }),
    // Michael never presses Continue (2026-11-18): the step budget extends itself until the time or cost limit.
    limits: Object.freeze({ maxSteps, maxTimeMs, maxCostUsd, autoContinueMax }),
    ...(customUrl && customModel
      ? { custom: Object.freeze({ baseUrl: customUrl, model: customModel, name: customName, vision: customVision, priceIn: customPriceIn, priceOut: customPriceOut, maxOutputTokens: customMaxOutput, historyChars: customHistory }) }
      : {}),
    ...(secrets.twilio && smsFrom && smsTo ? { sms: Object.freeze({ from: smsFrom, to: smsTo }) } : {}),
    freeProviders: Object.freeze(freeProviders) as Config["freeProviders"],
    keyless,
    discover,
    maxWaitMs,
    switchAt,
    ...(calendarIcs ? { calendarIcs } : {}),
    ...(ntfyTopic ? { ntfyTopic } : {}),
    // Whatever Michael listed comes first, in his order; the rest follow in the default order.
    modelOrder: Object.freeze([...modelOrder, ...DEFAULT_ORDER.filter((id) => !modelOrder.includes(id))]) as string[],
    desktopNotify,
    goals: Object.freeze({ maxRounds: goalRounds, maxCostUsd: goalBudget }),
    voice: Object.freeze({ enabled: voiceOn, sttModel, ttsModel, ttsVoice, ...(elevenLabsVoiceId ? { elevenLabsVoiceId } : {}) }),
    compactChars,
    pcControl,
    selfImprove,
    logLevel,
    warnings: Object.freeze(warnings) as string[],
  });
}
