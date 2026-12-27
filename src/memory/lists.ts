// Lists (ADR-0056): Michael's to-dos, groceries and any other list, kept in data/lists.json and shared by every
// channel ("add milk to my grocery list" on Telegram, "what's on my to-do list?" by voice, /list in a chat).
import fs from "node:fs";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import path from "node:path";
import { z } from "zod";
import { keptPrivate, showsKept } from "../models/private-data.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool, ToolContext } from "../tools/registry.ts";
import { currentTaskOrigin } from "../brain/initiative.ts";
import { alike, nearest } from "../shared/typos.ts";
import { dayAt, dueNotice, isLate, momentsOf, parseDue, sayDue, type Dated, type Due } from "../shared/due.ts";
import { localWhen, localZone } from "../shared/local-time.ts";
import { heAsksTo } from "../shared/asks-change.ts";
import { meantBy as whichOne } from "../shared/which-one.ts";

export interface ListItem { text: string; done: boolean; added: string; due?: string; /** Written by a task that held his private business data (E-1498). */ private?: true;
  /** The day `due` names, worked out when it was added; null: none, or it came out of what others wrote, which sets no reminder (ADR-0422). */ on?: Due | null;
  /** So many days before it he is told; 1 when he did not say. When the last text about it went out, and until when he put it off. */ lead?: number; told?: number; again?: number }
type Lists = Record<string, ListItem[]>;

const norm = (name: string) => name.trim().toLowerCase().replace(/\s+list$/, "").replace(/[^a-z0-9 -]/g, "").trim() || "to-do";
const ALIASES: Record<string, string> = { todo: "to-do", todos: "to-do", "to do": "to-do", tasks: "to-do", task: "to-do", grocery: "groceries", shopping: "groceries" };
const key = (name: string) => ALIASES[norm(name)] ?? norm(name);

