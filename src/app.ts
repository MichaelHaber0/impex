// Composition root: the only module that knows about concrete providers.
import path from "node:path";
import type { Config, Effort } from "./config/index.ts";
import { AUTO, autoTier, findModel, freeModels } from "./models/catalog.ts";
import { AnthropicProvider } from "./models/providers/anthropic.ts";
import { GROQ_EFFORT, GroqProvider } from "./models/providers/groq.ts";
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
import { createSkillStore, skillTools, type SkillStore } from "./memory/skills.ts";
import { delegateTool } from "./brain/delegate.ts";
import fs from "node:fs";
import { createLogger, type Logger } from "./shared/logger.ts";
import { createToolRegistry, type Tool, type ToolRegistry } from "./tools/registry.ts";
import { McpClient } from "./mcp/client.ts";
import { loadMcpConfig } from "./mcp/config.ts";
import { mcpTools } from "./mcp/tools.ts";
import { getDatetime } from "./tools/builtin/datetime.ts";
import { fetchUrl } from "./tools/builtin/fetch-url.ts";
import { webSearch } from "./tools/builtin/web-search.ts";
import { calculate } from "./tools/builtin/calculate.ts";
import { getWeather } from "./tools/builtin/weather.ts";
import { pcTools } from "./tools/builtin/pc.ts";
import { createGmailClient, type GmailClient } from "./email/gmail.ts";
import { emailTools } from "./email/tools.ts";
import type { CatalogEntry, ProviderAdapter, ProviderId } from "./models/types.ts";

