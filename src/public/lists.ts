// Lists a public account keeps by text: shopping, to-do, packing, any name (E-1859, ADR-0400). "Add milk to my shopping list" was
// answered with "added" where no list was. They are one sealed row of the account, so nobody else's list opens and they go with the
// account. Items copied from a web page or a file are marked: read back on any later day they are still data from outside.
import { z } from "zod";
import { LIST_WORDS } from "../shared/list-words.ts";
import { addItems, listName, whichItem, type ListItem, type Lists } from "../shared/lists.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool } from "../tools/registry.ts";
import { LIST_CLAIM } from "./claims.ts";
import type { AccountState } from "./account-state.ts";
import type { WebTurn } from "./web.ts";

const MAX_LISTS = 30, MAX_ITEMS = 200, MAX_CHARS = 200, SHOWN_DONE = 12;
/** All lists of one account together, as stored; and what one look shows (the turn passes 8,000 characters on). */
const MAX_STORED = 100_000, MAX_SHOWN = 7_500;
/** After text from outside a list changes only when this message is about one: named, something got or done, or a yes. */
const ABOUT = /\b(?:got|bought|picked up|finished|done|undo|(?:put|bring|add) (?:it|that|them|those|these)|all of (?:it|them|those))\b|^\W*(?:yes|yeah|yep|yup|sure|ok(?:ay)?|please|do it|go ahead|sounds good)\b/i;
const input = z.object({
  do: z.enum(["add", "done", "remove", "show", "clear", "undo"]).describe("done: ticked off (\"got the milk\"). clear: the whole list goes. undo: the last change."),
  list: z.string().max(60).optional().describe("shopping, to-do, packing, movies, any name. Leave out to show all."),
  items: z.array(z.string().trim().min(1).max(500)).min(1).max(40).optional().describe("One thing each; for done and remove its text, part of it or its number."),
}).strict();

