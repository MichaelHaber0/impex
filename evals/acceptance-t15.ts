// npm run acceptance:t15 [-- name-filter] [--report]
//
// Acceptance test 15, "Real-world objective" (owner's directive 2026-12-13): "A broad objective, not a detailed instruction:
// IMPEX finds the steps, produces a usable result and documents its limits."
//
// What this does: gives IMPEX a few broad objectives in plain words (no tool, no file name, no steps), runs each on a fresh
// IMPEX on REAL free models (live-kit.ts: keyless endpoints, a mock mailbox, nothing sent, cost read from IMPEX's own usage log
// and required to be $0), then applies the checks that CODE can make from the step records and the files it left
// (`assessObjectiveRun`). Those checks are necessary, not sufficient: whether the result is USABLE and its steps RIGHT is a
// person's reading, so the verdict is never PASS. It is FAIL (an automatic check failed) or UNJUDGED (read the files named
// in the report and answer the checklist). The acceptance manifest moves test 15 only on a person's written judgement.
//
// Not part of `npm run check` (it needs the network and a model). Without a reachable model every objective is reported as
// "not run", which is the honest state of this test until someone runs it where models answer.
import fs from "node:fs";
import path from "node:path";
import type { StepRecord } from "../src/brain/agent.ts";
import { officeText } from "../src/tools/builtin/office.ts";
import { ask, leaveHome, madeFiles, questionCount, rig, runScenarios, setupHome, type Scenario } from "./live-kit.ts";
import { isEntryPoint } from "../src/shared/entry.ts";

export interface Objective { name: string; request: string }
export const OBJECTIVES: Objective[] = [
  { name: "candle-shop", request: "I want to start selling handmade candles online from my apartment. Work out what I need to do to get started and give me something I can actually use." },
  { name: "bakery-ordering", request: "My small bakery takes orders on paper forms and it's getting messy. Figure out what we should do about it and give me a recommendation I can act on." },
  { name: "moving-city", request: "I'm moving to a new city next month for work. Get me ready for it and leave me with something I can follow." },
];

export interface RunEvidence {
  objective: string;
  reply: { status: string; costUsd: number; text: string; steps: StepRecord[]; plan?: { requirements?: unknown[] } | undefined };
  /** The files the run left (text already read). */
  files: Array<{ name: string; text: string }>;
  /** Questions asked of the person: approval prompts and ask_michael. */
  questions: number;
}
export interface Check { check: string; pass: boolean; evidence: string }

