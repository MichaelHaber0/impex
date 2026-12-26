// Which facts on a site its owner never gave (E-1414). Asked for a site for "a small coffee roaster" with no name, a run took a
// real roaster's public story, place and founders for the pages, and nothing said so. Whether a sentence is true cannot be read
// off it; whether the owner said it can. A business nobody named is an example, on every page; for a business the owner named, the
// numbers, prices, times, people, reviews and credentials that their words do not hold are listed for them to confirm, wherever
// they stand. A miss is possible (a claim without a number or a name); what is listed is only what the owner's words lack.
import { aboutHours, EMAIL, fold, HOURS, MAGNITUDE, minutesOf, NUMBER, ownersWords, phonesIn, TIME, typings, type OwnersWords } from "./owner-words.ts";
import { isPlainWord } from "./picture-words.ts";
import { mailOf, markupTargets, reachesNobody, type Section, type Spec } from "./spec.ts";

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

// ------------------------------------------------------------------ whose business it is

const ARTICLE = /^(?:the|and|of|for|co|company|inc|llc|ltd|gmbh)$/;
/** Words of a name that say what kind of thing it is, not which one. */
const KIND = /^(?:services?|groups?|agency|solutions?|shop|store|club|team|society|association|academy|cent(?:er|re)|online|digital|official|websites?|sites?|app|web)$/;
const INDEFINITE = /^(?:an?|some|any|another|ein|eine[nr]?|une?|una|uno)$/;
/** Nothing further back belongs to the noun: "a site FOR casa lumbre", "OUR book club", "a restaurant CALLED casa lumbre". */
const NOUN_STARTS = /^(?:the|my|our|his|her|their|your|this|that|its|for|with|of|to|by|and|or|is|are|was|be|called|named|name|titled|on|as|build|make|create|need|want|website|site|page|homepage|webpage)$/;
const PLACE_BEFORE = /^(?:in|near|around|from|outside|across|throughout|at|im|bei)$/;
const PLACE_ENDS = /^(?:with|that|who|which|and|or|for|so|we|i|is|are|please|where|by|named|called|to|needs?|offering|selling|serving|has|have)$/;

