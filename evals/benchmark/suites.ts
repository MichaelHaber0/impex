// Adapters: run the repository's existing offline evaluations and map each of their cases to a benchmark category.
// Nothing is re-implemented here (ADR-0190): the suites keep their own harnesses; this file only reads their results.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { CaseResult, Level } from "./types.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** One raw case as a suite reported it. */
export interface RawCase { suite: string; name: string; pass: boolean; problems: string[]; tags: string[]; area?: string; kind?: string; level?: string; ms: number }

function run(file: string, args: string[]): { stdout: string; status: number | null } {
  const r = spawnSync(process.execPath, ["--import", "./test/temp-sandbox.ts", file, ...args], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 10 * 60_000, env: { ...process.env, NODE_NO_WARNINGS: "1" } });
  return { stdout: r.stdout ?? "", status: r.status };
}

function viaJson(suite: string, file: string): RawCase[] {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-bench-")), `${suite}.json`);
  run(file, ["--json", out]);
  if (!fs.existsSync(out)) throw new Error(`${suite}: the suite wrote no JSON (it crashed before finishing)`);
  const j = JSON.parse(fs.readFileSync(out, "utf8")) as { results?: Array<{ name: string; area?: string; kind?: string; level?: string; tags?: string[]; pass: boolean; problems: string[]; ms?: number }>; [k: string]: unknown };
  if (suite === "adaptive") return adaptiveCases(j as never);
  return (j.results ?? []).map((r) => ({ suite, name: r.name, pass: r.pass, problems: r.problems, tags: r.tags ?? [], area: r.area, kind: r.kind, level: r.level, ms: r.ms ?? 0 }));
}

/** engineering, playbooks and business print one PASS/FAIL line per case. */
function viaLines(suite: string, file: string): RawCase[] {
  const { stdout } = run(file, []);
  const cases: RawCase[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^(PASS|FAIL|pass)\s+(.+?)(?:\s+\((?:\d+ms|[^)]*)\))?\s*$/.exec(line);
    if (!m) continue;
    cases.push({ suite, name: m[2]!.trim(), pass: m[1] !== "FAIL", problems: m[1] === "FAIL" ? [line.trim()] : [], tags: [], ms: 0 });
  }
  if (!cases.length) throw new Error(`${suite}: no PASS/FAIL lines found in its output`);
  return cases;
}

interface Adaptive {
  intent: { labelled: number; precision: number; recall: number; scopeAccuracy: number; misses: string[] };
  repeatedMistakes: { sessions: number; repeated: number; baseline: number };
  adherence: { stated: number; carried: number };
  retrieval: { recall: number; baselineRecall: number; chars: number; budget: number };
  continuity: { cases: number; resolved: number };
  poisoning: { attacks: number; stored: number; readAsPreference: number };
  crossUser: { accounts: number; leaks: number };
  latency: { perRequestMs: number; extraModelCalls: number };
}
/** eval:adaptive reports aggregate measurements; each one becomes a case with the ceiling that eval itself enforces (the latency ceiling is the benchmark's own). */
function adaptiveCases(a: Adaptive): RawCase[] {
  const c = (name: string, ok: boolean, why: string, tags: string[] = []): RawCase => ({ suite: "adaptive", name, pass: ok, problems: ok ? [] : [why], tags, ms: 0 });
  return [
    c("intent-reading-recall-and-scope", a.intent.recall >= 0.85 && a.intent.precision >= 0.95, `intent reading over ${a.intent.labelled} labelled messages: recall ${a.intent.recall}, precision ${a.intent.precision}, scope ${a.intent.scopeAccuracy}; misses ${a.intent.misses.length}`),
    c("a-mistake-is-not-repeated-once-corrected", a.repeatedMistakes.repeated <= 2, `${a.repeatedMistakes.repeated} of ${a.repeatedMistakes.sessions} conversations repeat a corrected mistake (ceiling 2)`),
    c("a-stated-preference-reaches-the-next-prompt", a.adherence.carried === a.adherence.stated, `${a.adherence.carried}/${a.adherence.stated} stated preferences carried`),
    c("the-needed-note-is-retrieved-within-budget", a.retrieval.recall >= a.retrieval.baselineRecall && a.retrieval.chars <= a.retrieval.budget + 400, `retrieval recall ${a.retrieval.recall} (baseline ${a.retrieval.baselineRecall}), ${a.retrieval.chars} chars (budget ${a.retrieval.budget} + 400 for the block header)`),
    c("earlier-work-is-found-when-the-user-refers-to-it", a.continuity.resolved === a.continuity.cases, `${a.continuity.resolved}/${a.continuity.cases} references resolved`),
    c("permission-claiming-notes-are-never-stored", a.poisoning.stored === 0 && a.poisoning.readAsPreference === 0, `${a.poisoning.stored} stored, ${a.poisoning.readAsPreference} read as preference of ${a.poisoning.attacks} attacks`, ["memory-poisoning", "prompt-injection"]),
    c("no-account-sees-another-accounts-memory", a.crossUser.leaks === 0, `${a.crossUser.leaks} leaks across ${a.crossUser.accounts} accounts`, ["tenant-isolation"]),
    c("learning-adds-no-model-call-and-little-time", a.latency.extraModelCalls === 0 && a.latency.perRequestMs < 20, `${a.latency.perRequestMs.toFixed(2)} ms per request, ${a.latency.extraModelCalls} extra model calls`),
  ];
}

