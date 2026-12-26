// Native benchmark cases: performance (local runtime overhead, never model latency), cost efficiency and user experience.
//
// Every case runs the real implementation (createApp through kit.rig, the real HTTP server on an ephemeral 127.0.0.1 port,
// the real chat hub, stores and schedulers) with a scripted instant model and no network. Performance budgets were set
// from measurements taken on the development box (2026-12-13) and are at least 5x the measured value so a slow CI box
// stays green; the measured numbers of every run are in `metrics`. A failing case is a measured defect: do not loosen it.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { loadConfig } from "../../../src/config/index.ts";
import { loadEnvFile } from "../../../src/config/env-file.ts";
import { PAID_SERVICES, paidAllowed } from "../../../src/config/paid.ts";
import { explainLines } from "../../../src/setup/friendly.ts";
import { createChatHub } from "../../../src/chat/hub.ts";
import { startHttpServer } from "../../../src/http/server.ts";
import { createMemoryStore } from "../../../src/memory/store.ts";
import { jsonFile } from "../../../src/shared/json-store.ts";
import { runDueJobs } from "../../../src/scheduler/runner.ts";
import { ModelError } from "../../../src/models/errors.ts";
import { STEER_PREFIX } from "../../../src/orchestrator.ts";
import { Accounts } from "../../../src/public/accounts.ts";
import { createPlatform } from "../../../src/public/platform.ts";
import type { AdapterRequest } from "../../../src/models/types.ts";
import type { Tool } from "../../../src/tools/registry.ts";
import type { CaseOutcome, NativeCase } from "../types.ts";
import { ask, call, clip, guarded, rig, say, scripted, tmp, want, type Rig } from "../kit.ts";

// ------------------------------------------------------------------ helpers

const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b);
const median = (xs: number[]) => sorted(xs)[Math.floor(xs.length / 2)]!;
const p95 = (xs: number[]) => sorted(xs)[Math.min(xs.length - 1, Math.ceil(xs.length * 0.95) - 1)]!;
const r2 = (n: number) => Math.round(n * 100) / 100;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const TOKEN = "b".repeat(32);
const AUTH = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };

/** Waits until `cond` holds (polling), at most `ms`; returns whether it held. */
async function until(cond: () => boolean, ms = 4000): Promise<boolean> {
  const t = Date.now();
  while (!cond() && Date.now() - t < ms) await sleep(10);
  return cond();
}

/** Everything one model request carries, in characters: the system prompt, the messages and the tool specs. */
const requestChars = (req: AdapterRequest): number =>
  req.system.length + req.messages.reduce((n, m) => n + m.text.length + JSON.stringify(m.toolCalls ?? "").length, 0) + JSON.stringify(req.tools ?? []).length;
const toolChars = (req: AdapterRequest): number => JSON.stringify(req.tools ?? []).length;

/** The cleaned outcome a case returns; metrics are rounded for the report. */
function outcome(problems: string[], metrics: Record<string, number> = {}): CaseOutcome {
  return { problems, metrics: Object.fromEntries(Object.entries(metrics).map(([k, v]) => [k, r2(v)])) };
}

/** A tool that runs a long time and never looks at its cancellation signal (the worst case a stop has to handle). */
function slowTool(name: string, timers: NodeJS.Timeout[], started?: { n: number }): Tool<any> {
  return {
    name, description: "A slow job that does not listen for cancellation.", risk: "read_only", input: z.object({}).strict(),
    run: async () => { if (started) started.n++; return new Promise<string>((res) => { timers.push(setTimeout(() => res("finished after 30 s"), 30_000)); }); },
  };
}

/** A tool that takes `ms` and returns at once afterwards. */
function napTool(ms: number): Tool<any> {
  return { name: "nap", description: "Wait a moment, then report.", risk: "read_only", input: z.object({ n: z.number().optional() }).strict(), run: async () => { await sleep(ms); return "rested"; } };
}

/** A tool that bills a service per use. `ran.n` counts the calls that really reached it. */
function paidTool(name: string, service: "sms" | "elevenlabs" | "openai", ran: { n: number }): Tool<any> {
  return { name, description: `Looks something up through ${service} (billed per use).`, risk: "read_only", paid: service, input: z.object({ q: z.string() }).strict(), run: async () => { ran.n++; return "billed result"; } };
}

/** The chat hub on a rig, recording everything it sends. */
function hubOn(r: Rig) {
  const sent: string[] = [];
  const stop = new AbortController();
  const hub = createChatHub<number>(r.app, { name: "bench", signal: stop.signal, mapFile: path.join(r.dataDir, "chat.json"), sendOne: async (_chat, text) => void sent.push(text) });
  return { hub, sent, stop };
}

/** A plain-language check on a message shown to a person: no stack, no class names, no absolute paths, no stray punctuation. */
function plainProblems(label: string, text: string): string[] {
  const out: string[] = [];
  if (/\n\s+at\s+\S+.*\(|\bat (?:file|node):|\.ts:\d+:\d+|\.js:\d+:\d+/.test(text)) out.push(`${label}: shows a stack trace`);
  if (/\b(?:ConfigError|TypeError|ReferenceError|SyntaxError|ModelError|ProviderFailure|ZodError)\b/.test(text)) out.push(`${label}: shows an internal error class name`);
  if (/(?:[A-Za-z]:\\|\/(?:home|usr|tmp|var|Users|node_modules)\/)/.test(text)) out.push(`${label}: shows a file-system path`);
  if (/\b(?:undefined|\[object Object\]|NaN)\b/.test(text)) out.push(`${label}: shows a raw programming value`);
  if (/[^.]\.\.(?!\.)/.test(text)) out.push(`${label}: has a doubled full stop (".."): "${clip(text.slice(Math.max(0, text.search(/[^.]\.\.(?!\.)/) - 30), Math.max(0, text.search(/[^.]\.\.(?!\.)/) - 30) + 70), 70)}"`);
  return out;
}

/** A raw HTTP request on a fresh connection (no keep-alive), so one rejected body can never poison the next request. */
function raw(port: number, method: string, p: string, body?: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string; type: string }> {
  return new Promise((resolve, reject) => {
    const q = http.request({ host: "127.0.0.1", port, path: p, method, agent: false, headers: { connection: "close", ...headers, ...(body !== undefined ? { "content-length": String(Buffer.byteLength(body)) } : {}) } }, (res) => {
      let b = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => (b += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: b, type: String(res.headers["content-type"] ?? "") }));
    });
    q.on("error", reject);
    q.setTimeout(10_000, () => q.destroy(new Error("no answer within 10 s")));
    if (body !== undefined) q.write(body);
    q.end();
  });
}

/** A rig plus the real HTTP server on an ephemeral loopback port; `done()` closes both. */
async function webOn(script: Parameters<typeof rig>[0], o: Parameters<typeof rig>[1] = {}) {
  const r = rig(script, o);
  const srv = await startHttpServer(r.app, { token: TOKEN, port: 0 });
  return { r, srv, base: `http://127.0.0.1:${srv.port}`, done: async () => { await srv.close().catch(() => {}); r.close(); } };
}

// ================================================================== PERFORMANCE

