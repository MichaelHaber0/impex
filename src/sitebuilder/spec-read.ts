// Reads a site description the way models really write it (ADR-0361). A free model names the right thing with another word: a
// button as { text, url }, a list called "questions", a colour in words. Live, five of six descriptions were refused over that,
// and every refusal cost the whole description again. So what has one clear meaning is put in the schema's form; what the
// builder cannot use is left out and named; a made-up fact is shown as the sample content it is. Refused is only what the
// model has to settle: unfinished text, unsafe markup, a link to nowhere, a fact with no source on a real address.
import { fold, ownersWords, type OwnersWords } from "./owner-words.ts";
import { tidyMarkup } from "./markup.ts";
import { ownForm } from "./own-form.ts";
import { inventedFact, unfinished } from "./unfinished.ts";
import { framesAsLinks, lineWords, moreThanWords, plainWords, proseWords, richWords } from "./words.ts";
import { exampleEndpoint, exampleHost, htmlProblem, inventedPhone, nobodysEmail, pageFile, plainAddress, sectionFields, sectionId, sectionSchema, specSchema, unconnected, type Section, type Spec, type SpecProblem } from "./spec.ts";

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => !!x && typeof x === "object" && !Array.isArray(x);
const says = (x: unknown): x is string => typeof x === "string" && x.trim() !== "";
const short = (s: string, max = 60): string => (s.length > max ? `${s.slice(0, max - 3).trimEnd()}...` : s);

export interface Reading {
  /** The description in the schema's form, as far as it could be read: small corrections are applied to this. */
  value: unknown;
  /** Set when the schema accepts it. */
  spec?: Spec;
  /** What was left out, changed or marked as an example: one line each, for the answer. */
  notes: string[];
  /** Why the schema does not accept it. */
  problems: SpecProblem[];
}

/** A picture of the site folder: the path a page uses, its real size, and the words it was saved with. */
export interface Held { src: string; alt?: string | undefined; width?: number | undefined; height?: number | undefined }
/** Finds a picture by the path or the name a description gives it, in the folder of the site with that name. */
export type Pictures = (src: string, site: string) => Held | undefined;

// ------------------------------------------------------------------ names

const flat = (k: string): string => k.toLowerCase().replace(/[^a-z0-9]/g, "");
const keyOf = (o: Obj, names: readonly string[], fits: (x: unknown) => boolean): string | undefined => {
  for (const n of names) { const k = Object.keys(o).find((x) => flat(x) === n && fits(o[x])); if (k !== undefined) return k; }
  return undefined;
};
const list = (words: string): string[] => words.split(" ");
/** Gives `o[field]` the value it has under another name; a field that is there stays as it is. */
function take(o: Obj, field: string, names: string, fits: (x: unknown) => boolean = () => true): void {
  if (o[field] !== undefined) return;
  const from = keyOf(o, [flat(field), ...list(names)], fits);
  if (from !== undefined) { o[field] = o[from]; delete o[from]; }
}
/** Several texts as one: single words get commas ("jasmine, peach"), sentences stand behind each other. */
const together = (texts: string[], joint: string): string => texts.map((t) => t.trim()).join(joint === " " && texts.length > 1 && texts.every((t) => t.trim().length <= 40 && !/[.!?]$/.test(t.trim())) ? ", " : joint);
/** Puts every text meant for `field` into it, in the order it was written, each once: two texts for one place are both wanted. */
function gather(o: Obj, field: string, names: string, joint: string): void {
  const wanted = new Set([flat(field), ...list(names)]);
  const keys = Object.keys(o).filter((k) => wanted.has(flat(k)) && (says(o[k]) || typeof o[k] === "number" || (Array.isArray(o[k]) && (o[k] as unknown[]).length > 0 && (o[k] as unknown[]).every(says))));
  if (!keys.length || (keys.length === 1 && keys[0] === field && !Array.isArray(o[field]))) { if (typeof o[field] === "number") o[field] = String(o[field]); return; }
  const texts = keys.flatMap((k) => (Array.isArray(o[k]) ? together(o[k] as string[], joint) : String(o[k]).trim()));
  for (const k of keys) delete o[k];
  o[field] = [...new Set(texts)].join(joint);
}
const drop = (o: Obj, names: string): void => { const gone = new Set(list(names)); for (const k of Object.keys(o)) if (gone.has(flat(k))) delete o[k]; };
const yes = (x: unknown): boolean | undefined => (typeof x === "boolean" ? x : typeof x === "string" ? (/^(?:true|yes|y|1|required|on)$/i.test(x.trim()) ? true : /^(?:false|no|n|0|optional|off)$/i.test(x.trim()) ? false : undefined) : undefined);
/** A mark that must be true or false; anything else says nothing. */
const mark = (o: Obj, field: string): void => { if (o[field] !== undefined) { const v = yes(o[field]); if (v === undefined) delete o[field]; else o[field] = v; } };
/** What somebody marked as made up, under any name and in any words: { sample: "invented" }, { isPlaceholder: true } (E-1403). */
function sampled(o: Obj): void {
  if (says(o.sample)) o.sample = yes(o.sample) ?? !/^\W*(?:no|not|none|real|genuine|true|given|provided|from)\b/i.test(o.sample);
  for (const k of Object.keys(o)) if (k !== "sample" && /^(?:is)?(?:sample|example|placeholder|fictional|fictitious|demo|dummy|mock|fake|invented|madeup)(?:content|data)?$/.test(flat(k)) && yes(o[k]) !== undefined) { if (yes(o[k])) o.sample = true; delete o[k]; }
  mark(o, "sample");
}
const asText = (o: Obj, ...fields: string[]): void => { for (const f of fields) if (typeof o[f] === "number") o[f] = String(o[f]); };

/** A copy without what says nothing: null anywhere, a long run of blanks, and blank text except where blank means something (the home page's slug, a decoration's alt). */
function solid(v: unknown): unknown {
  if (typeof v === "string") return v.length > 200 ? v.replace(/\s{200,}/g, (run) => (run.includes("\n") ? "\n\n" : " ")) : v;
  if (Array.isArray(v)) return v.filter((x) => x !== null && x !== undefined).map(solid);
  if (!isObj(v)) return v;
  const out: Obj = {};
  for (const [k, x] of Object.entries(v)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype" || x === null || x === undefined) continue;
    if (typeof x === "string" && !x.trim() && !/^(?:slug|path|alt|html)$/i.test(k)) continue;
    out[k] = solid(x);
  }
  return out;
}

const TEXTS = "text intro introduction body description desc descr subtitle subheading subheadline subhead subtext tagline lead leadtext copy content paragraph paragraphs message summary blurb caption";
const ITEM_TEXTS = "description desc descr body content copy detail details summary note blurb subtitle subtext tagline";
const PICTURES = "picture photo img pic imageurl imagesrc photourl thumbnail thumb";
/** What an item can be called by what it is: { dish: "Charred leeks" }. */
const THINGS = "label product item step feature dish service project course drink beverage plate room class event workshop treatment package tour session program programme position benefit reason";
/** "Ethiopia Guji — washed, jasmine and peach." is a name and what is said about it. */
function named(said: string): { name: string; rest?: string } | undefined {
  const t = said.trim();
  for (const m of t.matchAll(/:\s+|\s+[—–-]\s+/g)) {
    if (m.index > 70) break;
    const name = t.slice(0, m.index).trim(), rest = t.slice(m.index + m[0].length).trim();
    if (name.length < 2 || !rest || (/\d$/.test(name) && /^\d/.test(rest))) continue; // "7:00 - 16:00" is not a name
    if (!m[0].startsWith(":") && !/\s/.test(name) && /^\S+?(?::|\s+\d)/.test(rest)) continue; // nor is the "Mon" of "Mon - Fri: 9:00 - 17:00"
    return { name, rest: rest.charAt(0).toLocaleUpperCase() + rest.slice(1) };
  }
  if (t.length <= 80) return { name: t.replace(/[.\s]+$/, "") || t };
  const first = /^(.{2,80}?)[.!?]\s+(?=\S)/.exec(t);
  return first ? { name: first[1]!, rest: t.slice(first[0].length) } : undefined;
}
/** A span of time in any shape: "17-22", ["17:00", "22:00"], { open: "17:00", close: "22:00" }, { closed: true }. */
function span(v: unknown): string {
  if (Array.isArray(v)) return v.map(span).join(v.every(isObj) ? ", " : "-");
  if (!isObj(v)) return v === false ? "closed" : String(v).trim();
  const o = { ...v }, when = (x: unknown): boolean => says(x) || typeof x === "number";
  if (Object.entries(o).some(([k, x]) => /^(?:is)?(?:open|closed)$/.test(flat(k)) && /^[a-z]+$/i.test(String(x)) && yes(x) === flat(k).endsWith("closed"))) return "closed";
  take(o, "from", "open opens opening start starts", when); take(o, "to", "close closes closing end ends until", when);
  const { from, to, ...rest } = o;
  return [when(from) && when(to) ? `${from}-${to}` : [from, to].filter(when).join(" "), ...Object.values(rest).filter((x) => typeof x !== "boolean").map(span)].filter(Boolean).join(" ");
}
const dayOf = (x: unknown): string | undefined => (isObj(x) ? keyOf(x, ["day", "days", "weekday", "weekdays"], (d) => says(d) || (Array.isArray(d) && d.length > 0 && d.every(says))) : undefined);
/** Opening hours in any shape, a line for each: "Monday: 17:00-22:00". */
function hourLines(v: unknown): string[] {
  if (Array.isArray(v)) return v.flatMap(hourLines);
  if (!isObj(v)) return String(v).split(/\r?\n/).flatMap((l) => (l.length > 80 ? l.split(/[,;]\s+/) : [l])).map((l) => l.trim()).filter(Boolean);
  const k = dayOf(v);
  if (k === undefined) return Object.entries(v).map(([d, t]) => `${d}: ${span(t)}`);
  const { [k]: day, ...rest } = v;
  return [`${Array.isArray(day) ? day.join(", ") : String(day)}: ${span(rest)}`];
}
const slugify = (t: string): string => t.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-+|-+$/g, "");

// ------------------------------------------------------------------ the parts