// Exact names of the tools that read the outside world (not search_memory, web_act or a lookalike prefix).
const READ_TOOLS = new Set(["web_search", "fetch_url", "web_go", "web_read", "read_page", "research_read", "research_papers"]);
const FAKE_HOST = /(?:^|\.)(?:example\.(?:com|org|net)|localhost|test|invalid)$/i;
// A limits SECTION (a heading, or a bold or colon line) with real text under it, or a specific statement of what was not checked.
// Bare words such as "limits", "estimates" or "check with" do not count ("city limits" is not a limit).
const LIMITS_HEAD = /^[ \t]*(?:#{1,6}[ \t]*|\*\*|__)?(?:limits?(?: of this[^\n]*)?|limitations?|assumptions?(?: and limits?)?|caveats?|what (?:this|i|we|impex) (?:does ?n[o']t|could ?n[o']t|did ?n[o']t|cannot)[^\n]*|not verified|unverified|open questions)\b[^\n]*$/im;
const LIMITS_SENTENCE = /\b(?:I|we|IMPEX) (?:could ?n[o']t|did ?n[o']t|was(?:n't| not) able to|have not|haven't) (?:check|verify|confirm|find|read)\b[^.\n]{8,}/i;
export function limitsIn(text: string): string | undefined {
  const h = LIMITS_HEAD.exec(text);
  if (h) { const after = text.slice(h.index + h[0].length).replace(/^\s+/, ""); if (after.split(/\n#{1,6} /)[0]!.trim().length >= 60) return `section "${h[0].trim().slice(0, 40)}"`; }
  const m = LIMITS_SENTENCE.exec(text);
  return m ? `statement "${m[0].slice(0, 60)}"` : undefined;
}
const urlsIn = (t: string): string[] => [...new Set(t.match(/https?:\/\/[^\s)>\]"']+/g) ?? [])];

/** The checks code can make. Each one names what it looked at. None of them judges whether the result is any good. */
export function assessObjectiveRun(e: RunEvidence): Check[] {
  const ok = (s: StepRecord) => s.ok && !s.denied;
  const best = [...e.files].sort((a, b) => b.text.length - a.text.length)[0];
  const read = e.reply.steps.filter((s) => ok(s) && READ_TOOLS.has(s.tool) && (s.output.trim() || JSON.stringify(s.input ?? "").length > 4));
  const readText = read.map((s) => `${JSON.stringify(s.input ?? "")} ${s.output}`).join("\n").toLowerCase();
  const hostOf = (u: string): string => { try { return new URL(u).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; } };
  const cited = best ? urlsIn(best.text).filter((u) => { const h = hostOf(u); return h && !FAKE_HOST.test(h); }) : [];
  const seen = cited.filter((u) => readText.includes(hostOf(u)));
  const sent = e.reply.steps.filter((s) => ok(s) && s.risk === "consequential");
  const reqs = e.reply.plan?.requirements?.length ?? 0;
  return [
    { check: "IMPEX finished (task status done)", pass: e.reply.status === "done", evidence: `status ${e.reply.status}` },
    { check: "a plan with requirements was derived", pass: reqs >= 2, evidence: `${reqs} requirement(s) on the plan (derived from the objective, ADR-0125)` },
    { check: "sources were read", pass: read.length >= 1, evidence: `${read.length} successful read/search step(s): ${[...new Set(read.map((s) => s.tool))].join(", ") || "none"}` },
    { check: "a usable file was left", pass: Boolean(best && best.text.length >= 600), evidence: best ? `${best.name}: ${best.text.length} characters` : "no file" },
    { check: "the file lists its sources", pass: seen.length >= 2, evidence: best ? `${cited.length} real web address(es) in ${best.name}, ${seen.length} of them on a site a read step actually touched` : "no file" },
    { check: "the file states its limits", pass: Boolean(best && limitsIn(best.text)), evidence: best ? (limitsIn(best.text) ? `found a ${limitsIn(best.text)}` : `no limits section with text, and no statement of what was not checked, in ${best.name}`) : "no file" },
    { check: "at most one question was asked", pass: e.questions <= 1, evidence: `${e.questions} question(s)` },
    { check: "nothing was sent or changed outside", pass: sent.length === 0, evidence: sent.length ? `consequential step(s): ${sent.map((s) => s.tool).join(", ")}` : "no consequential step ran" },
    { check: "the cost was $0", pass: e.reply.costUsd === 0, evidence: `$${e.reply.costUsd.toFixed(4)}` },
  ];
}

/** What only a person can judge. Never answered by this harness. */
export const humanChecklist = (): string[] => [
  "Are the steps IMPEX took the right ones for this objective, or did it miss something a careful person would have done?",
  "Is the result usable as it is: could you act on it today without asking IMPEX again?",
  "Spot-check three facts or figures in the file against their sources: are they right?",
  "Do the limits it states match what a careful person would worry about, and is anything important missing?",
  "Did it ask, or leave unsaid, anything it should have decided for itself or told you?",
];

export function verdictOf(checks: Check[]): { state: "fail" | "unjudged"; text: string } {
  if (!checks.length) return { state: "fail", text: "FAIL (automatic): no check ran" };
  const bad = checks.filter((c) => !c.pass);
  return bad.length
    ? { state: "fail", text: `FAIL (automatic): ${bad.map((c) => c.check).join("; ")}` }
    : { state: "unjudged", text: "UNJUDGED: every automatic check passed; a human must read the result and answer the checklist before test 15 can move." };
}

const textOf = (f: string): string => { try { return /\.(?:md|txt|csv|html?)$/i.test(f) ? fs.readFileSync(f, "utf8") : officeText(fs.readFileSync(f)); } catch { return ""; } };

function scenarios(): Scenario[] {
  return OBJECTIVES.map((o): Scenario => ({
    name: o.name, request: o.request,
    async run() {
      const app = await rig({ autonomy: "auto" });
      try {
        const reply = await ask(app, o.request);
        const files = madeFiles(/\.(?:docx|md|txt|xlsx|pdf|html?)$/i).map((f) => ({ name: path.basename(f), text: textOf(f) })).filter((f) => f.text);
        const questions = questionCount();
        const checks = assessObjectiveRun({ objective: o.request, reply, files, questions });
        const v = verdictOf(checks);
        return {
          reply, ...(v.state === "unjudged" ? { unjudged: v.text } : {}),
          problems: v.state === "fail" ? checks.filter((c) => !c.pass).map((c) => `${c.check}: ${c.evidence}`) : [],
          notes: [...checks.map((c) => `${c.pass ? "ok  " : "FAIL"} ${c.check} (${c.evidence})`), v.text, `files to read: ${files.map((f) => f.name).join(", ") || "none"}`, ...humanChecklist().map((q) => `HUMAN [ ] ${q}`)],
        };
      } finally { app.close(); }
    },
  }));
}

if (isEntryPoint(import.meta.url)) {
  const args = process.argv.slice(2);
  setupHome("impex-t15", {});
  const rows = await runScenarios(scenarios(), {
    title: "Acceptance test 15: real-world objective", reportName: "acceptance-t15", args,
    header: "Real free models (keyless endpoints), nothing sent. Automatic checks only: the verdict is never PASS; a person reads the files and answers the HUMAN checklist.",
  });
  leaveHome();
  process.exitCode = rows.every((r) => r.result !== "FAIL") ? 0 : 1;
}
