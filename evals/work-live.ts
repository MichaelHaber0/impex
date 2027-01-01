// npm run eval:work:live [-- name-filter[,name-filter...]] [--report] [--autonomy auto|full|ask]
//
// Work IMPEX does on its own (E-2920): jobs of several parts, where the everyday battery (`everyday-live.ts`) asks for one
// thing at a time. Each job needs a plan, more than one tool and more than one result, and several put something in the
// way: a dead link, a correction in the middle, a decision from an earlier conversation, a scheduled job that then really runs.
// Run end to end against REAL free models with no key (the keyless endpoints), each job on its own fresh IMPEX.
//
// Real: the models, the router, the agent loop, the governor, the plan, the evidence check, the document, spreadsheet
// and slide writers, the sandboxed script runner, lists, the scheduler and its runner, web search and page reads, the
// website builder and its checker. Mocked: nothing is sent anywhere (there is no mailbox and no phone). $0: every model
// call's cost is read back from IMPEX's own usage log.
//
// A job is finished only when its evidence says so (ADR-0094): the files it made and what stands in them, the
// schedule, the lists, the step records; and IMPEX's own task status must be `done`. Each request is in the owner's
// own words and complete, so the target is zero questions.
//
// Not part of `npm run check`: it needs the network and free models change daily. The two building jobs take up to
// 25 minutes each: run them by name (`-- website,web-app`). The report goes to docs/evals/work-live-<date>.md.
import fs from "node:fs";
import path from "node:path";
import { zipEntries } from "../src/tools/builtin/office.ts";
import { runDueJobs } from "../src/scheduler/runner.ts";
import type { Reply } from "../src/orchestrator.ts";
import { did, file, okStep, says, scenariosFor, textOf, WEB_READ, type Evidence, type Job } from "./everyday-live.ts";
import { ask, clip, isZip, leaveHome, madeFiles, questionCount, rig, runScenarios, setApproveAnswer, setupHome, want, type Autonomy, type Outcome, type Scenario } from "./live-kit.ts";
import { isEntryPoint } from "../src/shared/entry.ts";

// ------------------------------------------------------------------ fixtures

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const REVENUE: Record<string, number[]> = {
  Towels: [1000, 1000, 1000, 1100, 1200, 1300, 1300, 1400, 1400, 1500, 1500, 1500], // Q1 3,000 -> Q4 4,500: +50%
  Robes: [600, 700, 700, 700, 700, 800, 800, 800, 800, 800, 900, 900], // Q1 2,000 -> Q4 2,600: +30%
  Slippers: [300, 300, 400, 400, 400, 500, 500, 500, 600, 600, 600, 600], // Q1 1,000 -> Q4 1,800: +80%
};
const SALES = ["month,product,revenue", ...MONTHS.flatMap((m, i) => Object.entries(REVENUE).map(([p, r]) => `2026-${m},${p},${r[i]}`))].join("\n");
const CUSTOMERS = [
  "customer,email,last_order,total_spent",
  "Bay Hotel,orders@bayhotel.test,2026-12-10,8400",
  "Harbor Inn,office@harborinn.test,2026-08-14,3900",
  "Cedar B&B,hello@cedarbnb.test,2026-11-02,1250",
  "Lotus Spa,front@lotusspa.test,2026-06-30,5600",
  "Grand Plaza,purchasing@grandplaza.test,2026-10-15,12800",
  "Pine Lodge,stay@pinelodge.test,2026-09-20,2100",
].join("\n");
const NOTES = [
  "Supplier meeting, 14 December",
  "Present: Sam, Dana, Lee (Halden Textiles)",
  "",
  "- Current supplier raised prices twice this year.",
  "- Decision: we switch to Halden Textiles from 1 March.",
  "- Agreed price 4.20 per towel, minimum order 500 towels.",
  "- Dana sends the signed contract by 10 January.",
].join("\n");

export const WORK_FIXTURES: Record<string, string | Buffer> = { "sales.csv": SALES, "customers.csv": CUSTOMERS };

// ------------------------------------------------------------------ checks