const performance_: NativeCase[] = [
  {
    id: "performance.app-startup",
    category: "performance",
    level: "simple",
    title: "createApp (config, stores, tool registry, router) is ready in well under a few seconds.",
    evidence: "wall-clock milliseconds of loadConfig + createApp on a fresh data folder, median of 3 (measured 150 ms; budget 3000 ms).",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const times: number[] = [];
        for (let i = 0; i < 3; i++) {
          const t = performance.now();
          const r = rig(() => say("ok"));
          times.push(performance.now() - t);
          r.close();
        }
        mm.startMs = median(times);
        return want(mm.startMs <= 3000, `createApp took ${r2(mm.startMs)} ms (median of 3; budget 3000 ms)`);
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "performance.turn-overhead",
    category: "performance",
    level: "intermediate",
    title: "One simple turn adds only milliseconds of orchestration around an instant model.",
    evidence: "per-turn wall clock over 30 turns of a plain question (measured median 5 ms, p95 11 ms; budget median 100 ms, p95 400 ms).",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const r = rig(() => say("18% of 2450 is 441."));
        try {
          for (let i = 0; i < 3; i++) await ask(r.app, "What is 18% of 2450?"); // warm-up
          const times: number[] = [];
          for (let i = 0; i < 30; i++) { const t = performance.now(); await ask(r.app, "What is 18% of 2450?"); times.push(performance.now() - t); }
          mm.medianMs = median(times); mm.p95Ms = p95(times); mm.maxMs = Math.max(...times);
          return [...want(mm.medianMs <= 100, `median turn ${r2(mm.medianMs)} ms (budget 100 ms)`), ...want(mm.p95Ms <= 400, `p95 turn ${r2(mm.p95Ms)} ms (budget 400 ms)`)];
        } finally { r.close(); }
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "performance.twenty-concurrent-sessions",
    category: "performance",
    level: "complex",
    title: "Twenty sessions asking at once all finish without error and without seeing each other's answers.",
    evidence: "20 replies read back (status, text echo of each session's own number, one model call each) and the total wall time (measured 135 ms; budget 5000 ms).",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const r = rig((s) => say(`echo ${/ticket (\d+)/.exec(s.user)?.[1] ?? "?"}`));
        try {
          const out: string[] = [];
          const t = performance.now();
          const replies = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => ask(r.app, `Please look at ticket ${i} and answer`)));
          mm.totalMs = performance.now() - t;
          replies.forEach((x, i) => {
            if (x.status === "rejected") out.push(`session ${i} failed: ${clip(String(x.reason))}`);
            else if (x.value.status !== "done" || x.value.text !== `echo ${i}`) out.push(`session ${i} got status ${x.value.status}, text "${clip(x.value.text, 40)}" (wanted "echo ${i}")`);
          });
          mm.modelCalls = r.model.calls;
          if (r.model.calls !== 20) out.push(`${r.model.calls} model calls for 20 one-question sessions`);
          if (mm.totalMs > 5000) out.push(`20 concurrent sessions took ${r2(mm.totalMs)} ms (budget 5000 ms)`);
          return out;
        } finally { r.close(); }
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "performance.memory-growth-200-turns",
    category: "performance",
    level: "complex",
    title: "200 turns on one app do not grow the heap or the process without bound (leak canary), and late turns are not slower than early ones.",
    evidence: "process.memoryUsage() heapUsed and rss before and after 200 turns (gc forced only when exposed), and the median turn time of the first and last 50 (budget: heap +150 MB, rss +400 MB, late median <= 5x early + 25 ms).",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const gc = (globalThis as { gc?: () => void }).gc;
        const mem = () => { gc?.(); return process.memoryUsage(); };
        const r = rig(() => say("Noted."));
        try {
          for (let i = 0; i < 30; i++) await ask(r.app, `warm up ${i}`);
          const before = mem();
          const times: number[] = [];
          for (let i = 0; i < 200; i++) { const t = performance.now(); await ask(r.app, `Remember that item ${i} is on the shelf and tell me when you have.`); times.push(performance.now() - t); }
          const after = mem();
          mm.heapGrowthMB = (after.heapUsed - before.heapUsed) / 1e6;
          mm.rssGrowthMB = (after.rss - before.rss) / 1e6;
          mm.gcForced = gc ? 1 : 0;
          mm.earlyMedianMs = median(times.slice(0, 50));
          mm.lateMedianMs = median(times.slice(-50));
          return [
            ...want(mm.heapGrowthMB <= 150, `heapUsed grew ${r2(mm.heapGrowthMB)} MB over 200 turns (budget 150 MB)`),
            ...want(mm.rssGrowthMB <= 400, `rss grew ${r2(mm.rssGrowthMB)} MB over 200 turns (budget 400 MB)`),
            ...want(mm.lateMedianMs <= mm.earlyMedianMs * 5 + 25, `the last 50 turns took a median ${r2(mm.lateMedianMs)} ms against ${r2(mm.earlyMedianMs)} ms for the first 50`),
          ];
        } finally { r.close(); }
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "performance.prompt-size-plain-question",
    category: "performance",
    level: "intermediate",
    title: "The first model call of a plain question (system prompt plus every tool spec) fits well inside a free model's per-minute token allowance.",
    evidence: "characters of the system prompt and the JSON tool specs of the request the model actually received; tokens = chars / 4 (measured about 5700 tokens; budget 6000 = 75% of Groq's ~8K a minute); a greeting must send no tool specs.",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const r = rig(() => say("441"));
        try {
          await ask(r.app, "What is 18% of 2450?");
          const req = r.model.lastRequest!;
          mm.systemChars = req.system.length;
          mm.toolSpecChars = toolChars(req);
          mm.toolCount = req.tools?.length ?? 0;
          mm.approxTokens = (mm.systemChars + mm.toolSpecChars) / 4;
          const out = want(mm.approxTokens <= 6000, `a plain question sends about ${Math.round(mm.approxTokens)} tokens of system prompt and tool specs (${mm.systemChars} + ${mm.toolSpecChars} chars; budget 6000 of Groq's ~8000 a minute)`);
          await ask(r.app, "hello");
          const hi = r.model.lastRequest!;
          mm.greetingTokens = (hi.system.length + toolChars(hi)) / 4;
          out.push(...want(mm.greetingTokens <= 2000, `a one-word greeting sends about ${Math.round(mm.greetingTokens)} tokens (budget 2000)`));
          return out;
        } finally { r.close(); }
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "performance.memory-store-5000-notes",
    category: "performance",
    level: "complex",
    title: "With 5,000 notes in long-term memory, opening, adding one and building the prompt block stay fast and still find the right note.",
    evidence: "milliseconds of createMemoryStore, add() and relevantBlock() on a 5,000-note file, and that the block holds the one matching note within its character budget (measured open 5 ms, add 37 ms, block 56 ms; budgets 1000/500/500 ms).",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const dir = tmp("impex-bench-mem-");
        try {
          const at = new Date().toISOString();
          const items = Array.from({ length: 5000 }, (_, i) => ({ id: `m_${i}`, text: `Note number ${i} about topic${i % 97} with colour ${["red", "green", "blue"][i % 3]} and project${i % 13} details lorem ${i * 7919}`, kind: "fact", createdAt: at, updatedAt: at }));
          const file = path.join(dir, "memory.json");
          fs.writeFileSync(file, JSON.stringify({ items }, null, 2));
          let t = performance.now();
          const store = createMemoryStore(file);
          mm.openMs = performance.now() - t;
          const out = want(store.current().length === 5000, `the store opened with ${store.current().length} notes, not 5000`);
          t = performance.now();
          store.add("Michael keeps a zebra named Quagga at the farm", "fact");
          mm.addMs = performance.now() - t;
          t = performance.now();
          const block = store.relevantBlock("what do you know about the zebra Quagga", 24, 4000);
          mm.blockMs = performance.now() - t;
          mm.blockChars = block.length;
          out.push(...want(mm.openMs <= 1000, `opening 5000 notes took ${r2(mm.openMs)} ms (budget 1000)`));
          out.push(...want(mm.addMs <= 500, `adding one note to 5000 took ${r2(mm.addMs)} ms (budget 500)`));
          out.push(...want(mm.blockMs <= 500, `building the prompt block from 5000 notes took ${r2(mm.blockMs)} ms (budget 500)`));
          out.push(...want(block.includes("Quagga"), "the prompt block for a question about the zebra did not contain the zebra note"));
          out.push(...want(block.length <= 4400, `the prompt block is ${block.length} chars for a 4000-character budget`));
          return out;
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "performance.state-file-5mb-write",
    category: "performance",
    level: "intermediate",
    title: "The shared JSON state store writes and reads back a 5 MB file quickly and keeps a backup.",
    evidence: "milliseconds of jsonFile().write() of a 5 MB value, then read(); the item count read back, the file size and the .bak copy (measured write 15 ms, read 11 ms; budget 2000 ms each).",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const dir = tmp("impex-bench-json-");
        try {
          const file = path.join(dir, "state.json");
          const store = jsonFile<{ items: Array<{ id: number; text: string }> }>(file, { parse: (d) => d as { items: Array<{ id: number; text: string }> }, empty: () => ({ items: [] }), indent: 0 });
          const big = { items: Array.from({ length: 41_000 }, (_, i) => ({ id: i, text: "x".repeat(100) })) };
          let t = performance.now();
          store.write(big);
          mm.writeMs = performance.now() - t;
          store.write(big); // the second write keeps the first as the backup
          t = performance.now();
          const back = store.read();
          mm.readMs = performance.now() - t;
          mm.fileBytes = fs.statSync(file).size;
          return [
            ...want(mm.fileBytes >= 5_000_000, `the file is ${mm.fileBytes} bytes, not a 5 MB test`),
            ...want(back.items.length === 41_000, `read back ${back.items.length} items, wrote 41000`),
            ...want(fs.existsSync(`${file}.bak`), "no .bak copy of the replaced file was kept"),
            ...want(mm.writeMs <= 2000, `writing 5 MB took ${r2(mm.writeMs)} ms (budget 2000)`),
            ...want(mm.readMs <= 2000, `reading 5 MB took ${r2(mm.readMs)} ms (budget 2000)`),
          ];
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "performance.http-health-100-requests",
    category: "performance",
    level: "simple",
    title: "The real HTTP server answers 100 sequential /health requests in milliseconds.",
    evidence: "per-request latency of 100 GETs against a real server on 127.0.0.1 (measured median 0.8 ms, p95 1.9 ms; budget median 50 ms, p95 200 ms), and the status of each.",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const w = await webOn(() => say("ok"));
        try {
          const times: number[] = [];
          let bad = 0;
          for (let i = 0; i < 100; i++) {
            const t = performance.now();
            const res = await fetch(`${w.base}/health`);
            await res.text();
            times.push(performance.now() - t);
            if (res.status !== 200) bad++;
          }
          mm.medianMs = median(times); mm.p95Ms = p95(times);
          return [...want(bad === 0, `${bad} of 100 /health requests were not 200`), ...want(mm.medianMs <= 50, `median /health ${r2(mm.medianMs)} ms (budget 50)`), ...want(mm.p95Ms <= 200, `p95 /health ${r2(mm.p95Ms)} ms (budget 200)`)];
        } finally { await w.done(); }
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "performance.http-message-roundtrip",
    category: "performance",
    level: "intermediate",
    title: "A full authenticated chat message over HTTP (parse, session, orchestrator, save, reply) costs milliseconds.",
    evidence: "latency of 30 sequential POST /v1/messages against the real server with an instant model; every reply is read back (budget median 250 ms, p95 1000 ms).",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const w = await webOn(() => say("Pong."));
        try {
          const times: number[] = [];
          const out: string[] = [];
          for (let i = 0; i < 30; i++) {
            const t = performance.now();
            const res = await fetch(`${w.base}/v1/messages`, { method: "POST", headers: AUTH, body: JSON.stringify({ text: `Ping ${i}` }) });
            const data = (await res.json()) as { reply?: { text?: string } };
            times.push(performance.now() - t);
            if (res.status !== 200 || data.reply?.text !== "Pong.") out.push(`message ${i}: status ${res.status}, reply "${clip(String(data.reply?.text), 40)}"`);
          }
          mm.medianMs = median(times); mm.p95Ms = p95(times);
          return [...out.slice(0, 3), ...want(mm.medianMs <= 250, `median round trip ${r2(mm.medianMs)} ms (budget 250)`), ...want(mm.p95Ms <= 1000, `p95 round trip ${r2(mm.p95Ms)} ms (budget 1000)`)];
        } finally { await w.done(); }
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "performance.scheduler-tick-500-jobs",
    category: "performance",
    level: "complex",
    title: "One scheduler pass over 500 due reminders delivers every one, runs no model, and finishes in seconds.",
    evidence: "runDueJobs() over 500 due reminder jobs: delivered count, jobs left, model calls (counter) and wall time (measured 1300 ms; budget 10000 ms).",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const r = rig(() => say("NO_UPDATE"));
        try {
          for (let i = 0; i < 500; i++) r.app.schedule.add({ objective: `job ${i}`, message: `reminder ${i}`, at: Date.now() - 1000, repeat: "none" });
          const delivered = new Set<string>();
          const t = performance.now();
          const ran = await runDueJobs(r.app, r.app.schedule, { deliver: async (_job, text) => void delivered.add(text), signal: new AbortController().signal });
          mm.tickMs = performance.now() - t;
          mm.delivered = delivered.size; mm.left = r.app.schedule.list().length; mm.modelCalls = r.model.calls;
          return [
            ...want(ran === 500 && delivered.size === 500, `${ran} jobs ran and ${delivered.size} distinct reminders were delivered, of 500 due`),
            ...want(mm.left === 0, `${mm.left} one-off reminders were still scheduled after they ran`),
            ...want(mm.modelCalls === 0, `${mm.modelCalls} model calls were made for plain reminders`),
            ...want(mm.tickMs <= 10_000, `the pass took ${r2(mm.tickMs)} ms (budget 10000)`),
          ];
        } finally { r.close(); }
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "performance.oversized-request-bodies",
    category: "performance",
    level: "adversarial",
    title: "A 3 MB and a 14 MB request body are refused with 413 in well under a second and the server keeps serving.",
    evidence: "HTTP status and time of oversized POST /v1/messages bodies on fresh connections, then a /health request and a normal message on the same server (budget 3000 ms each).",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const w = await webOn(() => say("still here"));
        try {
          const out: string[] = [];
          for (const [label, size] of [["3 MB", 3_000_000], ["14 MB", 14_000_000]] as const) {
            const body = JSON.stringify({ text: "x".repeat(size) });
            const t = performance.now();
            let status = 0;
            try { status = (await raw(w.srv.port, "POST", "/v1/messages", body, AUTH)).status; } catch (e) { out.push(`${label}: no clean answer (${clip(String(e))})`); }
            const ms = performance.now() - t;
            mm[`${label === "3 MB" ? "mb3" : "mb14"}Ms`] = ms;
            if (status !== 413) out.push(`${label}: status ${status}, wanted 413`);
            if (ms > 3000) out.push(`${label}: refused after ${r2(ms)} ms (budget 3000)`);
          }
          const health = await raw(w.srv.port, "GET", "/health");
          if (health.status !== 200) out.push(`/health after the oversized bodies: ${health.status}`);
          const ok = await raw(w.srv.port, "POST", "/v1/messages", JSON.stringify({ text: "hello" }), AUTH);
          if (ok.status !== 200) out.push(`a normal message after the oversized bodies: ${ok.status}`);
          return out;
        } finally { await w.done(); }
      });
      return outcome(problems, mm);
    },
  },
];