interface Token { word: string; capital: boolean; /** What stands between the word before and this one. */ gap: string; place: boolean }
function tokens(said: string): Token[] {
  const out: Token[] = [];
  let end = 0, left = 0;
  for (const m of said.matchAll(/[\p{L}\p{N}]+(?:['\u2019]\p{L}+)?/gu)) {
    const word = fold(m[0]), gap = said.slice(end, m.index), before = out.at(-1);
    if (/[.,;:!?()\n"\u201c\u201d]/.test(gap) || PLACE_ENDS.test(word)) left = 0;
    out.push({ word, capital: /^\p{Lu}/u.test(m[0]), gap, place: left > 0 });
    if (left > 0) left--;
    if (PLACE_BEFORE.test(word) && !(word === "at" && /^(?:works?|working|am|are)$/.test(before?.word ?? ""))) left = 4;
    end = m.index + m[0].length;
  }
  // Where nearly every word has a capital, or none has, a capital says nothing.
  if (out.filter((t) => t.capital).length > out.length * 0.6) for (const t of out) t.capital = false;
  return out;
}

/** The word stands there as a name, not as what kind of business it is ("a budgeting app") or where ("a plumber in Leeds"). */
function asName(all: readonly Token[], i: number): boolean {
  const t = all[i]!, starts = i === 0 || /[.!?:\n]/.test(t.gap);
  if (t.place) return false;
  if ((t.capital && !starts) || /["\u201c'\u2018]\s*$/.test(t.gap)) return true;
  for (let j = i; j > Math.max(0, i - 5); j--) {
    if (/[.,;:!?()\n"\u201c\u201d]/.test(all[j]!.gap)) return true;
    if (INDEFINITE.test(all[j - 1]!.word)) return false;
    if (NOUN_STARTS.test(all[j - 1]!.word)) return true;
  }
  return true;
}

function namedIn(name: string, said: string): boolean {
  const words = fold(name).split(" ").filter((w) => w && !ARTICLE.test(w)), all = tokens(said);
  if (!words.length) return false;
  const at = (phrase: readonly string[]) => all.flatMap((_, i) => (phrase.every((w, k) => all[i + k]?.word === w) ? [i] : []));
  const own = words.filter((w) => !isPlainWord(w) && !KIND.test(w));
  // The whole name, as a name: also one of everyday words ("The Corner Bakery"), or behind "from" ("a note from Dryline Plumbing").
  if (at(words).some((i) => asName(all, i) || (words.length > 1 && own.length > 0 && own.length < words.length && all[i]!.capital))) return true;
  if (!own.length) return false;
  if (own.every((w) => at([w]).length) && own.some((w) => at([w]).some((i) => asName(all, i)))) return true;
  // Their address at their own domain says it, too: book@casalumbre.com.
  const run = words.join("");
  return run.length >= 6 && said.split(/\s+/).some((x) => /[@.]/.test(x) && fold(x).replace(/ /g, "").includes(run));
}

/** Whether the owner named the business so; undefined when their words are in another script than the name: nobody can tell. */
function isTheirs(name: string, o: OwnerWords): boolean | undefined {
  if (!fold(name)) return true;
  if (typings(name).some((n) => typings(o.said).some((s) => namedIn(n, s))) || (o.noted && ownersWords(o.noted).has(name))) return true;
  const latin = (t: string) => { const letters = t.split(/\s+/).filter((w) => !/[@/]/.test(w)).join("").match(/\p{L}/gu) ?? []; return letters.length ? letters.filter((c) => /\p{Script=Latin}/u.test(c)).length / letters.length : undefined; };
  const theirs = latin(o.said), its = latin(name);
  return theirs !== undefined && its !== undefined && Math.abs(theirs - its) > 0.75 ? undefined : false;
}

// ------------------------------------------------------------------ what the pages claim

/** The texts of a section a visitor reads, one by one. What a form asks is a question, no claim. */
function* texts(v: unknown): Generator<string> {
  if (typeof v === "string") yield v;
  else if (Array.isArray(v)) for (const x of v) yield* texts(x);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) if (!/^(?:type|id|href|src|alt|layout|icon|fields)$/.test(k)) yield* texts(k === "html" && typeof x === "string" ? readable(x) : x);
}
/** Markup as its reader sees it, a line for each block. The fields of a form are left out. */
const readable = (html: string): string => html.replace(/<!--[^]*?-->|<select\b[^]*?<\/select>/gi, " ").replace(/<\/?(?:p|div|li|ul|ol|t[dhr]|table|h\d|label|button|section|br|dt|dd)\b[^>]*>/gi, "\n").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/[ \t]+/g, " ");

const CURRENCY = "USD|EUR|GBP|CHF|ILS|NIS|SEK|NOK|DKK|PLN|CAD|AUD|JPY|INR|Rs|kr";
const PRICE = new RegExp(`(?:\\p{Sc}|(?<!\\p{L})(?:${CURRENCY})\\.?)\\s?${NUMBER}|(?<![\\p{L}\\d])${NUMBER}\\s?(?:\\p{Sc}|(?:${CURRENCY}|dollars?|euros?|pounds?|shekels?|francs?|cents?)(?!\\p{L}))`, "giu");
const COUNT = new RegExp(`(?<![\\p{L}\\d.,])${NUMBER}(?:\\s?${MAGNITUDE}(?!\\p{L}))?`, "giu");
const CREDENTIAL = /\b(?:licen[cs]ed|insured|bonded|certified|accredited|award[- ]winning|voted)\b/gi;
const FULL_NAME = "\\p{Lu}[\\p{Ll}'\\u2019-]+(?: \\p{Lu}[\\p{Ll}'\\u2019-]+){1,2}";
const WHO = "[Cc]hef|(?:[Cc]o-?)?[Ff]ounders?|[Oo]wners?|[Bb]rothers?|[Ss]isters?|[Bb]aker|[Rr]oaster|[Bb]arber|[Ss]tylist|[Tt]eacher|[Ii]nstructor|[Cc]oach|[Aa]rtist|[Dd]esigner|[Mm]anager|[Dd]irector|Dr|Mr|Mrs|Ms|wife|husband|partner|friends?";
const PERSON = [
  new RegExp(`(?<!\\p{L})(?:${WHO})\\.? (${FULL_NAME})`, "gu"),
  new RegExp(`(?<!\\p{L})(${FULL_NAME})(?= (?:founded|opened|started|trained|joined|runs?|leads?|learn(?:ed|t)|took|brings?|began|created|built|bought|makes?|bakes?|cooks?|roasts?|and (?:his|her|their|\\p{Lu}))(?!\\p{L}))`, "gu"),
];
const SMALL_WORD = /^(?:of|and|or|the|an?|in|on|at|with|for|from|by|to|is|are|was|were|we|our|as|per|that|than|over|about|since)$/i;

/** The fact with a word or two beside it: "12,000 guests", "Founded in 2009". A short line is its own best label. */
function label(text: string, from: number, to: number): string {
  let a = from, b = to;
  while (a > 0 && !/\s/.test(text[a - 1]!)) a--;
  while (b < text.length && !/\s/.test(text[b]!)) b++;
  const fact = text.slice(a, b), year = /^\D*(?:1[89]|20)\d\d\D*$/.test(fact), ends = /[.,;:!?)]$/.test(fact);
  const after = year || ends ? [] : (/^(?:\s+[\p{L}'\u2019-]+){1,2}/u.exec(text.slice(b, b + 60))?.[0].trim().split(/\s+/) ?? []);
  if (SMALL_WORD.test(after[0] ?? "")) after.length = 0;
  while (after.length && SMALL_WORD.test(after.at(-1)!)) after.pop();
  const before = after.length ? [] : (/(?:[\p{L}'\u2019-]+\s+){1,2}$/u.exec(text.slice(Math.max(0, a - 60), a))?.[0].trim().split(/\s+/) ?? []);
  while (before.length && SMALL_WORD.test(before[0]!)) before.shift();
  return [...before, fact, ...after].join(" ").replace(/^[("\u201c]+|[.,;:!?)"\u201d]+$/g, "");
}

/** What a text claims that the owner's words do not hold. `people`: the language writes only names with a capital. */
function claims(whole: string, o: OwnersWords, people: boolean): string[] {
  return whole.split("\n").flatMap((line) => {
    const text = line.replace(/\s+/g, " ").replace(/^ ?(?:[-*#] ?|\d+[.)] )/, "").trim(), hits: Array<[from: number, to: number, alone: boolean]> = [];
    let rest = text.replace(/https?:\/\/\S+|\bwww\.\S+/gi, (m) => " ".repeat(m.length));
    /** Looks at every match once: what one kind of fact took is gone for the next. An address or a number to call needs no words beside it. */
    const each = (found: Iterable<RegExpMatchArray>, known: (m: RegExpMatchArray) => boolean, alone = false) => {
      for (const m of [...found]) {
        if (!known(m)) hits.push([m.index!, m.index! + m[0].length, alone]);
        rest = rest.slice(0, m.index!) + " ".repeat(m[0].length) + rest.slice(m.index! + m[0].length);
      }
    };
    each(rest.matchAll(EMAIL), (m) => o.email(m[0]), true);
    each(rest.matchAll(PRICE), (m) => o.number(m[0]));
    each(phonesIn(rest), (m) => o.phone(m[0]), true);
    each(rest.matchAll(TIME), (m) => o.time(minutesOf(m)));
    if (aboutHours(text)) each(rest.matchAll(HOURS), (m) => o.time(Number(m[1]) * 60) && o.time(Number(m[2]) * 60));
    each(rest.matchAll(COUNT), (m) => /^(?:\d|0\d)$/.test(m[0]) || o.number(m[0]) || o.has(m[0]));
    each(rest.matchAll(CREDENTIAL), (m) => o.has(m[0]) || o.has(m[0].replace(/ced$/i, "sed")) || o.has(m[0].replace(/sed$/i, "ced")));
    const names: string[] = [];
    if (people && (text.match(/(?<!\p{L})\p{Ll}{3,}/gu) ?? []).length >= 2) for (const re of PERSON) for (const m of text.matchAll(re)) {
      const name = m[1]!.split(" ");
      while (name.length && (isPlainWord(name[0]!) || SMALL_WORD.test(name[0]!))) name.shift();
      if (name.length > 1 && !name.every((w) => o.has(w))) names.push(name.join(" "));
    }
    if (hits.length && text.length <= 60) return [text.replace(/[.,;:]$/, ""), ...names.filter((n) => !text.includes(n))];
    return [...hits.sort((a, b) => a[0] - b[0]).map(([a, b, alone]) => (alone ? text.slice(a, b) : label(text, a, b))), ...names];
  });
}

function unsaidIn(s: Section, o: OwnersWords, people: boolean): string[] {
  const out: string[] = [], priced = (what: string, price: string) => { if (/\d/.test(price) && !o.number(price)) out.push(`${what} ${price}`); };
  let rest: unknown = s;
  if (s.type === "pricing") { s.plans.forEach((p) => { if (p.price) priced(p.name, p.price); }); rest = { ...s, plans: s.plans.map(({ price: _price, ...p }) => p) }; }
  if (s.type === "list") { s.items.forEach((i) => { if (i.price) priced(i.name, i.price); }); rest = { ...s, items: s.items.map(({ price: _price, ...i }) => i) }; }
  if (s.type === "stats") { s.items.forEach((i) => { if (/\d/.test(i.value) && !o.number(i.value)) out.push(`${i.value} ${i.label}`); }); rest = { ...s, items: [] }; }
  if (s.type === "team") for (const i of s.items) if (!o.has(i.name) && i.name.split(/\s+/).some((w) => !isPlainWord(w))) out.push(i.name);
  // A review nobody gave is the owner's word against a law, not a detail.
  if (s.type === "testimonials") { for (const i of s.items) if (!o.has(i.quote)) out.push(i.name ? `the review by ${i.name}` : `the review "${i.quote.slice(0, 30).trim()}..."`); rest = { ...s, items: [] }; }
  return [...out, ...[...texts(rest)].flatMap((t) => claims(t, o, people))];
}

/** Where the forms send what a visitor types, when the owner's words hold no such address: their visitors' messages would go to a stranger (E-1413). */
function strangeForms(spec: Spec, o: OwnersWords): string[] {
  const k = spec.contact, all = [...(k?.formEndpoint ? [k.formEndpoint] : []), ...markupTargets(spec).map((t) => t.to)].filter((to) => !reachesNobody(to));
  const strange = all.flatMap((to) => {
    const mail = mailOf(to), address = to.replace(/^https?:\/\//i, ""), id = address.split(/[/?#]/).filter(Boolean).at(-1) ?? "";
    if (mail) return mail === k?.email || o.email(mail) ? [] : [mail];
    return address === to || o.has(address) || (id.length > 5 && !isPlainWord(id) && o.has(id)) ? [] : [to];
  });
  return [...new Set(strange)].slice(0, 3).map((x) => `the form's address ${x}`);
}

const PER_PAGE = 6, IN_ALL = 18;

export function ownerFacts(spec: Spec, owner: OwnerWords): OwnerFacts {
  const all = `${owner.said}\n${owner.noted ?? ""}`, known = ownersWords(all), forms = strangeForms(spec, known), k = spec.contact;
  if (spec.kind !== "site") return { example: false, named: false, unsaid: forms };
  const theirs = isTheirs(spec.name, owner);
  // Details said to be the owner's, or read on a page, belong to a real business: then its name is a fact to confirm, not an example.
  const vouched = k !== undefined && (k.source === "owner" || k.source === "research");
  const details = vouched ? [k.email, k.phone, k.address, ...(k.hours ?? [])].filter((v): v is string => Boolean(v)) : [];
  if (theirs === false && !details.length) return { example: true, named: false, unsaid: forms };
  const unknown = details.filter((v) => !(v === k!.phone ? known.phone(v) : v === k!.email ? known.email(v) : v === k!.address ? known.address(v) : known.hours(v)));
  // What the contact details hold is judged there, not again in every text that repeats it. The site's own name is, too.
  const o = ownersWords([all, spec.name, ...details].join("\n")), people = !/^(?:de|lb)\b/i.test(spec.lang);
  const seen = new Set<string>();
  let left = IN_ALL;
  const list = (where: string, facts: string[]): string[] => {
    const fresh = [...new Set(facts)].slice(0, 60).filter((x, i, a) => !a.some((y, n) => n !== i && y !== x && y.includes(x)) && !seen.has(fold(x)));
    for (const x of fresh) seen.add(fold(x));
    const shown = fresh.slice(0, Math.min(PER_PAGE, left));
    left -= shown.length;
    return shown.length ? [`${where} (${shown.map((x) => (x.length > 60 ? `${x.slice(0, 57)}...` : x)).join(", ")}${fresh.length > shown.length ? ` and ${fresh.length - shown.length} more` : ""})`] : [];
  };
  const unsaid = [
    ...(theirs ? [] : [`the name "${spec.name}"`]),
    ...(unknown.length ? [`contact details (${unknown.slice(0, 4).join(", ")}${k!.source === "research" && k!.sourceUrl ? `, read on ${new URL(k!.sourceUrl).hostname}` : ""})`] : []),
    ...forms,
    ...list("Every page", [spec.tagline, spec.description, spec.footer?.text].flatMap((t) => (t ? claims(t, o, people) : []))),
    ...spec.pages.flatMap((p) => list(p.title, [...claims(p.title, o, people), ...claims(p.description ?? "", o, people), ...p.sections.filter((s) => !s.sample).flatMap((s) => unsaidIn(s, o, people))])),
  ];
  return { example: false, named: theirs === true, unsaid };
}
