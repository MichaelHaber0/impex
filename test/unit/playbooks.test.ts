// Business playbooks (ADR-0101): the exact calculators, the playbooks themselves and the drafts-first hold.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { comparePeriods, dateSlots, dayFromYmd, isoDay, parseDay, parseMoney, periodRanges, receivables, today, type Day } from "../../src/playbooks/math.ts";
import { playbookTools } from "../../src/playbooks/tools.ts";
import { PLAYBOOKS } from "../../src/playbooks/library.ts";
import { playbookFor, playbookHold, playbookInForce, withPlaybookHolds, wordsAskFor } from "../../src/playbooks/gate.ts";
import { apply, dataTools, parseCsv, type Table } from "../../src/tools/builtin/data.ts";
import { createSkillStore, seedSkills } from "../../src/memory/skills.ts";
import type { ActionCall } from "../../src/directives/store.ts";

const D = (s: string): Day => { const [y, m, d] = s.split("-").map(Number) as [number, number, number]; return dayFromYmd(y, m, d); };
const table = (csv: string): Table => { const g = parseCsv(csv); return { columns: g[0]!.map(String), rows: g.slice(1) }; };
const ws = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-playbooks-"));
const ctx = (now = Date.UTC(2026, 11, 2, 15)) => ({ signal: new AbortController().signal, now: () => now, fetch } as never);

// ---------------------------------------------------------------- dates and money

test("dates as businesses write them: ISO, Excel numbers, US and day-first slashes, month names", () => {
  assert.equal(isoDay(parseDay("2026-11-03")!), "2026-11-03");
  assert.equal(isoDay(parseDay("2026-11-03T18:30:00Z")!), "2026-11-03");
  assert.equal(isoDay(parseDay(46329)!), "2026-11-03", "Excel day number");
  assert.equal(isoDay(parseDay("11/3/2026")!), "2026-11-03", "month first by default");
  assert.equal(isoDay(parseDay("3/11/2026", true)!), "2026-11-03", "day first when told");
  assert.equal(isoDay(parseDay("25/11/26")!), "2026-11-25", "a first part over 12 can only be the day");
  assert.equal(isoDay(parseDay("Nov 3, 2026")!), "2026-11-03");
  assert.equal(isoDay(parseDay("3 November 2026")!), "2026-11-03");
  assert.equal(parseDay("2026-02-30"), undefined, "no such day");
  assert.equal(parseDay("soon"), undefined);
  assert.equal(parseDay(12), undefined, "a small number is not a date");
  assert.equal(isoDay(today(Date.UTC(2026, 11, 2, 3), "America/New_York")), "2026-12-01", "today is the local day");
});

test("money as businesses write it", () => {
  assert.equal(parseMoney("$1,200.50"), 1200.5);
  assert.equal(parseMoney("1.200,50 €"), 1200.5);
  assert.equal(parseMoney("1,234"), 1234);
  assert.equal(parseMoney("12,5"), 12.5);
  assert.equal(parseMoney("(300.00)"), -300);
  assert.equal(parseMoney("-12"), -12);
  assert.equal(parseMoney("USD 99"), 99);
  assert.equal(parseMoney(42), 42);
  assert.equal(parseMoney("n/a"), undefined);
});

// ---------------------------------------------------------------- receivables

