// What an IMPEX account keeps (ADR-0424), read from and written to IMPEX's own files, and how two states of it become one.
// Kept: his settings, how the window looks, notes, skills, lessons, contacts, lists, yearly days, standing rules, muted alerts, quiet hours, the list of
// connections, the model keys, the vault as the sealed file it is, and his newest conversations.
// Not kept, on purpose: reminders, schedules and goals (two computers would both carry them out), sign-ins that belong to one computer,
// his safeword, what this computer may be controlled by, .env apart from the model keys in it, and records.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { mergeDocs, skipReason } from "../cli/sync.ts";
import { setKeys, storeKeys } from "../config/keys.ts";
import type { SettingsStore } from "../config/settings.ts";
import { KEY_NAMES } from "../models/free-providers.ts";
import { asVaultFile, vaultId } from "../secrets/vault.ts";
import { renameRetry } from "../shared/fs-retry.ts";
import { writeFileAtomic } from "../shared/json-store.ts";
import { readOwn } from "../shared/own-files.ts";

export type Doc = Record<string, unknown>;
export interface Entry { at: number; v?: unknown; gone?: true }
export type Entries = Record<string, Entry>;
/** Fingerprints of what this computer and the account last agreed on: each entry, and each note, contact, setting or key in it. */
export type Base = Record<string, { all: string; parts?: Record<string, string> }>;
/** Settings this IMPEX could not take (written by a newer one), with the fingerprint of what stands here instead. */
export type Odd = Record<string, string>;
/** login: he has just logged in, so the account's settings count. late: the same, but it comes in the background, after the login.
 *  quiet: in the background, where what he did here counts. */
export type Mode = "login" | "late" | "quiet";

export interface Places {
  dataDir: string;
  settings: SettingsStore;
  env: Record<string, string | undefined>;
  now: () => number;
}

const LISTS: Record<string, { file: string; list: string; key: string; label: string }> = {
  notes: { file: "memory.json", list: "items", key: "id", label: "notes" },
  skills: { file: "skills.json", list: "skills", key: "name", label: "skills" },
  lessons: { file: "insights.json", list: "insights", key: "id", label: "lessons" },
  contacts: { file: "contacts.json", list: "contacts", key: "id", label: "contacts" },
  rules: { file: "directives.json", list: "directives", key: "id", label: "standing rules" },
  mutes: { file: "alert-mutes.json", list: "mutes", key: "id", label: "muted alerts" },
  records: { file: "records.json", list: "entries", key: "id", label: "money, habits, hours, links and journal" },
  flashcards: { file: "flashcards.json", list: "cards", key: "id", label: "flashcards" },
  meetings: { file: "meetings.json", list: "meetings", key: "id", label: "meeting notes" },
  connections: { file: "connections.json", list: "connections", key: "name", label: "the list of connections" },
};
const THINGS: Record<string, { file: string; label: string }> = {
  lists: { file: "lists.json", label: "lists" },
  writing: { file: "writing-style.json", label: "how you write emails" },
  places: { file: "places.json", label: "your home and work address" },
  people: { file: "people.json", label: "birthdays and people to keep in touch with" },
  quiet: { file: "quiet-hours.json", label: "quiet hours" },
  notify: { file: "notify-prefs.json", label: "notification settings" },
  look: { file: "window-look.json", label: "how the window looks" },
  threads: { file: "sessions/_threads.json", label: "names of conversations" },
};
/** How much IMPEX may do without asking belongs to one computer: it follows him when he logs in, and is never changed behind his back. */
const ALLOW = ["autonomy", "privateRouting"];
/** Stays on the computer where he turned it on: a login never switches the guardrails off (ADR-0478). */
const HERE = ["guardrails", "guardrailsOwed"];
const CHAT = "chat/";
const SETTINGS = "settings.json", KEYS = "model-keys.json";
const CHATS_MOST = 200, CHAT_BYTES = 1024 * 1024, CHATS_BYTES = 12 * 1024 * 1024;
const GONE = "gone", KEEP_GONE_MS = 180 * 86_400_000;