const plain = (s: string) => { const t = s.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ").replace(/\s+/g, " ").trim(); return t.length > MAX_CHARS ? `${[...t].slice(0, MAX_CHARS - 1).join("")}…` : t; };
const contains = (item: string, said: string) => { const w = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [], own = new Set(w(said)); return w(item).every((x) => own.has(x)); };

interface Kept { lists: Lists; before?: Lists }
/** The shape is checked, not trusted: a damaged row is no list, never a crash of the turn. */
function read(raw: unknown): Kept {
  const lists = (v: unknown): Lists => Object.fromEntries(Object.entries(v && typeof v === "object" ? v : {}).filter((e): e is [string, ListItem[]] => Array.isArray(e[1]) && e[1].every((i) => typeof i?.text === "string")));
  const k = raw as Kept | undefined;
  return { lists: lists(k?.lists), ...(k?.before ? { before: lists(k.before) } : {}) };
}
const shown = (name: string, items: ListItem[]) => {
  const open = items.filter((i) => !i.done), done = items.filter((i) => i.done), lines: string[] = [];
  let left = MAX_SHOWN - 100;
  for (const [n, i] of items.entries()) if (!i.done && (left -= i.text.length + 6) > 0) lines.push(`${n + 1}. ${i.text}`);
  const more = open.length - lines.length, off = `Ticked off: ${done.slice(-SHOWN_DONE).map((i) => i.text).join(", ")}`;
  return [`${name} list, ${open.length} open${open.length ? ":" : "."}`, ...lines, ...(more ? [`… and ${more} more open.`] : []), ...(done.length && off.length < left ? [off] : [])].join("\n");
};
const shownAll = (l: Lists) => {
  const text = Object.entries(l).map(([name, i]) => shown(name, i)).join("\n\n");
  return text.length <= MAX_SHOWN ? text : `Too much for one look, so ask for one list by its name:\n${Object.entries(l).map(([name, i]) => `${name} list, ${i.filter((x) => !x.done).length} open`).join("\n")}`;
};

/** Everything on the account's lists, for its own download. */
export const keptLists = (state: AccountState, account: string): Record<string, { text: string; done: boolean }[]> =>
  Object.fromEntries(Object.entries(read(state.get(account, "lists")).lists).map(([name, items]) => [name, items.map(({ text, done }) => ({ text, done: Boolean(done) }))]));

const CHANGED = /\b(?:added|put|crossed|ticked|checked|removed|took|taken)\b/i, LIST_NAMED = /\b(?:to|on|onto|off|from) (?:your|the) ((?:[\w-]+ ){0,2})lists?\b/i;
const AMOUNT = /^(?:(?:\d[\d.,/]*|an?|the|some|your|both|all|also|yes|sure|ok(?:ay)?|done|off) )+/i;
/** What one such sentence names: "I've added milk and eggs to your shopping list", "milk and eggs are on your list". */
function namedIn(sentence: string): string {
  const s = sentence.replace(/["“”*_]/g, ""), list = LIST_NAMED.exec(s)!, verb = CHANGED.exec(s);
  const active = verb && verb.index < list.index && !/\b(?:is|are|has|have|been|now|was|were|both|all) $/i.test(s.slice(0, verb.index).replace(/\bI have $/i, "")) ? s.slice(verb.index + verb[0].length, list.index) : undefined;
  return active ?? s.slice(0, list.index).split(/\b(?:is|are|has been|have been)\b/i)[0]!.replace(/^.*[:;]/, "");
}
/**
 * "Yes, I added milk to your list", said the day after: true when the lists are as the reply says. Everything it says was put on is
 * open there, and nothing it says was taken off still is. Judged sentence by sentence: one item that is there bears no other.
 */
export function listsBear(state: AccountState, account: string, reply: string): boolean {
  const lists = keptLists(state, account), claims = reply.split(/(?<=[.!?])\s+|\n+/).filter((s) => LIST_CLAIM.test(s) && LIST_NAMED.test(s));
  return claims.length > 0 && claims.every((s) => {
    const called = LIST_NAMED.exec(s)![1]!.trim(), name = called ? listName(called, "shopping") : undefined, off = /\b(?:off|from|crossed|ticked|checked|removed|took|taken)\b/i.test(s);
    const open = (name ? lists[name] ?? [] : Object.values(lists).flat()).filter((i) => !i.done).map((i) => ({ ...i, added: "" }));
    const what = namedIn(s).replace(/^[\s,]+|[\s,.!?]+$/g, ""), there = (x: string) => { const bare = x.trim().replace(AMOUNT, ""); return bare !== "" && whichItem(open.filter((i) => !/^\d+$/.test(bare) || i.text === bare), bare) >= 0; };
    const parts = what.split(/,\s*(?:and\s+)?|\s+(?:and|&)\s+/i).map((x) => x.trim()).filter((x) => x.replace(AMOUNT, "") && !/^(?:it|them|that|those|these|this|everything|items?)$/i.test(x));
    if (!parts.length) return false; // "I removed it": of what, nobody can check
    return off ? !there(what) && !parts.some(there) : there(what) || parts.every(there);
  });
}

export function listTool(o: { account: string; state: AccountState; web: WebTurn; userText: string }): Tool<z.infer<typeof input>> {
  return {
    name: "lists",
    description: "The user's lists that stay until they change them: shopping, to-do, packing, movies, any name. Every time they add something, got something, or ask what is on a list, use this; a list you only write into the chat is not kept.",
    risk: "reversible", input,
    async run({ do: act, list, items }) {
      const kept = read(o.state.get(o.account, "lists")), { lists } = kept, names = Object.keys(lists);
      const there = names.length ? `There are: ${names.join(", ")}.` : "There is no list yet.";
      /** What may leave in a later search, and whether a page wrote part of it. */
      const say = (text: string, from: ListItem[]) => {
        o.web.addPrivate(from.map((i) => i.text).join("\n"));
        if (!from.some((i) => i.outside)) return text;
        o.web.tainted = true;
        return o.web.wrap("your list, partly copied from outside", text);
      };
      const all = (l: Lists) => say(shownAll(l) || "There is no list yet.", Object.values(l).flat());
      if (act !== "show" && o.web.tainted && !LIST_WORDS.test(o.userText) && !ABOUT.test(o.userText)) throw new Error("Not changed: after text from outside was read, a list changes only when the user asks for it in this message.");
      const save = () => o.state.set(o.account, "lists", { lists, before: read(o.state.get(o.account, "lists")).lists } satisfies Kept);

      if (act === "undo") {
        if (!kept.before) return "There is nothing to undo.";
        o.state.set(o.account, "lists", { lists: kept.before, before: lists } satisfies Kept);
        return `The last change is undone.\n${all(kept.before)}`;
      }
      if (act === "show" && !list) return names.length ? all(lists) : "There is no list yet.";
      const name = list ? listName(list, "shopping") : names.length === 1 ? names[0]! : undefined;
      if (!name) throw new NotAttempted(names.length ? `Which list? ${there}` : "Give `list`: which one it goes on (shopping, to-do, packing, any name).");
      if (act !== "show" && act !== "clear" && !items?.length) throw new NotAttempted("Give `items`: what it is about.");

      if (act === "add") {
        if (!lists[name] && names.length >= MAX_LISTS) throw new NotAttempted(`There are ${MAX_LISTS} lists already, the most one account keeps. One has to go first.`);
        const on = (lists[name] ??= []), wanted = items!.map(plain).filter(Boolean);
        // What was got long ago makes room before anything is refused.
        while (on.length + wanted.length > MAX_ITEMS && on.some((i) => i.done)) on.splice(on.findIndex((i) => i.done), 1);
        if (on.length + wanted.length > MAX_ITEMS) throw new NotAttempted(`A list holds ${MAX_ITEMS} items and the ${name} list has ${on.length}. Something has to come off first, or it goes on a second list.`);
        const r = addItems(on, wanted, (t) => (o.web.tainted && !contains(t, o.userText) ? { outside: true } : {}));
        if (JSON.stringify(lists).length > MAX_STORED) throw new NotAttempted("The user's lists are full: together they hold no more. A list that is not needed any more has to go first.");
        if (r.added.length) save();
        return `${r.added.length ? `On the ${name} list now: ${r.added.join(", ")}.` : ""}${r.there.length ? `${r.added.length ? " " : ""}Already there: ${r.there.join(", ")}.` : ""} ${on.filter((i) => !i.done).length} open.`.trim();
      }
      const on = lists[name];
      if (!on) return `There is no ${name} list. ${there}`;
      if (act === "show") return say(shown(name, on), on);
      if (act === "clear") {
        delete lists[name]; save();
        return say(`The ${name} list is gone. It had: ${on.map((i) => i.text).join(", ") || "nothing"}. “undo” brings it back.`, on);
      }
      // Numbers are the ones the user was shown: all are read before anything moves.
      const hits: ListItem[] = [], missing: string[] = [];
      for (const what of items!) { const at = whichItem(on.map((i) => (hits.includes(i) ? { ...i, text: "" } : i)), what), hit = on[at]; if (hit && !hits.includes(hit)) hits.push(hit); else missing.push(plain(what)); }
      if (act === "done") for (const h of hits) h.done = true; else lists[name] = on.filter((i) => !hits.includes(i));
      if (hits.length) save();
      const open = lists[name]!.filter((i) => !i.done);
      const did = hits.length ? `${act === "done" ? "Ticked off" : `Taken off the ${name} list`}: ${hits.map((i) => i.text).join(", ")}. ` : "";
      return say(`${did}${missing.length ? `Not on the ${name} list: ${missing.join(", ")}. ` : ""}${open.length ? `Still open: ${open.map((i) => i.text).join(", ")}.` : "Nothing is open."}`, [...hits, ...open]);
    },
  };
}
