// The strategy ledger (ADR-0252, ADR-0253): what worked, by kind of task. Every finished task leaves one row of counts,
// never its words: the category, which models answered, whether a team was used, how it ended, what it cost and how long
// it took, and per tool how many calls worked. From those rows IMPEX answers four questions with numbers instead of guesses:
//   - which tools are reliable (feeds the capability registry),
//   - which free models finish which kind of task (a small, bounded nudge to the router's order, `modelScore`),
//   - whether a team of specialists has ever beaten one agent for this kind of task (`teamVerdict`: until it has, it is not
//     used routinely), and
//   - what a task of this kind usually takes (`estimate`), so a mission can be sized before it starts.
// The ledger only counts what the task records already hold. It never changes a permission, never sends the content of a
// task anywhere, and a damaged row is skipped.
import fs from "node:fs";
import path from "node:path";
import type { TaskRecord } from "../brain/agent.ts";
import type { Reliability } from "../capabilities/registry.ts";
import { MIN_CALLS } from "../capabilities/registry.ts";

export const CATEGORIES = ["code", "business", "documents", "pc", "schedule", "research", "web", "chat", "other"] as const;
export type Category = (typeof CATEGORIES)[number];

const RULES: Array<[Category, RegExp]> = [
  ["code", /\b(code|coding|bugs?|functions?|unit tests?|tests? (?:fail|pass)\w*|refactor\w*|repo(?:sitory)?|typescript|javascript|python|compil\w*|pull requests?|commits?|stack ?trace|npm|endpoints?|database schema|regex)\b/i],
  ["business", /\b(leads?|prospects?|customers?|clients?|campaigns?|suppliers?|invoices?|crm|outreach|wholesale|inventory|orders?|saunders|pricing|competitors?)\b/i],
  ["documents", /\b(spreadsheets?|csv|xlsx|excel|docx|word doc\w*|pdf|reports?|presentation|slide ?deck|slides|proposal|letter|one-?pager)\b/i],
  ["pc", /\b(my (?:pc|computer|laptop)|desktop|open (?:the |my )?app|spotify|screenshot|on my (?:pc|computer))\b/i],
  ["schedule", /\b(remind\w*|schedul\w*|every (?:day|morning|week|hour|monday)|daily|weekly|calendar|alarm|timer)\b/i],
  ["research", /\b(research|compare|comparison|find out|look up|investigate|analy[sz]e|sources?|news|summari[sz]e|what is|who is)\b/i],
  ["web", /\b(websites?|web ?pages?|browse|sign ?up|log ?in|checkout|book(?:ing)?|buy|order online|fill (?:in|out))\b/i],
];

/** The kind of task, from the words of the request alone (deterministic, so the same request is always the same kind). */
export function categoryOf(objective: string): Category {
  const t = objective.slice(0, 1500);
  for (const [c, re] of RULES) if (re.test(t)) return c;
  return t.trim().split(/\s+/).length <= 8 ? "chat" : "other";
}

export interface StrategyRow {
  at: string;
  category: Category;
  /** provider/model that answered, in order; the first is the one that mostly did the work. */
  models: string[];
  team: boolean;
  delegate: boolean;
  outcome: TaskRecord["status"];
  costUsd: number;
  ms: number;
  calls: number;
  tokens: number;
  steps: number;
  failedSteps: number;
  /** tool -> [calls, failures] for the tools this task used (the 12 most used). */
  tools: Record<string, [number, number]>;
}

