// How each of IMPEX's own stores is read and put right by "undo that" (E-2232).
import type { ContactStore, Contact } from "../memory/contacts.ts";
import type { ListItem, ListStore } from "../memory/lists.ts";
import type { Skill, SkillStore } from "../memory/skills.ts";
import type { PeopleStore } from "../memory/people.ts";
import { dateName, type InTouch, type KeptDate } from "../shared/people-dates.ts";
import type { Bill, Bills } from "../email/bills.ts";
import type { MemoryItem, MemoryStore } from "../memory/store.ts";
import { nextCron } from "../scheduler/cron.ts";
import { nextRun, type Job, type Schedule } from "../scheduler/store.ts";
import { shownWords } from "../scheduler/words.ts";
import { localWhen, localZone } from "../shared/local-time.ts";
import { isDeepStrictEqual } from "node:util";
import type { Records } from "./changes.ts";

/** Which stores a tool may change. A tool that is not named here is not compared, so what it does by the way is no "change". */
export const TOUCHES: Readonly<Record<string, readonly string[]>> = {
  list_add: ["lists"], list_done: ["lists"], list_clear: ["lists"],
  remember: ["memory"], bring_memory: ["memory"], forget: ["memory"], memory_correct: ["memory"],
  contact_save: ["contacts"], contact_note: ["contacts"], contact_link: ["contacts"], contact_forget: ["contacts"],
  save_skill: ["skills"], delete_skill: ["skills"],
  owed: ["records"], spending: ["records"], habit: ["records"], time_log: ["records"], saved_links: ["records"], journal: ["records"], flashcards: ["cards"],
  schedule_task: ["schedule"], cancel_schedule: ["schedule"], reschedule_reminder: ["schedule", "lists"], followup_set: ["schedule"], email_send: ["schedule"],
  writing_style: ["style"], leave_by: ["schedule", "places"], meeting_keep: ["meetings", "lists"], meeting_notes: ["meetings", "lists"],
  meeting_brief: ["schedule"], obligation_set: ["obligations", "schedule"], important_dates: ["people"], keep_in_touch: ["people", "contacts"],
};

const q = (s: string) => `"${s.replace(/\s+/g, " ").trim().slice(0, 120)}"`;
const without = <T extends object>(x: T, ...keys: Array<keyof T>): Partial<T> => Object.fromEntries(Object.entries(x).filter(([k]) => !keys.includes(k as keyof T))) as Partial<T>;
/** Added, removed or changed, in the past tense. */
const did = (what: string, before: unknown, after: unknown, there = "saved", gone = "removed") => `${what} was ${before === undefined ? there : after === undefined ? gone : "changed"}`;

interface Entry { list: string; index: number; item: ListItem }

