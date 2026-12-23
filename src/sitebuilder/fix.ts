// Small corrections of a site description (E-1406). A refused description, or one word to change on a built site, meant sending
// all of it again: 5 to 12 KB, a minute or two on a free model, with other parts changed on the way. A correction names the place
// ("pages.shop.sections.0.title") and gives the new value; everything else stays what it was.
import { parseLooseJson } from "../models/providers/tool-args.ts";

export interface Fix { at: string; value?: unknown }
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
/** Marks a removed entry until all corrections are in, so the places of one call count from the list as it was. */
const GONE = Symbol("gone");
const NEVER = new Set(["__proto__", "constructor", "prototype"]);

export const FIX_EXAMPLE = '[{ "at": "pages.0.sections.0.title", "value": "New title" }]';

/** The corrections a call carries, however they are written: a list, one alone, places as keys, or any of these as JSON text. */
export function readFixes(given: unknown): Fix[] | string {
  if (typeof given === "string") { const r = parseLooseJson(given); given = r.ok ? r.value : undefined; }
  const list = Array.isArray(given) ? given : isObj(given) ? (typeof (given.at ?? given.path) === "string" ? [given] : Object.entries(given).map(([at, value]) => ({ at, value }))) : [];
  const out: Fix[] = [];
  for (const f of list.slice(0, 60)) {
    const at = isObj(f) ? f.at ?? f.path : undefined;
    if (!isObj(f) || typeof at !== "string" || !at.trim()) return `Each correction needs a place and a value: fix: ${FIX_EXAMPLE}.`;
    out.push({ at, value: f.value });
  }
  return out.length ? out : `Nothing was changed: fix is a list of places and values: ${FIX_EXAMPLE}.`;
}

/** "spec.pages[1].sections[0].title", "/pages/1/sections/0/title" and "pages.about.html.title" as their parts. */
const partsOf = (at: string): string[] => {
  const parts = at.trim().startsWith("/") ? at.trim().slice(1).split("/") : at.trim().replace(/^\$\.?/, "").replace(/\[\s*["']?([^\]"']*)["']?\s*\]/g, ".$1").replace(/\.html?(?=\.|$)/gi, "").split(".");
  const clean = parts.map((p) => p.trim()).filter(Boolean);
  return clean[0] === "spec" || clean[0] === "site" ? clean.slice(1) : clean;
};
const plain = (v: unknown): string => String(v ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const nameOf = (v: unknown): string => (!isObj(v) ? "" : v.slug === "" ? "(home)" : String(v.slug ?? v.type ?? v.title ?? v.name ?? v.label ?? v.q ?? ""));
/** The entries of a list by the names a person would use for them: a page's slug or title, a section's id, type or title. */
function byName(list: unknown[], name: string): number[] {
  const want = plain(name), home = /^(?:home|index)$/.test(want);
  for (const keys of [["slug", "id"], ["type"], ["title", "name", "label", "q"]]) {
    const hits = list.flatMap((v, i) => (isObj(v) && ((home && v.slug === "") || keys.some((k) => v[k] !== undefined && v[k] !== "" && plain(v[k]) === want)) ? [i] : []));
    if (hits.length) return hits;
  }
  return [];
}
const shown = (list: unknown[]): string => (list.length ? `there are ${list.slice(0, 14).map((v, i) => `${i} ${nameOf(v)}`.trim().slice(0, 40)).join(", ")}` : "the list is empty");

/** The corrected copy, or every correction that names no place; nothing is changed by halves. */
export function applyFixes(base: unknown, fixes: Fix[]): { value: unknown } | { problems: string[] } {
  const root = structuredClone(base) as Obj, problems: string[] = [];
  const added = new Map<unknown[], unknown[]>();
  for (const f of fixes) {
    const parts = partsOf(f.at);
    let here: unknown = root, bad = parts.length ? "" : `${f.at}: this names no place.`;
    for (let i = 0; i < parts.length && !bad; i++) {
      const part = parts[i]!, last = i === parts.length - 1, at = parts.slice(0, i + 1).join(".");
      let key: string | number = part;
      if (Array.isArray(here)) {
        const list = here, extra = added.get(list) ?? [];
        if (last && (part === "+" || part === "-" || Number(part) === list.length + extra.length)) { if (f.value === undefined || f.value === null) bad = `${at}: there is nothing here to remove.`; else added.set(list, [...extra, valueFor(f.value, list[0])]); break; }
        if (/^\d+$/.test(part)) key = Number(part);
        else { const hits = byName(list, part); if (hits.length === 1) key = hits[0]!; else { bad = hits.length ? `${at}: ${hits.length} entries fit that name (${hits.join(", ")}); use the number.` : `${at}: there is no such entry; ${shown(list)}.`; break; } }
        if (!(key in list) || (list[key] as unknown) === GONE) { bad = `${at}: there is no such entry; ${shown(list.filter((v) => (v as unknown) !== GONE))}.`; break; }
      } else if (!isObj(here) || NEVER.has(part)) { bad = `${at}: there is no such place.`; break; }
      const holder = here as Record<string | number, unknown>;
      if (last) {
        if (f.value !== undefined && f.value !== null) holder[key] = valueFor(f.value, holder[key]);
        else if (Array.isArray(here)) holder[key] = GONE;
        else delete holder[key];
      } else {
        if (!Object.hasOwn(holder, key) || holder[key] === null) holder[key] = /^(?:\d+|\+)$/.test(parts[i + 1]!) ? [] : {};
        here = holder[key];
      }
    }
    if (bad) problems.push(bad);
  }
  if (problems.length) return { problems };
  const settle = (v: unknown): void => {
    if (Array.isArray(v)) { const kept = [...v.filter((x) => (x as unknown) !== GONE), ...(added.get(v) ?? [])]; v.splice(0, v.length, ...kept); for (const x of v) settle(x); }
    else if (isObj(v)) for (const x of Object.values(v)) settle(x);
  };
  settle(root);
  return { value: root };
}

/** What a place gets. JSON sent as text stands for itself, and a section without its type or a page without its sections changes only the fields it names: neither can stand alone. */
function valueFor(value: unknown, was: unknown): unknown {
  let v = value;
  if (typeof v === "string" && /^\s*[[{]/.test(v) && (typeof was === "object" || was === undefined)) { const r = parseLooseJson(v); if (r.ok && typeof r.value === "object") v = r.value; }
  if (!isObj(v) || !isObj(was)) return v;
  const given = v;
  return ["type", "sections"].some((k) => was[k] !== undefined && given[k] === undefined) ? { ...was, ...given } : given;
}
