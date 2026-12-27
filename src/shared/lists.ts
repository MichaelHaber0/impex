// Which item of a list somebody means (E-1859): one rule for the owner's lists and for what is said of a public account's.
interface Item { text: string; done: boolean }

/** Whole words, one or many alike: "egg" is "eggs" and "1 egg", never "veggies" or "eggplant". */
const stem = (w: string) => (/^[a-z]+(?:[xzs]|[cs]h|to|ta)es$/.test(w) ? w.slice(0, -2) : /^[a-z]{2,}[^su\W]s$/.test(w) ? w.slice(0, -1) : w);
const words = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(stem);

/** Which item is meant: its number as shown, its text, or words of it (an open one first); -1 for none. */
export function whichItem(items: readonly Item[], what: string): number {
  const w = what.trim().toLowerCase(), n = Number(w), asked = words(w);
  if (Number.isInteger(n) && n >= 1 && n <= items.length) return n - 1;
  const by = (fits: (text: string) => boolean) => { const open = items.findIndex((i) => !i.done && fits(i.text.toLowerCase())); return open >= 0 ? open : items.findIndex((i) => fits(i.text.toLowerCase())); };
  const exact = by((t) => t === w);
  if (exact >= 0 || !asked.length) return exact;
  // Scripts written without spaces have no words to compare.
  return by(/[^\u0000-\u024f]/.test(w) ? (t) => t.includes(w) : (t) => { const has = words(t); return has.some((_, i) => asked.every((a, j) => has[i + j] === a)); });
}
