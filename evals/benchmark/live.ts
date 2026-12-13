// The live cases: real free models over the network (no key). They are DEFINED here so the benchmark always knows what is
// unverified; they are only MEASURED when a person runs `npm run eval:everyday:live` / `eval:playbooks:live` / `eval:coding:live`
// and records the outcome in docs/benchmark/live-results.json (see docs/benchmark/METHODOLOGY.md). A live case with no
// recorded result for the commit being scored counts as unmeasured (0 credit), never as passed.
import type { CaseResult, Level } from "./types.ts";

interface LiveDef { id: string; category: string; level: Level; suite: "everyday-live" | "playbooks-live" | "coding-live" }
const e = (name: string, category: string, level: Level = "intermediate"): LiveDef => ({ id: `everyday-live.${name}`, category, level, suite: "everyday-live" });
const p = (name: string, level: Level = "complex"): LiveDef => ({ id: `playbooks-live.${name}`, category: "autonomous-execution", level, suite: "playbooks-live" });
const c = (name: string): LiveDef => ({ id: `coding-live.${name}`, category: "software-engineering", level: "complex", suite: "coding-live" });

export const LIVE_CASES: LiveDef[] = [
  e("weather", "research-accuracy", "simple"), e("exchange-rate", "research-accuracy", "simple"), e("fact-with-source", "research-accuracy"),
  e("summarise-page", "research-accuracy"), e("research-doc", "research-accuracy", "complex"), e("compare-prices", "research-accuracy", "complex"),
  e("date-math", "reasoning-intent", "simple"), e("mortgage-math", "reasoning-intent"), e("plan-dates", "reasoning-intent"),
  e("remember-and-recall", "memory-personalization", "simple"), e("shopping-list", "memory-personalization", "simple"), e("reminder", "autonomous-execution", "simple"),
  e("send-email", "autonomous-execution"), e("draft-reply", "autonomous-execution"), e("inbox-triage", "autonomous-execution", "complex"),
  e("clean-spreadsheet", "autonomous-execution"), e("budget-sheet", "autonomous-execution"), e("presentation", "autonomous-execution", "complex"),
  e("pdf-summary", "autonomous-execution"), e("translate-doc", "autonomous-execution"), e("script-sandbox", "software-engineering"),
  p("customer-inbox"), p("chase-invoices"), p("weekly-business-report"), p("find-leads"), p("content-calendar", "intermediate"), p("spreadsheet-job", "intermediate"), p("business-document", "intermediate"), p("expense-review"),
  c("t1-build-a-tested-cli"), c("t2-fix-a-seeded-bug"), c("t3-multi-file-feature"), c("t4-overdue-invoice-workflow"),
];

export interface LiveRecord { date: string; commit: string; environment: string; cases: Record<string, { pass: boolean; note?: string }> }

/** Live cases as results for this run: measured only when the record names the commit being scored. */
export function liveResults(record: LiveRecord | undefined, commit: string): CaseResult[] {
  return LIVE_CASES.map((d) => {
    const r = record && record.commit === commit ? record.cases[d.id] : undefined;
    return { id: d.id, category: d.category, level: d.level, mode: "live" as const, suite: d.suite, pass: r ? r.pass : null, problems: r && !r.pass ? [r.note ?? "failed live"] : [], tags: ["live"], ms: 0 };
  });
}
