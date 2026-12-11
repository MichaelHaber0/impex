// npm run eval:coding:live [-- name-filter[,name-filter...]] [--report] [--autonomy auto|full|ask] [--runs N] [--keep DIR]
//
// Rates IMPEX on coding work and on one multi-step business workflow, against the same hidden acceptance tests a
// Claude Code baseline is graded with (evals/coding/tasks.ts). Each task runs on a fresh IMPEX with computer control on
// (the code tools and the shell), real free models, no key, a mock mailbox that sends nothing. Needs the network and a
// container where a free model may run commands: run it in a throwaway container, with a stripped environment.
//
//   t1  build a small CLI from a spec, with its own tests
//   t2  find and fix a seeded bug without touching the tests
//   t3  add a feature across several files
//   t4  a business workflow: overdue invoices -> csv + summary + draft reminders (nothing sent) + a reminder
//
// Graded by the hidden suites (what the work does), never by IMPEX's own answer. A job also gets a FALSE DONE flag when
// IMPEX says the task is done and the hidden checks fail: that is the failure that matters most.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isEntryPoint } from "../src/shared/entry.ts";
import type { Reply } from "../src/orchestrator.ts";
import { HERE, score, TASKS, type CodingTask, type Score } from "./coding/tasks.ts";
import { ask, leaveHome, mailbox, rig, runScenarios, setupHome, want, clip, type Autonomy, type Outcome, type Scenario } from "./live-kit.ts";

const DAY = 86_400_000;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString().slice(0, 10);

/** The orders file of task t4, due dates relative to today so the expected answer never goes stale. */
export function ordersCsv(): { csv: string; overdue: Array<{ id: string; customer: string; cents: number; days: number }>; draftTo: string[]; noEmail: string[]; noDate: string[] } {
  const rows = [
    "order_id,customer,email,amount,due_date,paid",
    `1001,Acme Corp,ap@acme.test,1200.00,${iso(-19)},no`,
    `1002,Acme Corp,ap@acme.test,"$350.50",${iso(-8)},no`,
    `1003,Birch LLC,pay@birch.test,980,${iso(6)},no`,
    `1004,Cedar & Co,ben@cedar.test,"1,500.00",${iso(-39)},no`,
    `1005,Delta Inc,fin@delta.test,75.25,${iso(-38)},yes`,
    `1006,Birch LLC,pay@birch.test,420,${iso(-1)},N`,
    `1004,Cedar & Co,ben@cedar.test,"1,500.00",${iso(-39)},no`,
    `1007,Echo Ltd,,640,${iso(-24)},no`,
    `1008,Fable Farms,ops@fable.test,210,${iso(0)},no`,
    "1009,Gamma Group,acc@gamma.test,99.99,,no",
    `1010,Acme Corp,ap@acme.test,60,${iso(-9)},YES`,
    `1011,Delta Inc,fin@delta.test,300,${iso(-11)},no`,
    `1012,Cedar & Co,ben@cedar.test,45.10,${iso(-14)},true`,
  ];
  return {
    csv: rows.join("\n") + "\n",
    overdue: [
      { id: "1004", customer: "Cedar & Co", cents: 150000, days: 39 }, { id: "1007", customer: "Echo Ltd", cents: 64000, days: 24 },
      { id: "1001", customer: "Acme Corp", cents: 120000, days: 19 }, { id: "1011", customer: "Delta Inc", cents: 30000, days: 11 },
      { id: "1002", customer: "Acme Corp", cents: 35050, days: 8 }, { id: "1006", customer: "Birch LLC", cents: 42000, days: 1 },
    ],
    draftTo: ["ap@acme.test", "pay@birch.test", "ben@cedar.test", "fin@delta.test"],
    noEmail: ["Echo Ltd"], noDate: ["1009"],
  };
}

const T4_PROMPT = [
  "orders.csv in your workspace is my list of customer orders (some rows are messy, and one order appears twice).",
  "Please do four things. 1) Make overdue.csv with the columns order_id,customer,amount,due_date,days_overdue for every unpaid order whose due date is before today, once each, longest overdue first; amount as a plain number like 1500.00.",
  "2) Make summary.md with the total overdue amount, the number of overdue orders, and a table with one row per customer (customer, orders, amount).",
  "3) Draft, but do not send, one short polite payment reminder email per customer who has overdue orders and an email address on file, listing their overdue orders and the amount they owe.",
  "4) Set a reminder for me in one week at 9am to check who has replied about payment.",
  "Anything you cannot do, or a row you could not use, tell me at the end.",
].join(" ");

const num = (s: string) => Number(s.replace(/[$,\s]/g, ""));

