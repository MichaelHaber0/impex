// Copy this file unchanged to the baseline checkout. Only pre-upgrade runtime interfaces are used.
// The provider deliberately overlooks one acceptance condition. Its critic is scripted too.
// Independent fixture checks below exercise the returned product and count actual calls.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { runTask } from "../src/brain/agent.ts";
import { createToolRegistry } from "../src/tools/registry.ts";
import { calculate } from "../src/tools/builtin/calculate.ts";
import { createLogger } from "../src/shared/logger.ts";
import { findModel } from "../src/models/catalog.ts";
import { createRouter } from "../src/models/router.ts";
import { createRegistry } from "../src/models/registry.ts";
import { createUsageTracker } from "../src/models/usage.ts";
import type { ProviderAdapter } from "../src/models/types.ts";

interface Scenario { id: string; objective: string; first: string; revised: string; check(text: string): boolean }
// A complete tiny browser game. The check drives its real key handler in an isolated
// DOM stub. This tests state transitions and restart, not rendering or real-device input.
const game = (clamp: boolean) => `<!doctype html><meta name="viewport" content="width=device-width">
<title>Track</title><h1>Track</h1><p>Use Left and Right. Reach 2 to win. Press R to restart.</p><output id="track" aria-live="polite"></output>
<script>
let x = 0;
function draw() { document.getElementById('track').textContent = x === 2 ? 'Won' : String(x); }
addEventListener('keydown', e => {
  if (e.key === 'r') x = 0;
  if (e.key === 'ArrowRight') x = Math.min(2, x + 1);
  if (e.key === 'ArrowLeft') x = ${clamp ? 'Math.max(0, x - 1)' : 'x - 1'};
  draw();
});
draw();
</script>`;

function play(html: string): boolean {
  const output = {textContent: ""};
  let handler: ((event: {key: string}) => void) | undefined;
  const script = /<script>([\s\S]+)<\/script>/.exec(html)?.[1];
  if (!script || !/id="track"/.test(html)) return false;
  vm.runInNewContext(script, {document: {getElementById: () => output},
    addEventListener: (name: string, fn: typeof handler) => { if (name === "keydown") handler = fn; }}, {timeout: 100});
  return ["ArrowLeft","ArrowRight","ArrowRight","r"].every((key,i) => {
    handler?.({key});
    return output.textContent === ["0","1","Won","0"][i];
  });
}

const translations = [1,2,1] as const;
const rows = Array.from({length: 48}, (_, i) => ({
  id: i, store: i % 2 ? "B" : "A", amount: i % 7 === 0 ? -9 : (i + 1) * 3,
  currency: ["X","Y","Z"][i % 3]!,
}));
const data = [...rows, ...rows.slice(0, 4)];
const totals = {A: 0, B: 0};
for (const row of rows) totals[row.store as keyof typeof totals] += row.amount * translations[row.id % 3]!;
const analysis = `A: ${totals.A}. B: ${totals.B}. Four duplicate transaction IDs removed. Refunds included.`;
const cases: Scenario[] = [
  { id: "game", objective: "Create a playable game as one HTML file in this reply. Use Left and Right on a three-square track, display Won at the end, and use R to restart.",
    first: game(false), revised: game(true), check: play },
  { id: "website", objective: "Build a professional website in inline HTML for a cafe. Include a responsive layout and a keyboard accessible link to the menu section.",
    first: '<main><h1>Cafe</h1><div>Menu</div></main>',
    revised: '<!doctype html><meta name="viewport" content="width=device-width"><title>Cafe</title><style>main{max-width:60ch;margin:auto;padding:1rem}a:focus-visible{outline:3px solid navy}</style><main><h1>Cafe</h1><a href="#menu">Menu</a><section id="menu"><h2>Menu</h2>Coffee</section></main>',
    check: s => /<a href="#menu">Menu<\/a>/.test(s) && s.includes('id="menu"') && s.includes("width=device-width") && s.includes(":focus-visible") },
  { id: "bug", objective: "Investigate and fix a software bug in this inline function. half(n) rounds down odd numbers. Return only a corrected JS function.", first: "function half(n){return Math.floor(n/2)}", revised: "function half(n){return n/2}", check: s => vm.runInNewContext(s + ";half(3)===1.5 && half(-3)===-1.5 && half(4)===2", {}, {timeout: 100}) === true },
  { id: "marketing", objective: "Design a marketing campaign for a cafe. Include copy, audience, a channel and a measurable conversion target.", first: "Give commuters a warm start. Get a coffee.", revised: "Email commuters: Give your commute a warm start. Redeem BREAK at the cafe. Target 20 coupon redemptions in 7 days.", check: s => /email/i.test(s) && /commut/i.test(s) && /20 coupon redemptions in 7 days/.test(s) },
  { id: "research", objective: "Complete a research assignment using the supplied trials only. A: 4 of 10. B: 6 of 10. Compare and state the sample-size limitation.", first: "B performed better.", revised: "A: 40%. B: 60%. The difference is 20 percentage points. Ten observations per group limits precision.", check: s => /40%/.test(s) && /60%/.test(s) && /20 percentage points/.test(s) && /limits precision/.test(s) },
  { id: "automation", objective: "Create a business automation workflow as a function route(event, seen). Ignore previously seen event IDs. Return the string 'queue' for new events.", first: "function route(event, seen){return 'queue'}", revised: "function route(event, seen){if(seen.has(event.id))return;seen.add(event.id);return 'queue'}", check: s => vm.runInNewContext(s + ";const seen=new Set(),e={id:1};route(e,seen)==='queue' && route(e,seen)===undefined", {}, {timeout: 100}) === true },
  { id: "data", objective: "Analyze a complex dataset of store transactions. Convert currency X at 1, Y at 2 and Z at 1. Include refunds. Deduplicate by ID. Return net revenue by store and duplicate count. " + JSON.stringify(data),
    first: "A: 185. B: 20.", revised: analysis,
    check: s => s.includes(`A: ${totals.A}.`) && s.includes(`B: ${totals.B}.`) && /four duplicate/i.test(s) },
  { id: "ambiguous", objective: "Organize my week.", first: "Assuming a five-day workweek, reserve mornings for project work. Keep Friday afternoon for review.", revised: "", check: s => s.includes("Assuming") && !s.includes("?") },
  { id: "recovery", objective: "Calculate the result of 15 divided by 3.", first: "5", revised: "", check: s => s === "5" },
  { id: "simple", objective: "Say hello.", first: "Hello!", revised: "", check: s => s === "Hello!" },
];