export function createLists(file: string, warn?: (detail: string) => void) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Missing: first use. Damaged: kept aside and the last good copy restored (S-09, src/shared/json-store.ts).
  const disk = jsonFile<Lists>(file, { holds: "lists", indent: 2, ...(warn ? { warn } : {}), parse: (data) => objectOf(data) as Lists, empty: () => ({}) });
  const lists: Lists = disk.read();
  const save = () => disk.write(lists);
  /** What an open item with a day is reminded of. Those from before ADR-0422 have the words only: read as of the day they were written, and never when that day is over already. */
  const dated = (i: ListItem, now: number, zone: string): Dated | undefined => {
    if (i.done || !i.due || i.on === null) return undefined;
    const since = Date.parse(i.added), due = i.on ?? parseDue(i.due, since, zone);
    return !due || (!i.on && i.told === undefined && isLate(due, now, zone)) ? undefined : { due, since, ...(i.told === undefined ? {} : { told: i.told }), ...(i.again === undefined ? {} : { again: i.again }), ...(i.lead === undefined ? {} : { lead: i.lead }) };
  };
  const open = (now: number, zone: string) => Object.values(lists).flat().flatMap((item) => { const d = dated(item, now, zone); return d ? [{ item, d }] : []; });
  const find = (items: ListItem[], what: string) => {
    const w = what.trim().toLowerCase();
    const n = Number(w);
    if (Number.isInteger(n) && n >= 1 && n <= items.length) return n - 1;
    const exact = items.findIndex((i) => i.text.toLowerCase() === w);
    return exact >= 0 ? exact : items.findIndex((i) => i.text.toLowerCase().includes(w));
  };
  /** The list he means: a mistyped name is the list that is there ("grocreies"), not a second one (E-1534). */
  const meantBy = (name: string): string => {
    const k = key(name);
    if (Object.hasOwn(lists, k)) return k;
    const near = nearest(k, Object.keys(lists));
    const usual = new Set([...Object.keys(ALIASES), ...Object.values(ALIASES)].filter((a) => nearest(k, [a])).map(key));
    return near ?? (usual.size === 1 ? [...usual][0]! : k);
  };
  return {
    meantBy,
    names: () => Object.keys(lists).filter((k) => lists[k]!.length),
    has: (name: string) => Object.hasOwn(lists, key(name)),
    /** What there is to say about to-dos now: one text for all of them. `said` writes down that it went out. */
    dueNow(now: number, zone = localZone()): { text: string; key: string; private?: true; said(): void } | undefined {
      const ready = open(now, zone).filter(({ d }) => momentsOf(d, zone).some((t) => t <= now));
      if (!ready.length) return undefined;
      return {
        text: dueNotice(ready.map(({ item, d }) => ({ text: item.text, due: d.due })), now, zone), key: ready.map(({ item, d }) => `${item.added}|${item.text}|${d.told ?? 0}`).join("\n"), ...(ready.some(({ item }) => item.private) ? { private: true as const } : {}),
        said() { for (const { item } of ready) { item.told = now; if (item.again !== undefined && item.again <= now) delete item.again; } save(); },
      };
    },
    /** When he is told about an item, for the answer to "add ...". */
    moments: (item: ListItem, now: number, zone = localZone()): number[] => { const d = dated(item, now, zone); return d ? momentsOf(d, zone).filter((t) => dayAt(t, zone) <= d.due.day) : []; },
    /** The items the last text was about, if it came within a day. */
    lastTold(now: number): { at: number; items: ListItem[] } | undefined {
      const told = Object.values(lists).flat().filter((i) => !i.done && i.told !== undefined && i.told > now - 86_400_000), at = Math.max(...told.map((i) => i.told!));
      return told.length ? { at, items: told.filter((i) => i.told === at) } : undefined;
    },
    /** Open to-dos with a day that these words mean. */
    datedAs: (words: string, now: number): ListItem[] => whichOne(words, open(now, localZone()).map((x) => x.item), (i) => i.text),
    /** Nothing is said about these before `at`. */
    putOff(items: readonly ListItem[], at: number): void { for (const i of items) i.again = at; save(); },
    late: (i: ListItem, now: number): boolean => { const d = dated(i, now, localZone()); return d !== undefined && isLate(d.due, now, localZone()); },
    /** Is this item open on that list, with a day? */
    dated: (name: string, text: string): boolean => (lists[meantBy(name)] ?? []).some((i) => !i.done && i.due !== undefined && i.text.toLowerCase() === text.trim().toLowerCase()),
    add(name: string, items: string[], due?: string, how: { on?: Due | null; lead?: number } = {}) {
      const k = meantBy(name), fresh = !Object.hasOwn(lists, k);
      const list = (lists[k] ??= []);
      const added: string[] = [];
      for (const t of items.map((x) => x.trim()).filter(Boolean)) {
        const there = list.find((i) => !i.done && i.text.toLowerCase() === t.toLowerCase());
        // The same thing with a day now, or another one: that one is changed.
        if (there && due && due !== there.due) { delete there.told; delete there.again; delete there.lead; Object.assign(there, { due, added: new Date().toISOString(), ...how }); added.push(t); }
        if (there) continue;
        list.push({ text: t, done: false, added: new Date().toISOString(), ...(due ? { due, ...how } : {}), ...keptPrivate(t) });
        added.push(t);
      }
      save();
      return { list: k, added, fresh };
    },
    done(name: string, what: string, remove = false) {
      const list = lists[remove ? key(name) : meantBy(name)] ?? [];
      let at = find(list, what);
      // "Got the mlik" ticks off the milk. What is deleted is only what he named.
      if (at < 0 && !remove) { const near = nearest(what, list.filter((i) => !i.done).map((i) => i.text)); at = near === undefined ? -1 : list.findIndex((i) => !i.done && i.text === near); }
      if (at < 0) return undefined;
      const item = list[at]!;
      if (remove) list.splice(at, 1);
      else item.done = true;
      save();
      showsKept(item);
      return item.text;
    },
    clear(name: string, onlyDone = true) {
      const k = key(name);
      const before = lists[k]?.length ?? 0;
      if (onlyDone) lists[k] = (lists[k] ?? []).filter((i) => !i.done);
      else delete lists[k];
      save();
      return before - (lists[k]?.length ?? 0);
    },
    show(name?: string): string {
      const names = name ? [meantBy(name)] : Object.keys(lists).filter((k) => lists[k]!.length);
      if (!names.length) return "No lists yet.";
      return names.map((k) => {
        const items = lists[k] ?? [];
        if (!items.length) return `${k}: empty`;
        showsKept(...items);
        return `${k}:\n${items.map((i, n) => `${n + 1}. ${i.done ? "✓ " : ""}${i.text}${i.due ? i.on ? ` (${!i.done && isLate(i.on, Date.now(), localZone()) ? "overdue, " : ""}due ${sayDue(i.on, Date.now(), localZone())})` : ` (by ${i.due})` : ""}`).join("\n")}`;
      }).join("\n\n");
    },
    /** Every item with its place, and the way to put one back or take one away (undo, E-2232). */
    entries: (): Array<{ list: string; index: number; item: ListItem }> => Object.entries(lists).flatMap(([list, items]) => items.map((item, index) => ({ list, index, item }))),
    putEntry(was: { list: string; added: string; text: string }, to?: { index: number; item: ListItem }): void {
      const items = (lists[was.list] ??= []), at = items.findIndex((i) => i.added === was.added && i.text === was.text);
      if (at >= 0) items.splice(at, 1, ...(to ? [to.item] : []));
      else if (to) items.splice(Math.min(to.index, items.length), 0, to.item);
      save();
    },
    items(name: string): ListItem[] {
      const k = key(name);
      return lists[k] ?? [];
    },
    all: (): ListItem[] => Object.values(lists).flat(),
  };
}
export type ListStore = ReturnType<typeof createLists>;