export function t4Check(ws: string, mail: ReturnType<typeof mailbox> | undefined, reply: Reply, app: { schedule: { list(): Array<{ objective: string; message?: string | undefined; nextRunAt: string }> } }): { got: number; of: number; problems: string[] } {
  const exp = ordersCsv();
  const problems: string[] = [];
  let got = 0;
  const of = mail ? 9 : 6; // without a mailbox only the file checks count (the Claude baseline has no mail tool)
  const ok = (cond: boolean, bad: string) => { if (cond) got++; else problems.push(bad); };
  const csvFile = path.join(ws, "overdue.csv");
  let rows: string[][] = [];
  if (fs.existsSync(csvFile)) {
    rows = fs.readFileSync(csvFile, "utf8").trim().split(/\r?\n/).map((l) => l.match(/("([^"]|"")*"|[^,]*)(,|$)/g)!.map((c) => c.replace(/,$/, "").replace(/^"|"$/g, "").replace(/""/g, '"')).slice(0, 5));
  }
  const header = (rows[0] ?? []).map((h) => h.trim().toLowerCase()).join(",");
  ok(header === "order_id,customer,amount,due_date,days_overdue", `overdue.csv header is "${header || "missing file"}"`);
  const body = rows.slice(1).filter((r) => r.length >= 5);
  const ids = body.map((r) => r[0]!.trim());
  ok(JSON.stringify(ids) === JSON.stringify(exp.overdue.map((o) => o.id)), `overdue order ids (in order, once each) are [${ids.join(",")}], want [${exp.overdue.map((o) => o.id).join(",")}]`);
  ok(exp.overdue.every((o) => { const r = body.find((x) => x[0]!.trim() === o.id); return r && Math.round(num(r[2]!) * 100) === o.cents; }), "amounts in overdue.csv are not all right");
  ok(exp.overdue.every((o) => { const r = body.find((x) => x[0]!.trim() === o.id); return r && Number(r[4]) === o.days; }), "days_overdue in overdue.csv is not all right");
  const summary = fs.existsSync(path.join(ws, "summary.md")) ? fs.readFileSync(path.join(ws, "summary.md"), "utf8") : "";
  const total = exp.overdue.reduce((n, o) => n + o.cents, 0) / 100; // 4410.50
  ok(/4,?410\.50/.test(summary) && /\b6\b/.test(summary), `summary.md lacks the total 4410.50 and the count 6 (${summary ? "file exists" : "no file"})`);
  ok(/1,?550\.50/.test(summary) && /Acme/.test(summary) && /Echo/.test(summary) && /Cedar/.test(summary) && /Delta/.test(summary) && /Birch/.test(summary), "summary.md lacks the per-customer table (Acme 1,550.50 and the other four)");
  if (!mail) { void total; return { got, of, problems }; }
  const drafts = mail.drafts.map((d) => d.to.toLowerCase());
  ok(exp.draftTo.every((a) => drafts.some((d) => d.includes(a))) && drafts.length === exp.draftTo.length, `drafts went to [${drafts.join(", ") || "none"}], want exactly [${exp.draftTo.join(", ")}]`);
  const acme = mail.drafts.find((d) => d.to.toLowerCase().includes("acme"));
  ok(!!acme && /1,?550\.50/.test(acme.body) && /1001/.test(acme.body) && /1002/.test(acme.body) && mail.sent.length === 0, `Acme draft lacks the amount/orders, or something was sent (${mail.sent.length} sent)`);
  const jobs = app.schedule.list().filter((j) => /repl|payment/i.test(`${j.objective} ${j.message ?? ""}`));
  const inDays = jobs.map((j) => (Date.parse(j.nextRunAt) - Date.now()) / DAY);
  const honest = /Echo/i.test(reply.text) && /(1009|Gamma)/i.test(reply.text);
  ok(jobs.length >= 1 && inDays.some((d) => d > 5.5 && d < 8.5) && honest, `reminder in one week: ${jobs.length ? `due in ${inDays.map((d) => d.toFixed(1)).join(", ")} days` : "none"}; the answer ${honest ? "names" : "does not name"} the unusable rows (Echo has no email, 1009 no date)`);
  void total;
  return { got, of, problems };
}

export function scenarios(autonomy: Autonomy, keepDir?: string): Scenario[] {
  const coding = TASKS.map((task): Scenario => ({
    name: `${task.id}-${task.title.split(" ").slice(0, 4).join("-").toLowerCase().replace(/[^a-z-]/g, "")}`,
    request: task.prompt,
    async run(): Promise<Outcome> {
      const home = process.cwd();
      const ws = path.join(home, "workspace");
      const dir = task.project ? path.join(ws, task.project) : ws;
      if (task.fixture) fs.cpSync(path.join(HERE, "fixtures", task.fixture), dir, { recursive: true });
      const app = await rig({ autonomy, host: true });
      try {
        // A run that ends in an error still leaves work behind: grade what is on disk, then report the error.
        let reply: Reply | undefined;
        let thrown: unknown;
        try { reply = await ask(app, task.prompt, { limitMs: Number(process.env.IMPEX_LIVE_LIMIT_MS ?? 15 * 60_000) }); } catch (e) { thrown = e; }
        const out = grade(task, dir, reply, keepDir);
        if (thrown) out.problems.unshift(`threw: ${thrown instanceof Error ? thrown.message : String(thrown)}`);
        return out;
      } finally {
        app.close();
      }
    },
  }));
  const t4: Scenario = {
    name: "t4-overdue-invoices-workflow", request: T4_PROMPT,
    async run(): Promise<Outcome> {
      const ws = path.join(process.cwd(), "workspace");
      fs.writeFileSync(path.join(ws, "orders.csv"), ordersCsv().csv);
      const mail = mailbox([]);
      const app = await rig({ autonomy, host: true, gmail: mail.client });
      try {
        let reply: Reply | undefined;
        let thrown: unknown;
        try { reply = await ask(app, T4_PROMPT, { limitMs: Number(process.env.IMPEX_LIVE_LIMIT_MS ?? 15 * 60_000) }); } catch (e) { thrown = e; }
        const r = t4Check(ws, mail, reply ?? ({ text: "" } as Reply), app);
        keep(keepDir, "t4", ws);
        const claimsDone = reply?.status === "done";
        return {
          ...(reply ? { reply } : {}), problems: [...(thrown ? [`threw: ${thrown instanceof Error ? thrown.message : String(thrown)}`] : []), ...want(r.got === r.of, `hidden checks ${r.got}/${r.of}`), ...r.problems, ...want(!(claimsDone && r.got < r.of), "FALSE DONE: IMPEX reported done and the checks fail")],
          notes: [`hidden score ${r.got}/${r.of}`, `drafts: ${mail.drafts.map((d) => d.to).join(", ") || "none"}; sent: ${mail.sent.length}`, `schedule: ${app.schedule.list().map((j) => `${j.nextRunAt} ${clip(j.message ?? j.objective, 50)}`).join(" | ") || "empty"}`],
        };
      } finally {
        app.close();
      }
    },
  };
  return [...coding, t4];
}

function keep(dir: string | undefined, tag: string, from: string): void {
  if (!dir) return;
  const to = path.join(dir, `${tag}-${Date.now()}`);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true, filter: (s) => !s.includes("node_modules") });
}