const sorted = (v: unknown): unknown => Array.isArray(v) ? v.map(sorted)
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v;
export const printOf = (v: unknown): string => createHash("sha256").update(JSON.stringify(sorted(v))).digest("base64url").slice(0, 27);
const printEntry = (e: Entry | undefined): string | undefined => (e ? (e.gone ? GONE : printOf(e.v)) : undefined);
export const basisOf = (all: Entries): Base => Object.fromEntries(Object.entries(all).map(([k, e]) => {
  const parts = !e.gone && isDoc(e.v) && hasParts(k) ? Object.fromEntries([...partsOf(k, e.v)].map(([id, x]) => [id, printOf(x)])) : undefined;
  return [k, { all: printEntry(e)!, ...(parts ? { parts } : {}) }];
}));
const isDoc = (v: unknown): v is Doc => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** undefined: there is no such file. Throws when it cannot be read or is damaged: that is never taken for "deleted". */
function readDoc(file: string): Doc | undefined {
  let text: string;
  try { text = readOwn(file).toString("utf8"); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Error(`${path.basename(file)} could not be read just now.`);
  }
  let v: unknown;
  try { v = JSON.parse(text); } catch { throw new Error(`${path.basename(file)} is damaged.`); }
  if (!isDoc(v)) throw new Error(`${path.basename(file)} is damaged.`);
  return v;
}

const hasParts = (name: string) => name in LISTS || name in THINGS || name === "settings" || name === "keys";
/** What the book of dated entries holds, and by what one is told from another (ADR-0430). */
const BOOK = { entries: "id", budgets: "sort", habits: "name" } as const;
/** The single things in an entry: a contact, an item of a list, a setting. Joined one by one, so a deletion on one computer is one everywhere. */
function partsOf(name: string, v: Doc): Map<string, unknown> {
  const l = LISTS[name], out = new Map<string, unknown>();
  if (name === "records") {
    // That a habit was asked about today is written by each computer for itself: no change of the habit, and nothing that takes another with it.
    // Each payment on a debt stands for itself too: two computers may both write one down (E-2313).
    for (const [list, key] of Object.entries(BOOK)) for (const { told, paid, ...x } of (Array.isArray(v[list]) ? v[list] : []) as Doc[]) {
      out.set(JSON.stringify([list, x[key]]), x);
      if (told) out.set(JSON.stringify(["told", x[key]]), told);
      const seen = new Map<string, number>();
      for (const p of (Array.isArray(paid) ? paid : []) as Doc[]) {
        const is = JSON.stringify(["paid", x[key], p.on, p.cents, p.at ?? 0]), n = seen.get(is) ?? 0;
        seen.set(is, n + 1);
        out.set(JSON.stringify([...JSON.parse(is) as unknown[], n]), p);
      }
    }
    return out;
  }
  if (l) for (const item of (Array.isArray(v[l.list]) ? v[l.list] : []) as Doc[]) out.set(String(item?.[l.key]), item);
  else if (name === "lists") {
    for (const [list, items] of Object.entries(v)) {
      out.set(JSON.stringify([list]), []);
      const seen = new Map<string, number>();
      for (const i of Array.isArray(items) ? items as Doc[] : []) {
        const text = String(i?.text).toLowerCase(), n = seen.get(text) ?? 0;
        seen.set(text, n + 1);
        out.set(JSON.stringify([list, text, n]), i);
      }
    }
  }
  else for (const [k, x] of Object.entries(v)) out.set(k, x);
  return out;
}
/** Each computer looks for news every five minutes: for about ten the second one may not know what he told the first. */
const UNKNOWN_MS = 10 * 60_000;
/** The same payment told to both computers in that time is one: `mine` goes for each of theirs of the same debt, day and amount that is as new. */
function toldOnce(mine: Map<string, unknown>, theirs: Map<string, unknown>, base: Record<string, string>): void {
  const news = (at: Map<string, unknown>, other: Map<string, unknown>) => [...at.keys()].filter((k) => base[k] === undefined && !other.has(k)).map((k) => ({ k, is: JSON.parse(k) as unknown[] })).filter((x) => x.is[0] === "paid");
  const free = news(theirs, mine);
  for (const { k, is } of news(mine, theirs)) {
    const twin = free.findIndex((x) => [1, 2, 3].every((i) => x.is[i] === is[i]) && Math.abs(Number(x.is[4]) - Number(is[4])) < UNKNOWN_MS);
    if (twin >= 0) { free.splice(twin, 1); mine.delete(k); }
  }
}
function fromParts(name: string, l: Doc, r: Doc, parts: Map<string, unknown>): Doc {
  const at = LISTS[name];
  if (name === "records") {
    const at = (k: string) => JSON.parse(k) as [string, string], paid = new Map<string, Doc[]>(), rows = new Map(parts);
    for (const [k, p] of parts) if (at(k)[0] === "paid") paid.set(at(k)[1], [...(paid.get(at(k)[1]) ?? []), p as Doc]);
    // Deleted on one computer while the other wrote down a new payment on it: the debt stays, with all that was paid.
    const held = (d: Doc) => new Map(((Array.isArray(d.entries) ? d.entries : []) as Doc[]).map((e) => [String(e.id), e])), mine = held(l), theirs = held(r);
    for (const id of new Set([...mine.keys(), ...theirs.keys()])) {
      const whole = mine.has(id) && theirs.has(id) ? undefined : mine.get(id) ?? theirs.get(id), key = JSON.stringify(["entries", id]);
      if (!whole || !Array.isArray(whole.paid) || !(rows.has(key) || paid.has(id))) continue;
      rows.set(key, whole);
      paid.set(id, whole.paid as Doc[]);
    }
    const row = (list: string, key: string, x: Doc): Doc => {
      const told = parts.get(JSON.stringify(["told", key])), of = list === "entries" ? paid.get(key) : undefined;
      return { ...x, ...(list === "habits" && told ? { told } : {}), ...(of ? { paid: [...of].sort((a, b) => Number(a.at ?? 0) - Number(b.at ?? 0)) } : {}) };
    };
    const of = (list: string) => [...rows].flatMap(([k, x]) => (at(k)[0] === list ? [row(list, at(k)[1], x as Doc)] : []));
    return { ...l, ...r, ...Object.fromEntries(Object.keys(BOOK).map((list) => [list, of(list)])) };
  }
  if (at) {
    const doc = mergeDocs(l, r, at.list, at.key), deleted = new Set(Array.isArray(doc.deletedIds) ? doc.deletedIds.map(String) : []);
    return { ...doc, [at.list]: [...parts].filter(([id]) => !deleted.has(id)).map(([, item]) => item) }; // a deleted note is not kept as text either
  }
  if (name !== "lists") return Object.fromEntries(parts);
  const out: Record<string, unknown[]> = {};
  for (const [k, item] of parts) { const [list, text] = JSON.parse(k) as [string, string?]; if (text === undefined) out[list] ??= []; else (out[list] ??= []).push(item); }
  return out;
}