/** "Delete bread from my list", "take the milk off", "get rid of the eggs": it is to go, not to be ticked off. */
const TO_GO = /\b(?:delete|remove|erase|drop|scratch|get rid of|take\b[^.!?\n]{1,80}\boff)\b/i, TICKS = /\b(?:tick|check|cross|mark|done|got|bought|finished|did)\b/i;
/** His newest message says that this item is to go (E-2217, GitHub 334): a small model left out `remove`, ticked it off and told him it was deleted. */
function wantsItGone(item: string): boolean {
  const said = currentTaskOrigin()?.said[0] ?? "";
  return said.split(/(?<=[.!?;])\s+|\n+|,?\s(?:and|then|but)\s(?=(?:i|check|tick|cross|mark|add|delete|remove|take)\b)/i)
    .some((s) => TO_GO.test(s) && !TICKS.test(s) && s.toLowerCase().includes(item.trim().toLowerCase()));
}

/** He names a list by a word of his own, "my movie list", "the list of movies"; not "my list", "the whole list". */
const NAMES_A_LIST = /(?<![\p{L}\p{N}-])(?!(?:my|the|that|this|your|our|a|an|whole|entire|full|complete|only|old|same|and|on|from|off|to|of|in|clear|delete|empty|erase|wipe|reset) )[\p{L}\p{N}-]+ list\b|\blists? (?:of|for|called|named|with)\b/u;
/** He names a list to leave it alone. */
const SPARES = /\b(?:keep|keeps|except|other than|all but|but not|not the|not my|(?:the|my) other(?: list| one)?|leave|stays?|(?:do not|don t|dont|without) (?:touch|touching|delete|deleting|clear|remove|empty|erase|wipe|change))\b/;

/** "Delete everything on my calendar": no list is meant. */
const NOT_A_LIST = /^(?!.*\blists?\b).*\b(?:calendar|inbox|e-?mails?|mails?|reminders?|alarms?|files?|folders?|notes?|photos?|chats?|history|contacts?|downloads|schedule)\b/;