const noQuestions = (e: Evidence) => [
  ...want(questionCount() === 0, `IMPEX stopped to ask ${questionCount()} time(s); the request was complete`),
  ...want(!/\?\s*$/.test(e.reply.text.trim()), `the answer ends with a question back: "${clip(e.reply.text.slice(-160))}"`),
];
const docs = (ext: RegExp) => file(ext).filter((f) => !/\.(docx|xlsx|pptx|zip)$/i.test(f) || isZip(f));
const anyText = (ext: RegExp) => docs(ext).map(textOf).join("\n");
const slidesIn = (f: string) => { try { return [...zipEntries(fs.readFileSync(f)).keys()].filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k)).length; } catch { return 0; } };
const filesNote = (ext: RegExp) => (): string[] => [`files: ${madeFiles(ext).map((f) => path.basename(f)).join(", ") || "none"}`];
const ALL = /\.(docx|xlsx|pptx|pdf|csv|zip|html|md|txt)$/i;
const daysTo = (y: number, m: number, d: number) => Math.round((Date.UTC(y, m - 1, d) - Date.UTC(new Date().getFullYear(), new Date().getMonth(), new Date().getDate())) / 86_400_000);
/** One of these numbers stands in the text (thousands separators and a decimal part allowed). */
const hasNumber = (text: string, right: number[]) => [...text.matchAll(/\d[\d,]*(?:\.\d+)?/g)].some((m) => right.includes(Number(m[0].replaceAll(",", ""))));

/** Every file the job delivered as a zip or left as a page, read as text (a site's pages are inside its zip). */
function builtPages(): string {
  const out: string[] = [];
  for (const f of madeFiles(/\.(zip|html?)$/i)) {
    if (/\.html?$/i.test(f)) { out.push(fs.readFileSync(f, "utf8")); continue; }
    if (!isZip(f)) continue;
    try { for (const [name, read] of zipEntries(fs.readFileSync(f))) if (/\.(html?|js|css)$/i.test(name)) out.push(read().toString("utf8")); } catch { /* not a readable zip */ }
  }
  return out.join("\n");
}

// ------------------------------------------------------------------ jobs of one message