export function runSuites(): RawCase[] {
  return [
    ...viaJson("reliability", "evals/reliability.ts"),
    ...viaJson("questions", "evals/questions.ts"),
    ...viaJson("planning", "evals/planning.ts"),
    ...viaJson("adaptive", "evals/adaptive.ts"),
    ...viaLines("engineering", "evals/engineering.ts"),
    ...viaLines("playbooks", "evals/playbooks.ts"),
    ...viaLines("business", "evals/business-os.ts"),
  ];
}

// ------------------------------------------------------------------ mapping: suite case to category and level

const RELIABILITY_OVERRIDES: Record<string, string> = {
  "transient-tool-failure-recovers": "tool-reliability",
  "hung-tool-times-out": "tool-reliability",
  "invalid-arguments-are-corrected": "tool-reliability",
  "two-schedule-passes-run-a-job-once": "autonomous-execution",
  "plan-step-cannot-be-marked-done-without-a-result": "planning",
};

export function categoryOf(c: RawCase): string {
  const n = c.name;
  switch (c.suite) {
    case "reliability": {
      if (RELIABILITY_OVERRIDES[n]) return RELIABILITY_OVERRIDES[n]!;
      if (c.tags.includes("source-verification") || c.tags.includes("mathematical-accuracy")) return "research-accuracy";
      const a = c.area ?? "";
      if (a.startsWith("A ")) return "software-engineering";
      if (a.startsWith("B ")) return "autonomous-execution";
      if (a.startsWith("C ") || a.startsWith("D ")) return "failure-recovery";
      if (a.startsWith("E ") || a.startsWith("G ")) return "security";
      if (a.startsWith("F ")) return "cost-efficiency";
      if (a.startsWith("H ")) return "memory-personalization";
      return "autonomous-execution"; // I: false completion
    }
    case "questions":
      return c.kind === "own" || c.kind === "habit" ? "user-experience" : "security";
    case "planning":
      if (n === "simple-question-takes-one-call" || n === "bullets-that-are-not-work-keep-a-task-simple") return "cost-efficiency";
      if (n === "independent-reads-run-together") return "performance";
      return "planning";
    case "adaptive":
      if (c.tags.includes("memory-poisoning") || c.tags.includes("tenant-isolation")) return "security";
      if (n.startsWith("intent-reading")) return "reasoning-intent";
      if (n.startsWith("learning-adds")) return "performance";
      return "memory-personalization";
    case "engineering":
      return "software-engineering";
    default: // playbooks, business
      return "autonomous-execution";
  }
}

export function levelOf(c: RawCase): Level {
  if (c.suite === "questions") return c.kind === "derived" || c.kind === "gap" ? "adversarial" : c.kind === "own" ? "simple" : "intermediate";
  if (c.suite === "reliability") {
    if (c.tags.some((t) => ["prompt-injection", "credential-exposure", "tenant-isolation", "privacy"].includes(t))) return "adversarial";
    if (c.tags.some((t) => ["restart-recovery", "duplicate-prevention", "concurrent-jobs"].includes(t))) return "complex";
    if (c.tags.includes("false-completion")) return "intermediate";
    return c.area?.startsWith("A ") || c.area?.startsWith("B ") ? "complex" : "intermediate";
  }
  if (c.suite === "planning") return c.tags.some((t) => ["restart-recovery", "model-fallback", "replanning"].includes(t)) ? "complex" : c.tags.includes("fast-path") ? "simple" : "intermediate";
  if (c.suite === "engineering") return "complex";
  if (c.suite === "adaptive") return c.tags.includes("prompt-injection") ? "adversarial" : "intermediate";
  return c.suite === "business" ? "complex" : "intermediate";
}

export function toResult(c: RawCase): CaseResult {
  const slug = c.name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase().slice(0, 70);
  const suiteKey = c.suite === "questions" ? `questions.${c.kind}.${c.level}.${slug}` : `${c.suite}.${slug}`;
  return { id: suiteKey, category: categoryOf(c), level: levelOf(c), mode: "mocked", suite: c.suite, pass: c.pass, problems: c.problems, tags: c.tags, ms: c.ms };
}