export function rowOf(r: TaskRecord, category: Category): StrategyRow {
  const tools: Record<string, [number, number]> = {};
  for (const s of r.steps) {
    const t = (tools[s.tool] ??= [0, 0]);
    t[0] += 1;
    if (!s.ok && !s.denied) t[1] += 1;
  }
  const kept = Object.entries(tools).sort((a, b) => b[1][0] - a[1][0]).slice(0, 12);
  return {
    at: r.endedAt || new Date().toISOString(), category, models: [...(r.models ?? [])].slice(0, 6),
    team: r.steps.some((s) => s.tool === "team"), delegate: r.steps.some((s) => s.tool === "delegate"),
    outcome: r.status, costUsd: Math.round(r.costUsd * 1e6) / 1e6, ms: Math.max(0, Date.parse(r.endedAt) - Date.parse(r.startedAt)) || 0,
    calls: r.modelCalls, tokens: r.tokens.input + r.tokens.output, steps: r.steps.length,
    failedSteps: r.steps.filter((s) => !s.ok && !s.denied).length, tools: Object.fromEntries(kept),
  };
}

// ----------------------------------------------------------------------------------------------- the numbers

export const MIN_TASKS = 5;
const done = (r: StrategyRow) => r.outcome === "done";
/** A task Michael stopped, or that a restart cut off, says nothing about the model or the method. */
const judged = (r: StrategyRow) => r.outcome !== "cancelled" && r.outcome !== "interrupted";
const median = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)]! : 0; };
const p80 = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * 0.8))]! : 0; };

export function reliabilityFrom(rows: readonly StrategyRow[], tool: string): Reliability {
  let calls = 0, failures = 0;
  for (const r of rows) { const t = r.tools[tool]; if (t) { calls += t[0]; failures += t[1]; } }
  return { calls, failures, failureRate: calls >= MIN_CALLS ? failures / calls : null };
}

export interface ModelStat { model: string; tasks: number; doneRate: number; medianMs: number; medianCostUsd: number }

/** How each model that answered first did on tasks of this kind; only models with at least MIN_TASKS tasks are rated. */
export function modelStats(rows: readonly StrategyRow[], category: Category): ModelStat[] {
  const by = new Map<string, StrategyRow[]>();
  for (const r of rows) {
    const model = r.models[0];
    if (r.category !== category || !judged(r) || !model) continue;
    const mine = by.get(model);
    if (mine) mine.push(r); else by.set(model, [r]);
  }
  return [...by.entries()].filter(([, v]) => v.length >= MIN_TASKS).map(([model, v]) => ({
    model, tasks: v.length, doneRate: v.filter(done).length / v.length, medianMs: median(v.map((r) => r.ms)), medianCostUsd: median(v.map((r) => r.costUsd)),
  })).sort((a, b) => b.doneRate - a.doneRate || a.medianMs - b.medianMs);
}

/**
 * How long a finished task counts for or against a model (E-775). Free models change behind their names, and one that was
 * put last for its record gets no new tasks that could clear it: after this it is unknown again and gets its next chance.
 */
export const SCORE_DAYS = 30;

/** A nudge for the router, -3..3, per model: well above 80% done is +, below 40% is -; a model with too few tasks has none (never judged on luck). */
function modelScores(rows: readonly StrategyRow[], category: Category): Map<string, number> {
  return new Map(modelStats(rows, category).filter((s) => s.tasks >= MIN_TASKS + 3)
    .map((s) => [s.model, Math.max(-3, Math.min(3, Math.round((s.doneRate - 0.6) * 8)))]));
}
export const modelScore = (rows: readonly StrategyRow[], model: string, category: Category): number => modelScores(rows, category).get(model) ?? 0;

export type Verdict = { verdict: "unproven" | "use" | "avoid"; reason: string; team: { tasks: number; doneRate: number; medianMs: number; medianCostUsd: number } | undefined; single: { tasks: number; doneRate: number; medianMs: number; medianCostUsd: number } | undefined };

/**
 * Whether a team of specialists is worth using for a kind of task, from the tasks that did and did not use one.
 * `use` only when it finished clearly more often (10 points) or as often and clearly faster (a quarter less time) at
 * no more than 1.5 times the cost; `avoid` when it finished less often; otherwise, and always with fewer than MIN_TASKS
 * of each, `unproven`: a team is then used when the request calls for one, never as a habit.
 */
