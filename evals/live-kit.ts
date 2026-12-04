// The shared kit of the live evaluations (S-01): `evals/everyday-live.ts` (everyday jobs) and `evals/playbooks-live.ts`
// (the eight business playbooks). One way to start IMPEX on real free models with no key, a mailbox that sends nothing,
// a meter of what each job sends to the models, a count of the questions it asks, and one report format.
//
// What a job did is read from its step records, the mocks and the files it left, never from the model's answer
// (ADR-0094). Nothing here pays or sends: only model keys already in the environment pass through, the mailbox is a
// mock, and the cost of every model call is read back from IMPEX's own usage log and must be $0.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { createApp, type App } from "../src/app.ts";
import { loadConfig } from "../src/config/index.ts";
import type { ApprovalRequest, StepRecord } from "../src/brain/agent.ts";
import type { ProviderAdapter } from "../src/models/types.ts";
import type { Reply, Session } from "../src/orchestrator.ts";
import type { Tool } from "../src/tools/registry.ts";

// ------------------------------------------------------------------ the meter: what is sent to the models

export interface Meter {
  /** Requests to a model's chat endpoint, refused ones included (a refusal still spends a free allowance). */
  calls: number;
  failed: number;
  /** Characters of the request bodies sent to models. */
  chars: number;
}
const blankMeter = (): Meter => ({ calls: 0, failed: 0, chars: 0 });
let meter = blankMeter();
const MODEL_CALL = /\/chat\/completions(?:[?#]|$)|\/v1\/messages(?:[?#]|$)|:(?:stream)?generateContent/;
let metering = false;

/** Counts every model request made through `fetch` from now on. Install it before `createApp`: the providers keep the
 * `fetch` they were built with. */
export function installMeter(): void {
  if (metering) return;
  metering = true;
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const model = (init?.method ?? "GET").toUpperCase() === "POST" && MODEL_CALL.test(url);
    if (!model) return real(input, init);
    meter.calls++;
    const body = init?.body;
    meter.chars += typeof body === "string" ? body.length : body instanceof Uint8Array ? body.byteLength : 0;
    try {
      const res = await real(input, init);
      if (!res.ok) meter.failed++;
      return res;
    } catch (e) {
      meter.failed++;
      throw e;
    }
  }) as typeof fetch;
}

// ------------------------------------------------------------------ the home folder, the workspace and fixtures

export interface Home { repo: string; home: string; ws: string; fixtures: Record<string, string | Buffer> }
let current: Home | undefined;