const chatFile = (p: Places, id: string) => path.join(p.dataDir, "sessions", `${id}.json`);
const chatId = (entry: string) => entry.slice(CHAT.length);
const isChat = (entry: string) => entry.startsWith(CHAT) && /^[\w-]{1,120}$/.test(chatId(entry)) && chatId(entry) !== "_threads";

function chats(p: Places): { id: string; at: number; size: number }[] {
  let names: string[];
  try { names = fs.readdirSync(path.join(p.dataDir, "sessions")); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new Error("The conversations could not be read just now.");
  }
  return names.filter((n) => n.endsWith(".json") && isChat(CHAT + n.slice(0, -5))).flatMap((n) => {
    try { const s = fs.statSync(path.join(p.dataDir, "sessions", n)); return [{ id: n.slice(0, -5), at: Math.round(s.mtimeMs), size: s.size }]; } catch { return []; }
  }).sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
}

const pick = (all: Doc, keys: (k: string) => boolean): Doc => Object.fromEntries(Object.entries(all).filter(([k]) => keys(k)));
const ourKeys = (v: Doc) => pick(v, (k) => KEY_NAMES.includes(k) && typeof v[k] === "string" && v[k] !== "");

/** What stands here now. */
export function readHere(p: Places): Entries {
  const out: Entries = {}, now = p.now();
  const put = (name: string, v: Doc | undefined, at = now) => { if (v) out[name] = { at, v }; };
  for (const [name, { file }] of Object.entries(LISTS)) {
    const v = readDoc(path.join(p.dataDir, file));
    if (!skipReason(file, v, undefined)) put(name, v);
  }
  for (const [name, { file }] of Object.entries(THINGS)) put(name, readDoc(path.join(p.dataDir, file)));
  // From the files, not from what runs: a missing file is no answer, an empty one says that he put everything back.
  const settings = readDoc(path.join(p.dataDir, SETTINGS));
  put("settings", settings && pick(settings, (k) => !ALLOW.includes(k) && !HERE.includes(k)));
  put("allow", settings && pick(settings, (k) => ALLOW.includes(k)));
  // What he entered on the Models page, and what stands in .env where he entered nothing (E-2277): a new computer needs both.
  const keys = readDoc(path.join(p.dataDir, KEYS)), set = setKeys(p.env);
  if (keys || Object.keys(set).length) put("keys", { ...set, ...ourKeys(keys ?? {}) });
  const vault = readDoc(path.join(p.dataDir, "vault.json"));
  if (asVaultFile(vault)) put("vault", vault);
  let bytes = 0;
  for (const c of chats(p).slice(0, CHATS_MOST)) {
    if (c.size > CHAT_BYTES || (bytes += c.size) > CHATS_BYTES) continue;
    try { put(CHAT + c.id, readDoc(chatFile(p, c.id)), c.at); } catch { /* one damaged conversation holds up nothing else */ }
  }
  return out;
}