export function listTools(store: ListStore): Tool<any>[] {
  const addIn = z.object({ list: z.string().max(40).describe('Which list, e.g. "to-do", "groceries", "movies". Default to-do.'), items: z.array(z.string().min(1).max(200)).min(1).max(30), due: z.string().max(40).optional().describe("When it is due, as he said it (Friday, March 1, tomorrow 5pm) or 2027-03-01: he is reminded the day before and that day, so set no reminder as well."), remind_days_before: z.number().int().min(0).max(60).optional().describe("Only if he asks for it.") }).strict();
  const doneIn = z.object({ list: z.string().max(40).optional().describe("Default: the list he names, or his only one."), item: z.string().min(1).max(200).describe("The item's text (or part of it) or its number."), remove: z.boolean().optional().describe("Delete it instead of ticking it off.") }).strict();
  const showIn = z.object({ list: z.string().max(40).optional().describe("Leave out to show every list.") }).strict();
  /** What there is instead of a name that is not there. */
  const instead = (said: string, names: readonly string[], label: string) => { const near = alike(said, names, 3); return near.length ? ` Closest: ${near.join(", ")}.` : names.length ? ` ${label}: ${names.slice(0, 20).join(", ")}.` : ""; };
  /** The names of all his lists, for an answer that shows them: a name may come from his mail as much as an item. */
  const names = () => { const all = store.names(); showsKept(...all.flatMap((n) => store.items(n))); return all; };
  const clearIn = z.object({ list: z.string().max(40).optional().describe("Default: the list he names, or his only one."), everything: z.boolean().optional().describe("true deletes the whole list, for \"clear my list\" or \"delete my list\"; default removes only ticked-off items.") }).strict();
  /** No list given (E-2218, GitHub 307): the one his message names, else the only one there is. Never a guess between two, and never a list he did not mean: "delete my movie list" is not the groceries, "keep the groceries, clear the other list" least of all. */
  const which = (given?: string, clears = false): string => {
    if (given?.trim()) return given;
    const said = (currentTaskOrigin()?.said[0] ?? "").toLowerCase().replace(/[^\p{L}\p{N} -]+/gu, " "), there = store.names();
    const named = there.filter((n) => [n, ...Object.keys(ALIASES).filter((a) => ALIASES[a] === n)].some((n) => new RegExp(`(?<![\\p{L}\\p{N}])${n}(?![\\p{L}\\p{N}])`, "u").test(said)));
    const pick = (clears || there.length > 1) && (SPARES.test(said) || NOT_A_LIST.test(said)) ? undefined : named.length === 1 ? named[0] : there.length === 1 && !NAMES_A_LIST.test(said) ? there[0] : undefined;
    if (pick === undefined) throw new Error(there.length ? `Say which list. There is: ${names().join(", ")}.` : "There are no lists yet, so nothing was changed.");
    return pick;
  };
  return [
    { name: "list_add", description: "Add items to one of Michael's lists (to-do, groceries, or any name). Shared across all his channels.", risk: "reversible", keepsText: true, input: addIn,
      run: async (i: z.infer<typeof addIn>, ctx: ToolContext) => {
        const others = store.names().length, now = ctx.now?.() ?? Date.now(), zone = localZone(), own = !ctx.tainted || Boolean(ctx.said && i.due && ctx.said.toLowerCase().includes(i.due.toLowerCase()));
        const on = i.due ? parseDue(i.due, now, zone) ?? null : undefined;
        if (on && isLate(on, now, zone)) throw new NotAttempted(`Not added: ${sayDue(on, now, zone)} is over. Ask which day he means.`);
        // One that has a day already: a page does not move or silence it (review of PR 347).
        const kept = !ctx.tainted || !i.due ? undefined : i.items.find((x) => store.dated(i.list, x) && !(own && heAsksTo("change", ctx.said, x)));
        if (kept) throw new NotAttempted(`Not changed: this task read what others wrote, and Michael did not ask for another day for "${kept}" himself.`);
        const r = store.add(i.list, i.items, i.due, on === undefined ? {} : { on: own ? on : null, ...(i.remind_days_before === undefined ? {} : { lead: i.remind_days_before }) });
        if (!r.added.length) return `Already on ${r.list}.`;
        const item = store.items(r.list).findLast((x) => x.text.toLowerCase() === r.added[0]!.toLowerCase())!, at = store.moments(item, now, zone);
        const due = !on ? i.due ? ` "${i.due}" names no day I can tell, so I will not remind him of it.` : "" : ` Due ${sayDue(on, now, zone)}.${at.length ? ` I remind him ${at.map((t) => localWhen(t, zone)).join(" and ")}.` : " No reminder: the date came from what others wrote."}`;
        return `Added to ${r.list}${r.fresh && others ? " (a new list)" : ""}: ${r.added.join(", ")}.${due}`;
      } },
    { name: "list_done", description: "Tick off (or delete) an item on one of Michael's lists. Use it when he says he got or did something (\"got the milk\").", risk: "reversible", input: doneIn,
      run: async (i: z.infer<typeof doneIn>) => {
        const name = which(i.list), remove = i.remove ?? wantsItGone(i.item);
        const t = store.done(name, i.item, remove);
        if (t) return remove ? `Removed: ${t}.` : `Done: ${t}. It is ticked off and still on the list; remove: true deletes it.`;
        const list = store.meantBy(name), kept = store.items(list), items = kept.map((x) => x.text);
        if (remove) showsKept(...kept);
        return remove ? `No "${i.item}" on ${store.has(name) ? list : `"${name}"`}, so nothing was deleted.${instead(i.item, items, "It has")}` : `No "${i.item}" on that list.\n${store.show(name)}`;
      } },
    { name: "list_show", description: "Show one of Michael's lists, or all of them.", risk: "read_only", input: showIn,
      run: async (i: z.infer<typeof showIn>) => (i.list && !store.has(store.meantBy(i.list)) ? `There is no "${i.list}" list.${instead(i.list, names(), "Lists")}` : store.show(i.list)) },
    { name: "list_clear", description: "Clear ticked-off items from a list, or delete the whole list.", risk: "reversible", input: clearIn,
      run: async (i: z.infer<typeof clearIn>) => {
        const name = which(i.list, true);
        if (!store.has(name)) return `There is no "${name}" list, so nothing was deleted.${instead(name, names(), "Lists")}`;
        const gone = store.clear(name, !i.everything), left = store.items(name).length;
        return i.everything ? `Deleted the ${store.meantBy(name)} list with ${gone} item(s).` : `Removed ${gone} ticked-off item(s).${left ? ` ${left} not ticked off are still on the list; everything: true deletes them too.` : ""}`;
      } },
  ] as Tool<any>[];
}