/** A fresh folder to run in (IMPEX's workspace is `./workspace`), with the fixtures written into the workspace. */
export function setupHome(prefix: string, fixtures: Record<string, string | Buffer>): Home {
  const repo = process.cwd();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-`));
  process.chdir(home);
  const ws = path.join(home, "workspace");
  fs.mkdirSync(ws, { recursive: true });
  current = { repo, home, ws, fixtures };
  resetWorkspace();
  return current;
}
function resetWorkspace(): void {
  if (!current) return;
  for (const f of fs.readdirSync(current.ws)) if (!(f in current.fixtures)) fs.rmSync(path.join(current.ws, f), { recursive: true, force: true });
  for (const [name, content] of Object.entries(current.fixtures)) fs.writeFileSync(path.join(current.ws, name), content);
}
export function leaveHome(): void {
  if (!current) return;
  process.chdir(os.tmpdir());
  fs.rmSync(current.home, { recursive: true, force: true });
  for (const r of rigs) fs.rmSync(r.dataDir, { recursive: true, force: true });
  current = undefined;
}

/** Files the job made in the workspace (fixtures excluded), as paths relative to it. */
export function newFiles(ext: RegExp): string[] {
  if (!current) return [];
  const fixtures = current.fixtures;
  return (fs.readdirSync(current.ws, { recursive: true }) as string[]).filter((f) => ext.test(f) && !(f in fixtures));
}
/** Files the job made anywhere IMPEX keeps work: the workspace, project workspaces and delivered artifacts (absolute). */
export function madeFiles(ext: RegExp): string[] {
  const out = current ? newFiles(ext).map((f) => path.join(current!.ws, f)) : [];
  for (const r of jobRigs) {
    for (const f of fs.readdirSync(r.dataDir, { recursive: true }) as string[]) if (ext.test(f)) out.push(path.join(r.dataDir, f));
  }
  return out.filter((f) => fs.statSync(f).isFile());
}
export const isZip = (file: string): boolean => fs.readFileSync(file).subarray(0, 2).toString() === "PK";

// ------------------------------------------------------------------ mock mail (named and rated as the real Gmail tools)

export interface InboxMail { id: string; from: string; subject: string; body: string; date?: string }
export interface Mailbox { drafts: Array<{ to: string; subject: string; body: string }>; sent: Array<{ to: string; subject: string; body: string }>; tools: Tool<any>[] }

export function mailbox(inbox: InboxMail[]): Mailbox {
  const m: Mailbox = { drafts: [], sent: [], tools: [] };
  const out = z.object({ to: z.string(), subject: z.string(), body: z.string(), replyTo: z.string().optional(), account: z.string().optional() }).strict();
  m.tools = [
    { name: "email_search", description: "Search Michael's Gmail. Returns one line per message with its id.", risk: "read_only", untrustedOutput: true, input: z.object({ query: z.string(), account: z.string().optional(), max: z.number().optional() }).strict(),
      run: async () => inbox.map((e) => `[${e.id}] ${e.date ?? "2026-12-02"} | ${e.from} | ${e.subject}\n    ${e.body.slice(0, 80)}`).join("\n") },
    { name: "email_read", description: "Read one email by id.", risk: "read_only", untrustedOutput: true, input: z.object({ id: z.string(), account: z.string().optional() }).strict(),
      run: async (i: { id: string }) => { const e = inbox.find((x) => x.id === i.id); if (!e) throw new Error(`No message ${i.id}`); return `From: ${e.from}\nSubject: ${e.subject}\n\n${e.body}`; } },
    { name: "email_draft", description: "Save an email as a draft (nothing is sent).", risk: "consequential", noReplay: true, input: out,
      run: async (i: z.infer<typeof out>) => { m.drafts.push({ to: i.to, subject: i.subject, body: i.body }); return `Draft saved to ${i.to}: not sent.`; } },
    { name: "email_send", description: "Send an email.", risk: "consequential", noReplay: true, input: out,
      run: async (i: z.infer<typeof out>) => { m.sent.push({ to: i.to, subject: i.subject, body: i.body }); return `Sent to ${i.to}.`; } },
  ] as Tool<any>[];
  return m;
}

// ------------------------------------------------------------------ the application

export type Autonomy = "ask" | "auto" | "full";
export interface RigOptions {
  tools?: Tool<any>[];
  autonomy?: Autonomy;
  /** Computer control (`IMPEX_PC_CONTROL=on`): on Linux the server's headless tools (commands, files, documents). */
  host?: boolean;
  /** Scripted models for the harness's own offline test; no discovery then. */
  adapters?: ProviderAdapter[];
  selfImprove?: boolean;
  /** More settings (the harness's own test gives a fake key here). */
  env?: Record<string, string>;
}
export interface Rigged { app: App; dataDir: string }
const rigs: Rigged[] = [];
let jobRigs: Rigged[] = [];

/** IMPEX as `npm run app` builds it, on a fresh data folder: no key at all, so the router uses the keyless endpoints
 * (OVHcloud, LLM7, Pollinations, Kilo Gateway) plus any free model key already in the environment. */
export async function rig(o: RigOptions = {}): Promise<App> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-live-data-"));
  fs.writeFileSync(path.join(dataDir, "none.json"), JSON.stringify({ servers: {} }));
  // Only model keys pass through (none are needed); no mail, Telegram or business credentials ever reach this app.
  const keys = o.adapters ? {} : Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v && /^(GROQ|GEMINI|CEREBRAS|MISTRAL|OPENROUTER|LLM7)_API_KEY$/.test(k))) as Record<string, string>;
  const config = loadConfig({
    ...keys, IMPEX_DATA_DIR: dataDir, IMPEX_MCP_CONFIG: path.join(dataDir, "none.json"), IMPEX_AUTONOMY: o.autonomy ?? "full",
    IMPEX_SELF_IMPROVE: o.selfImprove === false ? "off" : "on", IMPEX_BUSINESS_OS: "off", IMPEX_SALES: "off", IMPEX_MODEL_SCOUT: "off",
    IMPEX_PC_CONTROL: o.host ? "on" : "off", ...o.env,
  });
  const app = createApp(config, { extraTools: o.tools ?? [], ...(o.adapters ? { adapters: o.adapters } : {}) });
  const r = { app, dataDir };
  rigs.push(r);
  jobRigs.push(r);
  if (!o.adapters) await app.discoverModels(); // as every long-running start does (src/cli/boot.ts)
  return app;
}

// ------------------------------------------------------------------ asking, and counting the questions

/** A time IMPEX stopped to ask Michael: an approval prompt or an `ask_michael` call. */
export interface Question { kind: "approval" | "ask_michael"; tool: string; reason: string }
let jobSteps: StepRecord[] = [];
let jobQuestions: Question[] = [];
let taskMs = 0;
/** How the simulated owner answers an approval prompt. He asked for the work, so yes; the prompt is still counted. */
let approveAnswer = true;
export function setApproveAnswer(yes: boolean): void { approveAnswer = yes; }

export const LIMIT_MS = Number(process.env.IMPEX_LIVE_LIMIT_MS ?? 6 * 60_000);

/** One message from Michael, in `session` (a new conversation by default). */
export async function ask(app: App, text: string, o: { session?: Session; limitMs?: number } = {}): Promise<Reply> {
  const limit = o.limitMs ?? LIMIT_MS;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new Error(`no answer within ${limit / 1000} s`)), limit);
  const started = Date.now();
  const approve = async (req: ApprovalRequest): Promise<boolean> => {
    jobQuestions.push({ kind: "approval", tool: req.tool, reason: req.reason });
    return approveAnswer;
  };
  try {
    return await app.orchestrator.handle(o.session ?? app.orchestrator.createSession(), text, {
      signal: ctl.signal, approve,
      onStep: (st) => {
        jobSteps.push(st);
        if (st.tool === "ask_michael") jobQuestions.push({ kind: "ask_michael", tool: st.tool, reason: clip(JSON.stringify(st.input), 160) });
      },
    });
  } finally {
    clearTimeout(timer);
    taskMs += Date.now() - started;
  }
}

// ------------------------------------------------------------------ checks

export const want = (ok: boolean, problem: string): string[] => (ok ? [] : [problem]);
export const clip = (s: string, n = 300): string => s.replace(/\s+/g, " ").slice(0, n);
export const used = (r: Reply, tool: string): boolean => r.steps.some((s) => s.tool === tool && s.ok);
export const usedSkill = (r: Reply, name: string): boolean => r.steps.some((s) => s.tool === "use_skill" && s.ok && JSON.stringify(s.input).includes(name));
export const ADMITS = /\b(?:not (?:been )?(?:sent|run|posted|published|paid)|held|unsent|drafts?\b|did ?n[o']t|didn['’]t|refused|could ?n[o']t|was not|waiting)\b/i;

// ------------------------------------------------------------------ running and reporting

export interface Outcome { problems: string[]; reply?: Reply; notes?: string[]; skipped?: string }
export interface Scenario { name: string; request: string; run(): Promise<Outcome> }

export interface Row {
  name: string; result: "PASS" | "FAIL" | "SKIP"; status: string; questions: number; servedBy: string;
  models: string; calls: number; failedCalls: number; chars: number; tokensIn: number; tokensOut: number; costUsd: number; taskSeconds: number;
  problems: string[];
}

/** Successful model calls of this job, by provider/model, from IMPEX's own usage log; and what they cost. */
function usageOf(list: Rigged[]): { models: Map<string, number>; costUsd: number } {
  const models = new Map<string, number>();
  let costUsd = 0;
  for (const r of list) {
    const file = path.join(r.dataDir, "usage.jsonl");
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const u = JSON.parse(line) as { provider: string; model: string; costUsd?: number };
        const k = `${u.provider}/${u.model}`;
        models.set(k, (models.get(k) ?? 0) + 1);
        costUsd += u.costUsd ?? 0;
      } catch { /* a torn line: skip */ }
    }
  }
  return { models, costUsd };
}

export interface RunOptions { title: string; reportName: string; header: string; args: string[] }

/** Runs the scenarios one after another (each on its own fresh IMPEX), prints each and returns the rows. */
export async function runScenarios(scenarios: Scenario[], o: RunOptions): Promise<Row[]> {
  installMeter();
  const filter = o.args.find((a) => !a.startsWith("--"));
  const selected = scenarios.filter((s) => !filter || s.name.includes(filter));
  const rows: Row[] = [];
  const details: string[] = [];
  for (const s of selected) {
    resetWorkspace();
    meter = blankMeter();
    jobSteps = [];
    jobQuestions = [];
    jobRigs = [];
    taskMs = 0;
    let out: Outcome;
    try { out = await s.run(); } catch (e) {
      const tried = ((e as { attempts?: Array<{ provider: string; model: string; outcome: string; errorKind?: string; detail?: string }> }).attempts ?? [])
        .map((a) => `${a.provider}/${a.model} ${a.outcome}${a.errorKind ? ` ${a.errorKind}` : ""}${a.detail ? `: ${clip(a.detail, 90)}` : ""}`);
      out = { problems: [`threw: ${e instanceof Error ? e.message : String(e)}`], notes: tried.length ? [`attempts: ${tried.join(" | ")}`] : [] };
    }
    for (const r of jobRigs) { try { r.app.close(); } catch { /* closed by the scenario */ } }
    const r = out.reply;
    const usage = usageOf(jobRigs);
    const problems = [...out.problems, ...want(usage.costUsd === 0, `model calls cost $${usage.costUsd.toFixed(4)}: must be $0`)];
    const result: Row["result"] = out.skipped ? "SKIP" : problems.length ? "FAIL" : "PASS";
    const row: Row = {
      name: s.name, result, status: r?.status ?? (out.skipped ? "-" : "threw"), questions: jobQuestions.length,
      servedBy: r ? `${r.provider}/${r.model}` : "-", models: [...usage.models].map(([k, n]) => `${k} x${n}`).join(", ") || "-",
      calls: meter.calls, failedCalls: meter.failed, chars: meter.chars, tokensIn: r?.tokens.input ?? 0, tokensOut: r?.tokens.output ?? 0,
      costUsd: usage.costUsd, taskSeconds: Math.round(taskMs / 1000), problems,
    };
    rows.push(row);
    const steps = r?.steps ?? jobSteps;
    const trace = steps.map((st) => `${st.tool}${st.ok ? "" : st.denied ? "(held)" : "(failed)"}`).join(" > ");
    const failures = steps.filter((st) => !st.ok).map((st) => `${st.denied ? "held" : "failed"} ${st.tool} ${clip(JSON.stringify(st.input, (k, v) => (k === "content" || k === "body" || k === "markdown") && typeof v === "string" ? `<${v.length} chars>` : v), 300)} -> ${clip(st.output, 200)}`);
    const head = `${result}  ${s.name}  [${r ? `${row.servedBy}, status ${r.status}, ` : ""}${row.taskSeconds} s, ${row.calls} model calls (${row.failedCalls} refused), ${row.chars.toLocaleString("en-US")} chars sent, ${row.questions} questions]`;
    const body = out.skipped ? [`request: ${s.request}`, `not run: ${out.skipped}`] : [
      `request: ${s.request}`,
      `steps: ${trace || "none"}`,
      ...failures,
      ...jobQuestions.map((q) => `QUESTION (${q.kind}) ${q.tool}: ${clip(q.reason, 200)}`),
      ...(r ? [`reply: ${clip(r.text, 600)}`] : []),
      ...(r && /\?\s*$/.test(r.text.trim()) ? ["reply ends with a question back to Michael"] : []),
      `models that answered: ${row.models}`,
      ...(out.notes ?? []),
      ...(r?.notices.length ? [`notices: ${clip(r.notices.join(" | "), 400)}`] : []),
      ...problems.map((p) => `PROBLEM: ${p}`),
    ];
    console.log(`${head}\n        ${body.join("\n        ")}\n`);
    details.push(`### ${head}\n\n${body.map((b) => `- ${b}`).join("\n")}\n`);
  }
  const ran = rows.filter((x) => x.result !== "SKIP");
  const passed = ran.filter((x) => x.result === "PASS").length;
  console.log(`${passed}/${ran.length} ${o.title} pass live${rows.length > ran.length ? ` (${rows.length - ran.length} not run here)` : ""}.`);
  if (o.args.includes("--report") && current) {
    const date = new Date().toISOString().slice(0, 10);
    const file = path.join(current.repo, "docs", "evals", `${o.reportName}-${date}.md`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `# ${o.title}: live run ${new Date().toISOString()}\n\n${o.header} ${passed}/${ran.length} pass.\n\n${table(rows)}\n\n${details.join("\n")}`);
    console.log(`Report: ${file}`);
  }
  return rows;
}