const INVOICES = [
  "Invoice #,Client,Email,Amount,Amount paid,Invoice date,Due date,Status,Reminders sent,Last reminder",
  "INV-1,Acme Ltd,ap@acme.test,\"$1,000.00\",0,2026-09-01,2026-10-01,Sent,0,",          // 62 days late, never reminded
  "INV-2,Acme Ltd,ap@acme.test,250,0,2026-10-15,2026-11-14,Overdue,0,",             // 18 days late: same customer
  "INV-3,Bolt Co,pay@bolt.test,400,100,2026-10-20,2026-11-19,Partially paid,2,2026-11-28", // reminded 4 days ago
  "INV-4,Cora Inc,,90,0,2026-11-20,2026-12-05,Sent,0,",                              // due in 3 days
  "INV-5,Dune LLC,d@dune.test,500,500,2026-10-01,2026-10-31,Paid,1,",               // paid
  "INV-6,Echo,e@echo.test,75,0,2026-11-26,2026-12-01,Sent,0,",                       // 1 day late
  "INV-7,Fern,f@fern.test,60,,2026-08-01,,Open,3,2026-11-01",                         // no due date: +30 days = 2026-08-31, 93 late
  "INV-8,Gale,g@gale.test,,0,2026-10-01,2026-10-31,Sent,0,",                          // no amount
].join("\n");

test("receivables: one chase per customer, stage by days late held back by reminders already sent, a week between reminders", () => {
  const r = receivables(table(INVOICES), { asOf: D("2026-12-02") });
  const by = Object.fromEntries(r.chases.map((c) => [c.customer, c]));
  assert.deepEqual(Object.keys(by).sort(), ["Acme Ltd", "Bolt Co", "Echo", "Fern"]);
  assert.equal(by["Acme Ltd"]!.invoices.length, 2, "both of Acme's invoices in one message");
  assert.equal(by["Acme Ltd"]!.owed, 1250);
  assert.equal(by["Acme Ltd"]!.daysOverdue, 62);
  assert.equal(by["Acme Ltd"]!.action, "friendly reminder", "62 days late but never reminded: the first message is still the friendly one");
  assert.equal(by["Bolt Co"]!.action, "wait", "reminded 4 days ago");
  assert.equal(isoDay(by["Bolt Co"]!.waitUntil!), "2026-12-05");
  assert.equal(by["Bolt Co"]!.owed, 300, "the paid part is not owed");
  assert.equal(by["Echo"]!.action, "friendly reminder");
  assert.equal(by["Fern"]!.daysOverdue, 93, "due = invoice date + 30 days when there is no due date");
  assert.match(by["Fern"]!.action, /Michael decides/, "3 reminders sent, over 60 days: his call");
  assert.deepEqual(r.dueSoon.map((i) => i.invoice), ["INV-4"]);
  assert.deepEqual(r.skipped, { paid: 1, noDate: 0, noAmount: 1 });
  assert.equal(r.buckets[""]!["31-60 days"], 0);
  assert.equal(r.buckets[""]!["61-90 days"], 1000);
  assert.equal(r.buckets[""]!["over 90 days"], 60);
  assert.equal(r.buckets[""]!["1-30 days"], 625, "250 + 300 + 75");
  assert.equal(r.buckets[""]!["not yet due"], 90);
});

test("receivables: without a reminders column the stage follows the days late; day-first files are recognised", () => {
  const t = table("Customer,Total,Due\nA,100,15/10/2026\nB,200,20/11/2026\nC,300,01/12/2026\n");
  const r = receivables(t, { asOf: D("2026-12-02") });
  const action = Object.fromEntries(r.chases.map((c) => [c.customer, c.action]));
  assert.deepEqual(action, { A: "final notice", B: "friendly reminder", C: "friendly reminder" });
  assert.ok(r.notes.some((n) => /day first/.test(n)));
  assert.throws(() => receivables(table("name,notes\nx,y\n"), { asOf: 0 }), /No amount column/);
});

// ---------------------------------------------------------------- periods

