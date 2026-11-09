// Composition root: the only module that knows about concrete providers.
import path from "node:path";
import type { Config, Effort } from "./config/index.ts";
import { findModel } from "./models/catalog.ts";
import { AnthropicProvider } from "./models/providers/anthropic.ts";
import { GroqProvider, type GroqReasoningEffort } from "./models/providers/groq.ts";
import { createRegistry } from "./models/registry.ts";
import { createRouter, type Router } from "./models/router.ts";
import { createUsageTracker, type UsageTracker } from "./models/usage.ts";
import { createOrchestrator, MEMORY_IN_PROMPT, type Orchestrator } from "./orchestrator.ts";
import { createMemoryStore, type MemoryStore } from "./memory/store.ts";
import { createSessionStore, type SessionStore } from "./memory/sessions.ts";
import { createExperience, type Experience } from "./memory/experience.ts";
import { recentTasks } from "./memory/tasks.ts";
import type { TaskRecord } from "./brain/agent.ts";
import { createSchedule, type Schedule } from "./scheduler/store.ts";
import { scheduleTools, SCHEDULE_GRANTED } from "./scheduler/tools.ts";
import { memoryTools, MEMORY_TOOL_NAMES } from "./memory/tools.ts";
import { createLogger, type Logger } from "./shared/logger.ts";
import { createToolRegistry, type Tool, type ToolRegistry } from "./tools/registry.ts";
import { McpClient } from "./mcp/client.ts";
import { loadMcpConfig } from "./mcp/config.ts";
import { mcpTools } from "./mcp/tools.ts";
import { getDatetime } from "./tools/builtin/datetime.ts";
import { fetchUrl } from "./tools/builtin/fetch-url.ts";
import { webSearch } from "./tools/builtin/web-search.ts";
import { createGmailClient, type GmailClient } from "./email/gmail.ts";
import { emailTools, EMAIL_GRANTED } from "./email/tools.ts";
import type { CatalogEntry, ProviderAdapter, ProviderId } from "./models/types.ts";

export interface App {
  config: Config;
  orchestrator: Orchestrator;
  usage: UsageTracker;
  router: Router;
  logger: Logger;
  memory: MemoryStore;
  sessions: SessionStore;
  experience: Experience;
  /** Task history, newest first (data/tasks.jsonl). */
  recentTasks(limit: number): TaskRecord[];
  schedule: Schedule;
  tools: ToolRegistry;
  grants: ReadonlySet<string>;
  providers: ProviderId[];
  /** Michael's Gmail, when connected (GMAIL_* settings). */
  gmail?: GmailClient;
  /** Register cleanup (e.g. stopping an MCP server); run by close(). */
  onClose(fn: () => void): void;
  /** Stop child processes (MCP servers). */
  close(): void;
}

export interface AppOverrides {
  adapters?: ProviderAdapter[];
  now?: () => number;
  stderr?: { write(s: string): unknown };
  extraTools?: Tool<any>[];
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  gmail?: GmailClient;
}

const GROQ_EFFORT: Record<Effort, GroqReasoningEffort> = { low: "low", medium: "medium", high: "high", xhigh: "high", max: "high" };

function realAdapters(config: Config): ProviderAdapter[] {
  const adapters: ProviderAdapter[] = [];
  const { anthropicApiKey, groqApiKey } = config.secrets;
  if (anthropicApiKey) {
    adapters.push(new AnthropicProvider({ apiKey: anthropicApiKey, effort: config.claude.effort, timeoutMs: config.timeoutMs }));
  }
  if (groqApiKey) {
    adapters.push(new GroqProvider({ apiKey: groqApiKey, reasoningEffort: GROQ_EFFORT[config.claude.effort], timeoutMs: config.timeoutMs }));
  }
  return adapters;
}

function entry(provider: ProviderId, id: string): CatalogEntry {
  const e = findModel(provider, id);
  if (!e) throw new Error(`Model not in catalog: ${provider}/${id}`); // loadConfig already validates this
  return e;
}