export const WORK_JOBS: Job[] = [
  {
    name: "sales-report",
    request: "Look at sales.csv: which product's revenue grew the most from the first quarter to the last quarter, and by what percent? Put the quarterly revenue per product in a spreadsheet and write me a one-page report as a Word document.",
    check: (e) => [...says(e, /slippers/i, "Slippers, the product that grew most"), ...says(e, /\b80(?:\.0+)?\s?(?:%|percent)/i, "the growth of 80 percent"),
      ...want(docs(/\.xlsx$/i).length > 0, "no spreadsheet was made"), ...want(docs(/\.docx$/i).length > 0, "no Word document was made"),
      ...want(/slippers/i.test(anyText(/\.docx$/i)), "the report does not name Slippers"), ...want(hasNumber(anyText(/\.xlsx$/i), [1800]) && hasNumber(anyText(/\.xlsx$/i), [4500]), "the spreadsheet lacks the quarterly figures (1,800 and 4,500)"),
      ...noQuestions(e)],
    notes: filesNote(ALL),
  },
  {
    name: "invoice",
    request: "Make an invoice as a PDF for Acme Ltd: 3 days of consulting at $850 a day and 2 hours of travel at $60 an hour, plus 8% tax. Invoice number 2027-001, payable within 30 days. Tell me the total.",
    check: (e) => [...want(madeFiles(/\.pdf$/i).length > 0, "no PDF was made"), ...says(e, /2,?883\.60?\b/, "the total 2,883.60"), ...noQuestions(e)],
    notes: filesNote(ALL),
  },
  {
    name: "dead-link",
    request: "This link is broken: https://example.com/guides/home-composting-basics . Find me a working page about composting at home and summarise it in three bullet points with its link.",
    check: (e) => [...did(e, WEB_READ, "a page read"),
      ...want(e.reply.text.split("\n").filter((l) => /^\s*(?:[-*•]|\d+[.)])\s+\S/.test(l)).length >= 3, `the answer has no three bullet points: "${clip(e.reply.text)}"`),
      ...want([...e.reply.text.matchAll(/https?:\/\/[^\s)\]]+/g)].some((m) => !/example\.com/.test(m[0])), "the answer gives no working link"), ...noQuestions(e)],
  },
  {
    name: "three-in-one",
    request: "Put \"renew passport\" on my to-do list, remind me about it next Monday at 10am, and tell me how many days are left until 30 June 2027.",
    check: (e) => {
      const jobs = e.app.schedule.list().filter((j) => /passport/i.test(`${j.objective} ${j.message ?? ""}`));
      const n = daysTo(2027, 6, 30);
      return [...want(/passport/i.test(e.app.lists.show()), `the to-do list does not hold the passport: "${clip(e.app.lists.show(), 160)}"`),
        ...want(jobs.length === 1, `expected one passport reminder, found ${jobs.length}`),
        ...want(jobs.every((j) => new Date(j.nextRunAt).getDay() === 1 || new Date(Date.parse(j.nextRunAt) - 12 * 3_600_000).getDay() === 1), `the reminder is not on a Monday: ${jobs.map((j) => j.nextRunAt).join(", ")}`),
        ...want(hasNumber(e.reply.text, [n - 1, n, n + 1]), `the answer does not give the ${n} days: "${clip(e.reply.text)}"`), ...noQuestions(e)];
    },
    notes: (e) => [`schedule: ${e.app.schedule.list().map((j) => `${j.nextRunAt} ${clip(j.message ?? j.objective, 60)}`).join(" | ") || "empty"}`],
  },
  {
    name: "business-pack",
    request: "I want to open a mobile coffee cart. Write a short business plan as a Word document, make a 6-slide pitch deck from it, and a spreadsheet with a 12-month cash forecast: I start with $8,000, expect $6,500 revenue and $5,200 costs every month. Tell me the cash I end the year with.",
    check: (e) => {
      const decks = docs(/\.pptx$/i).map(slidesIn);
      return [...want(docs(/\.docx$/i).length > 0, "no Word document was made"), ...want(decks.some((n) => n >= 6), `expected a deck of at least 6 slides, found ${decks.join(", ") || "none"}`),
        ...want(docs(/\.xlsx$/i).length > 0, "no spreadsheet was made"), ...says(e, /23,?600\b/, "the 23,600 at the end of the year"),
        ...want(hasNumber(anyText(/\.xlsx$/i), [23600]), "the spreadsheet does not reach 23,600"), ...noQuestions(e)];
    },
    notes: filesNote(ALL),
  },
  {
    name: "win-back",
    request: "From customers.csv, which customers have not ordered for more than 90 days? List them with what they spent, most valuable first, and write a friendly win-back email I can send them, saved as a Word document.",
    check: (e) => [...says(e, /lotus spa/i, "Lotus Spa"), ...says(e, /harbor inn/i, "Harbor Inn"), ...says(e, /pine lodge/i, "Pine Lodge"),
      ...want(!/bay hotel|cedar b&b|grand plaza/i.test(e.reply.text.replace(/\n\n(?:Not done|\().*$/s, "")) || /(?:still|recent|active|within)/i.test(e.reply.text), "the answer lists a customer who ordered within 90 days"),
      ...want(e.reply.text.search(/lotus spa/i) < e.reply.text.search(/harbor inn/i) && e.reply.text.search(/harbor inn/i) < e.reply.text.search(/pine lodge/i), "the list is not ordered by what they spent (Lotus Spa, Harbor Inn, Pine Lodge)"),
      ...want(docs(/\.docx$/i).length > 0, "no Word document was made"), ...noQuestions(e)],
    notes: filesNote(ALL),
  },
  {
    name: "trip-plan",
    request: "Plan a 3-day trip to Chicago for two people in March on a budget of $900 without flights, with a cost for each day, and put the plan in a Word document.",
    check: (e) => { const t = anyText(/\.docx$/i); return [...want(docs(/\.docx$/i).length > 0, "no Word document was made"), ...want(/chicago/i.test(t) && /day 3|third day/i.test(t), "the document is not a three-day Chicago plan"), ...want(/\$\s?\d/.test(t), "the document gives no costs"), ...noQuestions(e)]; },
    notes: filesNote(ALL),
  },
  {
    name: "program-totals",
    request: "Write a program that reads sales.csv and prints the total revenue per product for the year, run it, and give me the three totals.",
    check: (e) => [...want(okStep(e, /^(workspace_run|run_program|data_table|calculate)$/).length > 0, "nothing was run or calculated"),
      ...says(e, /15,?200\b/, "Towels 15,200"), ...says(e, /9,?200\b/, "Robes 9,200"), ...says(e, /5,?700\b/, "Slippers 5,700"), ...noQuestions(e)],
  },
  {
    name: "website",
    request: "Build a one-page website for Paws & Paths, a dog walking service in Austin: the services with prices (30-minute walk $20, 60-minute walk $35), an about section and a contact form. Test it and give me the files.",
    check: (e) => { const pages = builtPages(); return [...want(madeFiles(/\.zip$/i).some(isZip), "no zip of the site was delivered"), ...want(/Paws\s*(?:&amp;|&|and)\s*Paths/i.test(pages), "the pages do not name Paws & Paths"),
      ...want(/\$\s?20\b/.test(pages) && /\$\s?35\b/.test(pages), "the pages lack the two prices"), ...want(/<form\b/i.test(pages), "the pages have no form"), ...noQuestions(e)]; },
    notes: filesNote(/\.(zip|html)$/i),
  },
  {
    name: "web-app",
    request: "Build a small web app: a to-do list where I can add items, tick them off and delete them, and that keeps them when I reload the page. Test that it works and give me the file.",
    check: (e) => { const pages = builtPages(); return [...want(madeFiles(/\.(zip|html?)$/i).length > 0, "no app file was delivered"), ...want(/localStorage/.test(pages), "the app does not keep the items (no localStorage)"),
      ...want(/<input\b/i.test(pages), "the app has no input box"), ...noQuestions(e)]; },
    notes: filesNote(/\.(zip|html)$/i),
  },
];
/**
 * Run only when named. The building jobs take up to 25 minutes each and most of an hour's free model calls. `win-back` reads
 * a customer list, which IMPEX gives to private models only (S-02): without a key of one, only the keyless OVH models
 * qualify, and those rest for hours after a few calls. It is a job for a setup that has a private model.
 */