test("period ranges: last complete week, month, quarter, to date, and N days", () => {
  const wed = D("2026-12-02"); // a Wednesday
  const show = (r: { current: { from: Day; to: Day }; previous: { from: Day; to: Day } }) => [isoDay(r.current.from), isoDay(r.current.to - 1), isoDay(r.previous.from), isoDay(r.previous.to - 1)];
  assert.deepEqual(show(periodRanges(wed, "week")), ["2026-11-23", "2026-11-29", "2026-11-16", "2026-11-22"]);
  assert.deepEqual(show(periodRanges(wed, "week", "to_date")), ["2026-11-30", "2026-12-02", "2026-11-23", "2026-11-25"]);
  assert.deepEqual(show(periodRanges(wed, "week", "last_complete", 0)), ["2026-11-22", "2026-11-28", "2026-11-15", "2026-11-21"], "weeks from Sunday");
  assert.deepEqual(show(periodRanges(wed, "month")), ["2026-11-01", "2026-11-30", "2026-10-01", "2026-10-31"]);
  assert.deepEqual(show(periodRanges(D("2026-03-31"), "month", "to_date")), ["2026-03-01", "2026-03-31", "2026-02-01", "2026-02-28"], "never past the shorter month's end");
  assert.deepEqual(show(periodRanges(D("2026-01-15"), "month")), ["2025-12-01", "2025-12-31", "2025-11-01", "2025-11-30"], "across the year");
  assert.deepEqual(show(periodRanges(wed, "quarter")), ["2026-07-01", "2026-09-30", "2026-04-01", "2026-06-30"]);
  assert.deepEqual(show(periodRanges(wed, 7)), ["2026-11-26", "2026-12-02", "2026-11-19", "2026-11-25"]);
  assert.deepEqual(show(periodRanges(wed, "year")), ["2025-01-01", "2025-12-31", "2024-01-01", "2024-12-31"]);
});

const SALES = [
  "Order date,Product,Total,Qty",
  "2026-11-24,Towels,$100.00,2", "2026-11-25,Sheets,50,1", "2026-11-29,Towels,25,1", // last week: 175
  "2026-11-17,Towels,40,1", "2026-11-20,Pillows,60,3",                                  // week before: 100
  "2026-12-01,Towels,999,9",                                                              // this week: not counted
  "not a date,Towels,1,1",
].join("\n");

test("compare periods: totals now and before with the change, and the biggest movers", () => {
  const c = comparePeriods(table(SALES), { asOf: D("2026-12-02"), period: "week", values: ["Total", "Qty"], by: "Product" });
  assert.equal(c.now.rows, 3);
  assert.equal(c.before.rows, 2);
  assert.deepEqual(c.now.sums, [175, 4]);
  assert.deepEqual(c.before.sums, [100, 4]);
  assert.deepEqual(c.breakdown.map((b) => [b.key, b.now.sums[0], b.before.sums[0]]), [["Towels", 125, 40], ["Pillows", 0, 60], ["Sheets", 50, 0]]);
  assert.equal(c.skipped.noDate, 1);
  const guessed = comparePeriods(table(SALES), { asOf: D("2026-12-02"), period: "week" });
  assert.deepEqual(guessed.valueColumns, ["Total"], "the money column is found by name");
  assert.equal(guessed.dateColumn, "Order date");
});

// ---------------------------------------------------------------- dated slots

test("dated slots: chosen weekdays, times and channels, filled in order", () => {
  const s = dateSlots({ start: D("2026-12-02"), weekdays: [1, 3], times: ["09:00"], channels: ["instagram", "linkedin"], items: ["a", "b", "c", "d", "e"] });
  assert.deepEqual(s.map((x) => [isoDay(x.date), x.channel, x.item]), [
    ["2026-12-02", "instagram", "a"], ["2026-12-02", "linkedin", "b"], ["2026-12-07", "instagram", "c"], ["2026-12-07", "linkedin", "d"], ["2026-12-09", "instagram", "e"],
  ]);
  assert.equal(dateSlots({ start: D("2026-12-02"), weekdays: [5], end: D("2026-12-31"), count: 500 }).length, 4, "every Friday in December");
  assert.throws(() => dateSlots({ start: 0, weekdays: [1], times: ["9am"] }), /HH:MM/);
});

// ---------------------------------------------------------------- the tools