/** Names of the model keys that stand only in .env. */
export const lentHere = (p: Places): string[] => { const had = readDoc(path.join(p.dataDir, KEYS)) ?? {}; return Object.keys(setKeys(p.env)).filter((k) => !(k in had)); };

/** Changes whenever one of the files does, without reading them. */
export function signOf(p: Places): string {
  const stamp = (file: string) => { try { const s = fs.statSync(path.join(p.dataDir, file)); return `${s.mtimeMs}:${s.size}`; } catch { return "-"; } };
  return printOf([[...Object.values(LISTS), ...Object.values(THINGS)].map((x) => stamp(x.file)), stamp("vault.json"), stamp(KEYS), stamp(SETTINGS), chats(p)]);
}

/** What somebody has put here himself, in words. Empty on a new IMPEX: skills and lessons come with it. */
export function ownHere(p: Places): string[] {
  const here = readHere(p), out: string[] = [];
  const count = (n: number, one: string, many: string) => { if (n) out.push(n === 1 ? `1 ${one}` : `${n} ${many}`); };
  const parts = (name: string) => (here[name] ? [...partsOf(name, here[name].v as Doc).values()].filter((x) => !Array.isArray(x)).length : 0);
  count(parts("notes"), "note", "notes");
  count(parts("contacts"), "contact", "contacts");
  count(parts("lists"), "list item", "list items");
  count(parts("rules"), "standing rule", "standing rules");
  count(Object.keys(here).filter(isChat).length, "conversation", "conversations");
  count(parts("keys"), "model key", "model keys");
  if (here.vault) out.push("the vault");
  return out;
}

/** Of a row in the book of dated entries; the day a habit was last asked about stands for itself. */
const changedAt = (v: unknown): number | string => (isDoc(v) ? Number(v.changed ?? v.at ?? 0) : String(v));
const when = (v: unknown): string => (isDoc(v) ? String(v.updatedAt ?? v.createdAt ?? "") : "");

/** Part by part: what only one side changed since both agreed counts, a removal too; when both did, `pickOne` decides. Without a base nothing was removed. */
function joinParts(l: Map<string, unknown>, r: Map<string, unknown>, base: Record<string, string>, pickOne: (l: unknown, r: unknown) => unknown): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (const k of new Set([...r.keys(), ...l.keys()])) {
    const B = base[k], L = l.has(k) ? printOf(l.get(k)) : undefined, R = r.has(k) ? printOf(r.get(k)) : undefined;
    const taken = L === R || L === B ? r : R === B ? l : L === undefined ? r : R === undefined ? l : undefined;
    if (!taken) out.set(k, pickOne(l.get(k), r.get(k)));
    else if (taken.has(k)) out.set(k, taken.get(k));
  }
  return out;
}

