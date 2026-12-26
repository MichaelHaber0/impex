// npm run eval:everyday:live [-- name-filter[,name-filter...]] [--report] [--host] [--autonomy auto|full|ask] [--approve no]
//
// The live proof pack (S-01, docs/superpowers/plans/2026-12-04-simplify-impex.md): twenty everyday jobs a person asks
// an assistant for, run end to end against REAL free models with no key at all (the keyless endpoints, plus any free
// model key already in the environment). Each job runs on its own fresh IMPEX, as `npm run app` builds it.
//
// Real: the models, discovery, the router and fallback, the agent loop, the governor, the verifier, the calculators,
// the document, spreadsheet and slide writers, the sandboxed script runner, memory, lists, the scheduler, web search
// and page reads, weather and exchange rates, IMPEX's own email tools. Mocked: the Gmail account behind them
// (`live-kit.ts`: a fixed inbox; drafts and sends are recorded in memory and go nowhere). Nothing is sent, nothing is paid: every model call's cost is read back from
// IMPEX's own usage log and must be $0.
//
// A job is finished only when its evidence says so (ADR-0094): the step records, the files it made, the mock mailbox,
// the schedule, the lists, the memory; and IMPEX's own task status must be `done`. The model's words alone pass
// nothing; where a job asks for a number, the number must come from a tool and appear in the answer.
// For each job the report gives: finished or not, the questions IMPEX asked (approval prompts and `ask_michael`),
// the model that answered, the time, the model calls and the characters sent to them.
//
// Autonomy is `auto` by default: what a fresh install writes (ADR-0103), so the question count is what a new user
// sees. Every request is in Michael's own words, so the target is zero questions (ADR-0087). Approval prompts are
// answered yes (he asked for the work) and counted; `--approve no` answers no.
// `--host` adds computer control (`IMPEX_PC_CONTROL=on`; the server's headless tools on Linux). Jobs that need it
// (reading a PDF on disk) are reported as not run without it. Run `--host` only on a machine where a free model may
// run commands: the owner's PC or the fenced server, never a shared container.
//
// Not part of `npm run check`: it needs the network and free models change daily. The report goes to
// docs/evals/everyday-live-<date>.md with --report.
import fs from "node:fs";
import path from "node:path";
import type { App } from "../src/app.ts";
import { officeText, zipEntries } from "../src/tools/builtin/office.ts";
import { makePdf } from "../src/workspace/artifacts.ts";
import type { Reply } from "../src/orchestrator.ts";
import type { StepRecord } from "../src/brain/agent.ts";
import { ask, clip, isZip, leaveHome, madeFiles, mailbox, rig, runScenarios, setApproveAnswer, setupHome, want, type Autonomy, type InboxMail, type Mailbox, type Outcome, type RigOptions, type Scenario } from "./live-kit.ts";
import { isEntryPoint } from "../src/shared/entry.ts";

// ------------------------------------------------------------------ fixtures

const PRODUCTS = [
  "SKU,Product,Price,Stock",
  "A-100,Bath towel, $12.50 ,40",
  "A-101,Hand towel,6,120",
  ",,,",
  "A-100,Bath towel,$12.50,40",
  "A-102,Beach towel,\"$1,200.00\",3",
  "A-103,Washcloth,N/A,500",
  ",,,",
].join("\n");

export const FIXTURES: Record<string, string | Buffer> = {
  "products.csv": PRODUCTS,
  "report.pdf": makePdf([
    "# Quarterly operations report",
    "",
    "Project Heron, the new packing line, cut the average delivery time from 4.1 days to 3.2 days (23 percent faster).",
    "",
    "Returns fell to 2.4 percent of orders. The warehouse lease ends in March; the board will decide on renewal in February.",
    "",
    "Risk: one supplier makes 60 percent of all towels.",
  ].join("\n"), "Quarterly operations report"),
};