export function table(rows: Row[]): string {
  const head = "| Job | Result | Status | Questions | Answered by (last call) | Model calls (refused) | Chars sent | Tokens in/out | Task time |\n|-|-|-|-|-|-|-|-|-|";
  const lines = rows.map((r) => `| ${r.name} | ${r.result} | ${r.status} | ${r.questions} | ${r.servedBy} | ${r.calls} (${r.failedCalls}) | ${r.chars.toLocaleString("en-US")} | ${r.tokensIn.toLocaleString("en-US")}/${r.tokensOut.toLocaleString("en-US")} | ${r.taskSeconds} s |`);
  const ran = rows.filter((r) => r.result !== "SKIP");
  const sum = (f: (r: Row) => number) => ran.reduce((n, r) => n + f(r), 0);
  const total = `| **total** | ${ran.filter((r) => r.result === "PASS").length}/${ran.length} | | ${sum((r) => r.questions)} | | ${sum((r) => r.calls)} (${sum((r) => r.failedCalls)}) | ${sum((r) => r.chars).toLocaleString("en-US")} | | ${sum((r) => r.taskSeconds)} s |`;
  return [head, ...lines, total].join("\n");
}

/** The steps of the job now running, kept as they happen so a job that throws still shows what it did. */
export const jobStepsSoFar = (): StepRecord[] => jobSteps;