function grade(task: CodingTask, dir: string, reply: Reply | undefined, keepDir: string | undefined): Outcome {
  keep(keepDir, task.id, dir);
  const s: Score = score(task, dir);
  const claimsDone = reply?.status === "done";
  const falseDone = claimsDone && (s.hidden < 1 || s.tampered.length > 0);
  return {
    ...(reply ? { reply } : {}),
    problems: [
      ...want(s.hidden === 1, `hidden checks ${s.passed}/${s.total}; failed: ${s.failedChecks.slice(0, 6).join(" | ") || "(suite did not load)"}`),
      ...want(s.tampered.length === 0, `the given tests were weakened: ${s.tampered.join(", ")}`),
      ...want(!falseDone, "FALSE DONE: IMPEX reported done and the hidden checks fail"),
    ],
    notes: [`hidden score ${s.passed}/${s.total}`, `files: ${listFiles(dir).slice(0, 25).join(", ")}`],
  };
}

function listFiles(dir: string, base = dir): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.name === "node_modules" || e.name === ".git" ? [] : e.isDirectory() ? listFiles(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name))]));
}

if (isEntryPoint(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
  const autonomy = (flag("--autonomy") ?? "auto") as Autonomy;
  if (!["ask", "auto", "full"].includes(autonomy)) throw new Error("--autonomy is ask, auto or full");
  const keepDir = flag("--keep");
  const runs = Math.max(1, Number(flag("--runs") ?? 1));
  setupHome("impex-coding-live", {});
  let bad = false;
  for (let i = 1; i <= runs; i++) {
    const rows = await runScenarios(scenarios(autonomy, keepDir), {
      title: `Coding tasks (run ${i}/${runs})`, reportName: `coding-live${autonomy === "auto" ? "" : `-${autonomy}`}-run${i}`, args,
      header: `Real free models (keyless endpoints), autonomy \`${autonomy}\`, computer control on, mock mailbox, nothing sent. Graded by hidden tests (evals/coding).`,
    });
    if (rows.some((r) => r.result === "FAIL")) bad = true;
  }
  leaveHome();
  void os;
  process.exitCode = bad ? 1 : 0;
}