export interface Joined {
  /** What the account holds from now on. */
  all: Entries;
  /** What has to change on this computer. */
  here: Entries;
  /** The versions that lost, to be kept beside. */
  lost: Entries;
  /** This computer and the account hold vaults that were made separately. */
  vaults?: true;
}
export interface Facts {
  /** The file is there, though it was not read. */
  exists: (entry: string) => boolean;
  /** He deleted this conversation here. A file that is only missing is no deletion. */
  deleted: (entry: string) => boolean;
  odd: Odd;
  /** What this IMPEX could not take is offered once after each start: it may be a newer one now. */
  offered: boolean;
  /** Names of model keys that stood only in .env when this computer last saved. */
  lent: readonly string[];
}

/** Three ways: what stands here, what the account holds, and what both last agreed on. Nothing that only one side has is ever dropped, unless the other
 *  side had it too and deleted it. */
export function join(here: Entries, there: Entries, base: Base, mode: Mode, now: number, f: Facts): Joined {
  const all: Entries = {}, change: Entries = {}, lost: Entries = {};
  let vaults = false;
  for (const name of new Set([...Object.keys(there), ...Object.keys(here)])) {
    if (!(hasParts(name) || isChat(name) || name === "allow" || name === "vault")) {
      all[name] = there[name]!; // of a newer IMPEX on another computer: carried along
      continue;
    }
    const l = here[name], r = there[name], L = printEntry(l), R = printEntry(r), B = base[name]?.all, parts = base[name]?.parts ?? {};
    const mine = () => { all[name] = l!; };
    const theirs = () => { all[name] = r!; change[name] = r!; };
    const both = (v: Doc) => {
      all[name] = printOf(v) === R ? r! : { at: now, v };
      if (printOf(v) === L) return;
      change[name] = all[name]!;
      const left = partsOf(name, v);
      if (name in LISTS && [...partsOf(name, l!.v as Doc).keys()].some((k) => !left.has(k))) lost[name] = l!; // deleted on another computer: kept beside once
    };
    if (!r) mine();
    else if (L === R) all[name] = r;
    else if (!l) {
      if (r.gone) { if (now - r.at < KEEP_GONE_MS) all[name] = r; }
      else if (f.exists(name)) all[name] = r; // here, only not among what is read (an old or very long conversation, connections with sign-ins in them)
      else if (isChat(name) && B === R && f.deleted(name)) all[name] = { at: now, gone: true };
      else if (name === "allow" && mode !== "login") all[name] = r;
      else theirs();
    }
    else if (name === "allow") {
      if (mode === "login") theirs();
      else if (B !== undefined && L !== B && !ALLOW.some((k) => k in f.odd)) mine();
      else all[name] = r;
    }
    else if (name === "vault") {
      if (r.gone) mine();
      else if (vaultId(asVaultFile(l.v)!) !== vaultId(asVaultFile(r.v)!)) { all[name] = r; vaults = true; } // neither can open the other: both stay where they are
      else if (L === B) theirs();
      else if (R === B) mine();
      else if (when(r.v) > when(l.v)) { lost[name] = l; theirs(); } else { lost[name] = r; mine(); }
    }
    else if (isChat(name)) {
      if (L === B) theirs();
      else if (R === B || r.gone) mine();
      else if (when(r.v) > when(l.v)) { lost[name] = l; theirs(); } else { lost[name] = r; mine(); }
    }
    else if (r.gone || !isDoc(r.v)) mine();
    else if (name === "settings") {
      const mineNow = partsOf(name, l.v as Doc), others = partsOf(name, r.v), odd = Object.keys(f.odd).filter((k) => (mineNow.has(k) ? printOf(mineNow.get(k)) : "") === f.odd[k]);
      const v = joinParts(mineNow, others, parts, (x, y) => (mode === "quiet" ? x : y));
      for (const k of odd) if (others.has(k)) v.set(k, others.get(k)); else v.delete(k); // not his change: this IMPEX could not take it
      const doc = Object.fromEntries(v);
      all[name] = printOf(doc) === R ? r : { at: now, v: doc };
      for (const k of odd) if (f.offered && others.has(k) && printOf(others.get(k)) === parts[k]) { if (mineNow.has(k)) v.set(k, mineNow.get(k)); else v.delete(k); }
      const next = Object.fromEntries(v);
      if (printOf(next) !== L) change[name] = { at: now, v: next };
    }
    else if (name === "keys") {
      const mineNow = partsOf(name, l.v as Doc), others = partsOf(name, ourKeys(r.v));
      for (const k of f.lent) if (!mineNow.has(k) && others.has(k)) mineNow.set(k, others.get(k)); // .env is gone or another one: missing, not removed, so it is kept in the store from now on
      const doc = Object.fromEntries(joinParts(mineNow, others, parts, (x) => x));
      const whole = { ...pick(r.v, (k) => !KEY_NAMES.includes(k)), ...doc }; // a provider only a newer IMPEX knows
      all[name] = printOf(whole) === R ? r : { at: now, v: whole };
      if (printOf(doc) !== L) change[name] = { at: now, v: doc };
    }
    else if (L === B && !(name in LISTS)) theirs();
    else if (R === B) mine();
    else {
      const newer = (x: unknown, y: unknown) => (name === "records" ? (changedAt(x) >= changedAt(y) ? x : y) : name in LISTS ? (when(x) >= when(y) ? x : y) : mode === "quiet" ? x : y);
      const ours = partsOf(name, l.v as Doc), others = partsOf(name, r.v);
      if (name === "records") toldOnce(ours, others, parts);
      const v = fromParts(name, l.v as Doc, r.v, joinParts(ours, others, parts, newer));
      both(L === B ? { ...v, ...pick(r.v, (k) => k !== LISTS[name]?.list) } : v);
    }
  }
  return { all, here: change, lost, ...(vaults ? { vaults } : {}) };
}

