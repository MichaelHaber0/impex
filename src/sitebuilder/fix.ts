// Small corrections of a site description (E-1406). A refused description, or one word to change on a built site, meant sending
// all of it again: 5 to 12 KB, a minute or two on a free model, with other parts changed on the way. A correction names the place
// ("pages.shop.sections.0.title") and gives the new value; everything else stays what it was. It must never lose what it does not
// name (E-1418): an object changes its fields, a section put at a list joins it, and a text is never put over a whole section.
import { isDeepStrictEqual } from "node:util";
import { parseLooseJson } from "../models/providers/tool-args.ts";
import { plainText } from "./images.ts";
import { partInOurWords } from "./spec-read.ts";

/** `beside`: what stood next to the place when nothing was called "value". */
export interface Fix { at: string; value?: unknown; beside?: Obj; insert?: boolean; old?: string }
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const flat = (k: string): string => k.toLowerCase().replace(/[^a-z0-9]/g, "");
/** Marks a removed entry until all corrections are in, so the places of one call count from the list as it was. */
const GONE = Symbol("gone");
const NEVER = new Set(["__proto__", "constructor", "prototype"]);
const MOST = 300;

export const FIX_EXAMPLE = '[{ "at": "pages.0.sections.0.title", "value": "New title" }]';
const FORM = `Each correction needs a place and a value: fix: ${FIX_EXAMPLE}.`;

const WRAPPED = /^(?:fix|fixes|changes|corrections|edits|patch|updates)$/, PLACE = /^(?:at|path|place|where)$/;
const OP = /^(?:op|operation|action|do)$/, OPS = /^(?:remove|delete|drop|add|insert|replace|set|update|change|edit)$/i;
/** What says something about the correction, not about the site. */
const ABOUT = /^(?:reason|why|old|oldvalue|from|was|before|current|remove|delete|insert)$/;
/** Other words for "value". A field of the same name ("text", "content") counts as the value only where the place is no object. */
const VALUE = /^(?:value|val|new|newvalue|newtext|newcontent|to|with|replacement|replacewith|set|setto|data|after|updated)$/;

/** The corrections a call carries, however they are written: a list, one alone, places as keys, or any of these as JSON text. */
export function readFixes(given: unknown): Fix[] | string {
  if (typeof given === "string") { const r = parseLooseJson(given); given = r.ok ? r.value : undefined; }
  if (isObj(given)) { const [k, ...more] = Object.keys(given); if (k && !more.length && WRAPPED.test(flat(k)) && typeof given[k] === "object") given = given[k]; }
  const placeOf = (o: Obj): string | undefined => Object.keys(o).find((k) => PLACE.test(flat(k)) && typeof o[k] === "string");
  const list = Array.isArray(given) ? given : isObj(given) ? (placeOf(given) ? [given] : Object.entries(given).map(([at, value]) => ({ at, value }))) : [];
  if (list.length > MOST) return `Nothing was changed: ${list.length} corrections in one call are more than ${MOST}. Send them in parts, or the whole description.`;
  const out: Fix[] = [];
  for (const f of list) {
    const at = isObj(f) ? placeOf(f) : undefined;
    if (!isObj(f) || !at || !String(f[at]).trim()) return FORM;
    out.push(readFix(f, at));
  }
  return out.length ? out : `Nothing was changed: fix is a list of places and values: ${FIX_EXAMPLE}.`;
}

/** The value by any name. Taken for a removal, "newValue" instead of "value" took whole sections off a site (E-1418). */
function readFix(f: Obj, at: string): Fix {
  const rest = Object.entries(f).filter(([k]) => k !== at), op = rest.find(([k, v]) => OP.test(flat(k)) && typeof v === "string" && OPS.test(v.trim()));
  const old = rest.find(([k, v]) => /^(?:old|oldvalue|from|was|before|current)$/.test(flat(k)) && typeof v === "string")?.[1] as string | undefined;
  const fix: Fix = { at: String(f[at]), ...(old !== undefined ? { old } : {}), ...(/^(?:add|insert)$/i.test(String(op?.[1] ?? "").trim()) || f.insert === true ? { insert: true } : {}) };
  if (/^(?:remove|delete|drop)$/i.test(String(op?.[1] ?? "").trim()) || f.remove === true || f.delete === true) return fix;
  if ("value" in f) return { ...fix, value: f.value };
  const beside = rest.filter(([k]) => k !== op?.[0] && !ABOUT.test(flat(k)));
  if (!beside.length) return fix;
  const named = beside.filter(([k]) => VALUE.test(flat(k)));
  return named.length === 1 ? { ...fix, value: named[0]![1] } : { ...fix, beside: Object.fromEntries(beside) };
}