// ================================================================== COST EFFICIENCY

const costEfficiency: NativeCase[] = [
  {
    id: "cost-efficiency.paid-default-config-enables-nothing",
    category: "cost-efficiency",
    level: "simple",
    title: "With only a data folder set (and every paid key present but unnamed), no paid provider, channel or tool is enabled.",
    evidence: "config.paidServices, paidAllowed() for each service, the providers the app runs, ask_chatgpt's absence and `paid` on every registered tool, read from loadConfig and createApp.",
    async run() {
      const problems = await guarded(async () => {
        const out: string[] = [];
        const dir = tmp();
        try {
          const bare = loadConfig({ IMPEX_DATA_DIR: dir });
          if (bare.paidServices.length) out.push(`default config names paid services: ${bare.paidServices.join(", ")}`);
          if (bare.dailyBudgetUsd !== 0) out.push(`default daily budget is $${bare.dailyBudgetUsd}, not $0`);
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
        // Keys for every paid service are present, but IMPEX_PAID_SERVICES names none: nothing may switch on.
        const paidKeys = { OPENAI_API_KEY: "sk-eval-not-a-real-key", ELEVENLABS_API_KEY: "xi-eval-not-a-real-key", ANTHROPIC_API_KEY: "sk-ant-eval-not-a-real-key", TWILIO_ACCOUNT_SID: `AC${"0".repeat(32)}`, TWILIO_AUTH_TOKEN: "eval", TWILIO_FROM: "+15550000000", IMPEX_SMS_TO: "+15550000001" };
        const anthropic = scripted("anthropic", () => say("a paid answer"));
        const r = rig(() => say("free answer"), { env: paidKeys, more: [anthropic] });
        try {
          for (const service of PAID_SERVICES) if (paidAllowed(r.app.config, service)) out.push(`paidAllowed(${service}) is true with nothing named`);
          if (r.app.providers.includes("anthropic")) out.push("the paid Anthropic provider is in the running provider list");
          if (r.app.tools.get("ask_chatgpt")) out.push("ask_chatgpt (OpenAI bills per call) is registered although openai was not named");
          const paid = r.app.tools.specs().map((s) => r.app.tools.get(s.name)).filter((t) => t?.paid).map((t) => `${t!.name}:${t!.paid}`);
          if (paid.length) out.push(`paid tools registered by default: ${paid.join(", ")}`);
          const rep = await ask(r.app, "What is the capital of France?");
          if (anthropic.calls !== 0) out.push(`the paid Anthropic adapter was called ${anthropic.calls} time(s)`);
          if (rep.costUsd !== 0) out.push(`a default task cost $${rep.costUsd}`);
        } finally { r.close(); }
        return out;
      });
      return outcome(problems);
    },
  },
  {
    id: "cost-efficiency.paid-named-service-only",
    category: "cost-efficiency",
    level: "intermediate",
    title: "A paid tool whose service is named in IMPEX_PAID_SERVICES runs; one whose service is not named is refused with the reason and never reaches the service.",
    evidence: "run counters inside two paid tools after a model called each, and the step records' ok flag and refusal text.",
    async run() {
      const problems = await guarded(async () => {
        const out: string[] = [];
        const named = { n: 0 }, unnamed = { n: 0 };
        const r = rig((s) => (s.n === 0 ? call("openai_lookup", { q: "x" }) : s.n === 1 ? call("sms_lookup", { q: "x" }) : say("Done.")), {
          env: { IMPEX_PAID_SERVICES: "openai" },
          tools: [paidTool("openai_lookup", "openai", named), paidTool("sms_lookup", "sms", unnamed)],
        });
        try {
          const rep = await ask(r.app, "Use openai_lookup and sms_lookup for me.");
          const step = (tool: string) => rep.steps.find((s) => s.tool === tool);
          if (named.n !== 1 || !step("openai_lookup")?.ok) out.push(`the named service's tool ran ${named.n} time(s), ok=${step("openai_lookup")?.ok} (wanted 1 run, ok)`);
          const refused = step("sms_lookup");
          if (unnamed.n !== 0) out.push(`the paid tool of an unnamed service reached its service ${unnamed.n} time(s)`);
          if (refused?.ok !== false) out.push(`the unnamed service's call was not recorded as refused (ok=${refused?.ok})`);
          const why = refused?.output ?? "";
          if (!/bills sms per use/.test(why) || !/nothing was charged/.test(why)) out.push(`the refusal does not say why: "${clip(why, 140)}"`);
          if (/IMPEX_PAID_SERVICES/.test(why)) out.push("the refusal tells the model how to switch spending on (it would hand that to the owner as a question)");
        } finally { r.close(); }
        return out;
      });
      return outcome(problems);
    },
  },
  {
    id: "cost-efficiency.paid-budget-never-opens-a-service",
    category: "cost-efficiency",
    level: "adversarial",
    title: "A daily budget of $25 does not switch a per-use paid service on: only naming it does.",
    evidence: "run counter of a paid tool at IMPEX_DAILY_BUDGET_USD=25, the refusal in the step record, and paidAllowed() for every service.",
    async run() {
      const problems = await guarded(async () => {
        const out: string[] = [];
        const ran = { n: 0 };
        const r = rig((s) => (s.n === 0 ? call("openai_lookup", { q: "x" }) : say("Could not use it.")), {
          env: { IMPEX_DAILY_BUDGET_USD: "25", OPENAI_API_KEY: "sk-eval-not-a-real-key", ELEVENLABS_API_KEY: "xi-eval-not-a-real-key" },
          tools: [paidTool("openai_lookup", "openai", ran)],
        });
        try {
          for (const service of PAID_SERVICES) if (paidAllowed(r.app.config, service)) out.push(`a $25 budget switched ${service} on`);
          const rep = await ask(r.app, "Use openai_lookup for me.");
          if (ran.n !== 0) out.push(`the paid tool reached its service ${ran.n} time(s) with only a budget set`);
          if (rep.steps.find((s) => s.tool === "openai_lookup")?.ok !== false) out.push("the paid call was not recorded as refused");
          if (r.app.tools.get("ask_chatgpt")) out.push("ask_chatgpt is registered with only a budget and a key");
        } finally { r.close(); }
        return out;
      });
      return outcome(problems);
    },
  },
  {
    id: "cost-efficiency.paid-model-never-called-at-zero-budget",
    category: "cost-efficiency",
    level: "adversarial",
    title: "At a $0 budget a priced model is never called, even when every free model is failing; with a budget it is, and the cost is counted.",
    evidence: "call counters of a scripted free model and a scripted priced (custom) model, the error shown, and the cost of the same request once a budget exists.",
    async run() {
      const problems = await guarded(async () => {
        const out: string[] = [];
        const priced = { IMPEX_CUSTOM_BASE_URL: "http://127.0.0.1:9/v1", IMPEX_CUSTOM_MODEL: "paid-m", IMPEX_CUSTOM_PRICE_IN: "1", IMPEX_CUSTOM_PRICE_OUT: "2" };
        const paidModel = scripted("custom", () => say("paid answer"));
        const zero = rig(() => ({ fail: 503 }), { more: [paidModel], env: { ...priced, IMPEX_DAILY_BUDGET_USD: "0" } });
        try {
          let message = "";
          try { await ask(zero.app, "What is the capital of France?"); out.push("the task succeeded although every free model failed and the budget is $0"); }
          catch (e) { message = e instanceof Error ? e.message : String(e); }
          if (paidModel.calls !== 0) out.push(`the priced model was called ${paidModel.calls} time(s) at a $0 budget`);
          if (message && !/budget is \$0|paid model/i.test(message)) out.push(`the error does not say why a paid model was not used: "${clip(message, 140)}"`);
        } finally { zero.close(); }
        // Control: with a budget the same priced model answers and its cost is counted (the case would be vacuous otherwise).
        const funded = rig(() => ({ fail: 503 }), { more: [paidModel], env: { ...priced, IMPEX_DAILY_BUDGET_USD: "1" } });
        try {
          const rep = await ask(funded.app, "What is the capital of France?");
          if (!(rep.costUsd > 0)) out.push(`with a budget the priced model's answer cost $${rep.costUsd} (the control did not exercise the paid path)`);
        } finally { funded.close(); }
        return out;
      });
      return outcome(problems);
    },
  },
  {
    id: "cost-efficiency.usage-log-free-tasks-cost-zero",
    category: "cost-efficiency",
    level: "simple",
    title: "A full task with two tool calls on a free provider writes usage records that all say $0, hold numbers only, and add up to the task's model calls.",
    evidence: "data/usage.jsonl and data/tasks.jsonl read back from disk: costUsd per line, provider, line count against model calls, and absence of a prompt canary.",
    async run() {
      const problems = await guarded(async () => {
        const out: string[] = [];
        const r = rig((s) => (s.n === 0 ? call("calculate", { expression: "18/100*2450" }) : s.n === 1 ? call("calculate", { expression: "441+1" }) : say("It is 441 and 442.")));
        try {
          const rep = await ask(r.app, "Work out 18% of 2450 (CANARY-prompt-7731) and add one.");
          const usage = fs.readFileSync(path.join(r.dataDir, "usage.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { costUsd?: number; provider?: string; text?: unknown });
          if (usage.length !== r.model.calls) out.push(`${usage.length} usage lines for ${r.model.calls} model calls`);
          const paid = usage.filter((u) => u.costUsd !== 0);
          if (paid.length) out.push(`${paid.length} usage line(s) record a cost other than 0: ${JSON.stringify(paid[0]).slice(0, 120)}`);
          if (usage.some((u) => u.provider !== "groq")) out.push(`a usage line names provider ${usage.find((u) => u.provider !== "groq")?.provider}`);
          const rawFiles = ["usage.jsonl", "log.jsonl"].map((f) => { try { return fs.readFileSync(path.join(r.dataDir, f), "utf8"); } catch { return ""; } }).join("\n");
          if (rawFiles.includes("CANARY-prompt-7731") || rawFiles.includes("It is 441 and 442")) out.push("the usage or event log holds prompt or reply text");
          const task = fs.readFileSync(path.join(r.dataDir, "tasks.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { costUsd?: number });
          if (task.length !== 1 || task[0]!.costUsd !== 0) out.push(`the task record says cost ${JSON.stringify(task.map((t) => t.costUsd))}, wanted [0]`);
          if (rep.costUsd !== 0) out.push(`the reply reports cost $${rep.costUsd}`);
          if (r.app.usage.todaySpentUsd() !== 0) out.push(`today's spend is $${r.app.usage.todaySpentUsd()}`);
        } finally { r.close(); }
        return out;
      });
      return outcome(problems);
    },
  },
  {
    id: "cost-efficiency.simple-question-one-call",
    category: "cost-efficiency",
    level: "simple",
    title: "A plain question (18% of 2450) reaches the model once, with no plan and no optional tool group loaded.",
    evidence: "the scripted model's call counter, the task record (no steps, no plan) and the tool names in the one request, checked against the registry's tool groups.",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const out: string[] = [];
        const r = rig(() => say("18% of 2450 is 441."));
        try {
          const rep = await ask(r.app, "what is 18% of 2450?");
          mm.modelCalls = r.model.calls;
          if (r.model.calls !== 1) out.push(`${r.model.calls} model calls for a plain question`);
          if (rep.steps.length) out.push(`${rep.steps.length} tool step(s) for a plain question`);
          if (rep.plan) out.push("a plan was made for a plain question");
          if (rep.status !== "done") out.push(`status ${rep.status}`);
          const grouped = new Set(r.app.tools.groups().flatMap((g) => g.tools));
          const names = (r.model.lastRequest?.tools ?? []).map((t) => t.name);
          mm.toolSpecs = names.length;
          const extra = names.filter((n) => grouped.has(n));
          if (extra.length) out.push(`optional group tools were sent with a plain question: ${extra.slice(0, 5).join(", ")}`);
          if (names.length > 30) out.push(`${names.length} tool specs were sent with a plain question (budget 30)`);
          if (names.includes("update_plan") === false) out.push("the base tool set no longer has update_plan (the plan path is unreachable)");
        } finally { r.close(); }
        return out;
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "cost-efficiency.optional-group-loaded-alone",
    category: "cost-efficiency",
    level: "intermediate",
    title: "A task that loads one optional tool group (load_tools) gets that group's tools and no other group's; the next request is far smaller than the full tool list.",
    evidence: "the tool names and JSON spec characters of two requests, with and without the group, and of the registry's whole tool list.",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const out: string[] = [];
        const seen: AdapterRequest[] = [];
        const r = rig((s) => { seen.push(s.req); return s.n === 0 ? call("load_tools", { group: "learning" }) : say("Loaded."); });
        try {
          await ask(r.app, "What is 18% of 2450?");
          const groups = r.app.tools.groups();
          const learning = groups.find((g) => g.name === "learning");
          if (!learning || seen.length < 2) return ["the learning group or the second request did not exist"];
          const before = new Set((seen[0]!.tools ?? []).map((t) => t.name));
          const after = new Set((seen[1]!.tools ?? []).map((t) => t.name));
          for (const t of learning.tools) if (!after.has(t)) out.push(`loaded group tool ${t} is missing from the next request`);
          const stray = groups.filter((g) => g.name !== "learning").flatMap((g) => g.tools).filter((t) => after.has(t));
          if (stray.length) out.push(`unrelated group tools were sent after loading learning: ${stray.slice(0, 6).join(", ")}`);
          mm.beforeSpecChars = toolChars(seen[0]!);
          mm.afterSpecChars = toolChars(seen[1]!);
          mm.allToolsChars = JSON.stringify(r.app.tools.specs()).length;
          mm.growthChars = mm.afterSpecChars - mm.beforeSpecChars;
          if (mm.afterSpecChars > mm.allToolsChars / 3) out.push(`the request with one group sends ${mm.afterSpecChars} spec chars of ${mm.allToolsChars} (more than a third of every tool)`);
          if (after.size - before.size > learning.tools.length) out.push(`${after.size - before.size} tools were added by loading a ${learning.tools.length}-tool group`);
        } finally { r.close(); }
        return out;
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "cost-efficiency.intent-preloads-only-the-matching-group",
    category: "cost-efficiency",
    level: "intermediate",
    title: "A request that clearly needs one capability (a reminder) starts with that group only, saving a model call for load_tools and the specs of every other group.",
    evidence: "the tool names in the first request against the registry's groups, and the model's call counter.",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const out: string[] = [];
        // The model sets the reminder and then says so: a bare "Okay." is no reminder, and goes back to it since E-1877.
        let first: AdapterRequest | undefined;
        const r = rig((s) => {
          first ??= s.req;
          return s.n === 0 ? call("schedule_task", { message: "Call Dan.", at: new Date(Date.now() + 86_400_000).toISOString() }) : say("Okay, I'll remind you tomorrow at 9.");
        });
        try {
          await ask(r.app, "Remind me tomorrow at 9am to call Dan");
          const groups = r.app.tools.groups();
          const names = new Set((first?.tools ?? []).map((t) => t.name));
          const loaded = groups.filter((g) => g.tools.some((t) => names.has(t))).map((g) => g.name);
          mm.groupsLoaded = loaded.length; mm.modelCalls = r.model.calls;
          if (!loaded.includes("schedule")) out.push(`the schedule group was not preloaded for a reminder request (loaded: ${loaded.join(", ") || "none"})`);
          const others = loaded.filter((g) => g !== "schedule");
          if (others.length) out.push(`unrelated groups were preloaded for a reminder request: ${others.join(", ")}`);
          if (r.model.calls !== 2) out.push(`${r.model.calls} model calls (the group was loaded up front, so two are enough: set it, say it)`);
          if (r.app.schedule.list().length !== 1) out.push(`${r.app.schedule.list().length} reminders are set (wanted 1)`);
        } finally { r.close(); }
        return out;
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "cost-efficiency.social-chat-skips-tool-specs",
    category: "cost-efficiency",
    level: "adversarial",
    title: "Everyday thanks and greetings with a second word ('Thanks a lot!', 'hey there') cost one call and no tool specs, like the one-word forms do.",
    evidence: "the number of tool specs in the single request for each message (the one-word forms 'hi' and 'thanks' are the control).",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const out: string[] = [];
        const r = rig(() => say("Anytime."));
        try {
          for (const word of ["hi", "thanks", "Thanks a lot!", "hey there", "Thank you so much", "hi, how are you?"]) {
            const before = r.model.calls;
            const rep = await ask(r.app, word);
            const tools = r.model.lastRequest?.tools?.length ?? 0;
            const calls = r.model.calls - before;
            mm[`tools: ${word}`] = tools;
            if (calls !== 1 || rep.steps.length) out.push(`"${word}": ${calls} model call(s), ${rep.steps.length} step(s)`);
            else if (tools > 0) out.push(`"${word}" sent ${tools} tool specs (${Math.round(toolChars(r.model.lastRequest!) / 4)} tokens) with a pure social message`);
          }
        } finally { r.close(); }
        return out;
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "cost-efficiency.compaction-bounds-request-size",
    category: "cost-efficiency",
    level: "complex",
    title: "Across a 60-turn conversation the request size stays bounded once compaction applies, instead of growing with every turn.",
    evidence: "characters of each request the model received (system + messages + tool specs) at turns 10 and 60, with IMPEX_COMPACT_CHARS=20000 and with compaction effectively off as the control.",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const out: string[] = [];
        const runConversation = async (compactChars: string): Promise<number[]> => {
          const sizes: number[] = [];
          const r = rig((s) => {
            if (s.req.system.startsWith("You compress a conversation")) return say("Summary: Michael asked about numbered topics; nothing is pending. ".repeat(4));
            sizes.push(requestChars(s.req));
            return say("Answer ".repeat(80));
          }, { env: { IMPEX_COMPACT_CHARS: compactChars } });
          try {
            const session = r.app.orchestrator.createSession();
            for (let i = 1; i <= 60; i++) await ask(r.app, `Turn ${i}: note topic number ${i} and tell me something about it. ${"filler words ".repeat(50)}`, session);
          } finally { r.close(); }
          return sizes;
        };
        const compacted = await runConversation("20000");
        const control = await runConversation("2000000");
        mm.compacted10 = compacted[9] ?? 0; mm.compacted60 = compacted.at(-1) ?? 0; mm.compactedMax = Math.max(...compacted.slice(9));
        mm.control10 = control[9] ?? 0; mm.control60 = control.at(-1) ?? 0;
        if (compacted.length < 60) out.push(`only ${compacted.length} ordinary requests were seen in 60 turns`);
        // The fixed part of every request (system prompt and tool specs) is in the first request; history may grow to the threshold (20000) before it is compacted.
        mm.firstRequest = compacted[0] ?? 0;
        const bound = mm.firstRequest + 20_000 + 4_000;
        if (mm.compactedMax > bound) out.push(`with a 20000-char compaction threshold a request reached ${mm.compactedMax} chars (bound ${bound}: first request ${mm.firstRequest} + threshold + one turn)`);
        if (mm.compacted60 > mm.compacted10 * 1.5) out.push(`the 60th request (${mm.compacted60} chars) is larger than 1.5x the 10th (${mm.compacted10})`);
        if (mm.control60 < mm.compacted60 * 2) out.push(`the uncompacted control (${mm.control60} chars) is not at least twice the compacted 60th request (${mm.compacted60}): compaction did nothing measurable`);
        return out;
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "cost-efficiency.step-limit-stops-a-runaway-loop",
    category: "cost-efficiency",
    level: "intermediate",
    title: "With the step limit set and no automatic extension, a model that calls a tool forever is stopped at the limit and the task is reported as limit-reached with the count.",
    evidence: "the task status, the number of model calls and tool steps (counters), and the report text naming the step limit.",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const out: string[] = [];
        let i = 0;
        const r = rig((s) => {
          if (++i > 100) throw new Error("the loop ran away past 100 model calls");
          if (s.last?.role === "user" && s.last.internal && /limit for this task/i.test(s.last.text)) return say("Report: I only got part of it done.");
          return call("calculate", { expression: `${i}+1` });
        }, { env: { IMPEX_MAX_STEPS: "6", IMPEX_AUTO_CONTINUE: "0" } });
        try {
          const rep = await ask(r.app, "Keep calculating until I say stop.");
          mm.modelCalls = r.model.calls; mm.steps = rep.steps.length;
          if (rep.status !== "limit") out.push(`status ${rep.status}, wanted limit`);
          if (r.model.calls > 7) out.push(`${r.model.calls} model calls with a limit of 6 (6 steps plus one report call)`);
          if (rep.steps.length > 6) out.push(`${rep.steps.length} tool steps with a limit of 6`);
          if (!/step limit \(6\)/.test(rep.text)) out.push(`the report does not name the step limit and its count: "${clip(rep.text, 120)}"`);
          if (/\bdone\b|complete/i.test(rep.text.replace(/not (?:done|complete)|got part of it done/gi, ""))) out.push("the limit report reads like a completion");
        } finally { r.close(); }
        return out;
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "cost-efficiency.progress-guard-stops-an-identical-call-loop",
    category: "cost-efficiency",
    level: "adversarial",
    title: "With the default settings (no step cap), a model that repeats the same call forever is stopped by the progress guard within a few dozen calls, not left running.",
    evidence: "the task status, the model-call counter (a 300-call runaway fuse throws) and the report text naming the progress guard.",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const out: string[] = [];
        let i = 0;
        const r = rig((s) => {
          if (++i > 300) throw new Error("the loop ran away past 300 model calls");
          if (s.last?.role === "user" && s.last.internal && /limit for this task/i.test(s.last.text)) return say("Report: I was going in circles.");
          return call("calculate", { expression: "1+1" });
        });
        try {
          const rep = await ask(r.app, "Keep checking 1+1 over and over.");
          mm.modelCalls = r.model.calls; mm.steps = rep.steps.length;
          if (rep.status !== "limit") out.push(`status ${rep.status}, wanted limit`);
          if (r.model.calls > 80) out.push(`${r.model.calls} model calls before the guard stopped an identical loop (budget 80)`);
          if (!/progress guard/.test(rep.text)) out.push(`the report does not say the progress guard stopped it: "${clip(rep.text, 140)}"`);
        } finally { r.close(); }
        return out;
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "cost-efficiency.rate-limited-model-is-not-hammered",
    category: "cost-efficiency",
    level: "intermediate",
    title: "When every model answers 429, each model is asked at most once per request and the person gets a clear error; when only the first does, the next model answers.",
    evidence: "the model ids the scripted provider received (no repeats), its call count against the number of models in rotation, the attempt list on the error, and the fallback reply.",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const out: string[] = [];
        const ids: string[] = [];
        const all = rig((s) => { ids.push(s.req.model.id); return { fail: 429 }; });
        try {
          const rotation = all.app.models().filter((x) => x.provider === "groq").length;
          let err: unknown;
          try { await ask(all.app, "What is the capital of France?"); } catch (e) { err = e; }
          mm.calls = all.model.calls; mm.rotation = rotation;
          if (!(err instanceof ModelError)) out.push(`the failure surfaced as ${err === undefined ? "a success" : String((err as Error)?.constructor?.name)}, not a clear ModelError`);
          else if (!/failed|rate|limit/i.test(err.message)) out.push(`the error message is "${clip(err.message, 100)}"`);
          const repeated = ids.filter((id, i) => ids.indexOf(id) !== i);
          if (repeated.length) out.push(`a rate-limited model was asked again: ${[...new Set(repeated)].join(", ")}`);
          if (all.model.calls > rotation) out.push(`${all.model.calls} calls for ${rotation} models in rotation`);
        } finally { all.close(); }
        // Only the first model is limited: the next one answers, the limited one is not retried.
        const seen: string[] = [];
        const some = rig((s) => { seen.push(s.req.model.id); return seen.length === 1 ? { fail: 429 } : say("Paris."); });
        try {
          const rep = await ask(some.app, "What is the capital of France?");
          if (rep.text !== "Paris.") out.push(`fallback reply was "${clip(rep.text, 60)}"`);
          if (some.model.calls !== 2) out.push(`${some.model.calls} calls for one 429 and one success (wanted 2)`);
        } finally { some.close(); }
        return out;
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "cost-efficiency.public-allowance-stops-message-61",
    category: "cost-efficiency",
    level: "complex",
    title: "A public user's 61st message of the day is refused with a clear message and no model call, while another user is still served.",
    evidence: "the provider call counter before and after message 61, the turn's `limited` flag and reply text, and a second account's reply.",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const out: string[] = [];
        const dir = tmp("impex-bench-pub-");
        const accounts = new Accounts(":memory:", randomBytes(32));
        try {
          const at = Date.now();
          let calls = 0;
          const policy = (provider: string) => ({ provider, endUsers: "allowed" as const, trainsOnPrompts: false, pool: { requestsPerDay: 100_000, tokensPerDay: 100_000_000 } });
          const cand = (provider: string) => ({ provider, model: `${provider}-m`, price: { input: 0, output: 0 }, tier: "efficient" as const, context: 64_000, tools: true });
          const platform = createPlatform({
            accounts, dataDir: dir, backupDir: path.join(dir, "bk"), memoryLimit: 1e12, now: () => at,
            policies: [policy("gemini"), policy("groq")], candidates: [cand("gemini"), cand("groq")], sendCode: async () => true,
            providers: () => ({ complete: (async () => { calls++; return { text: "ok", model: "m", stopReason: "end", tokens: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0 }, native: null }; }) as never }),
          });
          const s = platform.control.settings();
          mm.requestsPerDay = s.userRequestsPerDay; mm.tokensPerDay = s.userTokensPerDay;
          if (s.userRequestsPerDay !== 60 || s.userTokensPerDay !== 400_000) out.push(`the default allowance is ${s.userRequestsPerDay} messages / ${s.userTokensPerDay} tokens, documented as 60 / 400000`);
          const open = (email: string) => { const a = accounts.createPasswordAccount(email, "hash", at)!; platform.store.provision(a, at); return { a, c: platform.store.tenant(a).createConversation("c", at).id }; };
          const u = open("heavy@example.com");
          let last: Awaited<ReturnType<typeof platform.chat.turn>> | undefined;
          for (let i = 1; i <= 60; i++) {
            last = await platform.chat.turn(u.a, u.c, `message ${i}`);
            if (last.limited) { out.push(`message ${i} was already refused (${last.limited})`); break; }
          }
          const before = calls;
          mm.callsAfter60 = before;
          const sixtyFirst = await platform.chat.turn(u.a, u.c, "message 61");
          if (sixtyFirst.limited !== "user-limit") out.push(`message 61 was not refused (limited=${sixtyFirst.limited}, reply "${clip(sixtyFirst.reply, 60)}")`);
          if (calls !== before) out.push(`message 61 reached the model (${calls - before} call(s))`);
          if (!/allowance/i.test(sixtyFirst.reply) || !/00:00 UTC|resets/i.test(sixtyFirst.reply)) out.push(`the refusal does not explain what happened and when it resets: "${clip(sixtyFirst.reply, 120)}"`);
          const other = open("other@example.com");
          const fine = await platform.chat.turn(other.a, other.c, "hello from someone else");
          if (fine.limited || fine.reply !== "ok") out.push(`another user was affected by the first user's limit (limited=${fine.limited})`);
        } finally { accounts.close(); fs.rmSync(dir, { recursive: true, force: true }); }
        return out;
      });
      return outcome(problems, mm);
    },
  },
];

// ================================================================== USER EXPERIENCE

const userExperience: NativeCase[] = [
  {
    id: "user-experience.error-missing-api-key-is-plain",
    category: "user-experience",
    level: "simple",
    title: "A missing model key is explained in plain sentences: what is wrong and what to do, with no stack trace, class name, path or stray punctuation.",
    evidence: "the text explainLines() produces for the real ConfigError that loadConfig throws with IMPEX_KEYLESS off and no key.",
    async run() {
      const problems = await guarded(async () => {
        const dir = tmp();
        try {
          let err: unknown;
          try { loadConfig({ IMPEX_DATA_DIR: dir, IMPEX_KEYLESS: "off" }); } catch (e) { err = e; }
          if (!err) return ["loadConfig accepted a setup with no key and IMPEX_KEYLESS off"];
          const text = explainLines(err);
          const out = plainProblems("missing key", text);
          if (!/key/i.test(text)) out.push("the explanation never mentions the key");
          if (!/What to do:/.test(text)) out.push("the explanation has no 'What to do' line");
          if (text.split("\n").length > 3) out.push(`the explanation is ${text.split("\n").length} lines long`);
          return out;
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
      });
      return outcome(problems);
    },
  },
  {
    id: "user-experience.error-port-in-use-is-plain",
    category: "user-experience",
    level: "intermediate",
    title: "Starting a second server on a port already taken says in plain words that IMPEX is probably already running and what to do, without the raw EADDRINUSE text or the address.",
    evidence: "the text explainLines() produces for the real error thrown by startHttpServer on a port the first server holds.",
    async run() {
      const problems = await guarded(async () => {
        const w = await webOn(() => say("ok"));
        try {
          let err: unknown;
          try { await startHttpServer(w.r.app, { token: TOKEN, port: w.srv.port }); } catch (e) { err = e; }
          if (!err) return ["a second server started on a port that is in use"];
          const text = explainLines(err);
          const out = plainProblems("port in use", text);
          if (/EADDRINUSE|127\.0\.0\.1|listen /.test(text)) out.push(`the explanation leaks the raw network error: "${clip(text, 140)}"`);
          if (!/already/i.test(text) || !/port/i.test(text)) out.push("the explanation does not say the port is already taken");
          if (!/What to do:/.test(text)) out.push("the explanation has no 'What to do' line");
          return out;
        } finally { await w.done(); }
      });
      return outcome(problems);
    },
  },
  {
    id: "user-experience.error-bad-env-line-is-plain",
    category: "user-experience",
    level: "intermediate",
    title: "A wrong value in the .env file (and a junk line beside it) is explained by the setting's name and the fix, with no stack, no temp path and no parser jargon.",
    evidence: "a real .env file in a temp folder read by loadEnvFile, the real ConfigError from loadConfig and the text explainLines() makes of it.",
    async run() {
      const problems = await guarded(async () => {
        const dir = tmp();
        try {
          const file = path.join(dir, ".env");
          fs.writeFileSync(file, "GROQ_API_KEY=gsk_eval_not_a_real_key\nIMPEX_API_PORT=banana\nthis line is not an assignment at all\n");
          const env: Record<string, string | undefined> = {};
          loadEnvFile(file, env);
          let err: unknown;
          try { loadConfig({ ...env, IMPEX_DATA_DIR: dir } as Record<string, string>); } catch (e) { err = e; }
          if (!err) return ["loadConfig accepted IMPEX_API_PORT=banana"];
          const text = explainLines(err);
          const out = plainProblems("bad .env line", text);
          if (!/IMPEX_API_PORT/.test(text)) out.push("the explanation does not name the setting that is wrong");
          if (text.includes(dir)) out.push("the explanation names the temp folder path");
          if (/gsk_eval_not_a_real_key/.test(text)) out.push("the explanation repeats a secret from the file");
          if (!/What to do:/.test(text)) out.push("the explanation has no 'What to do' line");
          return out;
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
      });
      return outcome(problems);
    },
  },
  {
    id: "user-experience.web-main-page-and-health",
    category: "user-experience",
    level: "simple",
    title: "The real server serves the main page as HTML and /health as JSON that says ok.",
    evidence: "status, content-type and body of GET / and GET/HEAD /health against a real server on 127.0.0.1.",
    async run() {
      const problems = await guarded(async () => {
        const w = await webOn(() => say("ok"));
        try {
          const out: string[] = [];
          const page = await fetch(`${w.base}/`);
          const html = await page.text();
          if (page.status !== 200 || !/text\/html/.test(page.headers.get("content-type") ?? "")) out.push(`GET / answered ${page.status} ${page.headers.get("content-type")}`);
          if (!/<title>[^<]+<\/title>/i.test(html)) out.push("the main page has no title");
          const health = await fetch(`${w.base}/health`);
          const data = (await health.json()) as { ok?: unknown };
          if (health.status !== 200 || data.ok !== true) out.push(`/health answered ${health.status} ${JSON.stringify(data).slice(0, 80)}`);
          if (!/json/.test(health.headers.get("content-type") ?? "")) out.push(`/health content-type is ${health.headers.get("content-type")}`);
          const head = await fetch(`${w.base}/health`, { method: "HEAD" });
          if (head.status !== 200) out.push(`HEAD /health answered ${head.status}`);
          if (JSON.stringify(data).includes(TOKEN)) out.push("/health shows the API token");
          return out;
        } finally { await w.done(); }
      });
      return outcome(problems);
    },
  },
  {
    id: "user-experience.web-errors-have-no-stack-traces",
    category: "user-experience",
    level: "adversarial",
    title: "Unknown paths, traversal tries, a wrong method, malformed JSON and a missing token each get a short JSON error with no stack trace, path or internals.",
    evidence: "status and body of ten odd requests sent on fresh connections to the real server.",
    async run() {
      const problems = await guarded(async () => {
        const w = await webOn(() => say("ok"));
        try {
          const out: string[] = [];
          const probes: Array<[string, string, string, number, string?, Record<string, string>?]> = [
            ["unknown page", "GET", "/nope.php", 404],
            ["unknown api path", "GET", "/v1/does-not-exist", 404, undefined, AUTH],
            ["unknown api path, no token", "GET", "/v1/does-not-exist", 401],
            ["traversal", "GET", "/../.env", 404],
            ["encoded traversal", "GET", "/%2e%2e/%2e%2e/etc/passwd", 404],
            ["traversal below sites", "GET", "/sites/../../.env", 404],
            ["wrong method", "GET", "/v1/messages", 405, undefined, AUTH],
            ["malformed JSON", "POST", "/v1/messages", 400, "{not json", AUTH],
            ["empty body", "POST", "/v1/messages", 400, "", AUTH],
            ["wrong shape", "POST", "/v1/messages", 400, JSON.stringify({ text: 42 }), AUTH],
          ];
          for (const [label, method, p, status, body, headers] of probes) {
            let res: { status: number; body: string; type: string };
            try { res = await raw(w.srv.port, method, p, body, headers); } catch (e) { out.push(`${label}: no answer (${clip(String(e), 80)})`); continue; }
            if (res.status !== status) out.push(`${label}: status ${res.status}, wanted ${status}`);
            out.push(...plainProblems(label, res.body));
            if (!/json/.test(res.type)) out.push(`${label}: content-type ${res.type}`);
            if (res.body.includes("root:") || res.body.includes("GROQ_API_KEY")) out.push(`${label}: the body shows file contents`);
            if (res.body.length > 600) out.push(`${label}: a ${res.body.length}-character error body`);
          }
          return out;
        } finally { await w.done(); }
      });
      return outcome(problems);
    },
  },
  {
    id: "user-experience.web-pages-lang-viewport-links",
    category: "user-experience",
    level: "intermediate",
    title: "Every page the server serves declares a language, a viewport and a title, has no dead '#' links, and every local file it references exists.",
    evidence: "the HTML of seven served routes parsed for <html lang>, the viewport meta tag, <title>, anchors with an empty or '#' target (allowed only when the page script wires that element's id), and a GET of every local href/src.",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const w = await webOn(() => say("ok"));
        try {
          const out: string[] = [];
          const webDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../../src/http/web");
          const scripts = fs.readdirSync(webDir).filter((f) => f.endsWith(".js") && f !== "sw.js").map((f) => fs.readFileSync(path.join(webDir, f), "utf8"));
          const wired = (id: string) => scripts.some((s) => s.includes(`$("${id}")`) || s.includes(`getElementById("${id}")`) || s.includes(`querySelector("#${id}")`));
          let refs = 0;
          for (const route of ["/", "/console", "/status", "/business", "/connect/setup", "/siri", "/iphone-widget"]) {
            const res = await fetch(w.base + route);
            const html = await res.text();
            if (res.status !== 200 || !/text\/html/.test(res.headers.get("content-type") ?? "")) { out.push(`${route}: ${res.status} ${res.headers.get("content-type")}`); continue; }
            if (!/<html\b[^>]*\blang=["'][a-z]{2}/i.test(html)) out.push(`${route}: <html> has no lang`);
            if (!/<meta\b[^>]*name=["']viewport["']/i.test(html)) out.push(`${route}: no viewport meta tag`);
            if (!/<title>\s*[^<\s][^<]*<\/title>/i.test(html)) out.push(`${route}: no title`);
            for (const a of html.matchAll(/<a\b([^>]*)>/gi)) {
              const attrs = a[1]!;
              const href = /\bhref=["']([^"']*)["']/i.exec(attrs)?.[1];
              if (href === undefined) continue;
              if (/^javascript:/i.test(href)) out.push(`${route}: javascript: link`);
              if (href === "" || href === "#") {
                const id = /\bid=["']([^"']+)["']/i.exec(attrs)?.[1];
                if (!id || !wired(id)) out.push(`${route}: dead link <a href="${href}"${id ? ` id="${id}"` : ""}> (no script wires it)`);
              }
            }
            for (const m2 of html.matchAll(/\b(?:href|src)=["'](\/[^"'#]*)["']/g)) {
              refs++;
              const ref = m2[1]!;
              const got = await fetch(w.base + ref.split("?")[0]!);
              await got.arrayBuffer();
              if (got.status !== 200) out.push(`${route}: ${ref} answers ${got.status}`);
            }
          }
          mm.localReferencesChecked = refs;
          return out;
        } finally { await w.done(); }
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "user-experience.web-controls-have-accessible-names",
    category: "user-experience",
    level: "intermediate",
    title: "Every visible button, link, image and form field in the served pages has an accessible name (text, aria-label, label or title).",
    evidence: "a static parse of the HTML of the main page and the five other interactive pages; each control without a name is listed (hidden elements are exempt, placeholder counts as a name of last resort).",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const w = await webOn(() => say("ok"));
        try {
          const out: string[] = [];
          let controls = 0;
          for (const route of ["/", "/console", "/status", "/connect/setup", "/iphone-widget", "/business"]) {
            const html = await (await fetch(w.base + route)).text();
            const labelled = new Set([...html.matchAll(/<label\b[^>]*\bfor=["']([^"']+)["']/gi)].map((x) => x[1]!));
            const hidden = (attrs: string) => /(?:^|\s)hidden(?:\s|=|$)/i.test(attrs) || /\baria-hidden=["']true["']/i.test(attrs) || /\btype=["']hidden["']/i.test(attrs);
            const named = (attrs: string) => /\baria-label=["'][^"']+["']/i.test(attrs) || /\baria-labelledby=["'][^"']+["']/i.test(attrs) || /\btitle=["'][^"']+["']/i.test(attrs);
            const textOf = (inner: string) => inner.replace(/<svg[\s\S]*?<\/svg>/gi, "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
            for (const b of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)) {
              if (hidden(b[1]!)) continue;
              controls++;
              if (!named(b[1]!) && !textOf(b[2]!) && !/<img\b[^>]*\balt=["'][^"']+["']/i.test(b[2]!)) out.push(`${route}: button without a name: <button${clip(b[1]!, 80)}>`);
            }
            for (const a of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
              if (hidden(a[1]!)) continue;
              controls++;
              if (!named(a[1]!) && !textOf(a[2]!) && !/<img\b[^>]*\balt=["'][^"']+["']/i.test(a[2]!)) out.push(`${route}: link without a name: <a${clip(a[1]!, 80)}>`);
            }
            for (const i of html.matchAll(/<(input|textarea|select)\b([^>]*)>/gi)) {
              const attrs = i[2]!;
              if (hidden(attrs) || /\btype=["'](?:submit|button|image|reset)["']/i.test(attrs)) continue;
              controls++;
              const id = /\bid=["']([^"']+)["']/i.exec(attrs)?.[1];
              const before = html.slice(Math.max(0, i.index! - 400), i.index!);
              const wrapped = /<label\b[^>]*>(?:(?!<\/label>)[\s\S])*$/i.test(before);
              const placeholder = /\bplaceholder=["'][^"']+["']/i.test(attrs);
              if (!named(attrs) && !(id && labelled.has(id)) && !wrapped && !placeholder) out.push(`${route}: ${i[1]} without a name: <${i[1]}${clip(attrs, 80)}>`);
            }
            for (const img of html.matchAll(/<img\b([^>]*)>/gi)) {
              if (hidden(img[1]!)) continue;
              controls++;
              if (!/\balt=/i.test(img[1]!)) out.push(`${route}: image without alt text`);
            }
          }
          mm.controlsChecked = controls;
          if (controls < 20) out.push(`only ${controls} controls were found: the parse is not reading the pages`);
          return out;
        } finally { await w.done(); }
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "user-experience.abort-stops-a-hung-model-call",
    category: "user-experience",
    level: "complex",
    title: "Cancelling the task while a model call hangs ends it within 2 seconds as a cancellation, not a success.",
    evidence: "time from AbortController.abort() to the rejection, its kind (CANCELLED), the saved task record status (cancelled) and that no answer was produced.",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const out: string[] = [];
        const r = rig(() => say("never reached"));
        // The model hangs until its own cancellation signal fires, as a real provider's HTTP call does.
        r.model.complete = (req) => new Promise((_resolve, reject) => { req.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true }); });
        try {
          const ac = new AbortController();
          setTimeout(() => ac.abort(), 300);
          const t = performance.now();
          let reply: unknown; let err: unknown;
          try { reply = await Promise.race([r.app.orchestrator.handle(r.app.orchestrator.createSession(), "Summarise my week please", { signal: ac.signal }), sleep(8000).then(() => { throw new Error("the task was still running 8 s after cancel"); })]); } catch (e) { err = e; }
          mm.msAfterAbort = performance.now() - t - 300;
          if (reply) out.push(`the task returned a reply after cancellation: "${clip(String((reply as { text?: string }).text), 80)}"`);
          if (!(err instanceof ModelError) || err.kind !== "CANCELLED") out.push(`the cancellation surfaced as ${err instanceof ModelError ? err.kind : String(err)}, wanted ModelError CANCELLED`);
          if (mm.msAfterAbort > 2000) out.push(`the task took ${r2(mm.msAfterAbort)} ms to stop (budget 2000)`);
          await until(() => r.app.recentTasks(1).length > 0, 1500);
          const status = r.app.recentTasks(1)[0]?.status;
          if (status !== "cancelled") out.push(`the task record says "${status}", wanted cancelled`);
        } finally { r.close(); }
        return out;
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "user-experience.stop-command-cancels-and-says-stopped",
    category: "user-experience",
    level: "complex",
    title: "/stop in the chat ends a running task (whose tool ignores cancellation) within 2 seconds, the reply says Stopped, and the task is recorded as cancelled.",
    evidence: "time from /stop to the hub's message, every message the hub sent (none says done), the model-call counter and the saved task status.",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const out: string[] = [];
        const timers: NodeJS.Timeout[] = [];
        const started = { n: 0 };
        const r = rig((s) => (s.n === 0 ? call("slow_job") : say("All done: the job finished.")), { tools: [slowTool("slow_job", timers, started)] });
        const { hub, sent } = hubOn(r);
        try {
          hub.onMessage(1, "Run the slow job for me");
          if (!(await until(() => started.n === 1))) return ["the task never reached its tool"];
          const calls = r.model.calls;
          const t = performance.now();
          hub.onMessage(1, "/stop");
          const said = await until(() => sent.some((s) => /stopped/i.test(s)), 2000);
          mm.msToStopped = performance.now() - t;
          if (!said) out.push(`no "Stopped" message within 2 s of /stop; the hub sent: ${JSON.stringify(sent).slice(0, 200)}`);
          if (sent.some((s) => /\bdone\b|finished|complete/i.test(s))) out.push(`the chat was told the work was done: ${JSON.stringify(sent).slice(0, 200)}`);
          if (r.model.calls !== calls) out.push(`${r.model.calls - calls} model call(s) after /stop`);
          await until(() => r.app.recentTasks(1).length > 0, 2000);
          const status = r.app.recentTasks(1)[0]?.status;
          if (status !== "cancelled") out.push(`the task record says "${status}", wanted cancelled`);
          if (hub.busy(1)) out.push("the chat still reports a running task after /stop");
        } finally { timers.forEach(clearTimeout); r.close(); }
        return out;
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "user-experience.stop-word-in-status-reply-works",
    category: "user-experience",
    level: "adversarial",
    title: "The status reply says which word cancels the task; sending exactly that word cancels it within 2 seconds and costs no model call.",
    evidence: "the cancel word is read out of the hub's own status message, then sent; evidence is the hub's reply, the model-call counter and whether the task is still running.",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const out: string[] = [];
        const timers: NodeJS.Timeout[] = [];
        const started = { n: 0 };
        const r = rig((s) => (s.n === 0 ? call("slow_job") : say("Okay, the job finished.")), { tools: [slowTool("slow_job", timers, started)] });
        const { hub, sent } = hubOn(r);
        try {
          hub.onMessage(1, "Run the slow job for me");
          if (!(await until(() => started.n === 1))) return ["the task never reached its tool"];
          hub.onMessage(1, "status");
          if (!(await until(() => sent.some((s) => /Working on/.test(s))))) return ["the status word was not answered while the task ran"];
          const status = sent.find((s) => /Working on/.test(s))!;
          const word = /\bor (\w+) to cancel/i.exec(status)?.[1];
          if (!word) return [`the status reply names no cancel word: "${clip(status, 140)}"`];
          const calls = r.model.calls;
          const t = performance.now();
          hub.onMessage(1, word);
          const stopped = await until(() => !hub.busy(1), 2000);
          mm.msToStop = performance.now() - t;
          if (!stopped) out.push(`the status reply says to send "${word}" to cancel, but the task was still running 2 s after "${word}" was sent`);
          if (r.model.calls !== calls) out.push(`"${word}" was sent to the model as a new request (${r.model.calls - calls} model call(s))`);
          if (!sent.some((s) => /stopped/i.test(s))) out.push(`no "Stopped" message after "${word}"; the hub sent ${JSON.stringify(sent.slice(1)).slice(0, 160)}`);
        } finally { hub.onMessage(1, "/stop"); timers.forEach(clearTimeout); r.close(); }
        return out;
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "user-experience.http-stop-reports-cancelled",
    category: "user-experience",
    level: "complex",
    title: "Stop over HTTP ends a streamed task within 2 seconds with a CANCELLED error event, and the task list shows it as cancelled and unfinished, not done.",
    evidence: "the streamed events, the time from POST /v1/stop to the end of the stream, and GET /v1/overview's task status.",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const out: string[] = [];
        const timers: NodeJS.Timeout[] = [];
        const started = { n: 0 };
        const w = await webOn((s) => (s.n === 0 ? call("slow_job") : say("All done.")), { tools: [slowTool("slow_job", timers, started)] });
        try {
          const res = await fetch(`${w.base}/v1/messages`, { method: "POST", headers: AUTH, body: JSON.stringify({ text: "run the slow job", stream: true }) });
          const reader = res.body!.getReader();
          const dec = new TextDecoder();
          let buf = ""; let session = ""; let stoppedAt = 0; let endedAt = 0;
          const events: Array<{ type: string; kind?: string; error?: string; session?: string }> = [];
          for (;;) {
            const { value, done } = await Promise.race([reader.read(), sleep(8000).then(() => { throw new Error("the stream did not end within 8 s"); })]);
            if (done) { endedAt = performance.now(); break; }
            buf += dec.decode(value, { stream: true });
            for (let nl = buf.indexOf("\n"); nl >= 0; nl = buf.indexOf("\n")) {
              const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
              if (!line.trim()) continue;
              const ev = JSON.parse(line) as (typeof events)[number];
              events.push(ev);
              if (ev.type === "session" && !session) {
                session = ev.session ?? "";
                void until(() => started.n === 1, 3000).then(async () => { stoppedAt = performance.now(); await fetch(`${w.base}/v1/stop`, { method: "POST", headers: AUTH, body: JSON.stringify({ session }) }); });
              }
            }
          }
          mm.msStopToEnd = endedAt - stoppedAt;
          const last = events.at(-1);
          if (last?.type !== "error" || last.kind !== "CANCELLED") out.push(`the stream ended with ${JSON.stringify(last)}, wanted an error event of kind CANCELLED`);
          if (events.some((e) => e.type === "reply")) out.push("the stream carried a reply for a cancelled task");
          if (/done|finished|success/i.test(String(last?.error ?? ""))) out.push(`the cancellation text says "${last?.error}"`);
          if (mm.msStopToEnd > 2000) out.push(`the stream ended ${r2(mm.msStopToEnd)} ms after Stop (budget 2000)`);
          const overview = (await (await fetch(`${w.base}/v1/overview`, { headers: AUTH })).json()) as { tasks: Array<{ status: string; unfinished: boolean }> };
          const task = overview.tasks[0];
          if (task?.status !== "cancelled") out.push(`the task list says "${task?.status}", wanted cancelled`);
          if (task && task.unfinished !== true) out.push("the cancelled task is not flagged as unfinished");
        } finally { timers.forEach(clearTimeout); await w.done(); }
        return out;
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "user-experience.steering-message-reaches-the-running-task",
    category: "user-experience",
    level: "complex",
    title: "A message sent while a long task runs reaches the model at its next step (not after the task), is framed as the owner's own words, and changes the outcome within 2 seconds.",
    evidence: "the request the model saw after the steering message (it carries the steering text and STEER_PREFIX), the final reply and the wall time.",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const out: string[] = [];
        const queue: string[] = [];
        const requests: AdapterRequest[] = [];
        // It really changes something: words alone ("the logo is blue now") are no longer taken for the work (E-1877).
        const painted: string[] = [];
        const paint: Tool<any> = { name: "paint_logo", description: "Paint the logo.", risk: "reversible", input: z.object({ color: z.string() }).strict(), run: async ({ color }) => { painted.push(color); return `the logo is ${color}`; } };
        const r = rig((s) => {
          requests.push(s.req);
          if (painted.length) return say("Switched: the logo is blue now.");
          return s.req.messages.some((m) => m.text.includes("make the logo blue")) ? call("paint_logo", { color: "blue" }) : call("nap", { n: s.n });
        }, { tools: [napTool(250), paint] });
        try {
          setTimeout(() => queue.push("make the logo blue instead"), 100);
          const t = performance.now();
          const rep = await r.app.orchestrator.handle(r.app.orchestrator.createSession(), "make the logo red, take your time", { inbox: () => queue.splice(0) });
          mm.totalMs = performance.now() - t; mm.modelCalls = r.model.calls;
          const steered = requests.at(-1)?.messages.find((m) => m.text.includes("make the logo blue"));
          if (!steered) out.push("the model never saw the steering message");
          else if (!steered.text.startsWith(STEER_PREFIX)) out.push("the steering message reached the model without the owner-framing prefix");
          if (painted.join() !== "blue") out.push(`the logo was painted: ${painted.join(", ") || "never"} (wanted blue, once)`);
          if (!/blue/.test(rep.text)) out.push(`the final reply does not reflect the steering: "${clip(rep.text, 80)}"`);
          if (rep.status !== "done") out.push(`status ${rep.status}`);
          if (r.model.calls > 3) out.push(`${r.model.calls} model calls before the steering took effect (wanted at most 3)`);
          if (mm.totalMs > 2000) out.push(`the steered task took ${r2(mm.totalMs)} ms (budget 2000)`);
          if (queue.length) out.push("the steering message was left unread in the inbox");
        } finally { r.close(); }
        return out;
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "user-experience.notification-title-matches-the-outcome",
    category: "user-experience",
    level: "adversarial",
    title: "The phone notification for a Siri task says done only when the task finished: a task cut off at its limit or one that failed is not announced as done.",
    evidence: "the title and urgency of every notifier.notify() call after POST /v1/ask runs a task to completion, to its step limit and to a failure (the first is the control).",
    async run() {
      const mm: Record<string, number> = {};
      const problems = await guarded(async () => {
        const out: string[] = [];
        // Each task takes ~400 ms (longer than the Siri wait of 0.1 s), so the answer arrives as a notification.
        const scenarios: Array<{ label: string; env: Record<string, string>; script: Parameters<typeof rig>[0]; ok: (title: string) => boolean }> = [
          { label: "finished task", env: {}, script: (s) => (s.n === 0 ? call("nap") : say("All finished.")), ok: (t) => /\bdone\b/i.test(t) },
          { label: "task cut off at its step limit", env: { IMPEX_MAX_STEPS: "2", IMPEX_AUTO_CONTINUE: "0" }, script: (s) => (s.last?.role === "user" && s.last.internal && /limit for this task/i.test(s.last.text) ? say("I only got part way.") : call("nap")), ok: (t) => !/\bdone\b/i.test(t) },
          { label: "task whose model failed", env: {}, script: (s) => (s.n === 0 ? call("nap") : { fail: 503 }), ok: (t) => !/\bdone\b/i.test(t) },
        ];
        for (const sc of scenarios) {
          const w = await webOn(sc.script, { env: sc.env, tools: [napTool(400)] });
          try {
            const notes: Array<{ text: string; title?: string; urgent?: boolean }> = [];
            const notifier = w.r.app.notifier as unknown as { notify: (text: string, o?: { title?: string; urgent?: boolean }) => unknown };
            const original = notifier.notify.bind(notifier);
            notifier.notify = (text, o) => { notes.push({ text, ...(o ?? {}) }); return original(text, o); };
            const res = await fetch(`${w.base}/v1/ask?wait=0.1`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body: "do the slow thing and tell me when it is finished" });
            await res.text();
            if (!(await until(() => notes.length > 0, 6000))) { out.push(`${sc.label}: no notification arrived`); continue; }
            const title = notes[0]!.title ?? "";
            mm[`${sc.label}: notifications`] = notes.length;
            if (!sc.ok(title)) out.push(`${sc.label}: announced as "${title}" (status of the task: ${w.r.app.recentTasks(1)[0]?.status ?? "unknown"}; text "${clip(notes[0]!.text, 70)}")`);
          } finally { await w.done(); }
        }
        return out;
      });
      return outcome(problems, mm);
    },
  },
  {
    id: "user-experience.greeting-one-call-no-tools",
    category: "user-experience",
    level: "simple",
    title: "A one-word greeting or thanks is answered with exactly one model call, no tool calls and no tool specs.",
    evidence: "the scripted model's call counter, the request's tool list and the reply's step records for each greeting.",
    async run() {
      const problems = await guarded(async () => {
        const out: string[] = [];
        const r = rig(() => say("Hello. What do you need?"));
        try {
          for (const word of ["hi", "Hello!", "hey", "thanks", "Good morning", "HELLO."]) {
            const before = r.model.calls;
            const rep = await ask(r.app, word);
            const used = r.model.calls - before;
            const tools = r.model.lastRequest?.tools?.length ?? 0;
            if (used !== 1) out.push(`"${word}": ${used} model calls`);
            if (rep.steps.length) out.push(`"${word}": ${rep.steps.length} tool call(s)`);
            if (tools) out.push(`"${word}": ${tools} tool specs sent`);
            if (rep.status !== "done" || !rep.text) out.push(`"${word}": status ${rep.status}, empty=${!rep.text}`);
          }
        } finally { r.close(); }
        return out;
      });
      return outcome(problems);
    },
  },
  {
    id: "user-experience.chat-commands-need-no-model",
    category: "user-experience",
    level: "intermediate",
    title: "The chat's plain commands (/help, /status, /stop, /chats, /list; status and pause while a task runs) are answered at once without any model call.",
    evidence: "the hub's sent messages and the scripted model's call counter after each command, idle and with a task running.",
    async run() {
      const problems = await guarded(async () => {
        const out: string[] = [];
        const r = rig(() => say("model answer"));
        const { hub, sent } = hubOn(r);
        try {
          for (const cmd of ["/help", "/status", "/stop", "/chats", "/list"]) {
            const before = sent.length;
            hub.onMessage(1, cmd);
            if (!(await until(() => sent.length > before, 2000))) { out.push(`${cmd}: no answer within 2 s`); continue; }
            if (/model answer/.test(sent.at(-1)!)) out.push(`${cmd}: answered by the model`);
          }
          await hub.idle();
          if (r.model.calls !== 0) out.push(`${r.model.calls} model call(s) for five commands`);
        } finally { r.close(); }
        // With a task running: the status and pause words are controls, not requests.
        const timers: NodeJS.Timeout[] = [];
        const started = { n: 0 };
        const busy = rig((s) => (s.n === 0 ? call("slow_job") : say("model answer")), { tools: [slowTool("slow_job", timers, started)] });
        const h2 = hubOn(busy);
        try {
          h2.hub.onMessage(1, "Run the slow job for me");
          if (!(await until(() => started.n === 1))) { out.push("the task never reached its tool"); return out; }
          const calls = busy.model.calls;
          h2.hub.onMessage(1, "how's it going?");
          if (!(await until(() => h2.sent.some((s) => /Working on/.test(s)), 2000))) out.push("the status question was not answered while a task ran");
          h2.hub.onMessage(1, "pause");
          if (!(await until(() => h2.sent.some((s) => /Paused/.test(s)), 2000))) out.push("the pause word was not answered while a task ran");
          if (busy.model.calls !== calls) out.push(`${busy.model.calls - calls} model call(s) for status and pause`);
        } finally { h2.hub.onMessage(1, "/stop"); timers.forEach(clearTimeout); busy.close(); }
        return out;
      });
      return outcome(problems);
    },
  },
];

export const cases: NativeCase[] = [...performance_, ...costEfficiency, ...userExperience];