/** A button in the builder's form. One given as a word ("Shop") says its label only: `aimed` finds the page it means. */
function button(x: unknown): unknown {
  if (says(x)) return { label: x.trim() };
  if (!isObj(x)) return x;
  const o = { ...x };
  take(o, "label", "text title name caption", says);
  take(o, "href", "url link to target page path anchor", says);
  take(o, "style", "variant kind type", says);
  for (const s of ["primary", "secondary", "accent"]) if (yes(o[s]) !== undefined) { if (yes(o[s])) o.style ??= s; delete o[s]; }
  const style = typeof o.style === "string" ? /accent/i.test(o.style) ? "accent" : /secondary|outline|ghost|tertiary/i.test(o.style) ? "secondary" : /primary|solid|main/i.test(o.style) ? "primary" : undefined : undefined;
  if (style) o.style = style; else delete o.style;
  drop(o, "variant kind type icon size id");
  return o;
}
const BUTTONS = /^(?:primary|secondary|second|main|header|hero)?(?:actions?|buttons?|btns?|ctas?|links?)$/;
const LINK_NAMES = ["url", "href", "link", "to", "target"];
/** Takes a section's buttons out of it, whatever they are called ("cta", "buttons", "ctaText" with "ctaLink"), in the order written. */
function buttons(o: Obj): unknown[] {
  const out: unknown[] = [], keys = Object.keys(o), address = new Map<string, string>(), taken = new Set<string>();
  // One button's words and address in two fields: { cta: "Start now", ctaLink: "/contact" }, { button: "Start now", link: "contact.html" }. "Read more" is no address but a button of its own.
  for (const k of keys) {
    const words = says(o[k]) && !/^(?:[a-z][a-z\d+.-]*:|[#/.])|\.html?$/i.test((o[k] as string).trim()) ? /^(.*(?:cta|button|btn|action))(text|label|title)?$/.exec(flat(k)) : null;
    if (!words) continue;
    const link = keys.find((x) => says(o[x]) && LINK_NAMES.some((e) => flat(x) === words[1]! + e)) ?? keys.find((x) => !taken.has(x) && says(o[x]) && LINK_NAMES.includes(flat(x)) && !/\s/.test((o[x] as string).trim()));
    if (link !== undefined) taken.add(link);
    if (link !== undefined || words[2]) address.set(k, link ?? "");
  }
  for (const k of keys) {
    if (address.has(k)) { const link = address.get(k)!; out.push(link ? { label: o[k], href: o[link] } : { label: o[k] }); delete o[k]; continue; }
    if (o[k] === undefined || taken.has(k) || !BUTTONS.test(flat(k))) continue;
    const got = Array.isArray(o[k]) ? o[k] as unknown[] : [o[k]];
    if (got.length && !got.every((b) => isObj(b) || says(b))) continue;
    out.push(...got.map(button));
    delete o[k];
  }
  for (const k of taken) delete o[k];
  return out;
}

function picture(x: unknown): unknown {
  if (says(x)) return { src: x.trim() };
  if (!isObj(x)) return x;
  const o = { ...x };
  take(o, "src", "url path file image href", says);
  if (o.alt === undefined) take(o, "alt", "alttext description text title label", says);
  for (const f of ["width", "height"]) if (typeof o[f] === "string" && /^\d+(?:px)?$/.test(o[f])) o[f] = parseInt(o[f], 10);
  return o;
}

/** Names that say something to the page or to a shop system, not to a visitor. */
const TECHNICAL = /^(?:id|key|slug|sku|gtin|ean|href|url|class|style|variant|type|kind|layout|emoji|colou?r|currency|order|index|position|target|alt|sample|title|name|text|price|bio|role|features?|period)$/;
const TECHNICAL_WORD = /^(?:button|btn|link|cta|image|img|photo|picture|icon|aria|data)(?![a-z])|[A-Z_-](?:url|src|id|class|alt|name)$|(?:Url|URL|Src|Id|ID|Class|Alt|Name)$/;
/** What is simply true of an item is said in a word. */
const TRAITS = /^(?:vegan|vegetarian|spicy|halal|kosher|organic|fairtrade|handmade|seasonal|glutenfree|dairyfree|lactosefree|nutfree|sugarfree|decaf|limited|soldout|new)$/;
/** What an item says under a name of its own is content too ("origin": "Guji", "notes": ["jasmine", "peach"]): it goes behind its text. */
function ownWords(o: Obj, max: number): void {
  for (const k of Object.keys(o)) {
    if (TECHNICAL.test(flat(k)) || TECHNICAL_WORD.test(k)) continue;
    const v = o[k], name = readable(k), said = says(v) ? v.trim() : Array.isArray(v) && v.length && v.every(says) ? together(v, " ") : yes(v) && TRAITS.test(flat(k)) ? name : undefined;
    if (said === undefined) continue;
    const line = `${said === name || /^(?:badge|tag|label|points|bullets|highlights|facts)$/i.test(name) ? "" : `${name}: `}${said}${/[.!?]$/.test(said) ? "" : "."}`;
    const before = says(o.text) ? `${o.text.trim()}${/[.!?:]$/.test(o.text.trim()) ? "" : "."} ` : "";
    if (before.length + line.length > max) continue; // named in the answer as not used
    o.text = before + line;
    delete o[k];
  }
}
/** A technical name as words: "business_name", "contactPerson" and "monthly-volume" are "Business name", "Contact person" and "Monthly volume". */
function readable(k: string): string {
  const t = k.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}
const technicalName = (t: string): boolean => /^[a-z][A-Za-z0-9]*(?:[_-][A-Za-z0-9]+)*$/.test(t.trim());
const SIGNS: Record<string, string> = { usd: "$", eur: "€", gbp: "£", ils: "₪", jpy: "¥", cad: "CA$", aud: "A$" };
/** A price without a currency of its own takes the sign of the one beside it: "from 15" with EUR is "from €15". */
function money(o: Obj): void {
  asText(o, "price");
  if (!says(o.currency)) return;
  const sign = SIGNS[flat(o.currency)] ?? (/^[^\w\s]{1,2}$/.test(o.currency.trim()) ? o.currency.trim() : undefined);
  if (says(o.price) && /\d/.test(o.price) && !/\p{Sc}|\b(?:[A-Z]{3}|kr|Rs)\b/u.test(o.price)) o.price = sign ? o.price.trim().replace(/\d/, (d) => `${sign}${d}`) : `${o.price.trim()} ${o.currency.trim()}`;
  delete o.currency;
}

const rows = (v: unknown): v is Obj[] => Array.isArray(v) && v.length > 0 && v.every(isObj);
const SIZES = /^(?:variants?|sizes?|options?|prices?|pricing|weights?|versions?)$/;
/** A product sold in several sizes is one product: its prices stand beside it, or behind its text when they take more room. */
function sizes(o: Obj): void {
  const when = (x: unknown): boolean => says(x) || typeof x === "number";
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (!SIZES.test(flat(k)) || (!rows(v) && !isObj(v))) continue;
    const each = rows(v) ? v.map((r) => { const c = { ...r }; take(c, "price", "cost amount"); money(c); take(c, "name", "label title size weight option variant quantity volume format", when); return [c.name, c.price]; }) : Object.entries(v);
    if (!each.length || !each.every(([n, p]) => when(n) && when(p))) continue;
    delete o[k];
    const line = each.map(([n, p]) => `${String(n)} ${String(p)}`).join(", ");
    if (o.price === undefined && line.length <= 60) o.price = line;
    else o.text = [o.text, ...each.map(([n, p]) => `${String(n)}: ${String(p)}.`)].filter(says).join(" ");
  }
}

/** What describes an item and never names it. */
const REMARKS = /^(?:origin|region|weight|size|year|date|duration|time|when|where|location|allergens?|ingredients?|category|tags?|badge|level|author|colou?rs?|material|process|roast|status|unit|cost|amount|includes?)$/;

/** The list a section of that type is made of. */
/** The fields that say what one entry of a list is. */
const NAMING: Record<string, string> = { faq: "q question", stats: "label value number", testimonials: "quote review text name author", pricing: "name title plan tier" };
const ENTRY_FIELD = new Set(list(`q question quote review text name author title plan tier label value number heading headline price cost amount period image icon emoji url href link a answer role company person customer job position bio features items includes size sizes options variants cta button action currency ${ITEM_TEXTS} ${PICTURES}`));
/** One entry given where a list belongs ({ name: "House blend", price: 9 }), not a list by name ({ Label: "£0.20", Poster: "£4" }): its fields are written as fields, or it has no others than fields. */
function oneEntry(type: string, map: Obj): boolean {
  const keys = Object.keys(map), naming = list(NAMING[type] ?? "name title heading headline"), names = keys.filter((k) => naming.includes(flat(k)) && (says(map[k]) || typeof map[k] === "number"));
  return names.some((k) => /^[a-z]/.test(k)) || (names.length === 1 && keys.every((k) => ENTRY_FIELD.has(flat(k))));
}
const LISTS: Record<string, string> = { features: "items", steps: "items", stats: "items", testimonials: "items", faq: "items", team: "items", list: "items", pricing: "plans", gallery: "images", info: "groups" };

function item(type: string, x: unknown): unknown {
  const line = says(x) ? x : undefined;
  if (line !== undefined) {
    if (type === "gallery") return picture(line);
    if (type === "list" || type === "features" || type === "steps") return item(type, { text: line });
    return x;
  }
  if (!isObj(x)) return x;
  const o = { ...x };
  // { name: "House blend", sections: ["Whole bean", "Espresso grind"] }: what it can be had as, not a part of the page.
  if (o.options === undefined && Array.isArray(o.sections) && o.sections.length && o.sections.every(says)) { o.options = o.sections; delete o.sections; }
  switch (type) {
    case "features": case "steps": case "list": {
      const name = type === "list" ? "name" : "title";
      take(o, name, `name title heading headline ${THINGS}`, says);
      // A word nobody foresaw, in the first place: { cocktail: "Smoked Negroni", price: 12 }. What stands further back is a remark.
      const first = Object.keys(o)[0];
      if (o[name] === undefined && first !== undefined && says(o[first]) && o[first].length <= 80 && !/^\d/.test(o[first]) && !list(ITEM_TEXTS).includes(flat(first)) && !TECHNICAL.test(flat(first)) && !TECHNICAL_WORD.test(first) && !REMARKS.test(flat(first))) { o[name] = o[first]; delete o[first]; }
      gather(o, "text", ITEM_TEXTS, " ");
      if (type === "list") { sizes(o); take(o, "price", "cost amount"); money(o); take(o, "image", PICTURES); if (o.image !== undefined) o.image = picture(o.image); }
      else if (type === "features") { take(o, "icon", "emoji symbol", says); if (typeof o.icon === "string" && (o.icon.length > 8 || !/[^\x20-\x7e]/.test(o.icon))) delete o.icon; } // the word "coffee" is no picture
      if (o[name] === undefined && says(o.text)) { const n = named(o.text); if (n) { o[name] = n.name; if (n.rest) o.text = n.rest; else delete o.text; } }
      if (type === "steps") for (const k of Object.keys(o)) if (/^(?:step|number|no|order|index)$/.test(flat(k)) && /^\d+\.?$/.test(String(o[k]))) delete o[k]; // the builder numbers them
      ownWords(o, 1500);
      return o;
    }
    case "stats": take(o, "value", "number figure stat count amount"); take(o, "label", "title name text description caption unit", says); asText(o, "value", "label"); return o;
    case "testimonials": take(o, "quote", "text body content review comment message", says); take(o, "name", "author person by customer client", says); take(o, "role", "company title position location business", says); return o;
    case "faq": take(o, "q", "question title name heading", says); gather(o, "a", "answer text body description content response", " "); return o;
    case "team": take(o, "role", "title position job jobtitle", says); gather(o, "bio", "text description desc about body", " "); take(o, "image", `${PICTURES} avatar portrait`); if (o.image !== undefined) o.image = picture(o.image); return o;
    case "pricing":
      take(o, "name", "title plan tier", says); take(o, "price", "cost amount"); take(o, "period", "per interval billing frequency", says); take(o, "features", "items includes benefits bullets perks", Array.isArray);
      // { highlight: "Best value" } is a word, { highlight: true } a mark. The builder's badge says "Most popular"; other words stay on the plan.
      for (const k of Object.keys(o)) {
        const v = o[k], on = yes(v);
        if (!/^(?:is)?(?:featured|popular|mostpopular|highlight(?:ed)?|recommended)$/.test(flat(k)) || (on === undefined && !says(v))) continue;
        delete o[k];
        if (on !== undefined) o.featured ??= on;
        else if (/popular/i.test(v as string)) o.featured = true;
        else o.badge = says(o.badge) ? `${o.badge}. ${v as string}` : v;
      }
      if (says(o.badge) && /popular/i.test(o.badge)) { o.featured = true; delete o.badge; }
      take(o, "cta", "button action link", (v) => isObj(v) || says(v)); if (o.cta !== undefined) o.cta = button(o.cta);
      money(o); mark(o, "featured");
      // A plan has no text of its own: what it says about itself is the first thing it offers.
      gather(o, "text", `${ITEM_TEXTS} badge`, " ");
      if (says(o.text) && o.text.length <= 300 && (o.features === undefined || Array.isArray(o.features))) { o.features = [o.text, ...(o.features as unknown[] | undefined ?? [])]; delete o.text; }
      return o;
    case "info":
      take(o, "label", "title name heading", says); take(o, "lines", "items text value values content body details description line hours times");
      if (says(o.lines)) o.lines = (o.lines as string).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      else if (isObj(o.lines)) o.lines = hourLines(o.lines);
      else if (Array.isArray(o.lines)) o.lines = o.lines.flatMap((l) => (dayOf(l) === undefined ? [l] : hourLines(l)));
      return o;
    case "gallery": { const p = picture(o) as Obj; take(p, "caption", "text description desc title label", says); return p; }
  }
  return o;
}

const TYPES: Record<string, string> = Object.fromEntries(Object.entries({
  hero: "hero masthead jumbotron splash herobanner heroheader heroimage cover", features: "features benefits highlights values reasons whyus cards featuregrid featurelist services", steps: "steps process howitworks timeline",
  stats: "stats stat statistics numbers metrics figures", pricing: "pricing plans pricingtable", testimonials: "testimonials testimonial reviews quotes quote", faq: "faq faqs questions qa", gallery: "gallery images photos",
  cta: "cta calltoaction ctabanner ctaband", contact: "contact contactform contactus form inquiry enquiry inquiryform enquiryform", text: "text richtext paragraph content about story prose markdown copy article",
  team: "team people staff members", list: "list products product productlist productgrid menu catalog catalogue pricelist", info: "info details information hours openinghours location", html: "html custom markup",
}).flatMap(([type, names]) => list(names).map((n) => [n, type])));
/** "about-section" and "Contact Block" are the types they name. */
const typeOf = (word: string): string | undefined => TYPES[flat(word)] ?? TYPES[flat(word).replace(/(?:section|block|area)$/, "")];
const priced = (x: unknown): boolean => isObj(x) && Object.entries(x).some(([k, v]) => /^(?:price|cost|amount)$/.test(flat(k)) || (SIZES.test(flat(k)) && rows(v) && v.some(priced)));
/** The type a section with an unknown one is built as, by what it holds. */
function nearest(o: Obj): string | undefined {
  const lists = Object.keys(o).filter((k) => Array.isArray(o[k]) && (o[k] as unknown[]).length > 0 && !BUTTONS.test(flat(k)));
  if (says(o.html)) return "html";
  if (isObj(o.form) || lists.some((k) => flat(k) === "fields")) return "contact";
  if (lists.length) { const first = (o[lists[0]!] as unknown[])[0]; return isObj(first) && Object.keys(first).some((k) => /^(?:q|question)$/.test(flat(k))) ? "faq" : "list"; }
  if (Object.keys(o).some((k) => BUTTONS.test(flat(k)) && (isObj(o[k]) || Array.isArray(o[k])))) return "cta";
  return Object.keys(o).some((k) => says(o[k]) && list(TEXTS).includes(flat(k))) ? "text" : undefined;
}

// ------------------------------------------------------------------ forms

const FIELD_TYPES: Array<[string, RegExp]> = [
  ["checkbox", /multi\w*[- ]?(?:select|choice)|checkboxes|checklist/i], ["text", /date-?time|^time/i], ["email", /e-?mail/i], ["tel", /^tel|phone|mobile|cell/i], ["textarea", /area|multi-?line|long|message|paragraph/i], ["select", /select|drop-?down|choice|radio|options?|list/i],
  ["checkbox", /check|bool|consent|agree|toggle/i], ["number", /num|int|quantity|amount/i], ["date", /date|day/i], ["url", /url|web|link/i], ["text", /text|string|name|input|line/i],
];
/** What a static site must never ask for: it would travel by plain email or through somebody else's form service. */
const SECRET = /\bpass(?:word|code|phrase)\b|\bpin\b(?! ?code)|\bcard (?:number|no)\b|\b(?:credit|debit) ?card\b|\bcvv?c?\b|\biban\b|\baccount number\b|\bsocial security\b|\bssn\b/i;
/** What a field says to the browser or to a form service, not to the visitor. */
const FIELD_SETTINGS = /^(?:id|name|key|value|placeholder|example|autocomplete|autofocus|pattern|min|max|minlength|maxlength|step|rows|cols|width|size|order|validation|validate|class|style|layout|disabled|readonly|multiple|hidden|inputmode|aria\w*)$/;
/** One question of a form in the builder's words. `left`: what it says and the builder cannot show. */
function field(x: unknown): { field: Obj; left: string[] } | undefined {
  const o: Obj = says(x) ? { label: x } : isObj(x) ? { ...x } : {};
  take(o, "label", "title text question", says);
  if (!says(o.label)) take(o, "label", "name id key", says);
  if (!says(o.label)) return undefined;
  const asked = technicalName(o.label) ? readable(o.label) : o.label;
  take(o, "type", "kind input fieldtype", says); take(o, "required", "mandatory"); take(o, "options", "choices values", Array.isArray);
  gather(o, "hint", "help helptext helpertext description note", " "); take(o, "hint", "placeholder example", says); take(o, "group", "grouptitle fieldset legend section", says);
  const words = `${says(o.type) ? o.type : ""}`, options = Array.isArray(o.options) ? o.options.map((v) => (isObj(v) ? v.label ?? v.text ?? v.name ?? v.value : v)).filter((v) => says(v) || typeof v === "number").map(String) : [];
  const byWord = words ? FIELD_TYPES.find(([, re]) => re.test(words))?.[0] : undefined;
  const byLabel = options.length ? "select" : /e-?mail/i.test(asked) ? "email" : /\b(?:phone|tel(?:ephone)?|mobile)\b/i.test(asked) ? "tel" : /\b(?:message|comments?|notes?|anything else|tell us|details)\b/i.test(asked) ? "textarea" : "text";
  let type = byWord ?? byLabel;
  if (type === "select" && !options.length) type = "text";
  if (type === "text" && options.length) type = "select";
  const label = asked.replace(/\s*\*\s*$/, "").trim();
  return {
    field: { label, type, ...(yes(o.required) ?? /\*\s*$/.test(asked) ? { required: true } : {}), ...(options.length ? { options } : {}), ...(says(o.hint) && o.hint.trim() !== label ? { hint: o.hint } : {}), ...(says(o.group) ? { group: o.group.trim() } : {}) },
    left: Object.keys(o).filter((k) => !/^(?:label|type|required|options|hint|group)$/.test(k) && !FIELD_SETTINGS.test(flat(k)) && o[k] !== false),
  };
}
const kindOf = (x: unknown): string => (isObj(x) && says(x.type) ? x.type : "");
/** Questions sent in parts, each with a list of its own, stand under the heading of their part. */
const inParts = (all: unknown[]): unknown[] => all.flatMap((x) => {
  const key = isObj(x) && (!says(x.type) || /group|fieldset|section|step|part/i.test(x.type)) ? keyOf(x, list("fields inputs questions items"), (v) => Array.isArray(v) && v.some(isObj)) : undefined;
  if (!isObj(x) || key === undefined) return [x];
  const group = [x.group, x.legend, x.title, x.heading, x.label, x.name].find(says);
  return (x[key] as unknown[]).map((f) => (group === undefined || !(isObj(f) || says(f)) ? f : { group, ...(isObj(f) ? f : { label: f }) }));
});
/** What a form service or a script fills in, never a visitor: { type: "hidden" }, "_gotcha", a honeypot, a captcha. */
const unseen = (x: unknown): string | undefined => {
  if (!isObj(x)) return undefined;
  const name = [x.label, x.name, x.id].find(says) ?? kindOf(x);
  return yes(x.hidden) || /hidden|captcha/i.test(kindOf(x)) || [x.name, x.id].some((n) => says(n) && /^_|honey-?pot|bot-?field|captcha/i.test(n)) ? name : undefined;
};
/** Every form of a site goes to one address: a form that names another one is told so. */
const elsewhere = (wanted: string, address: string): string => `the form's own address ${short(wanted.replace(/^mailto:/i, ""), 80)} (every form of the site sends to ${address}; only one address can be set, in contact)`;
function contactSection(o: Obj, note: (text: string) => void): void {
  const form = o.form;
  if (isObj(form)) {
    const f = { ...form };
    take(o, "formTitle", "formheading"); take(f, "title", "heading headline", says);
    if (says(f.name) && !technicalName(f.name)) take(f, "title", "name", says);
    if (o.formTitle === undefined) { if (says(f.title)) o.formTitle = f.title; }
    else if (says(f.title) && f.title !== o.formTitle) note(`the form's second title "${short(f.title)}"`);
    delete f.title;
    gather(f, "intro", "text description subtitle", " "); if (says(f.intro)) { o.intro = [o.intro, f.intro].filter(says).join(" "); delete f.intro; }
    for (const [to, names] of [["fields", "inputs questions items"], ["submitLabel", "submit submittext button buttontext buttonlabel submitbutton"], ["formNote", "note hint footnote disclaimer"], ["formEndpoint", "endpoint action url"], ["email", "recipient to sendto mail"]] as const) {
      take(f, to, names);
      if (o[to] === undefined && f[to] !== undefined) o[to] = isObj(f[to]) ? (f[to] as Obj).label ?? (f[to] as Obj).text : f[to];
      else if (to === "email" && says(f.email) && f.email !== o.email) note(elsewhere(f.email, String(o.email)));
      delete f[to];
    }
    o.form = true;
    const left = Object.keys(f).filter((k) => !/^(?:id|name|type|method|enabled)$/.test(flat(k)));
    if (left.length) note(`form ${left.join(", ")}`);
  } else if (typeof form === "string") o.form = yes(form) ?? !/^\W*(?:no|none|not|without|off|disabled)\b/i.test(form);
  take(o, "fields", "formfields inputs fieldsets fieldgroups groups", Array.isArray); take(o, "formTitle", "formheading", says); take(o, "formNote", "note formhint footnote", says);
  take(o, "submitLabel", "submit submittext submitbutton buttontext buttonlabel button", says);
  if (Array.isArray(o.fields)) {
    const fields: Obj[] = [], hidden: string[] = [];
    for (const x of inParts(o.fields)) {
      const out = unseen(x);
      if (out !== undefined) { hidden.push(out); continue; }
      const read = field(x);
      if (!read) { note("a form field without a label"); continue; }
      const f = read.field;
      if (/^(?:submit|button|reset)$/i.test(kindOf(x).trim())) { if (!/reset/i.test(kindOf(x))) o.submitLabel ??= f.label; continue; } // the form's button is no question
      if (SECRET.test(String(f.label)) || (isObj(x) && /password/i.test(String(x.type)))) { note(`the form field "${short(String(f.label), 40)}" (a site like this must not ask for passwords, card or account numbers)`); continue; }
      if (isObj(x) && /file|upload|attach/i.test(String(x.type))) { note(`the form field "${short(String(f.label), 40)}" (a file cannot be sent from a static site)`); continue; }
      if (read.left.length) note(`the form field "${short(String(f.label), 40)}": ${read.left.slice(0, 5).join(", ")}`);
      fields.push(f);
    }
    if (hidden.length) note(`form fields a visitor never sees: ${hidden.slice(0, 6).join(", ")}`);
    if (fields.length) o.fields = fields; else delete o.fields;
  }
}

// ------------------------------------------------------------------ sections, pages, the whole

interface Found { left: string[]; changed: string[]; contact: Obj; /** The owner's words. */ said?: string; /** Sections whose words came with HTML tags. */ tagged: string[]; /** One part of a description: its words are read with the whole. */ part?: boolean; /** The site's own script. */ code?: string }

/** Fields of a section that are shown as they are, without bold or links. */
const PLAIN = new Set(list("name title eyebrow label value price period role q caption alt formTitle submitLabel options group icon email phone hours"));
const NAMES = /^(?:type|id|title|heading|headline|header|sectiontitle|name)$/;
/**
 * What a section's words mean, not the signs they were written with (E-1986): live a visitor read "<h2>Our story</h2><p>We roast".
 * A text section that holds more than words is built from that markup, unless the security policy would block it.
 */
function inWords(o: Obj, at: string, found: Found): void {
  if (found.part) return;
  const named = Object.keys(o).find((k) => /^(?:title|heading|headline)$/.test(flat(k)) && says(o[k])), links: string[] = [];
  const unframed = (v: unknown): unknown => {
    if (typeof v === "string") { const r = framesAsLinks(v, named ? plainWords(String(o[named])) : ""); links.push(...r.links); return r.html; }
    return Array.isArray(v) ? v.map(unframed) : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, e]) => [k, unframed(e)])) : v;
  };
  for (const k of Object.keys(o)) o[k] = unframed(o[k]);
  if (links.length) found.changed.push(`${at}: a frame of another site (a map, a video) would load from there before a visitor asked for it, so it is a link: ${links.slice(0, 4).join("; ")}.`);
  if (o.type === "html") return;
  if (o.type === "text") {
    const own = Object.keys(o).find((k) => { const v = o[k]; return !NAMES.test(flat(k)) && says(v) && moreThanWords(v) && !htmlProblem(tidyMarkup(v).html); });
    if (own !== undefined) { const html = o[own]; delete o[own]; o.type = "html"; o.html = html; found.changed.push(`${at}: its text holds more than words (a table, a form, a picture or boxes), so it is an "html" section with that markup.`); }
  }
  let tags = false;
  const said = (v: string, t: string): string => {
    if (v.trim() && !t.trim()) found.changed.push(`${at}: "${short(v, 60)}" holds no words a visitor could read${spacer(o) ? ", so this section is left out" : ""}.`);
    else tags ||= t !== v && /<[a-z/!]/i.test(v);
    return t;
  };
  const read = (v: unknown, field: string): unknown => {
    if (typeof v === "string") return said(v, PLAIN.has(field) ? plainWords(v) : o.type === "text" && field === "" ? proseWords(v) : richWords(v));
    if (Array.isArray(v)) return v.flatMap((e: unknown) => { if (typeof e !== "string") return [read(e, field || "-")]; const lines = lineWords(e); said(e, lines.join("")); return lines; });
    return isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, e]) => [k, read(e, k)])) : v;
  };
  for (const k of Object.keys(o)) if (k !== "html" && k !== "type") o[k] = read(o[k], NAMES.test(flat(k)) || PLAIN.has(k) ? k : "");
  if (tags) found.tagged.push(at);
}
/** A text section with nothing but a text. */
const spacer = (o: Obj): boolean => o.type === "text" && Object.keys(o).filter((k) => !/^(?:type|id|sample)$/.test(k)).length === 1;
const asPlain = (o: Obj, ...fields: string[]): void => { for (const f of fields) if (says(o[f])) o[f] = plainWords(o[f]); };
function plainly(v: unknown, field = ""): unknown {
  if (typeof v === "string") return PLAIN.has(field) ? plainWords(v) : field === "address" ? plainWords(v, ", ") : v;
  if (Array.isArray(v)) return v.map((e) => plainly(e, field));
  return isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, e]) => [k, plainly(e, k)])) : v;
}