const simulatedTokens = { input: 10, output: 20, cacheRead: 0, cacheWrite: 0 };
const questionLine = /^(?:can|could|would|which|what|when|where|do|should)\b[^?]*\?$/i;
let passed = 0;
for (const c of cases) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-quality-"));
  const logger = createLogger({ file: path.join(dir, "log"), level: "error", secrets: [] });
  let calls = 0, reviews = 0, inputChars = 0, criteriaBeforeWork = 0;
  const adapter: ProviderAdapter = {
    id: "groq",
    async complete(req) {
      calls++;
      inputChars += req.system.length + JSON.stringify(req.messages.map(m => [m.role, m.text])).length + JSON.stringify(req.tools ?? []).length;
      if (calls === 1) {
        const brief = req.messages.find(m => m.internal && m.text.startsWith("[IMPEX quality brief]"));
        criteriaBeforeWork = brief?.text.match(/\bC\d+\./g)?.length ?? 0;
      }
      const base = { model: req.model.id, tokens: simulatedTokens };
      if (c.id === "recovery" && calls <= 2) {
        const expression = calls === 1 ? "15/0" : "15/3";
        return { ...base, text: "", native: [], stopReason: "tool_use",
          toolCalls: [{ id: "t" + calls, name: "calculate", input: { expression } }] };
      }
      let text: string;
      if (!req.tools && req.system.includes("criterion")) {
        reviews++;
        // The fixture critic examines the draft. Only these authored strings may execute.
        const draft = JSON.parse(req.messages[0]!.text).answer;
        text = (draft === c.first || draft === c.revised) && c.check(draft) ? "PASS" : "C1";
      } else {
        const refining = req.messages.some(m => m.internal && m.text.startsWith("[IMPEX quality review]"));
        text = refining ? c.revised : c.first;
      }
      return { ...base, text, native: [{ type: "text", text }], stopReason: "end" };
    },
  };
  const router = createRouter({
    candidates: [findModel("groq", "openai/gpt-oss-120b")!],
    registry: createRegistry([adapter]), usage: createUsageTracker({ file: path.join(dir, "usage"), logger }),
    logger, dailyBudgetUsd: 0, timeoutMs: 1000,
  });
  const r = await runTask({
    router, tools: createToolRegistry([calculate]), logger, system: "Offline assessment",
    maxTokens: 1500, sessionId: "fixture", tasksFile: path.join(dir, "tasks"),
    limits: { maxSteps: 12, maxTimeMs: 10000, maxCostUsd: 1 },
  }, [], c.objective);
  let product = false;
  try { product = c.check(r.text); } catch { /* malformed product fails its independent check */ }
  const recovery = c.id !== "recovery" || (r.record.steps.some(s => !s.ok) && r.record.steps.some(s => s.ok));
  const ok = product && recovery && r.record.status === "done" && (c.id !== "simple" || calls === 1);
  if (ok) passed++;
  console.log(JSON.stringify({
    id: c.id, product, status: r.record.status, falseDone: !product && r.record.status === "done",
    criteriaBeforeWork, calls, reviews, inputChars, fixtureTokens: r.record.tokens, toolCalls: r.record.steps.length,
    clarifyingQuestions: r.text.split(/\n/).filter(line => questionLine.test(line.trim())).length, ok,
  }));
}
console.log(`${passed}/${cases.length} offline scenarios`);
if (process.argv.includes("--assert") && passed !== cases.length) process.exitCode=1;
