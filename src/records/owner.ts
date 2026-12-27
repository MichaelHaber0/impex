// The owner's own book of dated entries (ADR-0430): data/records.json, one for all his channels.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { keptPrivate, showsKept } from "../models/private-data.ts";
import type { Schedule } from "../scheduler/store.ts";
import { jsonFile } from "../shared/json-store.ts";
import { localZone } from "../shared/local-time.ts";
import { storeArtifact } from "../tools/builtin/artifacts.ts";
import { toCsv } from "../tools/builtin/data.ts";
import type { Tool } from "../tools/registry.ts";
import type { Records } from "../undo/changes.ts";
import { dayAt, emptyBook, nudgesDue, nudgeText, readBook, sayDay, sayGoal, sayMoney, siteOf, type Book, type Budget, type Entry, type Habit } from "./book.ts";
import { recordTools, type Keeper } from "./tools.ts";

export const RECORDS_GROUP = "records", RECORDS_DESCRIPTION = "money owed, spending, habits, hours, saved links, journal";

/** That a habit was asked about is no change of his, and neither is the time of a change. */
const sameRow = (a: unknown, b: unknown): boolean => { const bare = (x: unknown) => ({ ...(x as object), told: undefined, changed: undefined }); return isDeepStrictEqual(bare(a), bare(b)); };

export function createRecords(file: string, now: () => number, warn?: (detail: string) => void) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const disk = jsonFile<Book>(file, { holds: "records", indent: 1, mode: 0o600, ...(warn ? { warn } : {}), parse: readBook, empty: emptyBook });
  // Read anew for every call: what another IMPEX process wrote meanwhile stays, and a call that is refused half way leaves nothing behind.
  const load = (): Book => structuredClone(disk.read()), save = (b: Book) => {
    const was = disk.read(), stamp = <T extends { changed?: number }>(list: T[], before: T[], key: (x: T) => string, dated: boolean) => {
      const old = new Map(before.map((x) => [key(x), x]));
      for (const x of list) { const o = old.get(key(x)); if (o ? !sameRow(o, x) : !dated) x.changed = now(); }
    };
    stamp(b.entries, was.entries, (e) => e.id, true); // a new entry has its time in `at`
    stamp(b.budgets, was.budgets, (x) => x.sort, false);
    stamp(b.habits, was.habits, (h) => h.name, false);
    disk.write(b);
  };
  const words = (key: string, x: unknown): string => {
    const today = dayAt(now(), localZone());
    if (key.startsWith("budget:")) { const b = x as Budget; return `The limit of ${sayMoney(b.cents, b.currency)} a month ${b.sort === "all" ? "in all" : `for ${b.sort}`}`; }
    if (key.startsWith("habit:")) { const h = x as Habit; return `The habit "${h.name}" (${sayGoal(h)})`; }
    const e = x as Entry, name = e.foreign ? siteOf(e.url ?? "") : e.text, about = name ? ` (${name.replace(/\s+/g, " ").slice(0, 100)})` : ""; // a title others wrote is not read back as his
    if (e.kind === "debt") return `${e.way === "to_me" ? `What ${e.who} owes you` : `What you owe ${e.who}`}, ${sayMoney(e.cents!, e.currency!)}${about},`;
    if (e.kind === "money") return `${sayMoney(e.cents!, e.currency!)} for ${e.sort}${about}, ${sayDay(e.on, today)},`;
    if (e.kind === "habit") return `"${e.text}" on ${sayDay(e.on, today)}`;
    if (e.kind === "time") return `Time on ${e.text}, ${sayDay(e.on, today)},`;
    return `${e.kind === "link" ? "The saved link" : `The journal entry of ${sayDay(e.on, today)}`}${about}`;
  };
  /** Every entry, limit and habit by its key, for "undo that" (ADR-0418). */
  const undo: Records = {
    all: () => { const b = load(); return new Map<string, unknown>([...b.entries.map((e) => [e.id, e] as const), ...b.budgets.map((x) => [`budget:${x.sort}`, x] as const), ...b.habits.map((h) => [`habit:${h.name}`, h] as const)]); },
    put(key, value) {
      const b = load(), v = structuredClone(value), into = <T>(list: T[], is: (x: T) => boolean): T[] => { const at = list.findIndex(is); return v === undefined ? list.filter((x) => !is(x)) : at < 0 ? [...list, v as T] : list.with(at, v as T); };
      if (key.startsWith("budget:")) b.budgets = into(b.budgets, (x) => `budget:${x.sort}` === key);
      else if (key.startsWith("habit:")) b.habits = into(b.habits, (x) => `habit:${x.name}` === key);
      else b.entries = into(b.entries, (x) => x.id === key);
      save(b);
    },
    same: sameRow,
    words: (a, b) => { const x = b ?? a, key = "kind" in (x as object) ? "" : "from" in (x as object) ? "habit:" : "budget:"; return `${words(key, x)} was ${a === undefined ? "written down" : b === undefined ? "deleted" : "changed"}`; },
  };
  return { load, save, undo, entries: (): Entry[] => disk.read().entries };
}
export type RecordStore = ReturnType<typeof createRecords>;

export function ownerRecordTools(store: RecordStore, o: { dataDir: string }): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const keeper: Keeper = {
    load: store.load, save: store.save, zone: () => localZone(), dayZone: () => localZone(),
    said: (ctx) => ctx.said ?? "", tainted: (ctx) => ctx.tainted === true,
    marks: (text) => keptPrivate(text), shows: (es) => showsKept(...es),
    wrap: (text) => ({ text, outside: true }),
    file(name, table) {
      const { path: at } = storeArtifact(o.dataDir, { name, bytes: Buffer.from(toCsv(table)), contentType: "text/csv", tenant: "owner" });
      return { text: `[${name}](${at}) with ${table.rows.length} row${table.rows.length === 1 ? "" : "s"}. It opens in Excel, Numbers and Google Sheets.`, artifact: { name, path: at } };
    },
    noDebts: "If he means unpaid invoices of customers, use the chase-invoices playbook (use_skill).",
  };
  return recordTools(keeper).map((t) => ({ ...t, group: RECORDS_GROUP }));
}

/** A habit with a time that is not done yet goes out as a reminder does (ADR-0422), once a day. */
export function sayHabitNudges(store: RecordStore, schedule: Pick<Schedule, "add">, now: number): void {
  const b = store.load(), zone = localZone(), due = nudgesDue(b, now, zone);
  if (!due.length) return;
  const today = dayAt(now, zone), text = nudgeText(due);
  // The same id for the same text: if this process ends before it is written down as said, it does not come twice.
  const id = `j_habit_${createHash("sha256").update(`${today}|${due.map((h) => h.name).join("|")}`).digest("hex").slice(0, 16)}`;
  schedule.add({ id, objective: `Remind Michael: ${text}`, message: text, at: now, repeat: "none" });
  for (const h of due) h.told = today;
  store.save(b);
}