const TOP = /^(?:name|tagline|description|lang|baseurl|design|contact|headeraction|footer|pages|views|kind|sections)$/;
/** "spec.pages[1].sections[0].title", "/pages/1/sections/0/title", "pages/1/title" and "pages.about.html.title" as their parts. */
const partsOf = (at: string): string[] => {
  const t = at.trim(), slashes = /^\/|^(?:spec\/|site\/)?(?:pages|views|sections|contact|design|footer|headeraction)\//i.test(t);
  const parts = (slashes ? t.split("/") : t.replace(/^\$\.?/, "").replace(/\[\s*["']?([^\]"']*)["']?\s*\]/g, ".$1").split(".")).map((p) => p.trim()).filter(Boolean);
  while (parts.length > 1 && /^(?:spec|site|root)$/i.test(parts[0]!)) parts.shift();
  // A page by its file: "about.html" is one name, while "html" further down is a field.
  const page = /^pages$/i.test(parts[0] ?? "") ? 1 : TOP.test(flat(parts[0] ?? "")) ? -1 : 0;
  if (page >= 0 && parts[page] !== undefined) { if (/^html?$/i.test(parts[page + 1] ?? "")) parts.splice(page + 1, 1); parts[page] = parts[page]!.replace(/\.html?$/i, ""); }
  return parts;
};
const plain = (v: unknown): string => String(v ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const nameOf = (v: unknown): string => (!isObj(v) ? "" : v.slug === "" ? "(home)" : String(v.slug ?? v.type ?? v.title ?? v.name ?? v.label ?? v.q ?? ""));
/** The entries of a list by the names a person would use for them: a page's slug or title, a section's id, type or title. */
function byName(list: unknown[], name: string): number[] {
  const want = plain(name), home = /^(?:home|index)$/.test(want);
  if (list.length && /^(?:last|end)$/.test(want)) return [list.length - 1];
  for (const keys of [["slug", "id"], ["type"], ["title", "name", "label", "q"]]) {
    const hits = list.flatMap((v, i) => (isObj(v) && ((home && v.slug === "") || keys.some((k) => v[k] !== undefined && v[k] !== "" && plain(v[k]) === want)) ? [i] : []));
    if (hits.length) return hits;
  }
  return [];
}
const shown = (list: unknown[]): string => (list.length ? `there are ${list.slice(0, 14).map((v, i) => `${i} ${nameOf(v)}`.trim().slice(0, 40)).join(", ")}` : "the list is empty");

/** The place in full: a section named without its page, a page named without "pages". A text says which ones it could be. */
function whole(parts: string[], root: Obj): string[] | string {
  const first = parts[0];
  if (first === undefined || !Array.isArray(root.pages) || (Object.hasOwn(root, first) && first !== "sections")) return parts;
  const pages = root.pages as unknown[];
  if (/^sections?$/i.test(first)) return pages.length === 1 ? ["pages", "0", ...parts] : `say which page: ${pages.slice(0, 6).map((p, i) => `pages.${i}.${parts.join(".")} ${nameOf(p).startsWith("(") ? nameOf(p) : `(${nameOf(p)})`}`).join(", ")}.`;
  return !TOP.test(flat(first)) && parts.length > 1 && byName(pages, first).length === 1 ? ["pages", ...parts] : parts;
}

/** The corrected copy with what the answer has to say about it, or every correction that cannot be made; nothing is changed by halves. */
export function applyFixes(base: unknown, fixes: Fix[], o: { /** Something is meant to go: gone already is as good. */ gone?: boolean } = {}): { value: unknown; notes: string[]; /** What a correction put there, with its place as it was sent. */ parts: Map<object, string> } | { problems: string[] } {
  const root = structuredClone(base) as Obj, problems: string[] = [], notes: string[] = [], ALREADY = "already gone";
  const missing = (at: string, list: unknown[], removal: boolean): string => (removal && o.gone ? ALREADY : `${at}: there is no such entry; ${shown(list)}.`);
  /** A contact detail named at a form belongs to the whole site: every page's footer shows it. */
  const toSite = (contact: Obj): void => { if (Object.keys(contact).length) root.contact = { ...(isObj(root.contact) ? root.contact : {}), ...contact }; };
  const put = new Map<object, string>(), sets = (f: Fix, v: unknown): unknown => { if (typeof v === "object" && v !== null) put.set(v, f.at); return v; };
  const added = new Map<unknown[], unknown[]>(), between = new Map<unknown[], Array<{ at: number; value: unknown }>>();
  for (const f of fixes) {
    const parts = whole(partsOf(f.at), root);
    if (typeof parts === "string") { problems.push(`${f.at}: ${parts}`); continue; }
    const removal = (f.value === undefined || f.value === null) && f.beside === undefined;
    let here: unknown = root, bad = parts.length ? "" : `${f.at}: this names no place.`, type = "";
    const real: string[] = []; // the place with numbers and the schema's own names
    for (let i = 0; i < parts.length && !bad; i++) {
      const part = parts[i]!, last = i === parts.length - 1, at = parts.slice(0, i + 1).join(".");
      let key: string | number = part;
      if (Array.isArray(here)) {
        const list = here, extra = added.get(list) ?? [];
        if (last && (part === "+" || part === "-" || Number(part) === list.length + extra.length)) { if (removal) bad = `${at}: there is nothing here to remove.`; else added.set(list, [...extra, sets(f, opened(f.value ?? f.beside))]); break; }
        if (/^\d+$/.test(part)) key = Number(part);
        else { const hits = part === "-1" ? byName(list, "last") : byName(list, part); if (hits.length === 1) key = hits[0]!; else { bad = hits.length ? `${at}: ${hits.length} entries fit that name (${hits.join(", ")}); use the number.` : missing(at, list, removal && last); break; } }
        if (!(key in list) || (list[key] as unknown) === GONE) { bad = missing(at, list.filter((v) => (v as unknown) !== GONE), removal && last); break; }
        if (last && f.insert && !removal) { between.set(list, [...(between.get(list) ?? []), { at: key as number, value: sets(f, opened(f.value ?? f.beside)) }]); break; }
      } else if (!isObj(here) || NEVER.has(part)) { bad = `${at}: there is no such place.`; break; }
      // A contact section is its form: "form.fields" is the section's own "fields" (E-2202).
      else if (!last && type === "contact" && real.length === 4 && flat(part) === "form" && !isObj((here as Obj)[part])) {
        const next = flat(parts[i + 1]!);
        if (/^(?:type|id|method|enabled)$/.test(next)) { bad = `${parts.slice(0, i + 2).join(".")}: a form has no such field here.`; break; }
        if (/^(?:title|heading|headline|name)$/.test(next)) parts[i + 1] = "formTitle";
        else if (/^(?:text|description|subtitle)$/.test(next)) parts[i + 1] = "intro";
        continue;
      }
      else if (!Object.hasOwn(here, part)) {
        if (last && !removal && type === "contact" && real.length === 4) { const { contact } = partInOurWords(real, type, { [part]: f.value ?? f.beside }); if (Object.keys(contact).length) { toSite(contact); break; } }
        key = Object.keys(here).find((k) => flat(k) === flat(part) && flat(k) !== "") ?? sameField(real, type, part, last ? [f.value ?? f.beside, "x"] : /^(?:\d+|\+|-|first|last)$/.test(parts[i + 1]!) ? [[{ zz: 1 }], { zz: 1 }] : [{ zz: 1 }, [{ zz: 1 }]]);
      }
      const holder = here as Record<string | number, unknown>;
      real.push(String(key));
      if (last) {
        if (!removal) {
          const got = placed(f, holder[key], real, type || String((holder[key] as Obj | undefined)?.type ?? ""));
          if ("bad" in got) { bad = `${at} ${got.bad}`; break; }
          toSite(got.contact ?? {});
          if (got.note) notes.push(`${real.join(".")} ${got.note}`);
          if (got.join) added.set(holder[key] as unknown[], [...(added.get(holder[key] as unknown[]) ?? []), sets(f, got.value)]);
          else holder[key] = sets(f, got.value);
        } else if (Array.isArray(here)) holder[key] = GONE;
        else if (Object.hasOwn(holder, key)) delete holder[key];
        else notes.push(`${real.join(".")} was not there, so there was nothing to remove.`);
      } else {
        if (!Object.hasOwn(holder, key) || holder[key] === null) { if (removal) break; holder[key] = /^(?:\d+|\+)$/.test(parts[i + 1]!) ? [] : {}; }
        here = holder[key];
        if (isObj(here) && real.length === 4 && real[2] === "sections") type = String(here.type ?? "");
      }
    }
    if (bad === ALREADY) notes.push(`${f.at} is gone already.`);
    else if (bad) problems.push(bad);
  }
  if (problems.length) return { problems };
  const settle = (v: unknown): void => {
    if (Array.isArray(v)) {
      const before = between.get(v) ?? [], kept = [...v.flatMap((x, i) => [...before.filter((p) => p.at === i).map((p) => p.value), ...((x as unknown) === GONE ? [] : [x])]), ...(added.get(v) ?? [])];
      v.splice(0, v.length, ...kept);
      for (const x of v) settle(x);
    } else if (isObj(v)) for (const x of Object.values(v)) settle(x);
  };
  settle(root);
  return { value: root, notes, parts: put };
}

/** The field a name that is not there stands for: "heading" is the title, "subtitle" the hero's text, read as in a whole description. */
function sameField(at: string[], type: string, part: string, probes: unknown[]): string {
  for (const value of probes) {
    if (value === undefined || value === null) continue;
    const read = partInOurWords(at, type, { [part]: value }).part;
    const same = Object.keys(read).filter((k) => k !== "type" && k !== part && (typeof value === "object" ? isDeepStrictEqual(read[k], value) : String(read[k]) === String(value).trim()));
    if (same.length === 1) return same[0]!;
  }
  return part;
}

/** JSON sent as text stands for itself. */
const opened = (v: unknown): unknown => { if (typeof v !== "string" || !/^\s*[[{]/.test(v)) return v; const r = parseLooseJson(v); return r.ok && typeof r.value === "object" ? r.value : v; };

type Got = { value: unknown; note?: string; join?: boolean; contact?: Obj } | { bad: string };
const NO_BLANKS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;
/** Whether two characters that stand side by side belong to one word or figure: "$4" is not in "$45", nor "13" in "13.50" (E-2058). */
const oneWord = (left: string, right: string, over: string): boolean => /[\p{L}\p{N}]/u.test(left) && !NO_BLANKS.test(left) && ((/[\p{L}\p{N}]/u.test(right) && !NO_BLANKS.test(right)) || (/\d/.test(left) && /[.,:]/.test(right) && /\d/.test(over)));
/** Where words stand in a text, as whole words and figures; else, unless a figure would be cut, as part of a word. -1: nowhere. */
function placeOf(text: string, words: string, parts = true): number {
  let part = -1;
  for (let i = text.indexOf(words); i >= 0; i = text.indexOf(words, i + 1)) {
    const end = i + words.length, before = oneWord(text[i - 1] ?? "", words[0]!, "") || (/[.,:]/.test(text[i - 1] ?? "") && /\d/.test(text[i - 2] ?? "") && /\d/.test(words[0]!)), after = oneWord(words.at(-1)!, text[end] ?? "", text[end + 1] ?? "");
    if (!before && !after) return i;
    if (part < 0 && !(before && /\d/.test(words[0]!)) && !(after && /\d/.test(words.at(-1)!))) part = i;
  }
  return parts ? part : -1;
}
/** What a text holds, for an answer: all of a short one, of a long one the sentence that comes closest to the words that were looked for. */
function heldNear(text: string, words: string): string {
  if (text.length <= 100) return text;
  const wanted = new Set(plain(words).split(" ")), parts = text.split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter(Boolean).slice(0, 2_000);
  const [best, n] = parts.reduce<[string, number]>((b, x) => { const has = new Set(plain(x).split(" ").filter((w) => wanted.has(w))).size; return has > b[1] ? [x, has] : b; }, ["", 0]);
  return n * 2 < wanted.size ? `${text.slice(0, 99)}\u2026` : `\u2026${best.length > 300 ? best.slice(0, 299) : best}\u2026`;
}
/** What the place gets. A whole section, page or record is never lost to a part of one. */
function placed(f: Fix, was: unknown, at: string[], type: string): Got {
  const beside = f.beside, only = beside && Object.keys(beside).length === 1 ? Object.values(beside)[0] : undefined;
  let v: unknown = f.value ?? (only !== undefined && (!isObj(was) || typeof only === "object") ? only : beside);
  if (typeof was === "object" || was === undefined) v = opened(v);
  if (typeof was === "string") {
    if (isObj(v)) { const texts = Object.values(v).filter((x) => typeof x === "string"); if (texts.length === 1 && Object.keys(v).length === 1) return { value: texts[0] }; }
    // "Wood fired" to "Oak fired" in a longer text: only these words change.
    // The old words may come as the page has them ("&amp;"). Where they do not stand, another place is meant, or another description:
    // one that waits to be corrected has the same places with other texts (review of E-1978).
    if (typeof v === "string" && f.old !== undefined && f.old.trim() && plain(f.old) !== plain(was)) {
      for (const o of [f.old, plainText(f.old, 200_000)]) { const i = o ? placeOf(was, o) : -1; if (i >= 0) return { value: `${was.slice(0, i)}${v}${was.slice(i + o.length)}` }; }
      if (!/^\d{0,3}$/.test(v.trim()) && placeOf(was, v, false) >= 0) return { value: was, note: "says so already." };
      return { bad: `holds "${heldNear(was, f.old)}", not "${f.old.length > 100 ? `${f.old.slice(0, 99)}…` : f.old}": copy the words as they stand there, name the place that holds them, or leave the old words out to put the new ones over all of this.` };
    }
    // The way out above, taken for a few words of a long text: done, and said, as the rest of it is gone.
    if (typeof v === "string" && f.old === undefined && was.length > 120 && v.trim().length * 4 < was.length) return { value: v, note: `held ${was.length} characters and now holds these ${v.trim().length} alone: "${v.trim().slice(0, 100)}".` };
    return { value: v };
  }
  if (Array.isArray(was)) {
    const texts = was.length > 0 && was.every((x) => typeof x === "string");
    if (Array.isArray(v) || (texts && typeof v === "string") || !was.length) return { value: Array.isArray(v) || texts ? v : [v] };
    if (!isObj(v) && at.length !== 5) return { bad: `is a list: name the entry you mean, for example ${at.join(".")}.0${nameOf(was[0]).replace(/^\(?(.+?)\)?$/, " ($1)")}, or ${at.join(".")}.+ to add one.` };
    return { value: v, join: true, note: "is a list: what you sent is added at its end." };
  }
  if (!isObj(was)) return { value: v };
  if (typeof v === "string" && at.length === 1 && (at[0] === "design" || at[0] === "footer")) v = { [at[0] === "design" ? "mood" : "text"]: v };
  if (typeof v === "string") {
    const said = v.trim();
    if (was.type === "html" && /<[a-z]/i.test(said)) return { value: { ...was, html: v } };
    if (at.length === 1 && at[0] === "contact" && /^(?:owner|research|sample)$/i.test(said)) return { value: { ...was, source: said.toLowerCase() } };
    if (typeof was.href === "string") return { value: { ...was, [/^(?:[a-z]+:|\/|#|\.)|\.html?(?:#|$)/i.test(said) ? "href" : "label"]: said } };
    if (typeof was.src === "string" || (at.length === 6 && was.type === undefined)) return { value: v }; // another picture; an entry in one line
    if (was.type === "text") return { value: { ...was, body: v } };
    const kind = typeof was.type === "string" ? `is a ${was.type} section` : was.sections !== undefined ? "is a whole page" : "holds several fields";
    const field = ["title", "name", "text", ...Object.keys(was)].find((k) => typeof was[k] === "string" && k !== "type") ?? "title";
    return { bad: `${kind}, not a text: name the field, for example ${at.join(".")}.${field}, or remove the place first.` };
  }
  if (!isObj(v)) return { bad: "holds several fields: name the one you mean." };
  const { part: given, contact, left } = partInOurWords(at, type, v), taken = Object.keys(v).filter((k) => (v as Obj)[k] === null);
  if (was.type !== undefined && v.type !== undefined && given.type !== was.type) return { value: v }; // another type is another section
  const entry = at.length === 6 && was.type === undefined ? ["name", "title", "q", "quote", "label", "src"].find((k) => was[k] !== undefined) : undefined;
  if (entry && given[entry] !== undefined && plain(given[entry]) !== plain(was[entry])) return { value: given }; // another name is another entry
  if (typeof was.src === "string" && given.src !== undefined && given.src !== was.src) return { value: given }; // another picture
  const all = Object.fromEntries(Object.entries({ ...was, ...given }).filter(([k]) => !taken.includes(k)));
  const kept = Object.keys(all).filter((k) => given[k] === undefined && !["type", "slug", "sections"].includes(k));
  const note = [
    ...(left.length ? [`does not take ${left.join("; ")}.`] : []),
    ...(kept.length && (v.type !== undefined || at.length === 1) ? [`keeps what you did not name: ${kept.join(", ")}. To take one out, name its place and give no value.`] : []),
  ].join(" It ");
  return { value: all, contact, ...(note ? { note } : {}) };
}

/** Which correction's own value a faulty place lies in, and where in it (E-1989): the site itself has no such place yet. */
export function inValueOf(given: unknown, parts: ReadonlyMap<object, string>, place: string): { at: string; rest: string } | undefined {
  const names = place.split(".").filter(Boolean);
  let here: unknown = given, hit: { at: string; rest: string } | undefined;
  for (let n = 0; typeof here === "object" && here !== null; n++) {
    const at = parts.get(here);
    if (at !== undefined) hit = { at, rest: names.slice(n).join(".") };
    if (n === names.length || !Object.hasOwn(here, names[n]!)) break;
    here = (here as Record<string, unknown>)[names[n]!];
  }
  return hit;
}
