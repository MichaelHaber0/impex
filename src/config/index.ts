import { unknownZone } from "../shared/local-time.ts";
import { ownerNameFor } from "../shared/owner-name.ts";
import { isCopy } from "../setup/installed.ts";
import path from "node:path";
import { z } from "zod";
import { DEFAULT_GROQ_MODEL, findModel, modelIds } from "../models/catalog.ts";
import { FREE_PROVIDERS, gatewayRefusal, modelHostOf, resolveBaseUrl, isClaudeModel, isFreeOpenRouterModel, type FreeProviderId } from "../models/free-providers.ts";
import { isEmailAddress } from "../shared/address.ts";
import { AUTONOMY_LEVELS, type Autonomy } from "../governor.ts";
import { paidAllowed, parsePaidServices, type PaidService } from "./paid.ts";
import { DEFAULT_MODEL_ORDER, settingNamed, type Setting } from "./registry.ts";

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
  custom?: { baseUrl: string; model: string; name: string; vision: boolean; priceIn: number; priceOut: number; maxOutputTokens: number; historyChars: number; /** He says nobody else sees what it is sent (E-93). */ keepsPrivate?: true };
  /** Free and open-model providers switched on by their key (ADR-0027); `model` only when Michael fixed one. */
  freeProviders: Array<{ id: FreeProviderId; apiKey?: string; model?: string; baseUrl: string }>;
  /** The Cloudflare account Workers AI runs in (CLOUDFLARE_ACCOUNT_ID, ADR-0160): a key added at run time needs it. */
  cloudflareAccountId?: string;
  /** The open endpoints that need no key are in use (IMPEX_KEYLESS, default on). */
  keyless: boolean;
  /** Ask each provider for its model list at start-up and every few hours (IMPEX_DISCOVER, default on). */
  discover: boolean;
  /** Test the free models once a day and use the ones that pass (IMPEX_MODEL_SCOUT, default off; on for the server, ADR-0089). */
  modelScout: boolean;
  /** Models whose provider allows free use for trial / evaluation only: left out (skip, default) or kept (IMPEX_SCOUT_TRIAL). */
  scoutTrial: "skip" | "keep";
  /** How preferences are learned from Michael's messages (ADR-0135). */
  memoryLearning: "auto" | "explicit" | "off";
  /** Switch to the next model when one has used this share of its minute or its day (IMPEX_SWITCH_AT percent, default 90; 100 waits for the limit). */
  switchAt: number;
  /** Michael's calendar as a private iCal address (IMPEX_CALENDAR_ICS). */
  calendarIcs?: string;
  /** A private ntfy topic: free push notifications to Michael's phone (IMPEX_NTFY_TOPIC). */
  ntfyTopic?: string;
  /** Quiet hours the owner starts with, e.g. "22:00-07:00" (IMPEX_QUIET_HOURS, ADR-0223); his own words by text replace it. */
  quietHours?: string;
  /** When every model is at its limit, how long one model call may wait for the first to free up (IMPEX_MAX_WAIT_MIN, default 3). */
  maxWaitMs: number;
  /** The most context, in tokens, IMPEX asks the local Ollama for (IMPEX_OLLAMA_CONTEXT): "auto" by this computer's memory, 0 Ollama's own. */
  ollamaContext: number | "auto";
  /** The order in which configured providers are tried (IMPEX_MODEL_ORDER). */
  modelOrder: string[];
  /**
   * Per-use paid services Michael allowed (IMPEX_PAID_SERVICES: "sms", "elevenlabs", "openai"). The others stay off even
   * when their keys are set, whatever the daily budget (ADR-0094, E-85, E-89; `src/config/paid.ts`).
   */
  paidServices: PaidService[];
  /** Telegram's "/vault create" and "/vault unlock" (IMPEX_VAULT_CHAT_UNLOCK): off, the passphrase is typed in the window only (ADR-0374). */
  vaultChatUnlock: boolean;
  /** Outbound SMS: IMPEX's Twilio number and Michael's number, both with country code. */
  sms?: { from: string; to: string };
  /** A Windows notification when IMPEX has something to say and the chat window is not open. */
  desktopNotify: boolean;
  /** Background goals (ADR-0020, ADR-0182): work sessions, paid spend, wall-clock time per goal, and the longest one session. */
  goals: { maxRounds: number; maxCostUsd: number; maxHours: number; sessionMs: number; pingMs: number; concurrency: number };
  /** ADR-0240: pushes an hour before the rest wait for a summary, and the summaries the environment asks for (his own words override them). */
  notify: { ratePerHour: number; daily?: string; weekly?: string };
  /** ADR-0242: the proactive opportunity engine (scores what it notices against a known objective). */
  proactive: boolean;
  /** ADR-0273: checks the delivered products he asked it to watch; everyMs is the pause between checks of a healthy one. */
  maintenance: { enabled: boolean; everyMs: number };
  /** Speech in and out on the server (Groq Whisper and Orpheus, or ElevenLabs for the voice). */
  voice: { enabled: boolean; calls: boolean; sttModel: string; ttsModel: string; ttsVoice: string; elevenLabsVoiceId?: string; localStt?: { url: string; model: string } };
  telegramChats: number[];
  /** Email interface (npm run email): IMPEX's address (default <account>+impex@…) and allowed senders (default: the account). */
  /** `owner`: Michael's own addresses (E-131): "send me", "cc me" bind to them, with the connected mail accounts'. */
  email: { address?: string; allow: string[]; owner: string[] };
  /** Feedback digests from the public service (ADR-0171): where `npm run feedback:mail` mails them and where it finds them. */
  feedback: { email?: string; spool: string };
  /** The record and review of each of Michael's own conversations (ADR-0185). */
  sessionLog: { enabled: boolean; idleMs: number; dir: string };
  /** How much IMPEX may do without asking (ADR-0014): ask (default) | auto | full. */
  autonomy: Autonomy;
  /** Autonomy (READ.md §7): reversible tools that may run without asking (add) or must always ask (remove). */
  grants: { add: string[]; remove: string[] };
  /** Git account names, besides the owner of IMPEX's own repository, whose repositories count as his (E-03). */
  ownGitOwners: string[];
  /** Whose copy this is, when it is not the one IMPEX was written for (E-301). */
  ownerName?: string;
  apiPort: number;
  /**
   * Who may reach the window and the local API by name (E-449, ADR-0284): IMPEX_HTTP_HOSTS plus the hosts of
   * IMPEX_PUBLIC_URL, IMPEX_SITES_URL and IMPEX_WEB_PUBLISH_URL; whether IMPEX's quick tunnel is on; the trusted proxy
   * setting as written (unset: undefined); the server's public address.
   */
  web: { hosts: string[]; tunnel: boolean; trustProxy?: string; publicUrl?: string; /** IMPEX_WINDOW_CHECK (ADR-0408), on unless "off": who has only the sign-in code looks and stops. */ windowCheck: boolean };
  /** The IMPEX iMessage line his phone is linked through (ADR-0519); undefined: IMPEX_IMESSAGE_URL=off. */
  imessageUrl?: string;
  /** Where the desktop app's IMPEX account is kept (ADR-0424); undefined: IMPEX_ACCOUNT_URL=off. */
  accountUrl?: string;
  /** "auto" (default) = chosen by remaining credit (ADR-0015); anything else is used exactly as given. */
  modelEffort: Effort;
  groq: { model: string };
  maxTokens: number;
  timeoutMs: number;
  dailyBudgetUsd: number;
  dataDir: string;
  /** Backups of what IMPEX knows (ADR-0419): another folder than data/backups, and the daily one. */
  backups: { dir?: string; daily: boolean };
  mcpConfigFile: string;
  limits: { maxSteps: number; maxTimeMs: number; maxCostUsd: number; autoContinueMax: number };
  /** Summarize the older part of a conversation once its history exceeds this many characters (ADR-0017). */
  compactChars: number;
  /** PC control tools (ADR-0018): IMPEX_PC_CONTROL=on. Off by default. */
  pcControl: boolean;
  /** `recall` also shows notes about other parts of the owner's work that share a name with what it found (ADR-0259). Off by default. */
  crossProjectLinks: boolean;
  /** Where the iPhone shortcuts IMPEX makes are signed, or "off" (ADR-0384). */
  shortcutSigner: string;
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
const onOff = z.enum(["on", "off"]);
/** A name, not a sentence: it goes into IMPEX's own instructions. */
export const OWNER_NAME = /^\p{L}[\p{L}\p{M}\p{N} .'\u2019-]{0,39}$/u;

// The settings this loader checks. Each one's default and the text of its error message ("expected ...", which never
// echoes the value) come from its row in the settings table (registry.ts), the one place a setting is described.
const FIELDS = {
  IMPEX_MODEL_EFFORT: z.enum(EFFORTS),
  IMPEX_GROQ_MODEL: z.string(),
  IMPEX_MAX_TOKENS: int(1, 128_000),
  IMPEX_TIMEOUT_MS: int(1_000, 600_000),
  IMPEX_DAILY_BUDGET_USD: z.coerce.number().nonnegative(),
  IMPEX_DATA_DIR: z.string(),
  IMPEX_MCP_CONFIG: z.string(),
  IMPEX_API_PORT: int(1, 65_535),
  IMPEX_LOG_LEVEL: z.enum(LOG_LEVELS),
  IMPEX_SELF_IMPROVE: onOff,
  IMPEX_PC_CONTROL: onOff,
  IMPEX_CROSS_PROJECT_LINKS: onOff,
  IMPEX_DAILY_BACKUP: onOff,
  IMPEX_AUTONOMY: z.enum(AUTONOMY_LEVELS),
  IMPEX_COMPACT_CHARS: int(10_000, 2_000_000),
  IMPEX_MAX_STEPS: int(1, 200),
  IMPEX_AUTO_CONTINUE: int(0, 100_000),
  // 0 (the default): no time limit at all; Michael stops a task himself when he wants to.
  IMPEX_TASK_TIMEOUT_MS: z.coerce.number().int().refine((n) => n === 0 || (n >= 5_000 && n <= 86_400_000)),
  IMPEX_TASK_BUDGET_USD: z.coerce.number().positive(),
  IMPEX_CUSTOM_BASE_URL: z.string().regex(/^https?:\/\/\S+$/),
  IMPEX_CUSTOM_MODEL: z.string().min(1).max(200),
  IMPEX_CUSTOM_NAME: z.string().regex(/^[\w .-]{1,24}$/),
  IMPEX_CUSTOM_VISION: onOff,
  IMPEX_CUSTOM_PRICE_IN: z.coerce.number().min(0),
  IMPEX_CUSTOM_PRICE_OUT: z.coerce.number().min(0),
  IMPEX_CUSTOM_MAX_OUTPUT: int(256, 128_000),
  IMPEX_CUSTOM_HISTORY_CHARS: int(4_000, 4_000_000),
  IMPEX_CUSTOM_PRIVATE: onOff,
  IMPEX_VAULT_CHAT_UNLOCK: onOff,
  IMPEX_DESKTOP_NOTIFY: onOff,
  IMPEX_SESSION_LOG: onOff,
  IMPEX_SESSION_IDLE_MIN: int(5, 1440),
  IMPEX_GOAL_ROUNDS: int(1, 500),
  IMPEX_GOAL_HOURS: int(1, 720),
  IMPEX_GOAL_SESSION_MIN: int(10, 720),
  IMPEX_GOAL_PING_HOURS: int(1, 168),
  IMPEX_GOAL_BUDGET_USD: z.coerce.number().positive(),
  IMPEX_GOAL_CONCURRENCY: int(1, 4),
  IMPEX_NOTIFY_RATE: int(1, 200),
  IMPEX_DAILY_SUMMARY: z.string().regex(/^\d{1,2}:\d{2}$/),
  IMPEX_WEEKLY_SUMMARY: z.string().regex(/^(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*\s+\d{1,2}:\d{2}$/i),
  IMPEX_PROACTIVE: onOff,
  IMPEX_MAINTENANCE: onOff,
  IMPEX_MAINTENANCE_MIN: int(5, 1440),
  IMPEX_VOICE: onOff,
  IMPEX_CALLS: onOff,
  IMPEX_STT_MODEL: z.string().min(1).max(100),
  IMPEX_TTS_MODEL: z.string().min(1).max(100),
  IMPEX_CALENDAR_ICS: z.string().regex(/^https:\/\/\S+$/),
  IMPEX_SHORTCUT_SIGNER: z.string().regex(/^(?:https:\/\/\S+|off)$/),
  IMPEX_NTFY_TOPIC: z.string().regex(/^[\w-]{12,64}$/),
  IMPEX_QUIET_HOURS: z.string().regex(/^\d{1,2}(?::\d{2})?\s*-\s*\d{1,2}(?::\d{2})?$/),
  IMPEX_KEYLESS: onOff,
  IMPEX_DISCOVER: onOff,
  IMPEX_MODEL_SCOUT: onOff,
  IMPEX_SCOUT_TRIAL: z.enum(["skip", "keep"]),
  IMPEX_MEMORY_LEARNING: z.enum(["auto", "explicit", "off"]),
  IMPEX_SWITCH_AT: int(50, 100),
  IMPEX_MAX_WAIT_MIN: int(0, 720),
  IMPEX_OLLAMA_CONTEXT: z.union([z.literal("auto"), z.coerce.number().int().refine((n) => n === 0 || (n >= 4_096 && n <= 262_144))]),
  IMPEX_TTS_VOICE: z.string().regex(/^[\w -]{1,40}$/),
} as const;

/** The checked settings and their schemas, for the settings test. */
export const CHECKED_FIELDS: Readonly<Record<string, z.ZodType>> = FIELDS;

function row(name: string): Setting {
  const s = settingNamed(name);
  if (!s) throw new Error(`${name} is missing from the settings table (src/config/registry.ts)`);
  return s;
}

type FieldName = keyof typeof FIELDS;
type FieldValue<N extends FieldName> = z.infer<(typeof FIELDS)[N]>;

// Each checked setting's default, parsed once by its own schema: a default the schema refuses stops the import, not a
// start in the middle of the night. A setting without a default reads as "" (all of those are text settings).
const DEFAULTS = Object.fromEntries(Object.entries(FIELDS).map(([name, schema]) => {
  const d = row(name).default;
  return [name, d === undefined ? "" : schema.parse(d)];
})) as { [N in FieldName]: FieldValue<N> };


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

/** The password never goes there, but the login does: encrypted on the way, except to this computer itself. */
function accountUrlOf(set: string, problems: string[], name = "IMPEX_ACCOUNT_URL"): string | undefined {
  if (set.toLowerCase() === "off") return undefined;
  try {
    const u = new URL(set);
    if (u.protocol === "https:" || (u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname))) return u.origin;
  } catch { /* said below */ }
  problems.push(`${name}: expected an https address, or off`);
  return undefined;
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
    if (p.id === "modelhost") {
      const host = apiKey ? modelHostOf(apiKey) : undefined;
      if (apiKey && !host) ignoredModels.push("MODELHOST_API_KEY is not the line the setup command printed (name-of-the-server:password), so your own model server stays off.");
      if (host) freeProviders.push({ id: p.id, ...host });
      continue;
    }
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
    // Cloudflare's address names the account (ADR-0160): without CLOUDFLARE_ACCOUNT_ID its key cannot be used yet.
    const baseUrl = configuredUrl ?? resolveBaseUrl(p.baseUrl, clean(env.CLOUDFLARE_ACCOUNT_ID));
    if (!baseUrl) {
      if (apiKey) ignoredModels.push(`${p.keyEnv} is set but CLOUDFLARE_ACCOUNT_ID (the 32-character account ID on Cloudflare's Workers AI page) is not, so ${p.name} stays off.`);
      continue;
    }
    if (!/^https?:\/\/\S+$/.test(baseUrl)) problems.push(`${p.id === "ollama" ? "OLLAMA_BASE_URL" : `IMPEX_${upper}_BASE_URL`}: expected an http(s) URL`);
    const localOllamaDiscovery = p.id === "ollama" && configuredUrl && isLoopbackEndpoint(configuredUrl);
    if (p.keyless ? keyless : p.keyEnv ? apiKey : model || localOllamaDiscovery) freeProviders.push({ id: p.id, baseUrl, ...(apiKey ? { apiKey } : {}), ...(model ? { model } : {}) });
  }
  const DEFAULT_ORDER = DEFAULT_MODEL_ORDER;
  const modelOrder = (clean(env.IMPEX_MODEL_ORDER) ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (modelOrder.some((id) => !DEFAULT_ORDER.includes(id))) problems.push(`IMPEX_MODEL_ORDER: expected a comma-separated list of ${DEFAULT_ORDER.join(", ")}`);
  const customConfigured = Boolean(clean(env.IMPEX_CUSTOM_BASE_URL)) && !isClaudeModel(clean(env.IMPEX_CUSTOM_MODEL) ?? "");
  const keyedBrain = Boolean(groqApiKey) || customConfigured || freeProviders.some((p) => !FREE_PROVIDERS.find((f) => f.id === p.id)?.keyless);
  // First run (ADR-0103): the open endpoints that need no key are enough to start with, so a new person gets a working
  // window and is walked to a free key afterwards. Only with them switched off is a key truly required.
  if (!keyedBrain && freeProviders.length === 0) {
    problems.push("No model provider key set: IMPEX_KEYLESS is off, so set GROQ_API_KEY (free, console.groq.com) or another provider's key.");
  }

  function read<N extends FieldName>(name: N): FieldValue<N> {
    const fallback = DEFAULTS[name];
    const raw = clean(env[name]);
    if (raw === undefined) return fallback;
    const parsed = FIELDS[name].safeParse(raw);
    if (parsed.success) return parsed.data as FieldValue<N>;
    problems.push(`${name}: expected ${row(name).values}`);
    return fallback;
  }

  const effort = read("IMPEX_MODEL_EFFORT");
  const groqModel = read("IMPEX_GROQ_MODEL");
  const maxTokens = read("IMPEX_MAX_TOKENS");
  const timeoutMs = read("IMPEX_TIMEOUT_MS");
  const dailyBudgetUsd = read("IMPEX_DAILY_BUDGET_USD");
  // Services that bill per use outside the model budget (ADR-0094, E-89): off unless named here, whatever the budget.
  const paidServices = parsePaidServices(env.IMPEX_PAID_SERVICES);
  const dataDir = read("IMPEX_DATA_DIR");
  const backupDir = clean(env.IMPEX_BACKUP_DIR);
  const mcpConfigFile = read("IMPEX_MCP_CONFIG");
  const apiPort = read("IMPEX_API_PORT");
  const httpHosts = (clean(env.IMPEX_HTTP_HOSTS) ?? "").split(",").map((h) => h.trim()).filter(Boolean);
  const publicUrl = clean(env.IMPEX_PUBLIC_URL);
  for (const u of [publicUrl, clean(env.IMPEX_SITES_URL), clean(env.IMPEX_WEB_PUBLISH_URL)]) if (u) httpHosts.push(u);
  const trustProxySetting = clean(env.IMPEX_TRUST_PROXY);
  const accountUrl = accountUrlOf(clean(env.IMPEX_ACCOUNT_URL) ?? row("IMPEX_ACCOUNT_URL").default!, problems);
  const imessageUrl = accountUrlOf(clean(env.IMPEX_IMESSAGE_URL) ?? row("IMPEX_IMESSAGE_URL").default!, problems, "IMPEX_IMESSAGE_URL");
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
  const ownerEmails = (clean(env.IMPEX_OWNER_EMAILS) ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (ownerEmails.some((a) => !isAddr(a))) problems.push("IMPEX_OWNER_EMAILS: expected comma-separated email addresses");
  const feedbackEmail = clean(env.IMPEX_FEEDBACK_EMAIL)?.toLowerCase();
  if (feedbackEmail && !isAddr(feedbackEmail)) problems.push("IMPEX_FEEDBACK_EMAIL: expected an email address");
  const feedbackSpool = clean(env.IMPEX_FEEDBACK_SPOOL);
  const sessionLogOn = read("IMPEX_SESSION_LOG") === "on";
  const sessionIdleMin = read("IMPEX_SESSION_IDLE_MIN");
  const sessionDir = clean(env.IMPEX_SESSION_REPORTS_DIR);
  const toolList = (name: "IMPEX_GRANTS" | "IMPEX_ASK") => {
    const names = (clean(env[name]) ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (names.some((n) => !/^[\w-]{1,64}$/.test(n))) problems.push(`${name}: expected comma-separated tool names`);
    return names;
  };
  const retiredWhatsApp = {
    token: clean(env.WHATSAPP_TOKEN), appSecret: clean(env.WHATSAPP_APP_SECRET), verifyToken: clean(env.WHATSAPP_VERIFY_TOKEN),
  };
  const ownerName = ownerNameFor(clean(env.IMPEX_OWNER_NAME), isCopy(path.resolve(import.meta.dirname, "../..")));
  const ownGitOwners = (clean(env.IMPEX_OWN_GIT_OWNERS) ?? "").split(/[\s,]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  const grantsAdd = toolList("IMPEX_GRANTS");
  const grantsRemove = toolList("IMPEX_ASK");
  const logLevel = read("IMPEX_LOG_LEVEL");
  const autonomy = read("IMPEX_AUTONOMY");
  const pcControl = read("IMPEX_PC_CONTROL") === "on";
  const crossProjectLinks = read("IMPEX_CROSS_PROJECT_LINKS") === "on";
  const shortcutSigner = read("IMPEX_SHORTCUT_SIGNER");
  const selfImprove = read("IMPEX_SELF_IMPROVE") === "on";
  const maxSteps = read("IMPEX_MAX_STEPS");
  const autoContinueMax = read("IMPEX_AUTO_CONTINUE"); // in practice: keep going until done (no "Continue")
  const compactChars = read("IMPEX_COMPACT_CHARS");
  read("IMPEX_KEYLESS");
  const discover = read("IMPEX_DISCOVER") === "on";
  const modelScout = read("IMPEX_MODEL_SCOUT") === "on";
  const scoutTrial = read("IMPEX_SCOUT_TRIAL");
  const memoryLearning = read("IMPEX_MEMORY_LEARNING");
  // E-44: a short wait when every model rests (often under a minute on the free tiers) beats failing a task halfway.
  const maxWaitMs = read("IMPEX_MAX_WAIT_MIN") * 60_000;
  const ollamaContext = read("IMPEX_OLLAMA_CONTEXT");
  const switchAt = read("IMPEX_SWITCH_AT") / 100;
  const calendarIcs = read("IMPEX_CALENDAR_ICS");
  const ntfyTopic = read("IMPEX_NTFY_TOPIC");
  const quietHours = read("IMPEX_QUIET_HOURS");
  const maxTimeMs = read("IMPEX_TASK_TIMEOUT_MS"); // 0: no time limit
  const maxCostUsd = read("IMPEX_TASK_BUDGET_USD");
  const customUrl = read("IMPEX_CUSTOM_BASE_URL");
  const customModel = read("IMPEX_CUSTOM_MODEL");
  const customName = read("IMPEX_CUSTOM_NAME");
  const customVision = read("IMPEX_CUSTOM_VISION") === "on";
  const customPriceIn = read("IMPEX_CUSTOM_PRICE_IN");
  const customPriceOut = read("IMPEX_CUSTOM_PRICE_OUT");
  const customMaxOutput = read("IMPEX_CUSTOM_MAX_OUTPUT");
  const customHistory = read("IMPEX_CUSTOM_HISTORY_CHARS");
  const customPrivate = read("IMPEX_CUSTOM_PRIVATE") === "on";
  if (customUrl && !customModel) problems.push("IMPEX_CUSTOM_MODEL: required when IMPEX_CUSTOM_BASE_URL is set");
  const customApiKey = cleanKey(env.IMPEX_CUSTOM_API_KEY);
  const desktopNotify = read("IMPEX_DESKTOP_NOTIFY") === "on";
  const goalRounds = read("IMPEX_GOAL_ROUNDS");
  const goalBudget = read("IMPEX_GOAL_BUDGET_USD");
  const goalHours = read("IMPEX_GOAL_HOURS");
  const goalSessionMin = read("IMPEX_GOAL_SESSION_MIN");
  const goalPingHours = read("IMPEX_GOAL_PING_HOURS");
  const goalConcurrency = read("IMPEX_GOAL_CONCURRENCY");
  const notifyRate = read("IMPEX_NOTIFY_RATE");
  const dailySummary = read("IMPEX_DAILY_SUMMARY");
  const weeklySummary = read("IMPEX_WEEKLY_SUMMARY");
  const proactive = read("IMPEX_PROACTIVE") === "on";
  const maintenance = { enabled: read("IMPEX_MAINTENANCE") === "on", everyMs: read("IMPEX_MAINTENANCE_MIN") * 60_000 };
  const voiceOn = read("IMPEX_VOICE") === "on";
  const sttModel = read("IMPEX_STT_MODEL");
  const localSttUrl = clean(env.IMPEX_LOCAL_STT_URL);
  const localSttModel = clean(env.IMPEX_LOCAL_STT_MODEL) ?? row("IMPEX_LOCAL_STT_MODEL").default!;
  if (localSttUrl && !isLoopbackEndpoint(localSttUrl)) problems.push("IMPEX_LOCAL_STT_URL: expected a loopback transcription endpoint");
  const ttsModel = read("IMPEX_TTS_MODEL");
  const ttsVoice = read("IMPEX_TTS_VOICE");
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
  const zone = unknownZone(env);
  if (zone) warnings.push(`${zone}. Write it like America/New_York.`);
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
  const spend = { paidServices };
  if (smsSet === 4 && !paidAllowed(spend, "sms")) warnings.push("SMS is off: Twilio bills per message and IMPEX spends nothing. IMPEX_PAID_SERVICES=sms would allow it.");
  if (elevenLabsApiKey && !paidAllowed(spend, "elevenlabs")) warnings.push("The ElevenLabs voice is off: it can bill beyond its free allowance and IMPEX spends nothing. IMPEX_PAID_SERVICES=elevenlabs would allow it.");
  if (openaiApiKey && !paidAllowed(spend, "openai")) warnings.push("ask_chatgpt is off: OpenAI bills every call and IMPEX spends nothing. IMPEX_PAID_SERVICES=openai would allow it.");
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
    paidServices: Object.freeze(paidServices) as PaidService[],
    dataDir: path.resolve(dataDir),
    backups: Object.freeze({ ...(backupDir ? { dir: path.resolve(backupDir) } : {}), daily: read("IMPEX_DAILY_BACKUP") !== "off" }),
    mcpConfigFile: path.resolve(mcpConfigFile),
    apiPort,
    web: Object.freeze({ hosts: Object.freeze(httpHosts) as string[], tunnel: clean(env.IMPEX_TUNNEL)?.toLowerCase() === "on", ...(trustProxySetting ? { trustProxy: trustProxySetting } : {}), ...(publicUrl ? { publicUrl } : {}), 
      // A phone that comes in through the quick tunnel shows no more than the code, and any program can write what the tunnel writes: there everything goes on as before.
      windowCheck: clean(env.IMPEX_WINDOW_CHECK)?.toLowerCase() !== "off" && (clean(env.IMPEX_TUNNEL)?.toLowerCase() !== "on" || Boolean(publicUrl)) }),
    ...(accountUrl ? { accountUrl } : {}),
    ...(imessageUrl ? { imessageUrl } : {}),
    telegramChats: Object.freeze(telegramChats) as number[],
    autonomy,
    ownGitOwners: Object.freeze(ownGitOwners) as string[],
    ...(ownerName ? { ownerName } : {}),
    grants: Object.freeze({ add: Object.freeze(grantsAdd) as string[], remove: Object.freeze(grantsRemove) as string[] }),
    sessionLog: Object.freeze({ enabled: sessionLogOn, idleMs: sessionIdleMin * 60_000, dir: sessionDir ? path.resolve(sessionDir) : path.join(path.resolve(dataDir), "session-reports") }),
    feedback: Object.freeze({ ...(feedbackEmail ? { email: feedbackEmail } : {}), spool: feedbackSpool ? path.resolve(feedbackSpool) : path.join(path.resolve(dataDir), "public", "feedback-spool") }),
    email: Object.freeze({ ...(emailAddress ? { address: emailAddress } : {}), allow: Object.freeze(emailAllow) as string[], owner: Object.freeze(ownerEmails) as string[] }),
    // Michael never presses Continue (2026-11-18): the step budget extends itself until the time or cost limit.
    limits: Object.freeze({ maxSteps, maxTimeMs, maxCostUsd, autoContinueMax }),
    ...(customUrl && customModel && !isClaudeModel(customModel)
      ? { custom: Object.freeze({ baseUrl: customUrl, model: customModel, name: customName, vision: customVision, priceIn: customPriceIn, priceOut: customPriceOut, maxOutputTokens: customMaxOutput, historyChars: customHistory, ...(customPrivate ? { keepsPrivate: true as const } : {}) }) }
      : {}),
    ...(secrets.twilio && smsFrom && smsTo ? { sms: Object.freeze({ from: smsFrom, to: smsTo }) } : {}),
    freeProviders: Object.freeze(freeProviders) as Config["freeProviders"],
    ...(clean(env.CLOUDFLARE_ACCOUNT_ID) ? { cloudflareAccountId: clean(env.CLOUDFLARE_ACCOUNT_ID)! } : {}),
    keyless,
    discover,
    modelScout,
    scoutTrial,
    memoryLearning,
    maxWaitMs,
    ollamaContext,
    switchAt,
    ...(calendarIcs ? { calendarIcs } : {}),
    ...(ntfyTopic ? { ntfyTopic } : {}),
    ...(quietHours ? { quietHours } : {}),
    // Whatever Michael listed comes first, in his order; the rest follow in the default order.
    modelOrder: Object.freeze([...modelOrder, ...DEFAULT_ORDER.filter((id) => !modelOrder.includes(id))]) as string[],
    desktopNotify,
    vaultChatUnlock: read("IMPEX_VAULT_CHAT_UNLOCK") === "on",
    goals: Object.freeze({ maxRounds: goalRounds, maxCostUsd: goalBudget, maxHours: goalHours, sessionMs: goalSessionMin * 60_000, pingMs: goalPingHours * 3_600_000, concurrency: goalConcurrency }),
    notify: Object.freeze({ ratePerHour: notifyRate, ...(dailySummary ? { daily: dailySummary } : {}), ...(weeklySummary ? { weekly: weeklySummary } : {}) }),
    proactive,
    maintenance,
    voice: Object.freeze({ enabled: voiceOn, calls: voiceOn && read("IMPEX_CALLS") === "on", sttModel, ttsModel, ttsVoice, ...(elevenLabsVoiceId ? { elevenLabsVoiceId } : {}), ...(localSttUrl ? { localStt: Object.freeze({ url: localSttUrl, model: localSttModel }) } : {}) }),
    compactChars,
    pcControl,
    crossProjectLinks,
    shortcutSigner,
    selfImprove,
    logLevel,
    warnings: Object.freeze(warnings) as string[],
  });
}

/**
 * The environment names loadConfig reads, found by watching it read a minimal environment (S-05): the settings documents
 * mark these as checked at start, and the settings test keeps every other setting from growing.
 */
export function loaderNames(): Set<string> {
  const seen = new Set<string>();
  const env = new Proxy<Record<string, string | undefined>>({ GROQ_API_KEY: "gsk_probe" }, {
    get(target, name) {
      if (typeof name === "string") seen.add(name);
      return Reflect.get(target, name);
    },
  });
  loadConfig(env);
  return seen;
}
