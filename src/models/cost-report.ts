// What IMPEX spent, from the ledger (ADR-0214). Every model call is one line of data/usage.jsonl with its cost; this
// reads those lines and says, by day, model and session, what was free and what was paid, whether the $0 rule held, and
// which per-use paid services are switched on. It reads only: no number here is estimated beyond what the ledger holds,
// and a call whose price was a guess (a model not in the catalog) is counted and said so.
import fs from "node:fs";
import { isClaudeHelper, PAID_SERVICES } from "../config/paid.ts";

export interface UsageRecord {
  ts: string;
  sessionId: string;
  provider: string;
  model: string;
  tokens?: { input?: number; output?: number };
  costUsd: number;
  priceEstimated?: boolean;
  fallbackFrom?: string | null;
}

/** The ledger as written; a damaged or incomplete line is skipped (the tracker warns about it when it loads). */
export function readUsage(file: string): UsageRecord[] {
  if (!fs.existsSync(file)) return [];
  const out: UsageRecord[] = [];
  for (const raw of fs.readFileSync(file, "utf8").split("\n")) {
    if (!raw.trim()) continue;
    try {
      const r = JSON.parse(raw) as UsageRecord;
      if (typeof r.ts === "string" && Number.isFinite(Date.parse(r.ts)) && typeof r.costUsd === "number" && typeof r.provider === "string" && typeof r.model === "string") out.push(r);
    } catch { /* skipped */ }
  }
  return out;
}

export interface CostReport {
  generatedAt: string;
  days: number;
  calls: number;
  freeCalls: number;
  paidCalls: number;
  paidSpendUsd: number;
  /** Of that, what the two Claude models he allowed cost (ADR-0401). */
  claudeUsd: number;
  /** A call served by another provider after the first one failed. */
  fallbackCalls: number;
  /** Calls whose price was a guess because the model is not in the catalog. */
  estimatedPriceCalls: number;
  byDay: Array<{ day: string; calls: number; tokens: number; costUsd: number }>;
  byModel: Array<{ provider: string; model: string; calls: number; tokens: number; costUsd: number; free: boolean }>;
  bySession: Array<{ session: string; calls: number; costUsd: number }>;
  limits: { dailyBudgetUsd: number; taskBudgetUsd: number; paidServicesOn: string[]; paidServicesOff: string[]; claude?: string };
  /** Money was spent on models although the daily budget is $0, and not on the two Claude models he allowed. */
  breach: boolean;
  verdict: string;
}

