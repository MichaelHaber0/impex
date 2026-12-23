// Which facts on a site its owner never gave (E-1414). Asked for a site for "a small coffee roaster" with no name, a run took a
// real roaster's public story, place and founders for the pages, and nothing said so. Whether a sentence is true cannot be read
// off it; whether the owner said it can. A business nobody named is an example, on every page; for a business the owner named,
// the prices, people, figures and founding years that their words do not hold are listed for them to confirm.
import { isPlainWord } from "./picture-words.ts";
import type { Section, Spec } from "./spec.ts";

/** What the owner is known to have said: `said` in this task, `noted` in what IMPEX keeps about them. */
export interface OwnerWords { said: string; noted?: string }
export interface OwnerFacts {
  /** Nobody named the business: its name and everything about it is made up, or worse, another company's. */
  example: boolean;
  /** The owner's words hold the name. */
  named: boolean;
  /** Facts on the pages that the owner's words do not hold, each with where it stands. */
  unsaid: string[];
}

const words = (t: string): string => ` ${t.normalize("NFKD").replace(/[\u0300-\u036f'\u2019]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
/** The numbers of a text as they are meant: "$1,250.00" and "1250" are the same one. */
const numbers = (t: string): string[] => (t.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,(?=\d{3}(?:\D|$))/g, "").replace(/[.,]0+$/, "").replace(",", "."));

function named(name: string, o: OwnerWords): boolean {
  const n = words(name), said = words(o.said);
  if (!n.trim() || said.includes(n) || words(o.noted ?? "").includes(n)) return true;
  // "my bakery Rosa's" names "Rosa's Bakery": every word of it, or the ones that are a name and not a kind of shop.
  const all = n.trim().split(" "), own = all.filter((w) => !isPlainWord(w) && !/^(?:co|company|inc|llc|ltd|gmbh|and|the|of)$/.test(w));
  return (own.length ? own : all).every((w) => said.includes(` ${w} `));
}

/** The texts of a section a visitor reads, one by one. */
function* texts(v: unknown): Generator<string> {
  if (typeof v === "string") yield v;
  else if (Array.isArray(v)) for (const x of v) yield* texts(x);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) if (!/^(?:type|id|href|src|alt|layout|icon)$/.test(k)) yield* texts(x);
}

const PRICE = /(?:[$€£₪]|\b(?:USD|EUR|GBP|ILS|NIS)\s?)\s?\d[\d.,]*|\b\d[\d.,]*\s?(?:[€£₪]|(?:USD|EUR|GBP|ILS|NIS|dollars|euros|pounds|shekels)\b)/g;
const SINCE = /\b(?:since|founded|established|est\.?|opened|started|began|born)\b[^.!?\n]{0,40}?\b((?:1[89]|20)\d\d)\b/gi;

function unsaidIn(s: Section, o: { text: string; numbers: Set<string> }): string[] {
  const out = new Set<string>(), body = [...texts(s)].join("\n"), known = (value: string) => { const n = numbers(value); return n.length > 0 && n.every((x) => o.numbers.has(x)); };
  const price = (p: string) => { if (/\d/.test(p) && !known(p)) out.add(p.trim().replace(/[.,]$/, "")); };
  if (s.type === "pricing") s.plans.forEach((p) => price(p.price));
  if (s.type === "list") s.items.forEach((i) => { if (i.price) price(i.price); });
  for (const m of body.match(PRICE) ?? []) price(m);
  if (s.type === "team" || s.type === "testimonials") for (const i of s.items) if (!o.text.includes(words(i.name)) && words(i.name).trim().split(" ").some((w) => !isPlainWord(w))) out.add(i.name);
  if (s.type === "stats") for (const i of s.items) if (/\d/.test(i.value) && !known(i.value)) out.add(`${i.value} ${i.label}`);
  for (const m of body.matchAll(SINCE)) if (!o.numbers.has(m[1]!)) out.add(m[0].replace(/\s+/g, " "));
  // "$21.50" is one fact, however many times and ways the section writes it.
  const list = [...out];
  return list.filter((x, i) => !list.some((y, k) => k !== i && y !== x && y.includes(x)));
}

export function ownerFacts(spec: Spec, o: OwnerWords): OwnerFacts {
  if (spec.kind !== "site") return { example: false, named: false, unsaid: [] };
  const all = `${o.said}\n${o.noted ?? ""}`, known = { text: words(all), numbers: new Set(numbers(all)) };
  const k = spec.contact, isTheirs = named(spec.name, o);
  // Details said to be the owner's, or read on a page, belong to a real business: then its name is a fact to confirm, not an example.
  const details = k && (k.source === "owner" || k.source === "research") ? [k.email, k.phone, k.address, ...(k.hours ?? [])].filter((v): v is string => Boolean(v)) : [];
  if (!isTheirs && !details.length) return { example: true, named: false, unsaid: [] };
  const digits = (t: string) => t.replace(/\D/g, "");
  const unknown = details.filter((v) => !known.text.includes(words(v)) && !(digits(v).length >= 7 && digits(all).includes(digits(v))));
  const unsaid = [
    ...(isTheirs ? [] : [`the name "${spec.name}"`]),
    ...(unknown.length ? [`contact details (${unknown.slice(0, 4).join(", ")}${k!.source === "research" && k!.sourceUrl ? `, read on ${new URL(k!.sourceUrl).hostname}` : ""})`] : []),
    ...spec.pages.flatMap((p) => {
      const found = [...new Set(p.sections.filter((s) => !s.sample).flatMap((s) => unsaidIn(s, known)))];
      return found.length ? [`${p.title} (${found.slice(0, 6).map((x) => x.slice(0, 60)).join(", ")}${found.length > 6 ? ` and ${found.length - 6} more` : ""})`] : [];
    }),
  ];
  return { example: false, named: isTheirs, unsaid };
}
