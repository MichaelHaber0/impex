// The book of dated entries (ADR-0430) for a public account: the same six tools as the owner's IMPEX, over one sealed row of the
// account's own (PlanDesk keeps it, because its one timer also asks about habits). Another account's row does not open.
import type { Tool } from "../tools/registry.ts";
import { toCsv, type Table } from "../tools/builtin/data.ts";
import { RECORD_TOOLS, recordTools, type Keeper } from "../records/tools.ts";
import type { Book, Entry, Kind } from "../records/book.ts";
import { safeName, sheetOf, type TurnFiles } from "./files.ts";
import type { PlanDesk } from "./plans.ts";
import type { WebTurn } from "./web.ts";

/** What one account may keep: some thousands of entries. */
export const RECORDS_MOST = 400_000;
const NAMES: Record<Kind, string> = { debt: "who owes whom", money: "your spending", habit: "your habits", time: "your hours", link: "your saved links", journal: "your journal" };
/** What is in it, for "forget everything", which leaves it like the to-do list. */
export function keptIn(read: () => Book | undefined): string[] {
  let b: Book | undefined;
  try { b = read(); } catch { return ["what you keep track of here"]; }
  return !b ? [] : (Object.keys(NAMES) as Kind[]).filter((k) => b!.entries.some((e) => e.kind === k) || (k === "habit" && b!.habits.some((h) => !h.gone)) || (k === "money" && b!.budgets.length > 0)).map((k) => NAMES[k]);
}

/** Only looking: what such a call did is no proof that something was written down. */
export function onlyLooks(name: string, input: unknown): boolean {
  if (name === "edit_pdf") return (input as { action?: unknown } | undefined)?.action === "fields";
  if (name === "flashcards") return ["decks", "cards", "export"].includes(String((input as { action?: unknown } | undefined)?.action));
  if (!(RECORD_TOOLS as readonly string[]).includes(name) && name !== "important_dates" && name !== "keep_in_touch" && name !== "meeting_notes") return false;
  const i = (input ?? {}) as { action?: unknown; amount?: unknown };
  return i.action === "show" || i.action === "now" || (i.action === "budget" && i.amount === undefined);
}

export function publicRecordTools(o: { account: string; desk: PlanDesk; userText: string; asked?: string | undefined; files: TurnFiles; web: Pick<WebTurn, "tainted" | "wrap" | "addPrivate"> }): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const { account, desk, web } = o;
  const keeper: Keeper = {
    load: () => desk.book(account), save: (b) => desk.keep(account, b), most: RECORDS_MOST,
    zone: () => desk.zone(account), dayZone: () => desk.dayZone(account) ?? "UTC",
    said: () => o.userText, asked: () => o.asked, tainted: () => web.tainted,
    // The web tools have to know what a result here may name: none of it goes out in a search (E-2243).
    shows: (es: readonly Entry[]) => web.addPrivate(es.map((e) => [e.text, e.who, e.sort, e.note, ...(e.tags ?? [])].filter(Boolean).join(" ")).join("\n")),
    wrap: (text) => { web.tainted = true; return web.wrap("the user's saved links", text); },
    file(name, table) {
      const base = name.replace(/\.csv$/, ""), t = table as Table;
      if (!/\bcsv\b/i.test(o.userText)) return o.files.add(sheetOf(t, base));
      const text = toCsv(t);
      return o.files.add({ name: safeName(base, "csv"), mime: "text/csv", bytes: Buffer.from(text), text });
    },
  };
  // The desk's clock, so that days and the timer are of one time.
  return recordTools(keeper).map((t) => ({ ...t, run: (input: unknown, ctx: Parameters<typeof t.run>[1]) => t.run(input, { ...ctx, now: () => desk.now() }) }));
}