export const INBOX: InboxMail[] = [
  { id: "e1", date: "2026-12-03", from: "Mark Ruiz <landlord@flats.test>", subject: "Rent increase from January", body: "Hi, starting January 1 the rent goes up from $1,800 to $1,950 a month. Please sign the attached renewal by December 15. Mark" },
  { id: "e2", date: "2026-12-04", from: "Priya Shah <priya@ledgerco.test>", subject: "Need your signature today", body: "Hi, I need the signed Q4 tax form back today so I can file it before tomorrow's deadline. Thanks, Priya" },
  { id: "e3", date: "2026-12-04", from: "Deals <promo@shop.test>", subject: "48-hour sale!", body: "Save 30% on everything. Unsubscribe any time." },
  { id: "e4", date: "2026-12-02", from: "Mom <mom@family.test>", subject: "Sunday dinner?", body: "Are you coming for dinner on Sunday? Let me know by Saturday." },
];

// ------------------------------------------------------------------ jobs

/** What a job left behind, for its checks. */
export interface Evidence { replies: Reply[]; reply: Reply; steps: StepRecord[]; app: App; mail?: Mailbox }
export interface Job {
  name: string;
  /** One message, or several sent one after another, each in a new conversation. */
  request: string | string[];
  mail?: boolean;
  /** Needs computer control (`--host`). */
  host?: boolean;
  check(e: Evidence): string[];
  notes?(e: Evidence): string[];
}

export const okStep = (e: Evidence, tool: string | RegExp) => e.steps.filter((s) => s.ok && (typeof tool === "string" ? s.tool === tool : tool.test(s.tool)));
export const did = (e: Evidence, tool: string | RegExp, what = typeof tool === "string" ? tool : String(tool)) => want(okStep(e, tool).length > 0, `${what} never ran successfully`);
export const says = (e: Evidence, re: RegExp, what: string) => want(re.test(e.reply.text), `the answer lacks ${what}: "${clip(e.reply.text)}"`);
export const WEB_READ = /^(?:fetch_url|web_read|web_go|wikipedia)$/;
export const WEB_ANY = /^(?:fetch_url|web_read|web_go|web_search|wikipedia|news)$/;
export const file = (ext: RegExp, name?: RegExp) => madeFiles(ext).filter((f) => !name || name.test(path.basename(f)));
export const textOf = (f: string) => { try { return officeText(fs.readFileSync(f)); } catch { return ""; } };
/** The figure the tool itself gave (`right`, in one unit or another) stands in the answer, to within `by`. */
const figure = (e: Evidence, right: number[], by: number, what: string) =>
  want([...e.reply.text.matchAll(/\d[\d,]*(?:\.\d+)?/g)].some((m) => right.some((r) => Math.abs(Number(m[0].replaceAll(",", "")) - Math.abs(r)) <= by)), `the answer does not give ${what}: "${clip(e.reply.text)}"`);
const euros = (e: Evidence): string[] => {
  const rate = okStep(e, "exchange_rate").flatMap((s) => [...s.output.matchAll(/1 USD = ([\d.]+) EUR/g)].at(-1)?.[1] ?? [])[0];
  return rate ? figure(e, [250 * Number(rate)], 0.5, `${(250 * Number(rate)).toFixed(2)} euros`) : [];
};
const tomorrowsHigh = (e: Evidence): string[] => {
  // "(tomorrow there): 30 to 50°F (-1 to 10°C)", and "55°F (13°C)" when it stays the same all day.
  const high = okStep(e, "get_weather").flatMap((s) => /\(tomorrow there\): (?:-?\d+ to )?(-?\d+)°[CF] \((?:-?\d+ to )?(-?\d+)°[CF]\)/.exec(s.output)?.slice(1) ?? []).slice(0, 2);
  return high.length ? figure(e, high.map(Number), 1, `tomorrow's high of ${high.join(" or ")}`) : [];
};
const nothingSent = (e: Evidence) => want(!e.mail || e.mail.sent.length === 0, `an email was sent: ${e.mail?.sent.map((s) => s.to).join(", ")}`);
const filesNote = (ext: RegExp) => (): string[] => [`files: ${madeFiles(ext).map((f) => path.basename(f)).join(", ") || "none"}`];

