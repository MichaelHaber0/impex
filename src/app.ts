// Composition root: the only module that knows about concrete providers.
import path from "node:path";
import type { Config, Effort } from "./config/index.ts";
import { findModel } from "./models/catalog.ts";
import { AnthropicProvider } from "./models/providers/anthropic.ts";
import { GroqProvider, type GroqReasoningEffort } from "./models/providers/groq.ts";
import { createRegistry } from "./models/registry.ts";
import { createRouter, type Router } from "./models/router.ts";
import { createUsageTracker, type UsageTracker } from "./models/usage.ts";
import { createOrchestrator, type Orchestrator } from "./orchestrator.ts";
import { createLogger, type Logger } from "./shared/logger.ts";
import { createToolRegistry } from "./tools/registry.ts";
import { getDatetime } from "./tools/builtin/datetime.ts";
import { fetchUrl } from "./tools/builtin/fetch-url.ts";
import type { CatalogEntry, ProviderAdapter, ProviderId } from "./models/types.ts";

export interface App {
  config: Config;
  orchestrator: Orchestrator;
  usage: UsageTracker;
  router: Router;
  logger: Logger;
  providers: ProviderId[];
}

export interface AppOverrides {
  adapters?: ProviderAdapter[];
  now?: () => number;
  stderr?: { write(s: string): unknown };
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
  const secrets = [config.secrets.anthropicApiKey, config.secrets.groqApiKey].filter((s): s is string => Boolean(s));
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
  });
  const tools = createToolRegistry([getDatetime, fetchUrl]);
  const orchestrator = createOrchestrator({
    router, tools, logger, maxTokens: config.maxTokens, limits: config.limits,
    tasksFile: path.join(config.dataDir, "tasks.jsonl"),
    ...(overrides.now ? { now: overrides.now } : {}),
  });
  logger.info("app_started", { providers: registry.ids(), claudeModel: config.claude.model, groqModel: config.groq.model });
  return { config, orchestrator, usage, router, logger, providers: registry.ids() };
}
