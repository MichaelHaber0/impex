// Named lists people keep: groceries, to-do, packing. The rules are one for both of IMPEX's lines (E-1859, ADR-0400); where a list is
// stored is the caller's: Michael's in data/lists.json (src/memory/lists.ts), a public account's in its own sealed row (src/public/lists.ts).

export interface ListItem {
  text: string; done: boolean; added: string; due?: string;
  /** Taken from a page or a file, not from the person: data on every day it is read back. */
  outside?: true;
  /** Written by a task that held Michael's private business data (E-1498). */
  private?: true;
}
export type Lists = Record<string, ListItem[]>;

const norm = (name: string) => name.trim().toLowerCase().replace(/^(?:my|the|our) /, "").replace(/\s+list$/, "").replace(/[^\p{L}\p{N} -]/gu, "").trim() || "to-do";
const TO_DO: Record<string, string> = { todo: "to-do", todos: "to-do", "to do": "to-do", "to dos": "to-do", "to-dos": "to-do", tasks: "to-do", task: "to-do", list: "to-do" };

/** The one name of a list however it is called. `food`: what the shopping list is called here. */
export const listName = (said: string, food: string): string => { const n = norm(said); return TO_DO[n] ?? (/^(?:grocer(?:y|ies)|shopping)$/.test(n) ? food : n); };

/** Whole words, one or many alike: "egg" is "eggs" and "1 egg", never "veggies" or "eggplant". */
const stem = (w: string) => (/^[a-z]+(?:[xzs]|[cs]h|to|ta)es$/.test(w) ? w.slice(0, -2) : /^[a-z]{2,}[^su\W]s$/.test(w) ? w.slice(0, -1) : w);
const words = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(stem);

/** Which item is meant: its number as shown, its text, or words of it (an open one first); -1 for none. */
export function whichItem(items: readonly ListItem[], what: string): number {
  const w = what.trim().toLowerCase(), n = Number(w), asked = words(w);
  if (Number.isInteger(n) && n >= 1 && n <= items.length) return n - 1;
  const by = (fits: (text: string) => boolean) => { const open = items.findIndex((i) => !i.done && fits(i.text.toLowerCase())); return open >= 0 ? open : items.findIndex((i) => fits(i.text.toLowerCase())); };
  const exact = by((t) => t === w);
  if (exact >= 0 || !asked.length) return exact;
  // Scripts written without spaces have no words to compare.
  return by(/[^\u0000-\u024f]/.test(w) ? (t) => t.includes(w) : (t) => { const has = words(t); return has.some((_, i) => asked.every((a, j) => has[i + j] === a)); });
}

/** Puts new items on a list; what is open there already is not put on twice. */
export function addItems(list: ListItem[], texts: readonly string[], more: (text: string) => Partial<ListItem> = () => ({})): { added: string[]; there: string[] } {
  const added: string[] = [], there: string[] = [];
  for (const t of texts.map((x) => x.trim()).filter(Boolean)) {
    if (list.some((i) => !i.done && i.text.toLowerCase() === t.toLowerCase())) { if (!added.some((a) => a.toLowerCase() === t.toLowerCase())) there.push(t); continue; }
    // Ticked off earlier and needed again: it is on the list once.
    const old = list.findIndex((i) => i.text.toLowerCase() === t.toLowerCase());
    if (old >= 0) list.splice(old, 1);
    list.push({ text: t, done: false, added: new Date().toISOString(), ...more(t) });
    added.push(t);
  }
  return { added, there };
}