export interface App {
  config: Config;
  orchestrator: Orchestrator;
  usage: UsageTracker;
  router: Router;
  logger: Logger;
  memory: MemoryStore;
  /** Saved procedures (data/skills.json). */
  skills: SkillStore;
  sessions: SessionStore;
  experience: Experience;
  /** Task history, newest first (data/tasks.jsonl). */
  recentTasks(limit: number): TaskRecord[];
  schedule: Schedule;
  tools: ToolRegistry;
  /** The Claude model and effort the next call will use, and how much of today's budget is left. */
  modelPlan(): ModelPlan;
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

/** What the next model call will use (ADR-0015). */
export interface ModelPlan {
  /** true when IMPEX picks the Claude model by remaining credit (IMPEX_CLAUDE_MODEL=auto). */
  auto: boolean;
  /** undefined when only the free models are in use. */
  model: string | undefined;
  effort: Effort;
  /** Share of today's budget still unspent, 0..1. */
  budgetLeft: number;
}

function realAdapters(config: Config): ProviderAdapter[] {
  const adapters: ProviderAdapter[] = [];
  const { anthropicApiKey, groqApiKey } = config.secrets;
  // The router passes the effort for each call; this is only the adapters' own default.
  const effort: Effort = config.claude.effort === "auto" ? "low" : config.claude.effort;
  if (anthropicApiKey) {
    adapters.push(new AnthropicProvider({ apiKey: anthropicApiKey, effort, timeoutMs: config.timeoutMs }));
  }
  if (groqApiKey) {
    adapters.push(new GroqProvider({ apiKey: groqApiKey, reasoningEffort: GROQ_EFFORT[effort], timeoutMs: config.timeoutMs }));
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
  const autoModel = config.claude.model === AUTO;
  function modelPlan(): ModelPlan {
    const budgetLeft = Math.min(1, Math.max(0, 1 - usage.todaySpentUsd() / config.dailyBudgetUsd));
    const tier = autoTier(budgetLeft);
    return {
      auto: autoModel,
      model: autoModel ? tier?.model : config.claude.model,
      effort: config.claude.effort === "auto" ? (tier?.effort ?? "low") : config.claude.effort,
      budgetLeft,
    };
  }
  // Groq: the chosen model first, then the other free ones, so one rate-limited model is not the end of the road.
  const groqChain = [entry("groq", config.groq.model), ...freeModels("groq").filter((m) => m.id !== config.groq.model)];
  const router = createRouter({
    candidates: () => [entry("anthropic", modelPlan().model ?? "claude-haiku-5-5"), ...groqChain],
    effort: () => modelPlan().effort,
    holdPaid: () => (autoModel && !modelPlan().model ? "saving the last of today's budget" : undefined),
    registry,
    usage,
    logger,
    timeoutMs: config.timeoutMs,
    dailyBudgetUsd: config.dailyBudgetUsd,
    now,
    retry: { attempts: 1, delayMs: 1000 },
    maxRateLimitWaitMs: 90_000, // Groq's free allowance is per minute: one full window, with room for a second try
    ...(overrides.sleep ? { sleep: overrides.sleep } : {}),
  });
  const gmail = overrides.gmail ?? (config.secrets.gmail ? createGmailClient(config.secrets.gmail) : undefined);
  // Reversible tools that run without asking (until the task reads untrusted text). Consequential tools
  // always ask, whatever is listed here (governor).
  const grants: ReadonlySet<string> = new Set<string>(
    [...MEMORY_TOOL_NAMES, ...SCHEDULE_GRANTED, ...config.grants.add].filter((t) => !config.grants.remove.includes(t)),
  );
  const tasksFile = path.join(config.dataDir, "tasks.jsonl");
  const sessions = createSessionStore(path.join(config.dataDir, "sessions"), now);
  const memory = createMemoryStore(path.join(config.dataDir, "memory.json"), now);
  const skills = createSkillStore(path.join(config.dataDir, "skills.json"), now);
  const schedule = createSchedule(path.join(config.dataDir, "schedule.json"), now);
  // PC control (ADR-0018): Windows only, and only when Michael switched it on.
  const pc = config.pcControl && process.platform === "win32"
    ? pcTools({ workspace: path.resolve("workspace"), shotsDir: path.join(config.dataDir, "screenshots") })
    : [];
  const tools = createToolRegistry([getDatetime, calculate, getWeather, webSearch, fetchUrl,...memoryTools(memory), ...skillTools(skills), ...scheduleTools(schedule), ...(gmail ? emailTools(gmail, config.email.address ? { selfAddress: config.email.address } : {}) : []), ...pc, ...(overrides.extraTools ?? [])]);
  // The sub-agent borrows the registry's read-only tools at call time, so it is added after the registry exists.
  tools.add([delegateTool({ router, tools, logger, tasksFile, limits: config.limits, maxTokens: config.maxTokens })]);
  const experience = createExperience(tasksFile, (name) => tools.get(name) !== undefined);
  const orchestrator = createOrchestrator({
    router, tools, logger, maxTokens: config.maxTokens, limits: config.limits,
    tasksFile,
    lessonsBlock: () => experience.promptBlock(5),
    onTaskRecord: (r) => experience.add(r),
    grants, // IMPEX may edit its own memory without asking
    autonomy: config.autonomy,
    memoryBlock: () => memory.promptBlock(MEMORY_IN_PROMPT),
    skillsBlock: () => skills.promptBlock(30),
    compactAboveChars: config.compactChars,
    onCompact: (id, replaced) => {
      // Nothing is lost: the full conversation is kept beside the sessions before the summary replaces it.
      const dir = path.join(config.dataDir, "sessions", "archive");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${id}-${now()}.json`), JSON.stringify({ id, messages: replaced }), "utf8");
    },
    onSessionUpdated: (s) => sessions.save(s),
    ...(overrides.now ? { now: overrides.now } : {}),
  });
  logger.info("app_started", { providers: registry.ids(), claudeModel: config.claude.model, groqModel: config.groq.model });
  const closers: Array<() => void> = [];
  return {
    config, orchestrator, usage, router, logger, memory, skills, sessions, experience, schedule, tools, modelPlan, grants, providers: registry.ids(),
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