export function recordStores(o: { lists: ListStore; memory: MemoryStore; contacts: ContactStore; skills: SkillStore; schedule: Schedule; people: Pick<PeopleStore, "read" | "write">; bills: Pick<Bills, "records" | "putBack">; records?: { undo: Records }; cards?: { undo: Records }; meetings?: { undo: Records }; style?: { undo: Records }; places?: { undo: Records }; now: () => number }): Record<string, Records> {
  const keyed = <T>(items: readonly T[], key: (x: T) => string) => new Map<string, unknown>(items.map((x) => [key(x), x]));
  const touchKey = (t: InTouch) => `touch:${t.ref ?? t.name}`;
  return {
    people: {
      all: () => { const p = o.people.read(); return new Map<string, unknown>([...p.dates.map((d) => [d.id, d] as const), ...p.touch.map((t) => [touchKey(t), t] as const)]); },
      put(key, value) {
        const p = o.people.read(), was = structuredClone(value);
        if (key.startsWith("touch:")) o.people.write({ ...p, touch: [...p.touch.filter((t) => touchKey(t) !== key), ...(was ? [was as InTouch] : [])] });
        else o.people.write({ ...p, dates: [...p.dates.filter((d) => d.id !== key), ...(was ? [was as KeptDate] : [])] });
      },
      same: (a, b) => isDeepStrictEqual(without(a as KeptDate & InTouch, "told", "twice"), without(b as KeptDate & InTouch, "told", "twice")),
      words: (a, b) => { const x = (b ?? a) as KeptDate | InTouch; return "everyDays" in x ? did(`Keeping in touch with ${q(x.name)}`, a, b, "set up", "ended") : did(q(dateName(x)), a, b); },
    },
    obligations: {
      all: () => o.bills.records(),
      put: (key, value) => o.bills.putBack(key, structuredClone(value)),
      same: (a, b) => isDeepStrictEqual(without(a as Bill, "told"), without(b as Bill, "told")),
      words: (a, b) => { const x = (b ?? a) as Bill; return x.id === undefined ? did(`"Nothing from ${x.merchant.slice(0, 60)}"`, a, b, "set", "lifted") : did(`${q(x.merchant)} among what is due`, a, b, "added", "taken off"); },
    },
    ...(o.records ? { records: o.records.undo } : {}), ...(o.cards ? { cards: o.cards.undo } : {}), ...(o.meetings ? { meetings: o.meetings.undo } : {}), ...(o.style ? { style: o.style.undo } : {}), ...(o.places ? { places: o.places.undo } : {}),
    lists: {
      all: () => keyed(o.lists.entries(), (e) => JSON.stringify([e.list, e.item.added, e.item.text])),
      put(key, value) {
        const [list, added, text] = JSON.parse(key) as [string, string, string], e = value as Entry | undefined;
        o.lists.putEntry({ list, added, text }, e && { index: e.index, item: structuredClone(e.item) });
      },
      // Its place moves when another item goes, and what he was told about it is no change of his.
      same: (a, b) => isDeepStrictEqual(without((a as Entry).item, "told"), without((b as Entry).item, "told")),
      words(a, b) {
        const x = (b ?? a) as Entry, was = a as Entry | undefined, is = b as Entry | undefined, name = `the ${x.list} list`;
        return was && is && was.item.done !== is.item.done ? `${q(x.item.text)} was ${is.item.done ? "ticked off" : "opened again"} on ${name}`
          : `${did(q(x.item.text), a, b, "put", "taken")} ${a === undefined ? "on" : b === undefined ? "off" : "on"} ${name}`;
      },
    },
    memory: {
      all: () => keyed(o.memory.list(), (m) => m.id),
      put(key, value) { if (value === undefined) o.memory.remove(key); else o.memory.putBack(structuredClone(value) as MemoryItem); },
      same: (a, b) => isDeepStrictEqual(without(a as MemoryItem, "updatedAt", "confirmedAt", "confidence"), without(b as MemoryItem, "updatedAt", "confirmedAt", "confidence")),
      words: (a, b) => did(`The note ${q(((b ?? a) as MemoryItem).text)}`, a, b, "saved", "forgotten"),
    },
    contacts: {
      all: () => keyed(o.contacts.list(), (c) => c.id),
      put(key, value) { if (value === undefined) o.contacts.remove(key); else o.contacts.putBack(structuredClone(value) as Contact); },
      same: (a, b) => isDeepStrictEqual(without(a as Contact, "updatedAt"), without(b as Contact, "updatedAt")),
      words: (a, b) => did(`The contact ${q(((b ?? a) as Contact).name)}`, a, b),
    },
    skills: {
      all: () => keyed(o.skills.list(), (s) => s.name),
      put(key, value) { if (value === undefined) o.skills.remove(key); else o.skills.putBack(structuredClone(value) as Skill); },
      same: (a, b) => (a as Skill).steps === (b as Skill).steps && (a as Skill).description === (b as Skill).description,
      words: (a, b) => did(`The skill ${q(((b ?? a) as Skill).name)}`, a, b),
    },
    schedule: {
      all: () => keyed(o.schedule.list(), (j) => j.id),
      put(key, value) {
        if (value === undefined) { o.schedule.cancel(key); return; }
        const job = structuredClone(value) as Job, due = Date.parse(job.nextRunAt), now = o.now();
        if (due <= now) {
          const next = job.cron ? nextCron(job.cron, now) : nextRun(due, job.repeat, now, job.everyMs);
          if (next === undefined) throw new Error(`${q(shownWords(job.message ?? job.objective))} was for ${localWhen(due, localZone())}, which has passed, so it was not set again. Tell me when ${job.mail ? "it should go out" : "to remind you"}.`);
          job.nextRunAt = new Date(next).toISOString();
        }
        o.schedule.putBack(job);
      },
      over(x) {
        const j = x as Job, due = Date.parse(j.nextRunAt);
        return j.repeat !== "none" || j.cron || j.everyMs || j.trigger || due > o.now() ? undefined
          : `${q(shownWords(j.message ?? j.objective))} was for ${localWhen(due, localZone())}, which has passed: ${j.mail ? "what went out then cannot be called back" : "there is nothing left to take back"}.`;
      },
      // A repeating one moves on by itself; what it reported and how often it was tried is no change of his.
      same(a, b) {
        const own = (j: Job) => [j.objective, j.message, j.mail, j.check, j.repeat, j.everyMs, j.cron, j.trigger, j.movedFrom, j.repeat === "none" && !j.cron && !j.everyMs ? j.nextRunAt : ""];
        return isDeepStrictEqual(own(a as Job), own(b as Job));
      },
      words(a, b) {
        const j = (b ?? a) as Job, when = (x: Job) => localWhen(Date.parse(x.nextRunAt), localZone());
        const what = `${q(shownWords(j.message ?? j.objective))}`;
        return a === undefined ? `${what} was scheduled for ${when(j)}` : b === undefined ? `${what} (${when(j)}) was cancelled` : `${what} was moved from ${when(a as Job)} to ${when(j)}`;
      },
    },
  };
}