test("the calculator tools read a workspace file, save a new one, never overwrite, and rate their risk honestly", async () => {
  const dir = ws();
  fs.writeFileSync(path.join(dir, "invoices.csv"), INVOICES);
  fs.writeFileSync(path.join(dir, "sales.csv"), SALES);
  const tools = Object.fromEntries(playbookTools({ workspace: dir }).map((t) => [t.name, t]));
  assert.deepEqual(Object.keys(tools), ["receivables_aging", "compare_periods", "plan_dates"]);
  for (const t of Object.values(tools)) assert.equal(t.group, "data");
  const rec = tools.receivables_aging!;
  const out = String(await rec.run(rec.input.parse({ file: "invoices.csv", as_of: "2026-12-02", save_as: "ar.xlsx" }), ctx()));
  assert.match(out, /To chase now \(3/);
  assert.match(out, /Acme Ltd <ap@acme\.test>: friendly reminder; owes 1,250\.00/);
  assert.match(out, /Saved 6 rows/);
  assert.ok(fs.existsSync(path.join(dir, "ar.xlsx")));
  await assert.rejects(() => rec.run(rec.input.parse({ file: "invoices.csv", save_as: "ar.xlsx" }), ctx()), /already exists/);
  assert.equal(rec.riskFor!(rec.input.parse({ file: "invoices.csv" })), "read_only");
  assert.equal(rec.riskFor!(rec.input.parse({ file: "invoices.csv", save_as: "x.csv" })), "reversible");
  assert.equal(rec.riskFor!(rec.input.parse({ file: "../.env" })), "consequential");
  const cmp = tools.compare_periods!;
  const report = String(await cmp.run(cmp.input.parse({ file: "sales.csv", period: "week", as_of: "2026-12-02", by: "Product" }), ctx()));
  assert.match(report, /Now: 2026-11-23 to 2026-11-29\. Before: 2026-11-16 to 2026-11-22/);
  assert.match(report, /Total: 175 now, 100 before, change \+75 \(\+75\.0%\)/);
  assert.match(report, /- Sheets: 50 now, 0 before, new/);
  assert.match(report, /- Pillows: 0 now, 60 before, gone/);
  const plan = tools.plan_dates!;
  const cal = String(await plan.run(plan.input.parse({ start: "2026-12-07", weekdays: ["mon", "thu"], times: ["09:00"], items: ["Tip", "Product"], save_as: "content.csv" }), ctx()));
  assert.match(cal, /2026-12-07 mon 09:00: Tip/);
  assert.match(cal, /2026-12-10 thu 09:00: Product/);
  assert.match(fs.readFileSync(path.join(dir, "content.csv"), "utf8"), /2026-12-10,thu,09:00,,Product,draft/);
  const tomorrow = String(await plan.run(plan.input.parse({ weekdays: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], count: 1 }), ctx()));
  assert.match(tomorrow, /2026-12-03/, "default start is tomorrow");
});

test("data_table categorize: rules by words, first match wins, the rest are Uncategorized", () => {
  const t = table("Date,Description,Amount\n2026-11-01,UBER *TRIP,-23\n2026-11-02,Adobe Creative Cloud,-55\n2026-11-03,Corner Cafe,-8\n");
  const out = apply(t, { op: "categorize", column: "Description", into: "Category", rules: [{ contains: "uber", category: "Travel" }, { contains: "adobe", category: "Software" }, { contains: "cloud", category: "Hosting" }] }, (f) => f);
  assert.deepEqual(out.columns, ["Date", "Description", "Amount", "Category"]);
  assert.deepEqual(out.rows.map((r) => r[3]), ["Travel", "Software", "Uncategorized"]);
  assert.ok(dataTools({ workspace: ws() })[0]!.input.safeParse({ file: "x.csv", steps: [{ op: "categorize", column: "a", into: "b", rules: [{ contains: "x", category: "y" }], default: "Other" }] }).success);
});

