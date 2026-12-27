import fs from "node:fs";
import path from "node:path";
import { isClaudeHelper } from "../config/paid.ts";
import { findModel } from "./catalog.ts";
import type { Logger } from "../shared/logger.ts";
import type { CatalogEntry, ModelResponse, TokenCounts } from "./types.ts";

export interface Totals {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface UsageTracker {
  price(model: string, primary: CatalogEntry): { entry: CatalogEntry; estimated: boolean };
  record(r: ModelResponse, sessionId: string): void;
  /** What the models of the router cost today, which is what the daily budget holds. The paid Claude help (ADR-0401) has its own count and limits. */
  todaySpentUsd(): number;
  /** Every call of today, the paid Claude help included. */
  today(): Totals;
  session(id: string): Totals;
}

export function computeCost(tokens: TokenCounts, entry: CatalogEntry): number {
  const prompt = tokens.input + tokens.cacheRead + tokens.cacheWrite;
  const p = entry.longPrompt && prompt > entry.longPrompt.aboveTokens ? entry.longPrompt.priceUsdPerMTok : entry.priceUsdPerMTok;
  const micro = tokens.input * p.input + tokens.output * p.output + tokens.cacheRead * p.cacheRead + tokens.cacheWrite * p.cacheWrite;
  return micro / 1_000_000;
}

const empty = (): Totals => ({ calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 });
const localDay = (ms: number) => new Date(ms).toDateString();

function add(t: Totals, input: number, output: number, cost: number): void {
  t.calls += 1;
  t.inputTokens += input;
  t.outputTokens += output;
  t.costUsd += cost;
}

export function createUsageTracker(opts: { file: string; logger: Logger; now?: () => number }): UsageTracker {
  const now = opts.now ?? Date.now;
  fs.mkdirSync(path.dirname(opts.file), { recursive: true });
  const sessions = new Map<string, Totals>();
  let day = localDay(now());
  let budgeted = 0; // of today's cost, what counts against the daily budget
  let todayTotals = loadToday();

  function loadToday(): Totals {
    const totals = empty();
    if (!fs.existsSync(opts.file)) return totals;
    const lines = fs.readFileSync(opts.file, "utf8").split("\n");
    lines.forEach((raw, i) => {
      if (!raw.trim()) return;
      try {
        const rec = JSON.parse(raw) as { ts: string; costUsd: number; tokens?: TokenCounts; provider?: string; model?: string };
        if (typeof rec.ts !== "string" || typeof rec.costUsd !== "number") throw new Error("missing fields");
        if (localDay(Date.parse(rec.ts)) !== day) return;
        add(totals, rec.tokens?.input ?? 0, rec.tokens?.output ?? 0, rec.costUsd);
        if (!isClaudeHelper(`${rec.provider}/${rec.model}`)) budgeted += rec.costUsd;
      } catch {
        opts.logger.warn("usage_line_malformed", { line: i + 1, file: opts.file });
      }
    });
    return totals;
  }

  function rollDay(): void {
    const d = localDay(now());
    if (d !== day) {
      day = d;
      budgeted = 0;
      todayTotals = empty();
    }
  }

  return {
    price(model, primary) {
      const entry = findModel(primary.provider, model);
      // The custom provider has one model, priced in .env: whatever name the server reports back, that is its price.
      if (!entry && primary.provider !== "anthropic" && primary.provider !== "groq") return { entry: primary, estimated: false };
      return entry ? { entry, estimated: false } : { entry: primary, estimated: true };
    },

    record(r, sessionId) {
      rollDay();
      const fallbackFrom = r.attempts.find((a) => a.outcome !== "ok" && a.provider !== r.provider)?.provider ?? null;
      const rec = {
        ts: new Date(now()).toISOString(),
        sessionId,
        provider: r.provider,
        model: r.model,
        tokens: r.tokens,
        costUsd: r.costUsd,
        priceEstimated: r.priceEstimated,
        latencyMs: r.latencyMs,
        stopReason: r.stopReason,
        fallbackFrom,
        // E-419: the request's size by part (characters, no content), so a booted server's large first call is explained.
        ...(r.sent ? { sent: r.sent } : {}),
      };
      fs.appendFileSync(opts.file, JSON.stringify(rec) + "\n", "utf8");
      add(todayTotals, r.tokens.input, r.tokens.output, r.costUsd);
      if (!isClaudeHelper(`${r.provider}/${r.model}`)) budgeted += r.costUsd;
      const s = sessions.get(sessionId) ?? empty();
      add(s, r.tokens.input, r.tokens.output, r.costUsd);
      sessions.set(sessionId, s);
    },

    todaySpentUsd() {
      rollDay();
      return budgeted;
    },

    today() {
      rollDay();
      return { ...todayTotals };
    },

    session(id) {
      return { ...(sessions.get(id) ?? empty()) };
    },
  };
}