export function teamVerdict(rows: readonly StrategyRow[], category: Category): Verdict {
  const mine = rows.filter((r) => r.category === category && judged(r));
  const stat = (v: StrategyRow[]) => v.length ? { tasks: v.length, doneRate: v.filter(done).length / v.length, medianMs: median(v.map((r) => r.ms)), medianCostUsd: median(v.map((r) => r.costUsd)) } : undefined;
  const team = stat(mine.filter((r) => r.team)), single = stat(mine.filter((r) => !r.team && !r.delegate));
  if (!team || !single || team.tasks < MIN_TASKS || single.tasks < MIN_TASKS) return { verdict: "unproven", reason: `${team?.tasks ?? 0} team tasks and ${single?.tasks ?? 0} single-agent tasks recorded for ${category}; ${MIN_TASKS} of each are needed to judge`, team, single };
  const cheap = team.medianCostUsd <= Math.max(single.medianCostUsd * 1.5, 0.0005);
  if (team.doneRate >= single.doneRate + 0.1 && cheap) return { verdict: "use", reason: `a team finished ${pct(team.doneRate)} against ${pct(single.doneRate)} for one agent`, team, single };
  if (team.doneRate >= single.doneRate && team.medianMs <= single.medianMs * 0.75 && cheap) return { verdict: "use", reason: `as often finished (${pct(team.doneRate)}) and ${Math.round((1 - team.medianMs / single.medianMs) * 100)}% faster`, team, single };
  if (team.doneRate < single.doneRate) return { verdict: "avoid", reason: `a team finished ${pct(team.doneRate)} against ${pct(single.doneRate)} for one agent`, team, single };
  return { verdict: "unproven", reason: `a team did not do clearly better than one agent (${pct(team.doneRate)} against ${pct(single.doneRate)} finished)`, team, single };
}
const pct = (x: number) => `${Math.round(x * 100)}%`;

export interface Estimate { basedOn: number; calls: number; tokens: number; minutes: number; costUsd: number; /** 80th percentile: what a bad run takes. */ worst: { calls: number; tokens: number; minutes: number; costUsd: number } }

/** What a task of this kind usually takes, from the finished ones; undefined with fewer than 3. */
export function estimate(rows: readonly StrategyRow[], category: Category): Estimate | undefined {
  const mine = rows.filter((r) => r.category === category && judged(r));
  if (mine.length < 3) return undefined;
  const m = (f: (r: StrategyRow) => number) => median(mine.map(f)), w = (f: (r: StrategyRow) => number) => p80(mine.map(f));
  return {
    basedOn: mine.length, calls: m((r) => r.calls), tokens: m((r) => r.tokens), minutes: Math.round(m((r) => r.ms) / 600) / 100, costUsd: m((r) => r.costUsd),
    worst: { calls: w((r) => r.calls), tokens: w((r) => r.tokens), minutes: Math.round(w((r) => r.ms) / 600) / 100, costUsd: w((r) => r.costUsd) },
  };
}

// ----------------------------------------------------------------------------------------------------- the file

export interface StrategyLedger {
  /** Add the task that just finished. Never throws. */
  record(r: TaskRecord): void;
  rows(): StrategyRow[];
  reliability(tool: string): Reliability;
  modelScore(model: string, category: Category): number;
  teamVerdict(category: Category): Verdict;
  estimate(category: Category): Estimate | undefined;
  report(about?: string): string;
}

const MAX_ROWS = 2000;