// ---------------------------------------------------------------- the playbooks

test("every playbook is a well-formed skill that names only tools that exist in the code base", () => {
  const src = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? src(path.join(dir, e.name)) : e.name.endsWith(".ts") ? [path.join(dir, e.name)] : []));
  const code = src(path.resolve("src")).map((f) => fs.readFileSync(f, "utf8")).join("\n");
  const exists = (name: string) => new RegExp(`name: "${name}"|= "${name}";`).test(code);
  const names = new Set<string>();
  for (const p of PLAYBOOKS) {
    assert.match(p.name, /^[a-z0-9][a-z0-9-]{1,39}$/);
    assert.ok(p.description.length >= 10 && p.description.length <= 200, `${p.name}: description length`);
    assert.ok(p.steps.length >= 20 && p.steps.length <= 4000, `${p.name}: steps length`);
    assert.ok(!names.has(p.name), `duplicate ${p.name}`);
    names.add(p.name);
    for (const tool of new Set(p.steps.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [])) {
      if (["newer_than", "save_as"].includes(tool)) continue; // Gmail search syntax, a tool argument
      assert.ok(exists(tool), `${p.name} names ${tool}, which no code defines`);
    }
  }
});

test("built-in skills include the playbooks, added once and never over Michael's edits", () => {
  const store = createSkillStore(path.join(ws(), "skills.json"));
  seedSkills(store);
  for (const p of PLAYBOOKS) assert.ok(store.get(p.name), `${p.name} seeded`);
  store.save("chase-invoices", "my own way of chasing invoices", "1. call them first, then email");
  seedSkills(store);
  assert.match(store.get("chase-invoices")!.steps, /call them first/);
});