const money = (n: number) => `$${n.toFixed(n > 0 && n < 0.01 ? 4 : 2)}`; // less than a cent is not nothing
const round = (n: number) => Math.round(n * 1e6) / 1e6;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export function costReport(records: readonly UsageRecord[], o: { now: number; days: number; dailyBudgetUsd: number; taskBudgetUsd: number; paidServices: readonly string[]; claude?: string | undefined }): CostReport {
  const from = o.now - o.days * 86_400_000;
  const rows = records.filter((r) => Date.parse(r.ts) > from && Date.parse(r.ts) <= o.now + 60_000);
  const tokensOf = (r: UsageRecord) => (r.tokens?.input ?? 0) + (r.tokens?.output ?? 0);
  const day = (r: UsageRecord) => r.ts.slice(0, 10); // UTC days: the same answer on every machine
  const group = <T>(key: (r: UsageRecord) => string, init: (r: UsageRecord) => T, add: (t: T, r: UsageRecord) => void): T[] => {
    const m = new Map<string, T>();
    for (const r of rows) {
      const k = key(r);
      let t = m.get(k);
      if (!t) { t = init(r); m.set(k, t); }
      add(t, r);
    }
    return [...m.values()];
  };
  const byDay = group(day, (r) => ({ day: day(r), calls: 0, tokens: 0, costUsd: 0 }), (t, r) => { t.calls++; t.tokens += tokensOf(r); t.costUsd = round(t.costUsd + r.costUsd); })
    .sort((a, b) => b.day.localeCompare(a.day));
  const byModel = group((r) => `${r.provider}/${r.model}`, (r) => ({ provider: r.provider, model: r.model, calls: 0, tokens: 0, costUsd: 0, free: true }), (t, r) => { t.calls++; t.tokens += tokensOf(r); t.costUsd = round(t.costUsd + r.costUsd); if (r.costUsd > 0) t.free = false; })
    .sort((a, b) => b.calls - a.calls || b.costUsd - a.costUsd);
  const bySession = group((r) => r.sessionId, (r) => ({ session: r.sessionId, calls: 0, costUsd: 0 }), (t, r) => { t.calls++; t.costUsd = round(t.costUsd + r.costUsd); })
    .filter((s) => s.costUsd > 0).sort((a, b) => b.costUsd - a.costUsd).slice(0, 10);
  const paidRows = rows.filter((r) => r.costUsd > 0);
  const sum = (of: UsageRecord[]) => round(of.reduce((n, r) => n + r.costUsd, 0));
  const allowed = paidRows.filter((r) => isClaudeHelper(`${r.provider}/${r.model}`));
  const others = paidRows.filter((r) => !allowed.includes(r));
  const claudeUsd = sum(allowed), otherUsd = sum(others), freeCalls = rows.length - paidRows.length;
  const breach = o.dailyBudgetUsd === 0 && otherUsd > 0;
  const span = o.days === 1 ? "day" : `${o.days} days`;
  const claude = allowed.length ? `${money(claudeUsd)} went to the Claude models you allowed in the last ${span} (${plural(allowed.length, "call")}).` : "";
  const verdict = breach
    ? `BREACH: the daily budget is ${money(0)} but ${money(otherUsd)} was spent on paid models in the last ${span} (${plural(others.length, "call")}). Find the setting or key that allowed it. ${claude}`.trim()
    : others.length
      ? `${money(otherUsd)} was spent on paid models in the last ${span} (${plural(others.length, "call")}); the daily budget is ${money(o.dailyBudgetUsd)}. ${claude}`.trim()
      : claude ? `${claude} Everything else was free: ${plural(freeCalls, "call")}.`
        : `No money was spent on models in the last ${span}: ${plural(rows.length, "call")}, all on free models.`;
  return {
    generatedAt: new Date(o.now).toISOString(), days: o.days, calls: rows.length, freeCalls, paidCalls: paidRows.length, paidSpendUsd: sum(paidRows), claudeUsd,
    fallbackCalls: rows.filter((r) => r.fallbackFrom).length, estimatedPriceCalls: rows.filter((r) => r.priceEstimated).length,
    byDay, byModel, bySession,
    limits: {
      dailyBudgetUsd: o.dailyBudgetUsd, taskBudgetUsd: o.taskBudgetUsd,
      paidServicesOn: PAID_SERVICES.filter((s) => o.paidServices.includes(s)), paidServicesOff: PAID_SERVICES.filter((s) => !o.paidServices.includes(s)),
      ...(o.claude ? { claude: o.claude } : {}),
    },
    breach, verdict,
  };
}

/** The report in words, for a chat or a terminal. Model and session names only; never a prompt or a reply. */
export function formatCostReport(r: CostReport): string {
  const on = r.limits.paidServicesOn;
  const off = r.limits.paidServicesOff;
  const lines = [
    r.verdict,
    `Limits: ${money(r.limits.dailyBudgetUsd)} a day on paid models, ${money(r.limits.taskBudgetUsd)} for one task. Per-use paid services switched on: ${on.length ? on.join(", ") : "none"}${off.length ? ` (${off.join(", ")} ${off.length === 1 ? "is" : "are"} off)` : ""}.`,
    ...(r.limits.claude ? [r.limits.claude] : []),
  ];
  if (r.fallbackCalls) lines.push(`${plural(r.fallbackCalls, "call")} went to another provider after the first one failed.`);
  if (r.estimatedPriceCalls) lines.push(`${plural(r.estimatedPriceCalls, "call")} had an estimated price (a model not in the price list), so the total may be off for those.`);
  if (r.byModel.length) lines.push("By model:", ...r.byModel.slice(0, 8).map((m) => `- ${m.provider}/${m.model}: ${plural(m.calls, "call")}, ${m.tokens} tokens${m.free ? ", free" : `, ${money(m.costUsd)}`}`));
  if (r.byDay.length) lines.push("By day (UTC):", ...r.byDay.slice(0, 8).map((d) => `- ${d.day}: ${plural(d.calls, "call")}, ${money(d.costUsd)}`));
  if (r.bySession.length) lines.push("Costliest sessions:", ...r.bySession.slice(0, 5).map((s) => `- ${s.session}: ${plural(s.calls, "call")}, ${money(s.costUsd)}`));
  return lines.join("\n");
}