const weights = new Map<string, number>();
/** Of the settings this IMPEX could not take, those that still stand here as they did: what has another value now was taken, or he set it. */
export function stillOdd(p: Places, odd: Odd): Odd {
  const is = p.settings.get() as Doc;
  return Object.fromEntries(Object.entries(odd).filter(([k, was]) => (k in is ? printOf(is[k]) : "") === was));
}
/** What an entry takes in the box, about. */
function weightOf(e: Entry): number {
  const text = JSON.stringify(e), k = createHash("sha256").update(text).digest("base64url");
  let n = weights.get(k);
  if (n === undefined) {
    if (weights.size > 2_000) weights.clear();
    weights.set(k, n = gzipSync(text).length + 100);
  }
  return n;
}
/** The account's box takes only so much: the oldest conversations stay on the computers alone. Every computer draws the same line through the same
 *  conversations, so two of them do not take turns in putting theirs back. */
export function trimmed(all: Entries, most: number): Entries {
  const chat = ([k, e]: [string, Entry]) => isChat(k) && !e.gone, list = Object.entries(all);
  if (Buffer.byteLength(JSON.stringify(all)) <= most) return all;
  let left = most - weightOf({ at: 0, v: list.filter((x) => !chat(x)) });
  const kept = new Set<string>();
  for (const [k, e] of list.filter(chat).sort(([a, x], [b, y]) => y.at - x.at || (a < b ? -1 : 1))) {
    if ((left -= weightOf(e)) < 0) break;
    kept.add(k);
  }
  return Object.fromEntries(list.filter((x) => !chat(x) || kept.has(x[0])));
}

const labelOf = (name: string): string => isChat(name) ? "conversations" : LISTS[name]?.label ?? THINGS[name]?.label
  ?? ({ settings: "settings", allow: "how much IMPEX may do without asking", keys: "model keys", vault: "the vault" } as Record<string, string>)[name] ?? name;