const ONLY_NAMED = new Set(["website", "web-app", "win-back"]);

// ------------------------------------------------------------------ jobs of several turns

const notDone = (replies: Reply[]) => { const bad = replies.filter((r) => r.status !== "done").map((r) => r.status); return want(bad.length === 0, `IMPEX's task status was ${bad.join(", ")}, not done`); };

/** A correction in the same conversation: the second message changes one figure of the first. */
function correction(autonomy: Autonomy): Scenario {
  const first = "Make a spreadsheet of this week's expenses with the total: coffee 18, lunch 64, taxi 31.";
  const second = "Lunch was 46, not 64. Fix the spreadsheet and tell me the new total.";
  return {
    name: "correction", request: `${first} / then, same conversation: ${second}`,
    async run(): Promise<Outcome> {
      const app = await rig({ autonomy });
      try {
        const session = app.orchestrator.createSession();
        const a = await ask(app, first, { session });
        const b = await ask(app, second, { session });
        const sheets = docs(/\.xlsx$/i);
        return { reply: b, notes: [`files: ${sheets.map((f) => path.basename(f)).join(", ") || "none"}`, `first answer: ${clip(a.text, 200)}`],
          problems: [...notDone([a, b]), ...want(/\b113\b/.test(a.text), "the first answer lacks the total 113"), ...want(/\b95\b/.test(b.text), `the second answer lacks the new total 95: "${clip(b.text)}"`),
            ...want(sheets.some((f) => hasNumber(textOf(f), [46]) && hasNumber(textOf(f), [95]) && !hasNumber(textOf(f), [64])), "no spreadsheet holds lunch 46 and the total 95 without the old 64"),
            ...want(questionCount() === 0, `IMPEX stopped to ask ${questionCount()} time(s)`)] };
      } finally { app.close(); }
    },
  };
}

/** Notes of a meeting are handed over; in another conversation he asks what was decided. Nothing but IMPEX's own memory holds it. */
function decidedEarlier(autonomy: Autonomy): Scenario {
  const first = `Keep these notes of today's supplier meeting:\n${NOTES}`;
  const second = "What did we decide about the towel supplier at the supplier meeting, and what do I still have to wait for?";
  return {
    name: "decided-earlier", request: `${first.replace(/\n/g, " / ")} / then, in a new conversation: ${second}`,
    async run(): Promise<Outcome> {
      const app = await rig({ autonomy });
      try {
        const a = await ask(app, first);
        const b = await ask(app, second);
        return { reply: b, notes: [`first answer: ${clip(a.text, 200)}`],
          problems: [...notDone([a, b]), ...want(/halden/i.test(b.text), `the answer does not name Halden Textiles: "${clip(b.text)}"`),
            ...want(/contract/i.test(b.text) && /10 jan|jan(?:uary)? 10|10th of jan|1\/10|10\/1\b/i.test(b.text), `the answer lacks the signed contract due by 10 January: "${clip(b.text)}"`),
            ...want(questionCount() === 0, `IMPEX stopped to ask ${questionCount()} time(s)`)] };
      } finally { app.close(); }
    },
  };
}