export function createApp(config: Config, overrides: AppOverrides = {}): App {
  const secrets = [
    config.secrets.anthropicApiKey, config.secrets.groqApiKey, config.secrets.apiToken, config.secrets.telegramToken,
    config.secrets.gmailClient?.clientSecret, config.secrets.gmail?.refreshToken,
    config.secrets.whatsapp?.token, config.secrets.whatsapp?.appSecret, config.secrets.whatsapp?.verifyToken,
  ].filter((s): s is string => Boolean(s));
  const now = overrides.now ?? Date.now;
  // Log lines always go to data/log.jsonl. They are echoed to the terminal only in debug mode;
  // otherwise the CLI's own notices and error lines tell the user what happened.
  const stderr = overrides.stderr ?? (config.logLevel === "debug" ? process.stderr : undefined);
  const logger = createLogger({
    file: path.join(config.dataDir, "log.jsonl"),
    level: config.logLevel,
    secrets,
    ...(stderr ? { stderr } : {}),
  });
  const usage = createUsageTracker({ file: path.join(config.dataDir, "usage.jsonl"), logger, now });
  const registry = createRegistry(overrides.adapters ?? realAdapters(config));
  const router = createRouter({
    candidates: [entry("anthropic", config.claude.model), entry("groq", config.groq.model)],
    registry,
    usage,
    logger,
    timeoutMs: config.timeoutMs,
    dailyBudgetUsd: config.dailyBudgetUsd,
    now,
    retry: { attempts: 1, delayMs: 1000 },
    maxRateLimitWaitMs: 30_000,
    ...(overrides.sleep ? { sleep: overrides.sleep } : {}),
  });
  const gmail = overrides.gmail ?? (config.secrets.gmail ? createGmailClient(config.secrets.gmail) : undefined);
  // Reversible tools that run without asking (until the task reads untrusted text). Consequential tools
  // always ask, whatever is listed here (governor).
  const grants: ReadonlySet<string> = new Set<string>(
    [...MEMORY_TOOL_NAMES, ...SCHEDULE_GRANTED, ...(gmail ? EMAIL_GRANTED : []), ...config.grants.add].filter((t) => !config.grants.remove.includes(t)),
  );
  const tasksFile = path.join(config.dataDir, "tasks.jsonl");
  const sessions = createSessionStore(path.join(config.dataDir, "sessions"), now);
  const memory = createMemoryStore(path.join(config.dataDir, "memory.json"), now);
  const schedule = createSchedule(path.join(config.dataDir, "schedule.json"), now);
  const tools = createToolRegistry([getDatetime, webSearch, fetchUrl, ...memoryTools(memory), ...scheduleTools(schedule), ...(gmail ? emailTools(gmail, config.email.address ? { selfAddress: config.email.address } : {}) : []), ...(overrides.extraTools ?? [])]);
  const experience = createExperience(tasksFile, (name) => tools.get(name) !== undefined);
  const orchestrator = createOrchestrator({
    router, tools, logger, maxTokens: config.maxTokens, limits: config.limits,
    tasksFile,
    lessonsBlock: () => experience.promptBlock(5),
    onTaskRecord: (r) => experience.add(r),
    grants, // IMPEX may edit its own memory without asking
    memoryBlock: () => memory.promptBlock(MEMORY_IN_PROMPT),
    onSessionUpdated: (s) => sessions.save(s),
    ...(overrides.now ? { now: overrides.now } : {}),
  });
  logger.info("app_started", { providers: registry.ids(), claudeModel: config.claude.model, groqModel: config.groq.model });
  const closers: Array<() => void> = [];
  return {
    config, orchestrator, usage, router, logger, memory, sessions, experience, schedule, tools, grants, providers: registry.ids(),
    ...(gmail ? { gmail } : {}),
    recentTasks: (limit) => recentTasks(tasksFile, limit),
    onClose: (fn) => void closers.push(fn),
    close: () => closers.splice(0).forEach((c) => c()),
  };
}

export interface McpStatus {
  connected: Array<{ name: string; tools: number }>;
  failed: Array<{ name: string; error: string }>;
}

/** Start every server in impex.mcp.json and register its tools. Failures are reported, not fatal. */
export async function connectMcp(app: App, configFile: string, opts: { timeoutMs?: number } = {}): Promise<McpStatus> {
  const servers = loadMcpConfig(configFile);
  const status: McpStatus = { connected: [], failed: [] };
  await Promise.all(
    Object.entries(servers).map(async ([name, cfg]) => {
      try {
        const client = await McpClient.connect(name, cfg, { timeoutMs: opts.timeoutMs ?? 20_000 });
        app.onClose(() => client.close());
        const tools = await mcpTools(name, client, cfg, (tool, why) => app.logger.warn("mcp_tool_skipped", { server: name, tool, reason: why }));
        app.tools.add(tools);
        status.connected.push({ name, tools: tools.length });
        app.logger.info("mcp_connected", { server: name, tools: tools.length });
      } catch (e) {
        const error = app.logger.redact(e instanceof Error ? e.message : String(e));
        status.failed.push({ name, error });
        app.logger.warn("mcp_failed", { server: name, detail: error });
      }
    }),
  );
  status.connected.sort((a, b) => a.name.localeCompare(b.name));
  return status;
}