/** Writes the changes to this computer. A file that is overwritten at a login, or lost against a newer one, is kept in `aside` first. */
export function writeHere(p: Places, j: Joined, mode: Mode, aside: string): { changed: string[]; restart: boolean; odd: Odd } {
  const changed = new Set<string>(), odd: Odd = {};
  let restart = false;
  const keep = (name: string, v: unknown) => {
    const to = path.join(aside, `${name.replace(/[^\w-]+/g, "__")}.json`);
    fs.mkdirSync(aside, { recursive: true, mode: 0o700 });
    fs.writeFileSync(to, JSON.stringify(v, null, 2), { mode: 0o600 });
  };
  const write = (file: string, v: unknown) => {
    const at = path.join(p.dataDir, file);
    let mode = 0o600;
    try { mode = fs.statSync(at).mode & 0o777; } catch { /* new */ }
    writeFileAtomic(at, JSON.stringify(v, null, 2), mode);
  };
  for (const [name, e] of Object.entries(j.lost)) {
    if (name === "vault") writeFileAtomic(path.join(p.dataDir, `vault.json.conflict-${p.now()}`), JSON.stringify(e.v), 0o600); // taken in when the vault opens (sync.ts)
    else keep(name, e.v);
  }
  for (const [name, e] of Object.entries(j.here)) {
    const file = LISTS[name]?.file ?? THINGS[name]?.file ?? (isChat(name) ? `sessions/${chatId(name)}.json` : undefined);
    if (mode !== "quiet" && file) { const was = readDoc(path.join(p.dataDir, file)); if (was) keep(name, was); }
    if (e.gone) {
      if (!isChat(name)) continue;
      const from = chatFile(p, chatId(name)), to = path.join(p.dataDir, "sessions", "deleted");
      if (!fs.existsSync(from)) continue;
      keep(name, readDoc(from));
      fs.mkdirSync(to, { recursive: true });
      renameRetry(from, path.join(to, path.basename(from)));
    }
    else if (!isDoc(e.v)) continue;
    else if (file) {
      write(file, e.v);
      if (isChat(name)) try { fs.utimesSync(path.join(p.dataDir, file), e.at / 1000, e.at / 1000); } catch { /* it counts as newer than it is */ } // as old here as on the computer it comes from
    }
    else if (name === "vault") { if (!asVaultFile(e.v)) continue; write("vault.json", e.v); }
    else if (name === "keys") {
      const had = readDoc(path.join(p.dataDir, KEYS)) ?? {}, set = setKeys(p.env), v = ourKeys(e.v);
      storeKeys(p.dataDir, pick(v, (k) => k in had || v[k] !== set[k]) as Record<string, string>); // what .env has is not written down twice
      restart = true;
    }
    else {
      const was = p.settings.get() as Doc, ours = (k: string) => !HERE.includes(k) && (name === "allow") === ALLOW.includes(k);
      if (mode !== "quiet" && Object.keys(was).length) keep("settings", was);
      const patch: Doc = { ...Object.fromEntries(Object.keys(was).filter(ours).map((k) => [k, null])), ...pick(e.v, ours) };
      try { p.settings.set(patch); } catch {
        // One value this IMPEX does not know (written by a newer one) does not cost him the others.
        for (const [k, v] of Object.entries(patch)) try { p.settings.set({ [k]: v }); } catch { /* left as it was */ }
      }
      const is = p.settings.get() as Doc;
      for (const [k, v] of Object.entries(patch)) if (v !== null && printOf(is[k] ?? null) !== printOf(v)) odd[k] = k in is ? printOf(is[k]) : "";
      if (printOf(is) === printOf(was)) continue;
    }
    changed.add(labelOf(name));
  }
  return { changed: [...changed], restart, odd };
}

/** For `join`: what the disk says about an entry that was not read. */
export function factsHere(p: Places): Pick<Facts, "exists" | "deleted"> {
  let bin: string[] | undefined;
  return {
    exists: (entry) => (isChat(entry) ? fs.existsSync(chatFile(p, chatId(entry))) : entry === "connections" && fs.existsSync(path.join(p.dataDir, LISTS.connections!.file))),
    deleted: (entry) => {
      try { bin ??= fs.readdirSync(path.join(p.dataDir, "sessions", "deleted")); } catch { bin = []; }
      const id = chatId(entry);
      return bin.some((n) => n === `${id}.json` || (n.startsWith(`${id}-`) && /^\d+\.json$/.test(n.slice(id.length + 1)))); // as sessions.ts names them
    },
  };
}

/** Bytes from the account, checked. */
export function asEntries(v: unknown): Entries {
  if (!isDoc(v) || v.v !== 1 || !isDoc(v.entries)) throw new Error("The account holds something this IMPEX does not understand. Update IMPEX first.");
  return Object.fromEntries(Object.entries(v.entries).filter((e): e is [string, Entry] => isDoc(e[1]) && typeof e[1].at === "number" && (e[1].gone === true || "v" in e[1])));
}