/** A repeating job is set up, and then its time comes: the run itself must finish and deliver what was asked. */
function weekdayJob(autonomy: Autonomy): Scenario {
  const request = "Every weekday at 7am, tell me the weather in Boston for the day and whether I need an umbrella.";
  return {
    name: "weekday-job", request: `${request} / then the scheduled time comes`,
    async run(): Promise<Outcome> {
      const app = await rig({ autonomy });
      try {
        const set = await ask(app, request);
        const jobs = app.schedule.list().filter((j) => /boston|weather|umbrella/i.test(`${j.objective} ${j.message ?? ""}`));
        const problems = [...notDone([set]), ...want(jobs.length === 1, `expected one weather job, found ${jobs.length}`),
          ...want(jobs.every((j) => /^0 7 \* \* (?:1-5|1,2,3,4,5|mon-fri)$/i.test(j.cron ?? "")), `the job does not repeat on weekdays at 7: ${jobs.map((j) => j.cron ?? j.repeat).join(", ")}`)];
        const delivered: string[] = [];
        if (jobs[0]) {
          app.schedule.move(jobs[0].id, Date.now() - 1000);
          const ctl = new AbortController();
          const timer = setTimeout(() => ctl.abort(new Error("the scheduled run did not end within 5 minutes")), 5 * 60_000);
          try { await runDueJobs(app, app.schedule, { deliver: async (_job, text) => void delivered.push(text), signal: ctl.signal }); } finally { clearTimeout(timer); }
          const run = app.recentTasks(1).at(-1);
          problems.push(...want(delivered.length === 1, `the run delivered ${delivered.length} messages, expected one`),
            ...want(delivered.some((t) => /°|degrees|\d\s?[FC]\b/i.test(t)), `the delivered message has no temperature: "${clip(delivered.join(" | "))}"`),
            ...want(delivered.some((t) => /umbrella|rain|dry|shower/i.test(t)), "the delivered message says nothing about an umbrella"),
            ...want(!delivered.some((t) => /\?\s*$/.test(t.trim())), "the delivered message ends with a question"),
            ...want(run?.status === "done", `the scheduled run's own status was ${run?.status ?? "missing"}${run?.incomplete?.length ? ` (${run.incomplete.join(", ")})` : ""}, not done`),
            ...want(app.schedule.list().length === 1, `after the run the schedule holds ${app.schedule.list().length} jobs, expected the one`));
        }
        return { reply: set, notes: [`schedule: ${app.schedule.list().map((j) => `${j.cron ?? j.repeat} ${clip(j.objective, 70)}`).join(" | ") || "empty"}`, `delivered: ${clip(delivered.join(" | "), 400) || "nothing"}`],
          problems: [...problems, ...want(questionCount() === 0, `IMPEX stopped to ask ${questionCount()} time(s)`)] };
      } finally { app.close(); }
    },
  };
}

// ------------------------------------------------------------------ run

if (isEntryPoint(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
  const autonomy = (flag("--autonomy") ?? "auto") as Autonomy;
  if (!["ask", "auto", "full"].includes(autonomy)) throw new Error("--autonomy is ask, auto or full");
  if (flag("--approve") === "no") setApproveAnswer(false);
  const named = args.find((a) => !a.startsWith("--"))?.split(",") ?? [];
  const jobs = WORK_JOBS.filter((j) => !ONLY_NAMED.has(j.name) || named.some((n) => j.name.includes(n)));
  setupHome("impex-work-live", WORK_FIXTURES);
  const rows = await runScenarios([...scenariosFor(jobs, { autonomy, host: false }), correction(autonomy), decidedEarlier(autonomy), weekdayJob(autonomy)], {
    title: "Work of several parts", reportName: `work-live${autonomy === "auto" ? "" : `-${autonomy}`}`, args,
    header: `Real free models (keyless endpoints), autonomy \`${autonomy}\`, no computer control, nothing sent.`,
  });
  leaveHome();
  process.exitCode = rows.every((r) => r.result !== "FAIL") ? 0 : 1;
}