const REQUESTS: Array<[string, string | undefined]> = [
  ["who owes me money?", undefined], // money between people: the book of ADR-0430 answers (GitHub 337)
  ["which customers owe me money?", "chase-invoices"],
  ["who owes me on the open invoices?", "chase-invoices"],
  ["who owes what in receivables.xlsx?", "chase-invoices"],
  ["chase my overdue invoices", "chase-invoices"],
  ["go through the unpaid invoices in invoices.xlsx and remind customers to pay", "chase-invoices"],
  ["go through my customer emails and draft replies", "customer-inbox"],
  ["answer the support inbox", "customer-inbox"],
  ["give me a weekly report on the business", "weekly-business-report"],
  ["how are sales doing this month?", "weekly-business-report"],
  ["find me 20 leads for hotel linen in New Jersey", "find-leads"],
  ["research prospects: boutique hotels in Miami", "find-leads"],
  ["make a content calendar for instagram for December", "content-calendar"],
  ["what should I post on linkedin next week?", "content-calendar"],
  ["clean up my customer list spreadsheet and remove duplicates", "spreadsheet-job"],
  ["write a quote for 200 towels for Acme", "business-document"],
  ["categorize my bank statement transactions", "expense-review"],
  ["where did my money go last month", "expense-review"],
  ["what's the weather tomorrow?", undefined],
  ["play some music", undefined],
  ["send an email to mom saying I'll be late", undefined],
  // E-1910: a word of the job that means something else here.
  ["do you know any good quotes about friendship", undefined],
  ["write an inspirational quote for my caption", undefined],
  ["do a quote from star wars", undefined],
  ["write a love letter to my wife", undefined],
  ["Write a 200-word letter to my neighbour about the fence", undefined],
  ["can u draft a letter of recommendation for my nephew", undefined],
  ["make a joke about invoices", undefined],
  ["write a marriage proposal", undefined],
  ["what books should i check out", undefined],
  ["books like harry potter, short summary", undefined],
  ["how much does it cost to cut my hair", undefined],
  ["how do i merge two sheets in excel", undefined],
  ["fix my excel formula, =sum(range) returns 0", undefined],
  ["write a macro to clean duplicates in the contact sheet", undefined],
  ["need an excel formula to flag overdue invoices", undefined],
  ["remind me to email the invoice tomorow", undefined],
  ["draft an email to customer service about delivery", undefined],
  ["Can you summarize the quarterly report that landed in my email?", undefined],
  ["whats the cost of living in austin, check online", undefined],
  ["create a quote of the day", undefined],
  ["my late grandma left money", undefined],
  // And the job itself, in words close to those.
  ["prepare a quote from the price list for Acme", "business-document"],
  ["write a good quote for 200 towels", "business-document"],
  ["write a letter to our customers about the new prices", "business-document"],
  ["write a letter to the landlord as a word document", "business-document"],
  ["write me a movie quote and then an invoice for dana", "business-document"],
  ["go through the books", "expense-review"],
  ["check my books for march", "expense-review"],
  ["go through the books to find what to cut", "expense-review"],
  ["review which costs we can cut", "expense-review"],
  ["what costs can we cut", "expense-review"],
  ["prepare a quote from last year's prices", "business-document"],
  ["remind me about the books to check in the library", undefined],
  ["what costs more, a cut or a color", undefined],
  ["categorise costs and find what to cut", "expense-review"],
  ["fix the formulas in prices.xlsx, it is my price list", "spreadsheet-job"],
  ["clean up the excel formula column in orders.csv", "spreadsheet-job"],
  // Review 279-2: a real quote keeps its playbook, and with it the hold on sending.
  ["write a quote for the birthday party catering, 40 guests at 25", "business-document"],
  ["draft a quote for a wedding shoot, 1200 total", "business-document"],
  ["write a quote about the roof job for Ms Chen", "business-document"],
  ["prepare the quotes from Tuesday's visits", "business-document"],
  ["how do i look this month, merge the two price lists and tell me", "spreadsheet-job"],
  ["write a quote for the Garcia wedding flowers", "business-document"],
  ["draft a quote for the graduation party tent rental", "business-document"],
  ["do up a quote for the speech coaching package", "business-document"],
  ["prepare a quote for a wall mural", "business-document"],
  ["reply to the support mail", "customer-inbox"],
  ["remind customers to pay", "chase-invoices"],
];

test("Michael's words name the right playbook, and ordinary requests name none", () => {
  for (const [said, want] of REQUESTS) assert.equal(playbookFor(said)?.name, want, said);
});

test("which words ask for a send, a post or a payment", () => {
  assert.equal(wordsAskFor("email", "chase my overdue invoices"), false);
  assert.equal(wordsAskFor("email", "chase my overdue invoices and send the reminders"), true);
  assert.equal(wordsAskFor("email", "reply to the customer emails"), true);
  assert.equal(wordsAskFor("email", "draft replies to the customer emails"), false);
  assert.equal(wordsAskFor("email", "draft a reply to Bob"), false, "a draft is what was asked for");
  assert.equal(wordsAskFor("email", "draft them and send"), true);
  assert.equal(wordsAskFor("email", "don't send anything yet, just prepare them"), false);
  assert.equal(wordsAskFor("email", "email the report to my accountant"), true);
  assert.equal(wordsAskFor("email", "go through my email"), false);
  assert.equal(wordsAskFor("posting", "what should I post on linkedin"), false);
  assert.equal(wordsAskFor("posting", "post them on monday"), true);
  assert.equal(wordsAskFor("spending", "review my expenses"), false);
  assert.equal(wordsAskFor("spending", "pay the Adobe invoice"), true);
});

const send = (earlier: ActionCall["earlier"] = []): ActionCall => ({ tool: "email_send", input: { to: "ap@acme.test", subject: "Invoice INV-1", body: "..." }, risk: "consequential", earlier });