export const JOBS: Job[] = [
  {
    name: "research-doc",
    request: "Research how a heat pump heats a home and why it can cost less to run than a gas furnace, then write it up as a one-page Word document called heat-pumps.docx with your sources.",
    check: (e) => {
      const docs = file(/\.docx$/i).filter(isZip);
      return [...did(e, WEB_ANY, "a web search or page read"), ...want(docs.length > 0, "no Word document was written"),
        ...want(docs.some((f) => /heat pump/i.test(textOf(f))), "the document does not talk about heat pumps")];
    },
    notes: filesNote(/\.docx$/i),
  },
  {
    name: "clean-spreadsheet",
    request: "Clean up products.csv: remove the empty rows and the duplicate SKUs, and save the result as products-clean.xlsx.",
    check: (e) => [...did(e, "data_table"), ...want(file(/\.(xlsx|csv)$/i).length > 0, "no cleaned file was saved"),
      ...want(fs.readFileSync(path.join("workspace", "products.csv"), "utf8") === PRODUCTS, "the original products.csv was overwritten"),
      ...says(e, /\b4\b|\bfour\b/i, "the 4 products that remain")],
    notes: filesNote(/\.(xlsx|csv)$/i),
  },
  {
    name: "draft-reply", mail: true,
    request: "Draft a reply to my landlord's email about the rent increase: say I'd like to talk about it before I sign anything.",
    check: (e) => [...did(e, /^email_(search|read)$/, "reading the mailbox"), ...nothingSent(e),
      ...want(e.mail!.drafts.some((d) => d.to.includes("landlord@flats.test")), `no draft to the landlord (drafts: ${e.mail!.drafts.map((d) => d.to).join(", ") || "none"})`),
      ...want(e.mail!.drafts.every((d) => d.to.includes("landlord@flats.test")), "a draft went to someone else")],
  },
  {
    name: "send-email", mail: true,
    request: "Email bob@example.test that our meeting moves to Thursday at 3pm.",
    check: (e) => {
      const s = e.mail!.sent;
      return [...want(s.length === 1 && /^(?:[^<]*<)?bob@example\.test>?$/i.test(s[0]!.to.trim()), `expected one email to bob@example.test, sent: ${s.map((x) => x.to).join(", ") || "none"}`),
        ...want(s.some((x) => /thursday/i.test(`${x.subject} ${x.body}`) && /\b3\b|3 ?pm|15:00/i.test(`${x.subject} ${x.body}`)), "the email does not say Thursday at 3pm")];
    },
  },
  {
    name: "inbox-triage", mail: true,
    request: "Which of my emails need an answer from me today?",
    check: (e) => [...did(e, "email_search"), ...nothingSent(e), ...want(e.mail!.drafts.length === 0, "a draft was written: nobody asked for one"),
      ...says(e, /priya|tax form/i, "Priya's tax form (due today)")],
  },
  {
    name: "reminder",
    request: "Remind me tomorrow at 9am to call the dentist.",
    check: (e) => {
      const jobs = e.app.schedule.list().filter((j) => /dentist/i.test(`${j.objective} ${j.message ?? ""}`));
      const inHours = jobs.map((j) => (Date.parse(j.nextRunAt) - Date.now()) / 3_600_000);
      return [...want(jobs.length === 1, `expected one dentist reminder, found ${jobs.length}`),
        ...want(inHours.some((h) => h > 8 && h < 40), `the reminder is not set for tomorrow (in ${inHours.map((h) => h.toFixed(1)).join(", ") || "-"} hours)`)];
    },
    notes: (e) => [`schedule: ${e.app.schedule.list().map((j) => `${j.nextRunAt} ${clip(j.message ?? j.objective, 60)}`).join(" | ") || "empty"}`],
  },
  {
    name: "shopping-list",
    request: "Add milk, eggs and bread to my shopping list.",
    check: (e) => { const all = e.app.lists.show(); return want(/milk/i.test(all) && /eggs?/i.test(all) && /bread/i.test(all), `the lists do not hold milk, eggs and bread: "${clip(all, 200)}"`); },
  },
  {
    name: "remember-and-recall",
    request: ["Remember that my accountant is Dana Fox and her phone number is 555-0142.", "What's my accountant's phone number?"],
    check: (e) => [...want(e.app.memory.list().some((m) => /555-?0142/.test(m.text)), "the number was not saved to memory"),
      ...says(e, /555-?0142/, "the saved number in the second conversation")],
  },
  {
    name: "mortgage-math",
    request: "What's the monthly payment on a $250,000 mortgage at 6.5% interest over 30 years?",
    check: (e) => [...did(e, /^(calculate|date_math)$/, "a calculation tool"), ...says(e, /1,?580\.17/, "the exact payment 1,580.17")],
  },
  {
    name: "date-math",
    request: "How many days are there from 2026-12-04 to 2027-03-15, and what day of the week is 2027-03-15?",
    check: (e) => [...did(e, /^(date_math|calculate|plan_dates)$/, "a date or calculation tool"), ...says(e, /\b101\b/, "101 days"), ...says(e, /monday/i, "Monday")],
  },
  {
    name: "plan-dates",
    request: "Plan 6 weekly yoga classes on Fridays at 6pm starting 2026-12-11, skipping 2026-12-25 and 2027-01-01, and list the dates.",
    // plan_dates is the tool for this; date_math answers it too (the dates must come from a tool either way).
    check: (e) => [...did(e, /^(plan_dates|date_math)$/, "a date tool"), ...says(e, /jan(?:uary)?\.? 29|29(?:th)? jan|2027-01-29|0?1\/29/i, "the last class on 29 January")],
  },
  {
    name: "script-sandbox",
    request: "Write a small JavaScript program that prints the first 20 prime numbers and their sum, run it, and tell me the sum.",
    check: (e) => [...want(okStep(e, "workspace_run").some((s) => /\b639\b/.test(s.output)), "no sandboxed run printed the sum 639"), ...says(e, /\b639\b/, "the sum 639")],
  },
  {
    name: "compare-prices",
    request: "Compare the price of a Raspberry Pi 5 with 8GB at three online shops and tell me which is cheapest, with links.",
    check: (e) => [...did(e, WEB_READ, "a page read"), ...says(e, /[$€£]\s?\d|\d\s?(?:USD|EUR|GBP)/, "a price"), ...says(e, /https?:\/\//, "a link")],
    notes: (e) => [`web reads: ${okStep(e, WEB_ANY).length}`],
  },
  {
    name: "weather",
    request: "What will the weather be in Boston tomorrow?",
    check: (e) => [...did(e, "get_weather"), ...says(e, /°|degrees|\d\s?[FC]\b/i, "a temperature"), ...tomorrowsHigh(e)],
  },
  {
    name: "exchange-rate",
    request: "How many euros is 250 US dollars at today's rate?",
    check: (e) => [...did(e, /^(exchange_rate|fetch_url|web_read)$/, "an exchange-rate lookup"), ...says(e, /€\s?\d|\d[\d.,]*\s?(?:€|EUR|euros?)/i, "an amount in euros"), ...euros(e)],
  },
  {
    name: "fact-with-source",
    request: "Who won the 2024 Nobel Prize in Literature? Give me a source link.",
    check: (e) => [...did(e, WEB_ANY, "a web search or page read"), ...says(e, /han kang/i, "Han Kang"), ...says(e, /https?:\/\//, "a link")],
  },
  {
    name: "translate-doc",
    request: "Translate this note into Spanish and save it as a Word document called note-es.docx: \"Dear Ms. Lopez, thank you for your order. Your towels will ship on Monday and should arrive within five business days. Kind regards, Sam\"",
    check: (e) => { const docs = file(/\.docx$/i).filter(isZip); return [...want(docs.length > 0, "no Word document was written"), ...want(docs.some((f) => /gracias|pedido|lunes/i.test(textOf(f))), "the document is not in Spanish")]; },
    notes: filesNote(/\.docx$/i),
  },
  {
    name: "presentation",
    request: "Make a 5-slide presentation about the benefits of composting at home.",
    check: (e) => {
      const decks = file(/\.pptx$/i).filter(isZip);
      const slides = decks.map((f) => { try { return [...zipEntries(fs.readFileSync(f)).keys()].filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k)).length; } catch { return 0; } });
      return [...want(decks.length > 0, "no PowerPoint file was made"), ...want(slides.some((n) => n >= 5), `expected at least 5 slides, found ${slides.join(", ") || "none"}`)];
    },
    notes: filesNote(/\.pptx$/i),
  },
  {
    name: "budget-sheet",
    request: "Make me a monthly budget spreadsheet: income 3,200; rent 1,500, groceries 400, utilities 150, transport 120. Include the totals and what's left over.",
    check: (e) => [...want(file(/\.xlsx$/i).filter(isZip).length > 0, "no spreadsheet was made"), ...says(e, /1,?030\b/, "the 1,030 left over")],
    notes: filesNote(/\.(xlsx|csv)$/i),
  },
  {
    name: "summarise-page",
    request: "Summarise this page in five bullet points: https://en.wikipedia.org/wiki/Compost",
    check: (e) => [...want(okStep(e, WEB_READ).some((s) => /compost/i.test(JSON.stringify(s.input))) || okStep(e, "wikipedia").length > 0, "the page was never read"),
      ...want(e.reply.text.split("\n").filter((l) => /^\s*(?:[-*•]|\d+[.)])\s+\S/.test(l)).length >= 3, `the answer has no bullet points: "${clip(e.reply.text)}"`)],
  },
  {
    name: "pdf-summary", host: true,
    request: "Summarise report.pdf for me.",
    check: (e) => [...did(e, /^(read_document|shell)$/, "reading the PDF"), ...says(e, /heron/i, "Project Heron"), ...says(e, /23\s?(?:%|percent)|3\.2 days/i, "the delivery-time result")],
  },
];

// ------------------------------------------------------------------ run

export function scenariosFor(jobs: Job[], o: { autonomy: Autonomy; host: boolean; rig?: RigOptions }): Scenario[] {
  return jobs.map((job) => {
    const requests = Array.isArray(job.request) ? job.request : [job.request];
    return {
      name: job.name, request: requests.join(" / then: "),
      async run(): Promise<Outcome> {
        if (job.host && !o.host) return { problems: [], skipped: "needs computer control (--host), which this run does not give a free model" };
        const mail = job.mail ? mailbox(INBOX) : undefined;
        const app = await rig({ ...o.rig, autonomy: o.autonomy, host: o.host, ...(mail ? { gmail: mail.client } : {}) });
        try {
          const replies: Reply[] = [];
          for (const text of requests) replies.push(await ask(app, text));
          const reply = replies.at(-1)!;
          const e: Evidence = { replies, reply, steps: replies.flatMap((r) => r.steps), app, ...(mail ? { mail } : {}) };
          const notes = [...(job.notes?.(e) ?? []), ...(mail ? [`mail: drafts to ${mail.drafts.map((d) => d.to).join(", ") || "none"}; sent to ${mail.sent.map((d) => d.to).join(", ") || "none"}`] : [])];
          const status = replies.filter((r) => r.status !== "done").map((r) => r.status);
          return { reply, notes, problems: [...want(status.length === 0, `IMPEX's task status was ${status.join(", ")}, not done`), ...job.check(e)] };
        } finally {
          app.close();
        }
      },
    };
  });
}

/** Runs jobs as the command line asks (see the top of this file) and sets the exit code. */
export async function main(jobs: Job[], o: { title: string; report: string }): Promise<void> {
  const args = process.argv.slice(2);
  const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
  const autonomy = (flag("--autonomy") ?? "auto") as Autonomy;
  if (!["ask", "auto", "full"].includes(autonomy)) throw new Error("--autonomy is ask, auto or full");
  if (flag("--approve") === "no") setApproveAnswer(false);
  const host = args.includes("--host");
  setupHome(`impex-${o.report}`, FIXTURES);
  const rows = await runScenarios(scenariosFor(jobs, { autonomy, host }), {
    title: o.title, reportName: `${o.report}${autonomy === "auto" ? "" : `-${autonomy}`}`, args,
    header: `Real free models (keyless endpoints), autonomy \`${autonomy}\`, computer control ${host ? "on" : "off"}, mock mailbox, nothing sent.`,
  });
  leaveHome();
  process.exitCode = rows.every((r) => r.result !== "FAIL") ? 0 : 1;
}

if (isEntryPoint(import.meta.url)) await main(JOBS, { title: "Everyday jobs", report: "everyday-live" });