const PICTURE_SECTION = /^(?:full(?:width|bleed)?|single|large|wide)?(?:image|photo|picture|img|figure)(?:section|block|area)?$/;
/** { type: "image", src, alt } is a gallery of one; with words of its own it is a text beside its picture. */
function pictureSection(o: Obj): void {
  const words = Object.keys(o).some((k) => /^(?:body|text|content|paragraphs?)$/.test(flat(k)) && (says(o[k]) || Array.isArray(o[k])));
  o.type = words ? "text" : "gallery";
  if (!words && Array.isArray(o.images)) return;
  take(o, "image", PICTURES);
  const p: Obj = isObj(o.image) ? { ...o.image } : says(o.image) ? { src: o.image } : {};
  for (const k of Object.keys(o)) if ((words ? /^(?:src|url|path|file|alt|alttext|width|height)$/ : /^(?:src|url|path|file|alt|alttext|width|height|caption|description|subtitle)$/).test(flat(k)) && p[k] === undefined) { p[k] = o[k]; delete o[k]; }
  delete o.image;
  if (Object.keys(p).length) o[words ? "image" : "images"] = words ? p : [p];
}

/** One section. `first`: it stands at the top of its page, where a "banner" is the hero and not a call to action. */
function section(x: unknown, at: string, found: Found, first = false): unknown {
  if (says(x)) x = { type: "text", body: x };
  if (!isObj(x)) return x;
  const o: Obj = { ...x };
  take(o, "type", "kind sectiontype component", says);
  if (says(o.type) && PICTURE_SECTION.test(flat(o.type))) pictureSection(o);
  if (says(o.type)) {
    const known = first && /^(?:banner|header|welcome|intro)$/.test(flat(o.type)) ? "hero" : typeOf(o.type), as = known ?? nearest(o);
    if (as && !known) found.changed.push(`${at}: there is no section type "${short(o.type, 30)}", so it is built as "${as}".`);
    if (as) o.type = as;
  }
  // The address of its form, not a button that reads "mailto:..." (E-2201). Beside a button's own words it is where that button leads.
  if (o.type === "contact" && o.formEndpoint === undefined && o.form !== false && !Object.keys(o).some((k) => /^(?:button|btn|cta|link|actions$|primary|secondary)/.test(flat(k)))) {
    for (const k of ["action", "target"]) if (says(o[k]) && (/^mailto:[^\s@,;?]+@[^\s@,;?]+\.[a-z]{2,}$/i.test(o[k].trim()) || (k === "action" && /^https:\/\//i.test(o[k].trim())))) { o.formEndpoint = o[k].trim(); delete o[k]; }
  }
  inWords(o, at, found);
  const type = String(o.type);
  take(o, "title", "heading headline header sectiontitle name", says);
  asText(o, "title");
  sampled(o);
  if (o.id !== undefined) { const id = slugify(String(o.id)); if (id) o.id = id; else delete o.id; }
  if (type === "contact") {
    contactSection(o, (t) => found.left.push(`${at}: ${t}`));
    // Contact facts belong to the whole site: every page's footer shows them.
    for (const [to, names] of [["email", "mail emailaddress recipient to"], ["phone", "telephone tel phonenumber"], ["address", "location streetaddress"], ["hours", "openinghours"], ["formEndpoint", "endpoint formurl formaction"]] as const) {
      take(o, to, names);
      if (o[to] === undefined) continue;
      if (found.contact[to] === undefined) { found.contact[to] = o[to]; if (o.sample === true && found.contact.source === undefined) found.contact.source = "sample"; }
      else if (JSON.stringify(found.contact[to]) !== JSON.stringify(o[to])) found.left.push(`${at}: ${to === "email" ? elsewhere(String(o[to]), String(found.contact[to])) : `${to} (the site has another one in contact.${to})`}`);
      delete o[to];
    }
  }
  if (type === "html") {
    take(o, "html", "markup code content body", says);
    const form = says(o.html) && !found.part ? ownForm(o.html, found.code) : undefined;
    // What the builder's form cannot hold stays the model's own markup, instead of a refusal about fields the model never wrote.
    if (form && sectionSchema.safeParse({ ...form, id: undefined, type: "contact" }).success) {
      found.changed.push(`${at}: its markup is a form that sends nowhere, so it is built as a contact section with the same ${(form.fields as unknown[]).length} question(s): labelled, marked as not connected, and sent to the owner's address once the description has one. Change it there (fields, formTitle, submitLabel).`);
      const { html: _html, intro: own, ...rest } = o, { title, intro, ...more } = form, second = says(title) && says(o.title) && title !== o.title.trim() ? `## ${title}` : undefined;
      const above = [own, second, intro].filter(says).join("\n\n");
      return section({ ...more, ...(says(title) ? { title } : {}), ...rest, ...(above ? { intro: above } : {}), type: "contact" }, at, found, first);
    }
    if (says(o.html)) o.html = tidied(o.html, at, found);
  }
  if (type === "text") for (const k of Object.keys(o)) if (/^(?:bullets|points|items|list)$/.test(flat(k)) && Array.isArray(o[k]) && (o[k] as unknown[]).every(says)) { o.body = [o.body, (o[k] as string[]).map((l) => `- ${l.trim()}`).join("\n")].filter(says).join("\n\n"); delete o[k]; }
  // The main button of a call to action stays the main one, wherever it was written; a text with a body keeps the line above it.
  const lead = type === "cta" && (isObj(o.action) || says(o.action)) ? [button(o.action)] : [], above = type === "text" && says(o.body) && says(o.intro) ? o.intro : undefined;
  if (lead.length) delete o.action;
  if (above !== undefined) delete o.intro;
  const own = [...lead, ...buttons(o)];
  if (type === "hero") take(o, "eyebrow", "kicker badge pretitle overline", says);
  gather(o, type === "hero" || type === "cta" ? "text" : type === "text" ? "body" : "intro", TEXTS, type === "text" ? "\n\n" : " ");
  if (above !== undefined) o.intro = above;
  if (type === "cta" && own.length) o.action = own.shift();
  if (own.length > 3) { found.left.push(`${at}: the buttons ${own.slice(3).map((b) => `"${short(String((b as Obj).label ?? ""), 30)}"`).join(", ")} (three at most)`); own.length = 3; }
  if (own.length) o.actions = own;
  if ((type === "hero" || type === "text") && o.image === undefined) take(o, "image", PICTURES);
  if (type === "hero" && o.image === undefined) take(o, "image", "backgroundimage backgroundimg backgroundpicture bgimage heroimage coverimage background cover", (v) => isObj(v) || (says(v) && /\.(?:jpe?g|png|webp|avif|gif|svg)$/i.test(v.trim())));
  if ((type === "hero" || type === "text") && o.image !== undefined) o.image = picture(o.image);
  if (o.layout !== undefined) { if (type === "hero" && typeof o.layout === "string") o.layout = /cent/i.test(o.layout) ? "center" : "split"; else delete o.layout; }
  const main = LISTS[type];
  if (type === "info") namedGroups(o);
  if (main) {
    // { "House Blend": { price: 18 } } and { "Do you ship?": "Yes." } are lists by name.
    const map = o[main];
    if (type !== "info" && type !== "gallery" && isObj(map)) o[main] = oneEntry(type, map) ? [map] : Object.entries(map).map(([name, v]) => (isObj(v) ? { name, ...v } : type === "stats" ? { label: name, value: v } : type === "pricing" ? { name, price: v } : type === "testimonials" ? { name, quote: v } : { name, text: v }));
    if (!Array.isArray(o[main])) {
      const lists = Object.keys(o).filter((k) => k !== "actions" && Array.isArray(o[k]) && (o[k] as unknown[]).length > 0);
      const from = lists.length === 1 ? lists[0] : lists.find((k) => /^(?:items|entries|list|cards|rows)$/.test(flat(k)) || TYPES[flat(k)] === type);
      if (from !== undefined && o[main] === undefined) { o[main] = o[from]; delete o[from]; }
    }
    if (Array.isArray(o[main])) {
      const items = o[main] as unknown[];
      if (type === "info" && items.length && items.every(says)) o[main] = [{ label: says(o.title) ? o.title : "Details", lines: items }];
      if (type === "features" && items.some(priced)) o.type = "list";
      o[LISTS[String(o.type)]!] = (o[main] as unknown[]).map((it) => item(String(o.type), it));
    } else if (o[main] === undefined && says(o.intro)) { // only words: they are shown as words
      if (type !== "info") found.changed.push(`${at}: the ${type} section has no ${main}, so its words are built as "text".`);
      o.type = "text"; o.body = o.intro; delete o.intro;
    }
  }
  return found.part ? o : plainly(o);
}

/** What an info section says under names of its own is a group each: { address: "48 Alder Row" }, { hours: { Mon: "9-17" } }, { monday: "9-17" }. */
function namedGroups(o: Obj): void {
  const given = o.groups === undefined ? keyOf(o, ["days", "schedule", "items", "entries"], (v) => rows(v) && v.every((d) => dayOf(d) !== undefined)) : undefined;
  const groups: Obj[] = [], days: Obj = {}, whole = says(o.title) ? o.title : "Opening hours";
  if (given !== undefined) { groups.push({ label: whole, lines: hourLines(o[given]) }); delete o[given]; }
  for (const k of Object.keys(o)) {
    const v = o[k], name = flat(k);
    if (/^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*$/.test(name) && !Array.isArray(v)) { days[readable(k)] = v; delete o[k]; continue; }
    if (/^(?:type|title|id|sample|groups|actions|layout|style|lines|items|entries|list|details|variant|icon|columns?)$/.test(name) || list(TEXTS).includes(name) || BUTTONS.test(name) || PICTURES.split(" ").includes(name)) continue;
    const lines = says(v) ? v.split(/\r?\n/) : typeof v === "number" ? [String(v)] : Array.isArray(v) && v.length && v.every((x) => says(x) || dayOf(x) !== undefined) ? v.flatMap((x) => (says(x) ? [x] : hourLines(x))) : isObj(v) && Object.values(v).length ? /hour|time|schedule/.test(name) ? hourLines(v) : [Object.values(v).filter((x) => says(x) || typeof x === "number").join(", ")] : [];
    if (!lines.some(says)) continue;
    groups.push({ label: readable(k), lines: lines.map((l) => l.trim()).filter(Boolean) });
    delete o[k];
  }
  if (Object.keys(days).length) groups.push({ label: whole, lines: hourLines(days) });
  // The only thing such a section says goes by the section's own title.
  if (groups.length === 1 && o.groups === undefined && !["lines", "items", "entries", "list", "details"].some((k) => Array.isArray(o[k])) && /hour|time|schedule/i.test(String(groups[0]!.label))) groups[0]!.label = whole;
  if (groups.length) o.groups = [...(Array.isArray(o.groups) ? o.groups : []), ...groups];
}
/** The list inside a category: its entries have names of their own. A product's sizes, pictures or links are no such list. */
const inside = (entry: Obj): string[] => (priced(entry) ? [] : Object.keys(entry).filter((k) => { const v = entry[k]; return rows(v) && !BUTTONS.test(flat(k)) && !SIZES.test(flat(k)) && v.every((r) => keyOf(r, ["name", "title", "heading", "question", "q", ...list(THINGS)], says) !== undefined); }));
/** A menu with categories, or questions by topic, is a list for each: the first keeps the title, the last the buttons. */
function apart(x: unknown): unknown[] {
  if (!isObj(x)) return [x];
  const type = says(x.type) ? typeOf(x.type) : undefined;
  if (!/^(?:list|faq|features|team)$/.test(type ?? "")) return [x];
  const lists = Object.keys(x).filter((k) => rows(x[k]) && !BUTTONS.test(flat(k)));
  let parts: Array<{ name: string; items: Obj[]; more?: Obj }> = [], used: string[] = [];
  const maps = Object.keys(x).filter((k) => isObj(x[k]) && Object.values(x[k]).length > 0 && Object.values(x[k]).every(rows));
  if (maps.length === 1 && !lists.length) { used = maps; parts = Object.entries(x[maps[0]!] as Obj).map(([name, items]) => ({ name, items: items as Obj[] })); }
  else if (lists.length === 1) {
    for (const entry of x[lists[0]!] as Obj[]) {
      const own = inside(entry);
      if (own.length !== 1) return [x];
      const { [own[0]!]: items, ...more } = entry;
      take(more, "title", "name heading category label topic group section", says);
      const { title, ...rest } = more;
      parts.push({ name: says(title) ? title : "", items: items as Obj[], more: rest });
    }
    used = lists;
  } else if (lists.length > 1 && !lists.some((k) => /^(?:items|entries|images|fields|plans|groups)$/.test(flat(k)))) { used = lists; parts = lists.map((k) => ({ name: technicalName(k) ? readable(k) : k, items: x[k] as Obj[] })); }
  if (!parts.length) return [x];
  const head: Obj = { ...x }, last: Obj = {};
  for (const k of used) delete head[k];
  take(head, "title", "heading headline header sectiontitle name", says);
  if (parts.length > 1) for (const k of Object.keys(head)) if (BUTTONS.test(flat(k))) { last[k] = head[k]; delete head[k]; }
  const both = (a: unknown, b: string): string | undefined => (says(a) && b && flat(a) !== flat(b) && a.length + b.length < 118 ? `${a.trim()}: ${b}` : b || (says(a) ? a : undefined));
  return parts.map((p, i) => {
    const title = i === 0 ? both(head.title, p.name) : p.name;
    return { ...(i === 0 ? head : { type: x.type, ...(x.sample !== undefined ? { sample: x.sample } : {}) }), ...p.more, ...(title ? { title } : {}), items: p.items, ...(i === parts.length - 1 ? last : {}) };
  });
}

/** What makes a section one entry of its list and not the list: a price, a question, who said it. */
const COSTS = /^(?:price|cost|amount)$/;
const ENTRY: Record<string, RegExp> = { list: COSTS, pricing: COSTS, faq: /^(?:q|question)$/, testimonials: /^(?:quote|author|reviewer)$/, stats: /^(?:value|number|figure)$/, team: /^(?:role|position|jobtitle)$/ };
interface Entry { type: string; it: Obj; head: Obj; whole: boolean }
/** The one entry a section is made of: the section itself ("pricelist" with a title, a price and a description), or the only one of a list that says nothing beside it. */
function entry(x: unknown): Entry | undefined {
  if (!isObj(x)) return undefined;
  const { ...o } = x;
  take(o, "type", "kind sectiontype component", says);
  if (!says(o.type)) return undefined;
  const lists = Object.keys(o).filter((k) => rows(o[k]) && !BUTTONS.test(flat(k)) && !SIZES.test(flat(k)));
  const type = typeOf(o.type) ?? (priced(o) && !lists.length ? "list" : undefined), mark = type === undefined ? undefined : ENTRY[type];
  if (type === undefined || !mark) return undefined;
  delete o.type;
  const head: Obj = {};
  for (const k of Object.keys(o)) {
    const button = BUTTONS.test(flat(k)) && (isObj(o[k]) || Array.isArray(o[k]));
    if (!button && !/^(?:id|sample|layout)$/.test(flat(k))) continue;
    if (button && type === "pricing" && !lists.length && isObj(o[k])) continue; // a plan has a button of its own
    head[k] = o[k];
    delete o[k];
  }
  const sized = (v: unknown): boolean => (rows(v) ? v.every((r) => priced(r) && keyOf(r, ["name", "title"], says) === undefined) : isObj(v) && Object.values(v).length > 0 && Object.values(v).every((p) => typeof p === "number" || (says(p) && /\d/.test(p))));
  if (!lists.length) return Object.keys(o).some((k) => (mark.test(flat(k)) && (says(o[k]) || typeof o[k] === "number")) || (mark === COSTS && SIZES.test(flat(k)) && sized(o[k]))) ? { type, it: o, head, whole: true } : undefined;
  const { [lists[0]!]: only, ...rest } = o;
  if (lists.length > 1 || (only as Obj[]).length !== 1) return undefined;
  take(rest, "title", "heading headline header sectiontitle name", says);
  const { title, ...more } = rest, it = (only as Obj[])[0]!, called = keyOf(it, ["name", "title", "heading", "question", "q", ...list(THINGS)], says);
  if (Object.values(more).some((v) => v !== undefined)) return undefined;
  if (!says(title)) return { type, it, head, whole: false };
  if (called !== undefined) return flat(title) === flat(it[called] as string) ? { type, it, head, whole: false } : undefined;
  // { title: "House blend", items: [{ price, text }] }: the title is the name of the one thing in it. With a word of its own in it, it is not.
  const unnamed = /^(?:list|pricing)$/.test(type) && Object.keys(it).every((k) => ENTRY[type]!.test(flat(k)) || SIZES.test(flat(k)) || list(`${ITEM_TEXTS} ${PICTURES} image currency features`).includes(flat(k)));
  return unnamed ? { type, it: { name: title, ...it }, head, whole: true } : undefined;
}
/** Three products written as three sections are one list of three (E-1972): their prices were left out, and the page had three titles for three lines. */
function entries(sections: unknown[], at: string, changed: string[]): unknown[] {
  const out: unknown[] = [];
  let run: { of: Entry[]; from: unknown[] } = { of: [], from: [] };
  const close = (): void => {
    const [first] = run.of, n = run.of.length;
    if (first && (n > 1 || first.whole)) {
      if (n > 1) changed.push(`${at}.sections.${out.length}: ${n} sections with one entry each are one ${first.type} section, so the places after it move up by ${n - 1}.`);
      out.push({ ...first.head, type: first.type, [LISTS[first.type]!]: run.of.map((e) => e.it) });
    } else out.push(...run.from);
    run = { of: [], from: [] };
  };
  for (const s of sections) {
    const e = entry(s), before = run.of[0];
    // One with an address or a button of its own stays a section.
    const alike = e !== undefined && before !== undefined && before.type === e.type && [e, before].every((x) => Object.keys(x.head).every((k) => flat(k) === "sample")) && yes(e.head.sample) === yes(before.head.sample);
    if (run.from.length && !alike) close();
    if (e) { run.of.push(e); run.from.push(s); } else out.push(s);
  }
  if (run.from.length) close();
  return out;
}

/** Markup as the part of a page it is, without the builder's own marks and without inline styles, which the security policy ignores. */
function tidied(html: string, at: string, found: Found): string {
  const t = tidyMarkup(html);
  if (t.notes.length) found.changed.push(`${at}: the markup is read so: ${t.notes.join("; ")}.`);
  return t.html;
}

/** Completes every picture from the file it names. One the site folder does not hold cannot be shown: it is left out and named. */
function pictures(pages: Obj[], look: (src: string) => Held | undefined, found: Found): void {
  const fit = (o: Obj, field: string | number, at: string): void => {
    const x = (o as Record<string | number, unknown>)[field];
    if (!isObj(x) || !says(x.src)) return;
    const held = look(x.src);
    if (held) (o as Record<string | number, unknown>)[field] = { ...x, src: held.src, ...(x.alt === undefined && held.alt ? { alt: held.alt } : {}), ...(held.width && held.height ? { width: held.width, height: held.height } : {}) };
    else { found.left.push(`${at} "${short(x.src, 80)}" (no such picture in the site folder; site_image saves one there)`); delete (o as Record<string | number, unknown>)[field]; }
  };
  pages.forEach((p, pi) => {
    if (!Array.isArray(p.sections)) return;
    const sections = p.sections as unknown[];
    const empty = sections.filter((s, si): boolean => {
      if (!isObj(s)) return false;
      const at = `pages.${pi}.sections.${si}`;
      fit(s, "image", `${at}.image`);
      if (Array.isArray(s.items)) s.items.forEach((it, i) => { if (isObj(it)) fit(it, "image", `${at}.items.${i}.image`); });
      if (s.type !== "gallery" || !Array.isArray(s.images) || !s.images.length) return false;
      const images = s.images as unknown[];
      images.forEach((_, i) => fit(images as unknown as Obj, i, `${at}.images.${i}`));
      s.images = images.filter((x) => x !== undefined);
      return !(s.images as unknown[]).length;
    });
    if (!empty.length || empty.length === sections.length) return;
    p.sections = sections.filter((s) => !empty.includes(s));
    for (const s of empty as Obj[]) found.changed.push(`pages.${pi}: the gallery ${says(s.title) ? `"${short(s.title)}" ` : ""}has no picture yet and is left out, so the sections after it move up by one.`);
  });
}

const HOME = /^(?:|index|home|homepage|main|start)$/;
const slugOf = (s: string): string => slugify(s.replace(/^https?:\/\/[^/]*/i, "").replace(/[?#].*$/, "").replace(/\.html?$/i, "").replace(/\/index$/i, ""));
const titled = (slug: string): string => slug.charAt(0).toUpperCase() + slug.slice(1).replace(/-/g, " ");
/** A page's title without the site's name, which the browser title and the header show already. */
function pageTitle(title: string, site: string, home: boolean): string {
  const same = (t: string) => flat(t) === flat(site);
  const parts = title.split(/\s+[|–—·•-]\s+|:\s+/).map((t) => t.trim()).filter(Boolean);
  if (!flat(site) || (!parts.some(same) && !same(title))) return title;
  const rest = parts.filter((t) => !same(t));
  return home ? "Home" : rest.length ? rest.join(" - ") : title;
}

/** The fields of a page that are sections under their own names. */
const ownSections = (p: Obj): string[] => Object.keys(p).filter((k) => { const type = typeOf(k), v = p[k]; return type !== undefined && !/^(?:content|body|text|images|details|info)$/.test(flat(k)) && (isObj(v) || (Array.isArray(v) && LISTS[type] !== undefined && v.some(isObj))); });
function page(x: unknown, at: string, found: Found, sample: boolean): unknown {
  if (!isObj(x)) return x;
  const o: Obj = { ...x };
  take(o, "title", "name heading label pagetitle navlabel menulabel", says);
  take(o, "slug", "path url file filename href route id", (v) => typeof v === "string");
  take(o, "description", "metadescription seodescription summary", says);
  asPlain(o, "title", "description");
  take(o, "nav", "showinnav innav inmenu"); mark(o, "nav");
  if (!Array.isArray(o.sections)) take(o, "sections", "content blocks components body", Array.isArray);
  // { title: "Home", hero: {...}, features: [...] }: the headline first, the others behind what stands there (E-2057).
  const named = ownSections(o).map((k) => { const v = o[k], type = typeOf(k)!; delete o[k]; return Array.isArray(v) ? { type, [LISTS[type]!]: v } : { type, ...(v as Obj) }; });
  if (named.length) o.sections = [...named.filter((s) => s.type === "hero"), ...(Array.isArray(o.sections) ? o.sections as unknown[] : []), ...named.filter((s) => s.type !== "hero")];
  sampled(o);
  const marked = yes(o.sample) ?? sample;
  drop(o, "sample type kind id layout order template");
  if (o.sections === undefined) { gather(o, "body", "text content intro", "\n\n"); if (says(o.body)) { o.sections = [{ type: "text", body: o.body }]; delete o.body; } }
  if (Array.isArray(o.sections)) {
    const out: unknown[] = [];
    for (const s of entries(o.sections as unknown[], at, found.changed)) {
      const place = `${at}.sections.${out.length}`, parts = apart(s);
      if (parts.length > 1) found.changed.push(`${place}: ${parts.length} lists in one ${String((s as Obj).type)} section, so each is a section of its own and the places after it move down by ${parts.length - 1}.`);
      for (const p of parts) { const r = section(p, `${at}.sections.${out.length}`, found, out.length === 0); if (isObj(r) && spacer(r) && typeof r.body === "string" && !r.body.trim()) continue; out.push(marked && isObj(r) && r.sample === undefined ? { ...r, sample: true } : r); }
    }
    o.sections = titlesAlone(out, at, found);
    // Without a name of its own it goes by its headline (E-1989). The first page is the home page and needs none.
    if (o.title === undefined && o.slug === undefined && at !== "pages.0") {
      const titles = (o.sections as unknown[]).filter((s): s is Obj => isObj(s) && says(s.title) && s.title.trim().length <= 80), by = titles.find((s) => s.type === "hero") ?? titles[0];
      if (by) { o.title = String(by.title).trim(); found.changed.push(`${at}: it had no title and no slug, so it goes by its headline, "${short(String(o.title))}". "fix" gives it a shorter title for the menu, or a slug.`); }
    }
  }
  return o;
}
/** What makes an entry of `pages` a page: an address or sections of its own. */
const PAGE_FIELD = /^(?:slug|path|url|file|filename|href|route|sections|blocks|components)$/;
/** What a page is called as well; a hero, a call to action or a list is only ever a part of one. */
const PAGE_TYPE = /^(?:about|story|contact(?:us)?|menu|gallery|photos|team|people|staff|services|products?|catalog(?:ue)?|pricelist|pricing|faqs?|questions|info|information|hours|openinghours|location)$/;
const TITLE_WORDS = list("title name heading headline label pagetitle"), LINK_WORDS = /^(?:href|url|link|to|target)$/, MENU = /^(?:nav|navigation|navbar|navlinks|navitems|menu|menuitems)$/;
const ONE_PAGE = /\b(?:one|single|1)[ -]pager?\b|\blanding[ -]page\b/i, SAYS_PAGE = /\b(?:pages?|seiten?|p[\u00e1a]ginas?|pagine)\b/i;
/** Who names an entry of `pages` that looks like a section: a link to its page or to its place on one, the site's menu, the owner. */
function whoNames(o: Obj, said: string): (p: Obj, title: string) => { link?: string; page: boolean; part: boolean } {
  const files = new Set<string>(), parts = new Set<string>(), menu = new Set<string>();
  const words = (v: unknown): void => { if (says(v)) menu.add(slugify(v)); else if (Array.isArray(v)) v.forEach(words); else if (isObj(v)) Object.values(v).forEach(words); };
  const walk = (v: unknown, top: boolean): void => {
    if (Array.isArray(v)) { for (const x of v) walk(x, false); return; }
    if (!isObj(v)) return;
    for (const [k, x] of Object.entries(v)) {
      if (LINK_WORDS.test(flat(k)) && says(x) && !/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(x)) { const [file = "", part = ""] = x.trim().split("#", 2) as [string, string?]; if (slugOf(file)) files.add(slugOf(file)); else if (part) parts.add(slugify(part)); }
      if (MENU.test(flat(k)) && (top || Array.isArray(x)) && !isObj(x)) words(x);
      walk(x, top && /^(?:header|site|layout)$/.test(flat(k)));
    }
  };
  walk(o, true);
  const one = ONE_PAGE.test(said), theirs = one ? "" : said.split(/[.!?\n]+/).filter((x) => SAYS_PAGE.test(x)).map((x) => ` ${fold(x)} `).join("\n"), linked = [...files];
  return (p, title) => {
    const type = slugify(String(p.type)), name = slugify(title), called = [type, name, ...(says(p.id) ? [slugify(p.id)] : [])].filter(Boolean), kind = type.replace(/s$/, "");
    const link = called.find((c) => files.has(c)) ?? linked.find((f) => name.startsWith(`${f}-`));
    return { ...(link ? { link } : {}), page: link !== undefined || (!one && called.some((c) => menu.has(c))) || [kind, `${kind}s`, fold(title)].some((w) => w && theirs.includes(` ${w} `)), part: called.some((c) => parts.has(c)) };
  };
}
/**
 * Entries of `pages` that are written like a section. They are pages where a link, the site's menu or the owner names them so, and where
 * all that stand together are called what pages are called (E-2057: "about, menu, contact"). Others are sections, put there by a bracket
 * that closed the page before them too early (E-1985), and belong to that page.
 */
function strays(o: Obj, given: unknown[], found: Found): unknown[] {
  const names = whoNames(o, found.said ?? ""), out: unknown[] = [], runs: Array<{ from: number; types: string[]; to: Obj }> = [], alone: number[] = [];
  const looks = given.map((p) => isObj(p) && says(p.type) && typeOf(p.type) !== undefined && !Object.keys(p).some((k) => PAGE_FIELD.test(flat(k))) && !Array.isArray(p.content) && !Array.isArray(p.body));
  const titleOf = (p: Obj): string | undefined => TITLE_WORDS.map((w) => Object.keys(p).find((k) => flat(k) === w && says(p[k]))).find((k) => k !== undefined);
  const holds = (p: Obj): string | undefined => ["sections", "content", "blocks", "components", "body"].find((k) => Array.isArray(p[k]) && (p[k] as unknown[]).length > 0) ?? (ownSections(p).length ? "sections" : undefined);
  const manyPages = !ONE_PAGE.test(found.said ?? "");
  /** Whether those that stand together from here on are all called what pages are called, and one of them by its own title. */
  const allPages = (from: number): boolean => {
    let named = false;
    for (let i = from; looks[i]; i++) {
      const x = given[i] as Obj, k = titleOf(x), type = flat(String(x.type));
      if (k === undefined || !PAGE_TYPE.test(type) || names(x, String(x[k])).part) return false;
      named ||= slugify(String(x[k])).split("-").some((w) => w.replace(/s$/, "") === type.replace(/(?<=t)us$|s$/, ""));
    }
    return named;
  };
  let together = false;
  given.forEach((p, i) => {
    if (!looks[i]) { out.push(isObj(p) ? { ...p } : p); return; }
    const before = given[i - 1];
    if (!looks[i - 1]) together = manyPages && isObj(before) && holds(before) !== undefined && allPages(i);
    const entry = p as Obj, key = PAGE_TYPE.test(flat(String(entry.type))) ? titleOf(entry) : undefined, who = key ? names(entry, String(entry[key])) : undefined;
    if (key && who && (together || (who.page && !who.part))) {
      const { [key]: title, ...rest } = entry;
      out.push({ ...(who.link ? { slug: who.link } : {}), title, sections: [rest] });
      alone.push(i);
      return;
    }
    let to = out.at(-1);
    if (!isObj(to)) out.push(to = { slug: "", title: "Home" } as Obj);
    const page = to as Obj, held = holds(page) ?? "sections", was = runs.at(-1);
    if (was && was.to === page) was.types.push(String(entry.type));
    else { runs.push({ from: i, types: [String(entry.type)], to: page }); page[held] = Array.isArray(page[held]) ? [...page[held]] : []; }
    (page[held] as unknown[]).push(entry);
  });
  const places = (from: number, n: number): string => (n === 1 ? `pages.${from}` : n === 2 ? `pages.${from} and pages.${from + 1}` : `pages.${from} to pages.${from + n - 1}`);
  for (const r of runs) {
    const n = r.types.length;
    found.changed.push(`${places(r.from, n)} (${r.types.map((t) => short(t, 20)).join(", ")}) ${n === 1 ? "is a section, not a page: it stands" : "are sections, not pages: they stand"} on "${short(String(r.to.title ?? r.to.name ?? r.to.slug ?? "Home"))}", the page before ${n === 1 ? "it" : "them"}, and the pages after ${n === 1 ? "it" : "them"} move up by ${n}.`);
  }
  if (alone.length) found.changed.push(`${alone.length === alone.at(-1)! - alone[0]! + 1 ? places(alone[0]!, alone.length) : alone.map((i) => `pages.${i}`).join(", ")} (${alone.map((i) => short(String((given[i] as Obj).type), 20)).join(", ")}) ${alone.length === 1 ? "is a page of one section: what it says stands in its sections.0" : "are pages of one section each; what they say stands in its sections.0"}.`);
  return out;
}
/** A text section that has a title and nothing else is the title of the section after it, where that has none (E-1972). */
function titlesAlone(sections: unknown[], at: string, found: Found): unknown[] {
  const bare = (s: unknown): boolean => isObj(s) && s.type === "text" && says(s.title) && Object.keys(s).every((k) => /^(?:type|title|id|sample)$/.test(k));
  if (sections.every(bare)) return sections;
  const out: unknown[] = [];
  sections.forEach((s, i) => {
    if (!isObj(s) || !bare(s)) { out.push(s); return; }
    const next = sections[i + 1], place = `${at}.sections.${out.length}`;
    if (isObj(next) && !bare(next) && next.title === undefined && next.type !== "hero" && says(next.type)) { sections[i + 1] = { ...next, title: s.title, ...(says(s.id) && next.id === undefined ? { id: s.id } : {}), ...(s.sample === true ? { sample: true } : {}) }; found.changed.push(`${place}: "${short(String(s.title))}" stood alone and is the title of the section after it, so the places after it move up by 1.`); }
    else found.left.push(`${place} "${short(String(s.title))}" (a text section with a title and no body)`);
  });
  return out;
}

function views(given: unknown[], found: Found): unknown[] {
  const all = given.map((v) => {
    if (!isObj(v)) return v;
    const w = { ...v };
    take(w, "title", "name heading label", says); asPlain(w, "title"); take(w, "html", "markup content body", says); take(w, "slug", "id path name", says);
    w.slug = slugOf(String(w.slug ?? ""));
    return w;
  });
  const taken = new Set(all.flatMap((v) => (isObj(v) && says(v.slug) ? [v.slug] : [])));
  all.forEach((v, i) => {
    if (!isObj(v)) return;
    if (!says(v.slug)) { // a name that no other view has
      const base = slugOf(String(v.title ?? "")) || (i ? `view-${i + 1}` : "home");
      let slug = base;
      for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
      taken.add(v.slug = slug);
    }
    if (!says(v.title)) v.title = titled(String(v.slug));
    if (says(v.html)) v.html = tidied(v.html, `views.${i}`, found);
  });
  return all;
}

/** A name as people compare it, in any script: "/Über-uns.html" and "Über uns" are the same page. */
const spoken = (t: string): string => { let s = t; try { s = decodeURIComponent(t); } catch { /* not encoded */ } return s.replace(/[?#].*$/, "").replace(/\.html?$/i, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim(); };
/** Gives every page its file: what its slug says in the builder's form, else what the site's own links and its title say. Answers which page every name means. */
function slugs(pages: Obj[], name: string, changed: string[]): Map<string, Obj> {
  const targets = new Set<string>(), names = new Map<string, Obj>();
  const call = (as: unknown, p: Obj): void => { const n = typeof as === "string" ? spoken(as) : ""; if (n && !names.has(n)) names.set(n, p); };
  const walk = (v: unknown): void => { if (Array.isArray(v)) v.forEach(walk); else if (isObj(v)) for (const [k, x] of Object.entries(v)) { if (k === "href" && says(x) && !/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(x)) targets.add(slugOf(x)); else walk(x); } };
  walk(pages);
  for (const p of pages) call(p.slug, p);
  // A slug in another script holds none of the letters a file name takes: the title or the page's number names the file then.
  const given = pages.map((p) => (typeof p.slug === "string" ? p.slug === "" ? "" : slugOf(p.slug) || (spoken(p.slug) ? undefined : "") : undefined));
  let home = pages.findIndex((p) => p.slug === "");
  if (home < 0) home = given.findIndex((s) => s !== undefined && HOME.test(s));
  if (home < 0) home = pages.findIndex((p, i) => given[i] === undefined && (i === 0 || HOME.test(slugify(String(p.title ?? "")) || "-")));
  if (home < 0 && pages.length) { home = 0; changed.push(`pages.0: ${says(pages[0]!.title) ? `"${short(pages[0]!.title)}"` : "the first page"} is the home page (index.html), because no page had the slug "".`); }
  const taken = new Set(given.filter((s, i) => s !== undefined && i !== home));
  pages.forEach((p, i) => {
    if (says(p.title)) p.title = pageTitle(p.title, name, i === home);
    if (i === home) p.slug = "";
    else if (given[i] !== undefined) p.slug = given[i];
    else {
      const own = slugify(String(p.title ?? "")), words = own.split("-"), linked = [...targets].filter((t) => t && !HOME.test(t) && !taken.has(t));
      let slug = own ? linked.includes(own) ? own : linked.find((t) => own.startsWith(`${t}-`)) ?? linked.find((t) => words.includes(t)) ?? own : "";
      if (!slug && spoken(String(p.slug ?? p.title ?? ""))) { slug = `page-${i + 1}`; changed.push(`pages.${i}: "${short(String(p.title ?? p.slug))}" is the file ${slug}.html, as a file name takes only plain Latin letters, digits and dashes. Give the page a slug for another one.`); }
      if (slug) { p.slug = slug; taken.add(slug); }
    }
    if (!says(p.title) && typeof p.slug === "string") p.title = p.slug === "" ? "Home" : titled(p.slug);
  });
  for (const p of pages) call(p.title, p);
  return names;
}

/** A link in the builder's form ("/shop" is shop.html, "#contact" the contact section of that page). */
function linkTo(said: string, pages: Obj[], names: Map<string, Obj>, here: Obj | undefined): string {
  const href = said.trim();
  if (/^www\./i.test(href)) return `https://${href}`;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) return href;
  const [file = "", hash] = href.split("#", 2) as [string, string | undefined];
  const s = slugOf(file.replace(/^(?:\.?\/)+/, "")), home = HOME.test(s) && (s !== "" || !spoken(file));
  const known = file === "" ? here : (s ? pages.find((p) => p.slug === s) : undefined) ?? (home ? pages.find((p) => p.slug === "") : names.get(spoken(file)));
  if (!known || /\.(?!html?$)[a-z0-9]{2,5}$/i.test(file)) return href; // a file of its own (menu.pdf), or a page that is not there: said by the link check
  const sections = (Array.isArray(known.sections) ? known.sections : []).map((x, i) => ({ s: x as Section, id: isObj(x) && says(x.type) ? sectionId(x as Section, i) : "" }));
  const want = hash ? slugify(hash) : "";
  const anchor = !want ? "" : (sections.find((x) => x.id === hash) ?? sections.find((x) => x.s.type === (TYPES[flat(want)] ?? want)) ?? sections.find((x) => says(x.s.title) && (slugify(x.s.title) === want || slugify(x.s.title).startsWith(`${want}-`))))?.id ?? hash;
  return `${file === "" ? "" : pageFile(String(known.slug))}${anchor ? `#${anchor}` : file === "" ? "#" : ""}`;
}
function links(v: unknown, pages: Obj[], names: Map<string, Obj>, here?: Obj): void {
  if (Array.isArray(v)) { for (const x of v) links(x, pages, names, here); return; }
  if (!isObj(v)) return;
  for (const [k, x] of Object.entries(v)) {
    if (k === "href" && says(x)) v[k] = linkTo(x, pages, names, here);
    else if (k !== "html") links(x, pages, names, here);
  }
}

const NO_AIM = "(a button takes { label, href }; no page has that name)";
/** Words that mean the home page. In any others "home" is the visitor's own: "Book a home visit". */
const HOMEWARD = /^(?:(?:go )?back |go |return )?(?:to )?(?:the |our )?(?:home|start)(?: ?page)?$/;
/** "About us", "Learn more about our story": the page. "Ask about our prices" is not. */
const ABOUT = /^(?:(?:(?:learn|read|find out|know|see) )?more )?about (?:us|me|the|our)\b/;
/**
 * A button that says no address goes to the page it names ("Shop now", "Wholesale enquiries"), and a guess is said. One that names none
 * leads nowhere: it is left out and said.
 */
function aimed(o: Obj, pages: Obj[], names: Map<string, Obj>, found: Found): void {
  const left = found.left, guessed: string[] = [];
  const goes = (b: unknown, at: string): boolean => {
    if (!isObj(b) || !says(b.label) || b.href !== undefined) return true;
    const said = spoken(b.label.replace(/^\W+/, "")), named = names.get(said) ?? (HOMEWARD.test(said) ? pages.find((p) => p.slug === "") : undefined);
    const hits = new Set([...names].filter(([n, p]) => p.slug !== "" && n.length > 2 && ` ${said} `.includes(` ${n} `) && (n !== "about" || ABOUT.test(said))).map(([, p]) => p));
    const to = named ?? (hits.size === 1 ? [...hits][0] : undefined);
    if (!to || typeof to.slug !== "string") { left.push(`${at} "${short(b.label)}" ${NO_AIM}`); return false; }
    b.href = pageFile(to.slug);
    if (!named) guessed.push(`"${short(b.label, 40)}" goes to ${b.href}`);
    if (/^\W*[\w-]+\.html?$|^\//i.test(b.label) && says(to.title)) b.label = to.title; // "shop.html" is no word for a visitor
    return true;
  };
  pages.forEach((p, pi) => (Array.isArray(p.sections) ? p.sections : []).forEach((s: unknown, si: number) => {
    if (!isObj(s)) return;
    const at = `pages.${pi}.sections.${si}`;
    if (s.action !== undefined && !goes(s.action, `${at}.action`)) delete s.action;
    if (Array.isArray(s.actions)) { s.actions = s.actions.filter((b) => goes(b, `${at}.actions`)); if (!(s.actions as unknown[]).length) delete s.actions; }
    if (Array.isArray(s.plans)) s.plans.forEach((pl, i) => { if (isObj(pl) && pl.cta !== undefined && !goes(pl.cta, `${at}.plans.${i}.cta`)) delete pl.cta; });
  }));
  const f = o.footer;
  if (isObj(f) && Array.isArray(f.links)) { f.links = f.links.filter((b) => goes(b, "footer.links")); if (!(f.links as unknown[]).length) delete f.links; }
  if (o.headerAction !== undefined && !goes(o.headerAction, "headerAction")) delete o.headerAction;
  if (guessed.length) found.changed.push(`Buttons without an address go to the page they name: ${[...new Set(guessed)].slice(0, 8).join("; ")}.`);
}

/** "not playful", "no dark mode", "without serifs": the word behind it is not wanted. */
const NOT = /\b(?:no|not|non|never|without|avoid|nothing|isn.?t|don.?t|less)\b[\s\w-]{0,12}$/i;
/** The first of `options` a text asks for, passing over what it does not want. */
const pick = (v: unknown, options: Array<[string, RegExp]>, unwanted = false): string | undefined => {
  const t = isObj(v) || Array.isArray(v) ? Object.values(v).filter(says).join(", ") : typeof v === "string" || typeof v === "number" ? String(v) : "";
  let best: string | undefined, at = Infinity;
  for (const [value, re] of options) { const m = [...t.matchAll(new RegExp(re, "gi"))].find((x) => NOT.test(t.slice(Math.max(0, x.index - 24), x.index)) === unwanted); if (m && m.index < at) { best = value; at = m.index; } }
  return best;
};
const words = (...w: string[]): Array<[string, RegExp]> => w.map((x) => [x, new RegExp(`\\b${x}`, "i")]);
const HEX = /#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/i;
/** Colours by their names, "Deep espresso brown with warm cream" (E-1977). The palette makes every text pair readable from any of them. */
const COLOURS: Array<[string, RegExp]> = Object.entries({
  "#4b3621": "espresso|dark brown|chocolate", "#6f4e37": "brown|coffee|mocha", "#8b5e3c": "copper|bronze|caramel|tan|wood(?:en)?", "#b5532d": "terracotta|terra cotta|rust|brick|clay", "#7b1e3a": "burgundy|bordeaux|wine|maroon", "#c62828": "red|crimson|scarlet",
  "#d9480f": "orange", "#b7791f": "gold(?:en)?|amber|honey|mustard|yellow", "#6b7a2a": "olive|moss", "#1f5d3a": "forest|dark green|bottle green|emerald|pine", "#2e7d4f": "green|leaf", "#6b8f71": "sage|mint", "#0f766e": "teal|turquoise|petrol|aqua",
  "#1e3a5f": "navy|midnight|dark blue", "#2563a8": "blue|azure|ocean", "#5b3a8c": "purple|violet|plum|indigo|aubergine", "#8b6fb0": "lavender|lilac", "#c2417c": "pink|magenta|fuchsia|rose", "#8a6d4b": "beige|cream|sand|taupe", "#2b2f33": "black|charcoal|anthracite|slate|gr[ae]y",
}).map(([hex, names]) => [hex, new RegExp(`\\b(?:${names})\\b`, "i")]);
const SCHEMES = words("light", "dark");
/** Light, dark, or both; "no dark mode" is light. */
function scheme(v: unknown): string | undefined {
  if (pick(v, [["auto", /\bauto|\bboth|\bsystem/i]])) return "auto";
  const wanted = SCHEMES.filter((o) => pick(v, [o])).map(([value]) => value), not = pick(v, SCHEMES, true);
  return wanted.length > 1 ? "auto" : wanted[0] ?? (not ? (not === "dark" ? "light" : "dark") : undefined);
}
const brandOf = (v: unknown): string | undefined => (says(v) ? HEX.exec(v)?.[0] ?? (/^(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.trim()) ? v.trim() : pick(v, COLOURS)) : undefined);
function design(x: unknown, left: string[]): Obj | undefined {
  if (says(x)) { // a design in words is read for all it says
    const all = design({ mood: x, brand: x, scheme: x, ...(/\b(?:sans|serifs?|mono(?:space)?|rounded (?:font|type|letter))/i.test(x) ? { fonts: x } : {}), ...(/\b(?:corner|edge)s?\b/i.test(x) ? { radius: x } : {}) }, []);
    if (!all) left.push(`design "${short(x)}" (it takes mood: calm, bold, playful, elegant, technical, warm, minimal; brand: a colour like #2a6fdb; scheme: auto, light, dark; fonts: sans, serif, rounded, mono)`);
    return all;
  }
  const o: Obj = isObj(x) ? { ...x } : {};
  const saying = (v: unknown): boolean => says(v) || (Array.isArray(v) && v.length > 0 && v.every(says));
  take(o, "mood", "style tone vibe feel", saying); take(o, "brand", "brandcolor brandcolour primary primarycolor primarycolour color colour accent accentcolor", saying);
  if (o.brand === undefined) { const k = keyOf(o, ["colors", "colours", "palette"], isObj); if (k) { const c = o[k] as Obj; take(c, "brand", "primary main accent", says); if (says(c.brand)) { o.brand = c.brand; delete o[k]; } } }
  take(o, "scheme", "theme colorscheme colourscheme mode", says); take(o, "fonts", "font typography typeface fontfamily"); take(o, "radius", "corners borderradius cornerradius rounding");
  const size = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/.exec(String(o.radius ?? ""))?.[1];
  const read: Record<string, string | undefined> = {
    mood: pick(o.mood, words("calm", "bold", "playful", "elegant", "technical", "warm", "minimal")),
    brand: brandOf(Array.isArray(o.brand) ? o.brand.filter(says).join(", ") : o.brand),
    scheme: scheme(o.scheme),
    fonts: pick(o.fonts, [["sans", /\bsans/i], ["serif", /(?<!sans[- ])\bserif/i], ["rounded", /\brounded/i], ["mono", /\bmono/i]]),
    radius: size !== undefined ? (Number(size) <= 2 ? "sharp" : Number(size) <= 14 ? "soft" : "round") : pick(o.radius, [["sharp", /\bsharp|\bsquare|\bnone/i], ["soft", /\bsoft|\bsmall|\bmedium|\bsubtle/i], ["round", /\bround|\blarge|\bpill/i]]),
  };
  const takes: Record<string, string> = { mood: "calm, bold, playful, elegant, technical, warm, minimal", brand: "a colour like #2a6fdb", scheme: "auto, light, dark", fonts: "sans, serif, rounded, mono", radius: "sharp, soft, round" };
  for (const f of Object.keys(read)) {
    if (o[f] === undefined) continue;
    if (read[f] === undefined) { left.push(`design.${f} "${short(isObj(o[f]) ? JSON.stringify(o[f]) : String(o[f]))}" (it takes ${takes[f]})`); delete o[f]; } else o[f] = read[f];
  }
  return Object.keys(o).length ? o : undefined;
}

function contact(o: Obj, left: string[]): void {
  take(o, "email", "mail emailaddress", says); take(o, "phone", "telephone tel phonenumber mobile"); take(o, "address", "location streetaddress"); take(o, "hours", "openinghours businesshours times");
  take(o, "formEndpoint", "endpoint formurl formaction", says); take(o, "source", "origin", says); take(o, "sourceUrl", "url", says);
  if (says(o.formEndpoint)) {
    const to = o.formEndpoint.trim().split(/\s/)[0]!, mail = /^mailto:([^?]+)/i.exec(to)?.[1];
    if (mail) { if (o.email === undefined) o.email = mail; else if (o.email !== mail) left.push(elsewhere(mail, String(o.email))); delete o.formEndpoint; }
    else if (exampleEndpoint(to) || !plainAddress(to)) { left.push(`contact.formEndpoint "${short(to, 80)}" (${plainAddress(to) ? "it looks made up: only an address the owner has set up at a form service receives anything" : "it takes one plain https address"})`); delete o.formEndpoint; }
    else o.formEndpoint = to;
  }
  if (yes(o.sample) === true && o.source === undefined) o.source = "sample";
  drop(o, "sample");
  asText(o, "phone");
  if (isObj(o.address)) o.address = Object.values(o.address).filter((v) => says(v) || typeof v === "number").join(", ");
  if (says(o.hours) || Array.isArray(o.hours) || isObj(o.hours)) o.hours = hourLines(o.hours);
  if (typeof o.source === "string" && !/^(?:owner|research|sample)$/.test(o.source)) {
    // "not provided by the owner" and "to be confirmed by the client" are details nobody has given yet.
    const s = /\b(?:not|no|nobody|none|yet|until|await\w*|waiting|pending|missing|unknown|unconfirmed|to be|tb[acd]|should|must|will|needs?|later|todo)\b|n.t\b/i.test(o.source) ? "sample" : pick(o.source, [["sample", /sample|example|placeholder|made|demo|fiction|invent/i], ["research", /research|web|found|public|online/i], ["owner", /owner|user|request|client|provided|given/i]]);
    if (s) o.source = s; else delete o.source;
  }
}

/** Everything a description says, in the schema's form. Never throws: what it cannot read stays as it is and the schema says so. */
function inOurWords(given: unknown, found: Found, look?: Pictures): unknown {
  const o = solid(given);
  if (!isObj(o)) return o;
  take(o, "name", "title sitename sitetitle businessname company", says);
  asPlain(o, "name", "tagline", "description");
  if (says(o.kind) && o.kind !== "app" && o.kind !== "site") o.kind = Array.isArray(o.views) && o.pages === undefined ? "app" : "site";
  if (o.kind === undefined && Array.isArray(o.views) && o.pages === undefined) o.kind = "app";
  take(o, "lang", "language locale", says);
  if (says(o.lang)) { const [a = "", ...b] = o.lang.trim().split(/[_-]/), lang = [a.toLowerCase(), ...b].join("-"); if (/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/.test(lang)) o.lang = lang; else { found.left.push(`lang "${short(o.lang, 30)}" (it takes a code like en or de)`); delete o.lang; } }
  take(o, "baseUrl", "url siteurl domain website", says);
  if (says(o.baseUrl)) {
    const given = o.baseUrl.trim().split(/\s/)[0]!, url = /^https?:\/\//i.test(given) ? given.replace(/^http:/i, "https:") : `https://${given}`;
    if (!plainAddress(url) || !/\.[a-z]{2,}$/i.test(new URL(url).hostname) || exampleHost(new URL(url).hostname)) { found.left.push(`baseUrl "${short(o.baseUrl)}" (it takes the site's real address, once it is known)`); delete o.baseUrl; } else o.baseUrl = new URL(url).href;
  }
  take(o, "design", "theme style branding look");
  if (o.design !== undefined) { const d = design(o.design, found.left); if (d) o.design = d; else delete o.design; }
  take(o, "contact", "contactinfo contactdetails contactinformation", isObj);
  // Contact details at the top of the description are the site's, too.
  for (const [to, names] of [["email", "mail emailaddress"], ["phone", "telephone tel phonenumber"], ["address", "location streetaddress"], ["hours", "openinghours businesshours"]] as const) {
    take(o, to, names, (v) => says(v) || isObj(v) || Array.isArray(v));
    if (o[to] === undefined || (o.contact !== undefined && !isObj(o.contact))) continue;
    const c = isObj(o.contact) ? { ...o.contact } : {};
    c[to] ??= o[to];
    o.contact = c;
    delete o[to];
  }
  if (isObj(o.contact)) {
    const c = plainly(o.contact) as Obj, hours = isObj(o.contact) ? o.contact.hours : undefined;
    if (says(hours)) c.hours = lineWords(hours).join("\n"); else if (Array.isArray(hours)) c.hours = hours.flatMap((h: unknown) => (typeof h === "string" ? lineWords(h).map((l) => plainWords(l)) : [h]));
    contact(c, found.left); o.contact = c; found.contact = c;
  }
  if (says(o.footer)) o.footer = { text: o.footer };
  else if (isObj(o.footer)) { const f = { ...o.footer }; gather(f, "text", "copyright description note tagline", " "); if (Array.isArray(f.links)) f.links = f.links.map((l) => { const b = button(l); if (isObj(b)) delete b.style; return b; }); o.footer = f; }
  if (isObj(o.footer)) { const f = plainly(o.footer) as Obj; asPlain(f, "text"); o.footer = f; }
  take(o, "headerAction", "headeractions headercta headerbutton navcta navaction", (v) => isObj(v) || says(v) || Array.isArray(v));
  if (Array.isArray(o.headerAction)) {
    const [first, ...more] = o.headerAction.filter((b) => isObj(b) || says(b)).map(button) as Obj[];
    if (more.length) found.left.push(`headerActions ${more.map((b) => `"${short(String(b.label ?? b.href ?? "?"), 30)}"`).join(", ")} (the header holds one button)`);
    o.headerAction = first;
  }
  if (o.headerAction !== undefined) o.headerAction = plainly(button(o.headerAction));
  if (o.headerAction !== undefined && !isObj(o.headerAction)) { found.left.push(`headerAction ${short(JSON.stringify(o.headerAction), 40)} (it takes { label, href })`); delete o.headerAction; }
  sampled(o);
  const sample = yes(o.sample) ?? false;
  delete o.sample;
  if (o.kind === "app") { if (Array.isArray(o.views)) o.views = views(o.views, found); return o; }
  if (isObj(o.pages)) o.pages = Object.entries(o.pages).map(([slug, p]) => (isObj(p) ? { slug, ...p } : p));
  if (o.pages === undefined && Array.isArray(o.sections)) { o.pages = [{ slug: "", title: "Home", sections: o.sections }]; delete o.sections; }
  if (!Array.isArray(o.pages)) return o;
  o.pages = strays(o, o.pages, found).map((p, i) => page(p, `pages.${i}`, found, sample));
  const pages = (o.pages as unknown[]).filter(isObj);
  if (look) pictures(pages, (src) => look(src, String(o.name ?? "")), found);
  const names = slugs(pages, String(o.name ?? ""), found.changed);
  aimed(o, pages, names, found);
  for (const p of pages) links(p, pages, names, p);
  links([o.headerAction, o.footer], pages, names);
  if (Object.keys(found.contact).length) { contact(found.contact, found.left); o.contact = plainly(found.contact); }
  if (found.tagged.length) found.changed.push(`HTML tags in the words of ${found.tagged.slice(0, 6).join(", ")}${found.tagged.length > 6 ? ` and ${found.tagged.length - 6} more` : ""} are read as headings, paragraphs, lists, bold and links. Words take no tags: write "## ", "- ", **bold** and [label](page.html); own markup goes in an "html" section.`);
  return o;
}

/**
 * A part of a description in the schema's words: what a correction names by another word is the same field (E-1418). `at` is its
 * place in the description, `type` the type of the section it stands in. Contact details named at a form come back apart, as the site's.
 */
export function partInOurWords(at: readonly string[], type: string, given: Obj): { part: Obj; contact: Obj; left: string[] } {
  const found: Found = { left: [], changed: [], contact: {}, tagged: [], part: true }, o = solid(given) as Obj, top = at[0], holds = Object.keys(o).some((k) => Array.isArray(o[k]) && !BUTTONS.test(flat(k)));
  const back = (part: unknown): { part: Obj; contact: Obj; left: string[] } => ({ part: isObj(part) ? part : o, contact: found.contact, left: [...new Set(found.left)] });
  /** Read with something in the place that would else be made from the rest: a list from its intro, a page's sections from its text. */
  const padded = (field: string, value: unknown, read: (x: Obj) => unknown): unknown => {
    if (o[field] !== undefined || holds) return read(o);
    const r = read({ ...o, [field]: value });
    if (isObj(r)) delete r[field];
    return r;
  };
  if (top === undefined) { const all = inOurWords(o, found); found.contact = {}; return back(all); }
  if (top === "contact") { contact(o, found.left); return back(o); }
  if (top === "design") return back(design(o, found.left) ?? {});
  if (top === "footer" && at.length === 1) return back((inOurWords({ footer: o }, found) as Obj).footer);
  if (top === "headerAction" || top === "footer" || /^(?:actions?|cta)$/.test(at.at(-1) ?? "") || at.at(-2) === "actions") return back(button(o));
  if (at.at(-1) === "image") return back(picture(o));
  if (top !== "pages") return back(o);
  if (at.length === 2) return back(padded("sections", [], (x) => page(x, "", found, false)));
  if (at.length === 4) { const as = says(o.type) ? TYPES[flat(o.type)] ?? type : type, main = LISTS[as]; return back(main ? padded(main, [{}], (x) => section({ ...x, type: as }, "", found)) : section({ ...o, type: as }, "", found)); }
  if (at.at(-2) === "fields") return back(field(o) ?? o);
  if (at.length !== 6) return back(o);
  const read = item(type, { ...o }) as Obj, name = type === "list" ? "name" : "title";
  // A name made from the text is no name the correction gave.
  return back(/^(?:list|features|steps)$/.test(type) && says(read[name]) && !Object.values(o).includes(read[name]) ? padded(name, "x", (x) => item(type, x)) : read);
}

/** Takes out the fields the schema does not have and says which. */
function withoutUnknown(value: unknown, left: string[]): { value: unknown; parsed: ReturnType<typeof specSchema.safeParse> } {
  let parsed = specSchema.safeParse(value);
  const gone = new Map<string, Set<string>>(), about = new Map<string, string>();
  for (let round = 0; round < 4 && !parsed.success; round++) {
    const extra = parsed.error.issues.filter((e) => e.code === "unrecognized_keys");
    if (!extra.length) break;
    for (const e of extra) {
      const holder = e.path.reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Record<PropertyKey, unknown>)[k] : undefined), value);
      if (!isObj(holder)) continue;
      const at = e.path.map(String), s = at.indexOf("sections");
      // Every item of a list has the same field: one line for the list.
      const place = (s >= 0 && at.length > s + 3 && /^\d+$/.test(at.at(-1)!) ? at.slice(0, -1) : at).join(".") || "the description";
      if (s >= 0) { const type = (e.path.slice(0, s + 2).reduce<unknown>((v, k) => (v as Record<PropertyKey, unknown>)[k], value) as Obj | undefined)?.type; if (typeof type === "string") about.set(place, type); }
      for (const k of e.keys) { const v = holder[k]; delete holder[k]; if (v === false || (typeof v === "object" && v !== null && !Object.keys(v).length)) continue; (gone.get(place) ?? gone.set(place, new Set()).get(place)!).add(k); }
    }
    parsed = specSchema.safeParse(value);
  }
  const told = new Set<string>();
  for (const [place, keys] of gone) {
    const type = about.get(place), fields = type && !told.has(type) ? sectionFields(new Set([type]))[0] : undefined;
    if (type) told.add(type);
    left.push(`${place}: ${[...keys].slice(0, 8).join(", ")}${fields ? ` (a ${type} section takes ${fields.slice(type!.length + 2)})` : ""}`);
  }
  return { value, parsed };
}

const EXAMPLE_EMAIL = "hello@example.com";
/** An address that is the owner's as far as they gave it: its number, and at least half of its words. The rest is listed at the build. */
function theirAddress(address: string, owner: OwnersWords): boolean {
  const words = fold(address).split(" ").filter((w) => w.length > 2 || /\d/.test(w)), no = words.find((w) => /\d/.test(w));
  return words.length > 0 && (no === undefined || owner.has(no)) && words.filter(owner.has).length * 2 >= words.length;
}
/**
 * Details half given and half made up, called an example or left without a source: what the owner gave stays theirs and works, the
 * rest is left out. As an example the whole form would write to nobody.
 */
function onlyTheirs(k: NonNullable<Spec["contact"]>, owner: OwnersWords): string[] {
  const theirs = { email: k.email !== undefined && owner.email(k.email), phone: k.phone !== undefined && owner.phone(k.phone), address: k.address !== undefined && theirAddress(k.address, owner) };
  if (!theirs.email && !theirs.phone && !theirs.address) return [];
  const lost: string[] = [], some = (k.hours ?? []).some(owner.hours);
  for (const f of ["email", "phone", "address"] as const) if (k[f] !== undefined && !theirs[f]) { lost.push(k[f]); delete k[f]; }
  const hours = (k.hours ?? []).filter((h) => { const keep = owner.hours(h) || (some && /\bclosed\b/i.test(h) && !/\d/.test(h)); if (!keep) lost.push(h); return keep; });
  if (hours.length) k.hours = hours;
  else delete k.hours;
  k.source = "owner";
  delete k.sourceUrl;
  return lost.length ? [`contact: ${lost.map((x) => `"${short(x, 60)}"`).join(", ")} ${lost.length > 1 ? "are" : "is"} not in the owner's words and ${lost.length > 1 ? "were" : "was"} left out; what the owner gave stays. If you read ${lost.length > 1 ? "them" : "it"} on this business's own page, give contact.source "research" and that page as contact.sourceUrl.`] : [];
}
/** A made-up address leaves every text and link of the site, with the others of its domain: beside the example it still wrote to a stranger (E-2166). */
function onlyExample(v: unknown, email: string, owner: OwnersWords | undefined): void {
  if (!v || typeof v !== "object") return;
  const domain = email.split("@").at(-1)!.toLowerCase(), all = v as Record<string, unknown>;
  for (const [k, x] of Object.entries(all)) {
    if (typeof x === "string") all[k] = x.replace(/[\w.+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi, (a) => (a.toLowerCase().endsWith(`@${domain}`) && !owner?.email(a) ? EXAMPLE_EMAIL : a));
    else onlyExample(x, email, owner);
  }
}
/** Facts nobody vouches for are shown as examples (E-897, E-1403): a visible notice on the page, and never publish-ready. */
function honest(spec: Spec, said: string): string[] {
  const out: string[] = [], k = spec.contact, owner = said.trim() ? ownersWords(said) : undefined;
  if (k && (k.email || k.phone || k.address || k.hours?.length)) {
    if (owner && (k.source === "sample" || k.source === undefined)) out.push(...onlyTheirs(k, owner));
    const real = k.email !== undefined && !exampleHost(k.email.split("@").at(-1) ?? "");
    const fake = [...(k.phone && (inventedPhone(k.phone) || inventedFact(k.phone, owner)) && !owner?.phone(k.phone) ? ["phone" as const] : []), ...(k.address && inventedFact(k.address, owner) ? ["address" as const] : [])];
    const his = owner !== undefined && (k.email === undefined || owner.email(k.email)) && (k.phone === undefined || owner.phone(k.phone)) && (k.address === undefined || owner.address(k.address)) && (k.hours ?? []).every(owner.hours);
    // The owner's own details are theirs, whatever the model wrote or forgot about their source.
    if (his) { k.source = "owner"; delete k.sourceUrl; }
    const vouched = k.source === "owner" || (k.source === "research" && k.sourceUrl !== undefined);
    if (k.source === "sample") { if (real) { out.push(`contact.email "${k.email}" was replaced by ${EXAMPLE_EMAIL}: an example address on a real domain can reach a real company.`); onlyExample(spec, k.email!, owner); k.email = EXAMPLE_EMAIL; } }
    else if (vouched && (fake.length || (k.email !== undefined && nobodysEmail(k.email)))) {
      if (real) for (const f of fake) { out.push(`contact.${f} "${k[f]}" looks made up and was left out. Give the owner's real one, or none.`); delete k[f]; }
      else { out.push(`contact: ${fake.map((f) => `"${k[f]}"`).join(" and ") || `"${k.email}"`} looks made up, so all contact details are shown as sample content. Give the real ones with source "owner" or "research".`); k.source = "sample"; delete k.sourceUrl; }
    } else if (!vouched && !real) { out.push(`contact.source ${k.source ? `"${k.source}" has no sourceUrl` : "is missing"}, so the contact details are shown as sample content. If the owner gave them, correct contact.source to "owner".`); k.source = "sample"; }
  }
  // A line the site can do without does not stop the build when it is unfinished.
  const line = (o: Record<string, unknown> | undefined, k: string, at: string) => {
    const hit = o && typeof o[k] === "string" ? unfinished(o[k], owner)[0] : undefined;
    if (hit) { out.push(`${at}: ${hit.what} ("${short(hit.words, 50)}") was left out. Send the real words, if there are any.`); delete o![k]; }
  };
  line(spec, "tagline", "tagline");
  line(spec, "description", "description");
  line(spec.footer, "text", "footer.text");
  if (spec.kind === "site") spec.pages.forEach((p, pi) => line(p, "description", `pages.${pi}.description`));
  if (spec.kind === "site") spec.pages.forEach((p, pi) => p.sections.forEach((s, si) => {
    if (s.sample) return;
    if (unconnected(spec, s)) { s.sample = true; return; } // the answer names every such form by itself
    const fact = factIn(s, owner);
    if (!fact) return;
    s.sample = true;
    out.push(`pages.${pi}.sections.${si}: it holds ${fact.what} ("${short(fact.text, 50)}"), so the section is shown as sample content. Use the owner's real facts instead.`);
  }));
  return out;
}
function factIn(v: unknown, owner?: OwnersWords): { what: string; text: string } | undefined {
  if (typeof v === "string") { const what = inventedFact(v, owner); return what ? { what, text: v } : undefined; }
  if (!v || typeof v !== "object") return undefined;
  for (const [k, x] of Object.entries(v)) { if (/^(?:type|href|src|id|layout|style|fields)$/.test(k)) continue; const hit = factIn(x, owner); if (hit) return hit; }
  return undefined;
}

/**
 * Reads a description. `said` is the owner's own request: contact details that stand in it are the owner's, whatever the model
 * wrote or forgot about their source. `look` finds the pictures of the site folder, `code` the site's own script.
 */
export function readSpec(given: unknown, said = "", look?: Pictures, code?: (site: string) => string): Reading {
  const found: Found = { left: [], changed: [], contact: {}, tagged: [], said };
  if (code && isObj(given) && /<form\b/i.test(JSON.stringify(given))) found.code = code(String(given.name ?? ""));
  const { value, parsed } = withoutUnknown(inOurWords(given, found, look), found.left);
  const gone = [...new Set(found.left)]; // contact details are read twice: alone, and with what the sections add
  const left = gone.length ? [`Not used: ${gone.slice(0, 12).join("; ")}${gone.length > 12 ? `; and ${gone.length - 12} more` : ""}.`] : [];
  if (!parsed.success) return { value, notes: [...left, ...found.changed], problems: parsed.error.issues.map((e) => ({ at: e.path.join("."), message: e.code === "too_small" && e.origin === "string" && e.minimum === 1 ? "is empty: write what it should say." : e.message })) };
  // What is marked as an example here is decided again at every build: the description is kept without those marks (E-1406).
  const spec = structuredClone(parsed.data), facts = honest(spec, said);
  return { value: parsed.data, spec, notes: [...left, ...found.changed, ...facts], problems: [] };
}
