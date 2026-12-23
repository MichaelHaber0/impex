// The playbooks' exact calculators as tools (ADR-0101): who owes what and what to send them, this period against the
// last, and a dated plan. They read a table file and, when asked, write a new one; they never send, pay or contact
// anyone. In the data group, so they load with data_table (the playbooks name that group).
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { GIVE_ITS_PATH } from "../shared/reply-files.ts";
import type { Risk, Tool } from "../tools/registry.ts";
import { DATA_GROUP, inWorkspace, loadTable, noTableFile, saveTable, type Table } from "../tools/builtin/data.ts";
import { isSensitivePath } from "../tools/builtin/pc.ts";
import { comparePeriods, comparisonText, dateSlots, dayInput, receivables, receivablesTable, receivablesText, slotsTable, today, WEEKDAYS, type Day } from "./math.ts";

const fileArg = z.string().min(1).max(500).describe("A .csv, .tsv, .xlsx, .json or .jsonl file (relative paths are in IMPEX's workspace).");
const saveArg = z.string().max(500).optional().describe("Also save the result as a new .csv, .xlsx or .json file.");
const dateArg = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");

export function playbookTools(opts: { workspace: string; timeZone?: () => string | undefined }): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const resolve = (f: string) => inWorkspace(opts.workspace, f);
  const asOf = (given: string | undefined, nowMs: number): Day => (given ? dayInput(given) : today(nowMs, opts.timeZone?.()));
  const riskOf = (files: Array<string | undefined>, writes: string | undefined): Risk =>
    files.some((f) => f !== undefined && isSensitivePath(resolve(f))) ? "consequential" : writes ? "reversible" : "read_only";
  const read = (file: string, sheet?: string): Table => {
    const f = resolve(file);
    if (!fs.existsSync(f)) throw noTableFile(f);
    return loadTable(f, sheet).table;
  };
  const save = (t: Table, file: string, overwrite?: boolean): string => {
    const out = resolve(file);
    if (fs.existsSync(out) && !overwrite) throw new Error(`${out} already exists; set overwrite to replace it, or pick another name.`);
    saveTable(t, out);
    return `Saved ${t.rows.length} rows to ${out}. ${GIVE_ITS_PATH}`;
  };

  const recInput = z.object({
    file: fileArg,
    sheet: z.string().max(100).optional(),
    as_of: dateArg.optional().describe("The day to age invoices on (default today)."),
    terms_days: z.number().int().min(0).max(365).optional().describe("Payment terms when the file has no due date: due = invoice date + this (default 30)."),
    min_days_between: z.number().int().min(1).max(90).optional().describe("Never remind the same customer twice within this many days (default 7)."),
    stages: z.array(z.object({ after: z.number().int().min(1).max(3650), step: z.string().min(2).max(120) }).strict()).min(1).max(8).optional()
      .describe("Days overdue at which each reminder is due (default 1 friendly, 15 firm, 30 final notice, 60 Michael decides)."),
    columns: z.object({
      invoice: z.string(), customer: z.string(), email: z.string(), amount: z.string(), balance: z.string(), paid_amount: z.string(), due: z.string(),
      issued: z.string(), status: z.string(), paid_on: z.string(), last_reminder: z.string(), reminders_sent: z.string(), currency: z.string(),
    }).partial().strict().optional().describe("Column names, only when the headers are unusual (they are found by name otherwise)."),
    day_first: z.boolean().optional().describe("Dates like 03/04/2026 are 3 April (default: worked out from the file, else month first)."),
    save_as: saveArg,
    overwrite: z.boolean().optional(),
  }).strict();
  const receivablesTool: Tool<z.infer<typeof recInput>> = {
    name: "receivables_aging",
    description:
      "Unpaid invoices from a spreadsheet or export: what each customer owes, how late, aging buckets, and the next reminder each is due (friendly, firm, final, or Michael decides), " +
      "one per customer, never two within a week. Exact date and money arithmetic. It sends nothing: write the reminders with email_draft.",
    risk: "read_only",
    riskFor: (i) => riskOf([i.file, i.save_as], i.save_as),
    group: DATA_GROUP,
    input: recInput,
    async run(i, ctx) {
      const r = receivables(read(i.file, i.sheet), {
        asOf: asOf(i.as_of, ctx.now()),
        ...(i.terms_days !== undefined ? { termsDays: i.terms_days } : {}),
        ...(i.min_days_between !== undefined ? { minDaysBetween: i.min_days_between } : {}),
        ...(i.stages ? { stages: i.stages } : {}),
        ...(i.columns ? { columns: i.columns } : {}),
        ...(i.day_first !== undefined ? { dayFirst: i.day_first } : {}),
      });
      return [receivablesText(r), ...(i.save_as ? [save(receivablesTable(r), i.save_as, i.overwrite)] : [])].join("\n");
    },
  };

  const cmpInput = z.object({
    file: fileArg,
    sheet: z.string().max(100).optional(),
    period: z.union([z.enum(["day", "week", "month", "quarter", "year"]), z.number().int().min(1).max(3660)]).describe('"week", "month", ... or a number of days.'),
    which: z.enum(["last_complete", "to_date"]).optional().describe("last_complete (default): the last whole period against the one before. to_date: this period so far against the same days of the last one."),
    as_of: dateArg.optional().describe("Default today."),
    date: z.string().max(200).optional().describe("The date column (found by name otherwise)."),
    values: z.array(z.string().max(200)).max(6).optional().describe("Columns to add up, e.g. ['Total','Quantity'] (found by name otherwise; none: rows are counted)."),
    by: z.string().max(200).optional().describe("A column to break the first value down by (product, customer, category, channel)."),
    week_start: z.enum(WEEKDAYS).optional().describe("Default mon."),
    day_first: z.boolean().optional(),
    top: z.number().int().min(1).max(50).optional().describe("How many categories to list (default 10, biggest changes first)."),
  }).strict();
  const compareTool: Tool<z.infer<typeof cmpInput>> = {
    name: "compare_periods",
    description:
      "This week against last week (or month, quarter, year, N days) from any table with dates: row counts and totals now and before, the change and percent, and the biggest movers by a category. " +
      "Exact; use it for every business report, KPI or 'how are sales doing' question instead of adding up by hand.",
    risk: "read_only",
    riskFor: (i) => riskOf([i.file], undefined),
    group: DATA_GROUP,
    input: cmpInput,
    async run(i, ctx) {
      const c = comparePeriods(read(i.file, i.sheet), {
        asOf: asOf(i.as_of, ctx.now()),
        period: i.period,
        ...(i.which ? { which: i.which } : {}),
        ...(i.week_start ? { weekStart: WEEKDAYS.indexOf(i.week_start) } : {}),
        ...(i.date !== undefined ? { date: i.date } : {}),
        ...(i.values ? { values: i.values } : {}),
        ...(i.by !== undefined ? { by: i.by } : {}),
        ...(i.day_first !== undefined ? { dayFirst: i.day_first } : {}),
        ...(i.top !== undefined ? { top: i.top } : {}),
      });
      return comparisonText(c);
    },
  };

  const slotInput = z.object({
    start: dateArg.optional().describe("First day (default tomorrow)."),
    end: dateArg.optional().describe("Last day; default: as many slots as items (or 8)."),
    weekdays: z.array(z.enum(WEEKDAYS)).min(1).max(7).describe("e.g. ['mon','wed','fri']."),
    times: z.array(z.string().regex(/^\d{2}:\d{2}$/)).max(6).optional().describe("24-hour times on each of those days, e.g. ['09:00']."),
    channels: z.array(z.string().min(1).max(60)).max(10).optional().describe("Each slot is repeated per channel (instagram, linkedin, newsletter)."),
    items: z.array(z.string().min(1).max(500)).max(500).optional().describe("Filled into the slots in order: post ideas, customers to call, tasks."),
    count: z.number().int().min(1).max(500).optional(),
    save_as: saveArg,
    overwrite: z.boolean().optional(),
  }).strict();
  const slotsTool: Tool<z.infer<typeof slotInput>> = {
    name: "plan_dates",
    description: "Spread items over real dates: the chosen weekdays and times from a start day, per channel. For a content calendar, a posting plan, a call list or a follow-up rota. Saves it as a spreadsheet; publishes and schedules nothing.",
    risk: "read_only",
    riskFor: (i) => riskOf([i.save_as], i.save_as),
    group: DATA_GROUP,
    input: slotInput,
    async run(i, ctx) {
      const start = i.start ? dayInput(i.start) : today(ctx.now(), opts.timeZone?.()) + 1;
      const end = i.end ? dayInput(i.end) : undefined;
      if (end !== undefined && end < start) throw new Error("end is before start.");
      const slots = dateSlots({
        start, weekdays: i.weekdays.map((d) => WEEKDAYS.indexOf(d)),
        ...(i.times ? { times: i.times } : {}), ...(i.channels ? { channels: i.channels } : {}), ...(i.items ? { items: i.items } : {}),
        ...(i.count !== undefined ? { count: i.count } : end !== undefined ? { count: 500 } : {}),
        ...(end !== undefined ? { end } : {}),
      });
      const t = slotsTable(slots);
      const lines = [`${slots.length} slots${slots.length ? ` from ${t.rows[0]![0]} to ${t.rows.at(-1)![0]}` : ""}:`, ...t.rows.slice(0, 60).map((r) => `- ${r[0]} ${r[1]}${r[2] ? ` ${r[2]}` : ""}${r[3] ? ` [${r[3]}]` : ""}: ${r[4] ?? "(open)"}`)];
      if (t.rows.length > 60) lines.push(`(${t.rows.length - 60} more in the file.)`);
      if (i.items && i.items.length > slots.length) lines.push(`${i.items.length - slots.length} items did not fit: add days, times or an end date.`);
      if (i.save_as) lines.push(save(t, i.save_as, i.overwrite));
      return lines.join("\n");
    },
  };

  return [receivablesTool, compareTool, slotsTool];
}
