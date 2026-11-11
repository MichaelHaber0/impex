import path from "node:path";
import { z } from "zod";
import { AUTO, DEFAULT_GROQ_MODEL, findModel, modelIds } from "../models/catalog.ts";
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
  };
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
  limits: { maxSteps: number; maxTimeMs: number; maxCostUsd: number };
  /** Summarize the older part of a conversation once its history exceeds this many characters (ADR-0017). */
  compactChars: number;
  /** PC control tools (ADR-0018): IMPEX_PC_CONTROL=on. Off by default. */
  pcControl: boolean;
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
  IMPEX_PC_CONTROL: { schema: z.enum(["on", "off"]), expected: "on | off" },
  IMPEX_AUTONOMY: { schema: z.enum(AUTONOMY_LEVELS), expected: AUTONOMY_LEVELS.join(" | ") },
  IMPEX_COMPACT_CHARS: { schema: int(10_000, 2_000_000), expected: "an integer from 10000 to 2000000" },
  IMPEX_MAX_STEPS: { schema: int(1, 50), expected: "an integer from 1 to 50" },
  IMPEX_TASK_TIMEOUT_MS: { schema: int(5_000, 3_600_000), expected: "an integer from 5000 to 3600000" },
  IMPEX_TASK_BUDGET_USD: { schema: z.coerce.number().positive(), expected: "a number greater than 0" },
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

  if (!anthropicApiKey && !groqApiKey) {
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
  const chatIdsRaw = clean(env.IMPEX_TELEGRAM_CHAT_IDS);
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
  const maxSteps = read("IMPEX_MAX_STEPS", 12);
  const compactChars = read("IMPEX_COMPACT_CHARS", 120_000);
  const maxTimeMs = read("IMPEX_TASK_TIMEOUT_MS", 300_000);
  const maxCostUsd = read("IMPEX_TASK_BUDGET_USD", 0.5);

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
    limits: Object.freeze({ maxSteps, maxTimeMs, maxCostUsd }),
    compactChars,
    pcControl,
    logLevel,
    warnings: Object.freeze(warnings) as string[],
  });
}