export function createStrategyLedger(o: { file: string; now?: () => number; warn?: (detail: string) => void }): StrategyLedger {
  let cache: StrategyRow[] | undefined;
  const load = (): StrategyRow[] => {
    if (cache) return cache;
    const out: StrategyRow[] = [];
    try {
      for (const line of fs.readFileSync(o.file, "utf8").split("\n")) {
        if (!line.trim()) continue;
        try {
          const r = JSON.parse(line) as StrategyRow;
          if (typeof r.at === "string" && (CATEGORIES as readonly string[]).includes(r.category) && typeof r.outcome === "string" && r.tools && typeof r.tools === "object") out.push(r);
        } catch { /* a damaged row is skipped */ }
      }
    } catch { /* no ledger yet */ }
    return (cache = out.slice(-MAX_ROWS));
  };
  // Putting a hundred free models in order asks for their scores some five hundred times per model call, so they are worked
  // out once per kind of task: again after a new task, and every hour because old tasks stop counting.
  const now = o.now ?? Date.now;
  const HOUR = 3_600_000;
  const scores = new Map<Category, { hour: number; of: Map<string, number> }>();
  const scoresOf = (category: Category): Map<string, number> => {
    const hour = Math.floor(now() / HOUR), known = scores.get(category);
    if (known?.hour === hour) return known.of;
    const since = now() - SCORE_DAYS * 24 * HOUR;
    const of = modelScores(load().filter((r) => Date.parse(r.at) >= since), category);
    scores.set(category, { hour, of });
    return of;
  };
  const self: StrategyLedger = {
    record(r) {
      try {
        // A task that did not run (nothing asked of a model, nothing tried) says nothing about a strategy.
        if (r.modelCalls === 0 && r.steps.length === 0) return;
        const row = rowOf(r, categoryOf(r.objective));
        const rows = load();
        rows.push(row);
        scores.clear();
        fs.mkdirSync(path.dirname(o.file), { recursive: true });
        if (rows.length > MAX_ROWS) { rows.splice(0, rows.length - MAX_ROWS); fs.writeFileSync(o.file, rows.map((x) => JSON.stringify(x)).join("\n") + "\n", { mode: 0o600 }); }
        else fs.appendFileSync(o.file, JSON.stringify(row) + "\n", { mode: 0o600 });
      } catch (e) { o.warn?.(`strategy ledger could not be written (${e instanceof Error ? e.message : String(e)})`); }
    },
    rows: () => [...load()],
    reliability: (tool) => reliabilityFrom(load(), tool),
    modelScore: (model, category) => scoresOf(category).get(model) ?? 0,
    teamVerdict: (category) => teamVerdict(load(), category),
    estimate: (category) => estimate(load(), category),
    report(about) {
      const rows = load();
      if (!rows.length) return "No finished tasks are recorded yet, so nothing is measured: every number here comes from tasks IMPEX has actually done.";
      const wanted = about ? (CATEGORIES.find((c) => about.toLowerCase().includes(c)) ?? categoryOf(about)) : undefined;
      const cats = wanted ? [wanted] : CATEGORIES.filter((c) => rows.some((r) => r.category === c));
      const lines = [`Strategy ledger: ${rows.length} finished tasks (counts only, no task text).`];
      for (const c of cats) {
        const mine = rows.filter((r) => r.category === c);
        if (!mine.length) { lines.push(`${c}: no tasks yet.`); continue; }
        const e = estimate(rows, c);
        lines.push(`${c}: ${mine.length} tasks, ${pct(mine.filter(done).length / mine.length)} finished.${e ? ` A typical one: ${e.calls} model calls, ${e.minutes} min, $${e.costUsd.toFixed(4)}; a slow one: ${e.worst.calls} calls, ${e.worst.minutes} min.` : ""}`);
        const best = modelStats(rows, c).slice(0, 3);
        if (best.length) lines.push(`  models with enough tasks to rate: ${best.map((m) => `${m.model} ${pct(m.doneRate)} of ${m.tasks}`).join("; ")}.`);
        const v = teamVerdict(rows, c);
        lines.push(`  team of specialists: ${v.verdict}: ${v.reason}.`);
      }
      return lines.join("\n");
    },
  };
  return self;
}