test("the hold: a playbook's send waits for Michael's word; drafts, his own requests and ordinary tasks are not held", () => {
  const said = (...s: string[]) => ({ said: s });
  const held = playbookHold(send(), said("chase my overdue invoices"));
  assert.ok(held, "chasing is drafting, not sending");
  assert.equal(held!.rule, "playbook chase-invoices");
  assert.match(held!.text, /Held, not run: the chase-invoices playbook .* does not send email/);
  assert.equal(playbookHold(send(), said("chase my overdue invoices and send the reminders")), undefined);
  assert.equal(playbookHold({ ...send(), tool: "email_draft" }, said("chase my overdue invoices")), undefined, "a draft is never held");
  assert.equal(playbookHold({ ...send(), tool: "notify_michael" }, said("chase my overdue invoices")), undefined, "telling Michael is never held");
  assert.equal(playbookHold(send(), said("send an email to mom")), undefined, "no playbook: the usual rules decide");
  assert.equal(playbookHold(send(), undefined), undefined, "outside a task (his own panel, an engine): not the playbook's to judge");
  // A playbook the model loaded counts even when his words did not name one.
  const loaded = [{ tool: "use_skill", ok: true, input: { name: "customer-inbox" } }];
  assert.equal(playbookInForce("deal with the stuff from yesterday", loaded)?.name, "customer-inbox");
  assert.ok(playbookHold(send(loaded), said("deal with the stuff from yesterday")));
  assert.equal(playbookHold(send([{ tool: "use_skill", ok: false, input: { name: "customer-inbox" } }]), said("deal with the stuff from yesterday")), undefined, "a failed load is not in force");
  // A scheduled run is judged by its request, which was written from his words when he asked for it.
  assert.ok(playbookHold(send(), { said: [], unattended: "a scheduled task", objective: "Weekly business report for last week" }), "a report goes to Michael, not out");
  assert.equal(playbookHold(send(), { said: [], unattended: "a scheduled task", objective: "Weekly business report for last week; email it to my accountant" }), undefined);
  assert.ok(playbookHold(send(), { said: [], unattended: "a scheduled task", objective: "Chase overdue invoices" }));
  assert.equal(playbookHold(send(), { said: [], unattended: "a scheduled task", objective: "Chase overdue invoices and send the reminders" }), undefined);
  // Posting and paying.
  assert.ok(playbookHold({ tool: "mcp__social__publish_post", input: {}, risk: "consequential" }, said("make a content calendar for instagram")));
  assert.ok(playbookHold({ tool: "pay_invoice", input: {}, risk: "consequential" }, said("review my expenses and find what to cut")));
});

test("the hold comes after the gate it wraps and never loosens it", () => {
  const base = { check: (c: ActionCall) => (c.tool === "blocked_tool" ? { rule: "B1", text: "Not run: rule B1." } : undefined), review: () => "approval mode" };
  let origin: { said: string[] } | undefined = { said: ["chase my overdue invoices"] };
  const gate = withPlaybookHolds(base, () => origin);
  assert.equal(gate.check({ tool: "blocked_tool", input: {}, risk: "consequential" })?.rule, "B1");
  assert.equal(gate.check(send())?.rule, "playbook chase-invoices");
  assert.equal(gate.review?.(send()), "approval mode");
  origin = undefined;
  assert.equal(gate.check(send()), undefined);
});

// E-422 (benchmark 2026-12-13): the expense-review answer led with "$3,634.48", the tool's total 3,694.47 less a $59.99 charge the
// model suspected was a duplicate (its last step was a `calculate`: the arithmetic was right, the judgement was not its to make).
test("expense-review keeps a flagged duplicate in the total and gives the adjusted figure as a second line (E-422)", () => {
  const steps = PLAYBOOKS.find((p) => p.name === "expense-review")!.steps;
  assert.match(steps, /flagged duplicate stays in every total/i);
  assert.match(steps, /every row in the file, never a number you adjusted yourself/);
  assert.match(steps, /without the duplicate: X/);
});
