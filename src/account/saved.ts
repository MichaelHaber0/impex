// What an IMPEX account keeps (ADR-0424), read from and written to IMPEX's own files, and how two states of it become one.
// Kept: his settings, how the window looks, notes, skills, lessons, contacts, lists, standing rules, muted alerts, quiet hours, the list of
// connections, the model keys, the vault as the sealed file it is, and his newest conversations.
// Not kept, on purpose: reminders, schedules and goals (two computers would both carry them out), sign-ins that belong to one computer,
// his safeword, what this computer may be controlled by, .env, and records.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { mergeDocs, skipReason } from "../cli/sync.ts";
import { storeKey, storedKeys } from "../config/keys.ts";
import type { SettingsStore } from "../config/settings.ts";
import { KEY_NAMES } from "../models/free-providers.ts";
import { asVaultFile } from "../secrets/vault.ts";
import { renameRetry } from "../shared/fs-retry.ts";
import { writeFileAtomic } from "../shared/json-store.ts";
import { readOwn } from "../shared/own-files.ts";

export type Doc = Record<string, unknown>;
export interface Entry { at: number; v?: unknown; gone?: true }
export type Entries = Record<string, Entry>;
/** Fingerprints of the entries this computer and the account last agreed on. */
export type Base = Record<string, string>;
/** login: he has just logged in, so the account's settings count. quiet: in the background, where what he did here counts. */
export type Mode = "login" | "quiet";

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
  connections: { file: "connections.json", list: "connections", key: "name", label: "the list of connections" },
};
const THINGS: Record<string, { file: string; label: string }> = {
  lists: { file: "lists.json", label: "lists" },
  quiet: { file: "quiet-hours.json", label: "quiet hours" },
  notify: { file: "notify-prefs.json", label: "notification settings" },
  look: { file: "window-look.json", label: "how the window looks" },
  threads: { file: "sessions/_threads.json", label: "names of conversations" },
};
/** How much IMPEX may do without asking belongs to one computer: it follows him when he logs in, and is never changed behind his back. */
const ALLOW = ["autonomy", "privateRouting"];
const CHAT = "chat/";
const CHATS_MOST = 200, CHAT_BYTES = 1024 * 1024, CHATS_BYTES = 12 * 1024 * 1024;
const GONE = "gone", KEEP_GONE_MS = 180 * 86_400_000;

const sorted = (v: unknown): unknown => Array.isArray(v) ? v.map(sorted)
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v;
export const printOf = (v: unknown): string => createHash("sha256").update(JSON.stringify(sorted(v))).digest("base64url").slice(0, 27);
const printEntry = (e: Entry | undefined): string | undefined => (e ? (e.gone ? GONE : printOf(e.v)) : undefined);
export const basisOf = (all: Entries): Base => Object.fromEntries(Object.entries(all).map(([k, e]) => [k, printEntry(e)!]));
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

const chatFile = (p: Places, id: string) => path.join(p.dataDir, "sessions", `${id}.json`);
const chatId = (entry: string) => entry.slice(CHAT.length);
const isChat = (entry: string) => entry.startsWith(CHAT) && /^[\w-]{1,120}$/.test(chatId(entry)) && chatId(entry) !== "_threads";

function chats(p: Places): { id: string; at: number; size: number }[] {
  let names: string[];
  try { names = fs.readdirSync(path.join(p.dataDir, "sessions")); } catch { return []; }
  return names.filter((n) => n.endsWith(".json") && isChat(CHAT + n.slice(0, -5))).flatMap((n) => {
    try { const s = fs.statSync(path.join(p.dataDir, "sessions", n)); return [{ id: n.slice(0, -5), at: Math.round(s.mtimeMs), size: s.size }]; } catch { return []; }
  }).sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
}

const pick = (all: Doc, keys: (k: string) => boolean): Doc => Object.fromEntries(Object.entries(all).filter(([k]) => keys(k)));
function keysHere(p: Places): Doc {
  const kept = storedKeys(p.dataDir);
  return Object.fromEntries(KEY_NAMES.flatMap((n) => { const v = p.env[n]?.trim() || kept[n]; return v ? [[n, v]] : []; }));
}

/** What stands here now. */
export function readHere(p: Places): Entries {
  const out: Entries = {}, now = p.now();
  const put = (name: string, v: Doc | undefined, at = now) => { if (v && Object.keys(v).length) out[name] = { at, v }; };
  for (const [name, { file }] of Object.entries(LISTS)) {
    const v = readDoc(path.join(p.dataDir, file));
    if (!skipReason(file, v, undefined)) put(name, v);
  }
  for (const [name, { file }] of Object.entries(THINGS)) put(name, readDoc(path.join(p.dataDir, file)));
  const settings = p.settings.get() as Doc;
  put("settings", pick(settings, (k) => !ALLOW.includes(k)));
  put("allow", pick(settings, (k) => ALLOW.includes(k)));
  put("keys", keysHere(p));
  const vault = readDoc(path.join(p.dataDir, "vault.json"));
  if (asVaultFile(vault)) put("vault", vault);
  let bytes = 0;
  for (const c of chats(p).slice(0, CHATS_MOST)) {
    if (c.size > CHAT_BYTES || (bytes += c.size) > CHATS_BYTES) continue;
    try { put(CHAT + c.id, readDoc(chatFile(p, c.id)), c.at); } catch { /* one damaged conversation holds up nothing else */ }
  }
  return out;
}

/** Changes whenever one of the files does, without reading them. */
export function signOf(p: Places): string {
  const stamp = (file: string) => { try { const s = fs.statSync(path.join(p.dataDir, file)); return `${s.mtimeMs}:${s.size}`; } catch { return "-"; } };
  return printOf([[...Object.values(LISTS), ...Object.values(THINGS)].map((x) => stamp(x.file)), stamp("vault.json"), stamp("model-keys.json"), p.settings.get(), chats(p)]);
}

const when = (v: unknown): string => (isDoc(v) && typeof v.updatedAt === "string" ? v.updatedAt : "");
/** Items of the same list, each text once. */
const joinLists = (first: Doc, second: Doc): Doc => {
  const out: Doc = { ...second };
  for (const [name, items] of Object.entries(first)) {
    const other = second[name], text = (i: unknown) => (isDoc(i) ? String(i.text).toLowerCase() : "");
    out[name] = Array.isArray(items) && Array.isArray(other) ? [...items, ...other.filter((o) => !items.some((i) => text(i) === text(o)))] : items;
  }
  return out;
};

export interface Joined {
  /** What the account holds from now on. */
  all: Entries;
  /** What has to change on this computer. */
  here: Entries;
  /** The versions that lost, to be kept beside. */
  lost: Entries;
}

/** Three ways: what stands here, what the account holds, and what both last agreed on. Nothing that only one side has is ever dropped. */
export function join(here: Entries, there: Entries, base: Base, mode: Mode, now: number, exists: (entry: string) => boolean): Joined {
  const all: Entries = {}, change: Entries = {}, lost: Entries = {};
  for (const name of new Set([...Object.keys(there), ...Object.keys(here)])) {
    if (!(name in LISTS || name in THINGS || isChat(name) || ["settings", "allow", "keys", "vault"].includes(name))) {
      all[name] = there[name]!; // of a newer IMPEX on another computer: carried along
      continue;
    }
    const l = here[name], r = there[name], L = printEntry(l), R = printEntry(r), B = base[name];
    const mine = () => { all[name] = l!; };
    const theirs = () => { all[name] = r!; change[name] = r!; };
    const both = (v: unknown) => { all[name] = { at: now, v }; if (printOf(v) !== L) change[name] = all[name]!; };
    if (!r) mine();
    else if (L === R) all[name] = r;
    else if (!l) {
      if (r.gone) { if (now - r.at < KEEP_GONE_MS) all[name] = r; }
      else if (exists(name)) all[name] = r; // here, only not among what is read (an old or very long conversation, connections with sign-ins in them)
      else if (isChat(name) && B === R) all[name] = { at: now, gone: true }; // he deleted it here
      else if (name === "allow" && mode === "quiet") all[name] = r;
      else theirs();
    }
    else if (name === "allow") { if (mode === "login") theirs(); else if (B !== undefined && L !== B) mine(); else all[name] = r; }
    else if (L === B) theirs();
    else if (R === B) mine();
    else if (r.gone) mine();
    else if (name in LISTS) both(mergeDocs(l.v as Doc, r.v as Doc, LISTS[name]!.list, LISTS[name]!.key));
    else if (name === "lists") both(mode === "login" ? joinLists(r.v as Doc, l.v as Doc) : joinLists(l.v as Doc, r.v as Doc));
    else if (isChat(name) || name === "vault") {
      if (when(r.v) > when(l.v)) { lost[name] = l; theirs(); } else { lost[name] = r; mine(); }
    }
    else if (name === "keys") both({ ...(r.v as Doc), ...(l.v as Doc) });
    else both(mode === "login" ? { ...(l.v as Doc), ...(r.v as Doc) } : { ...(r.v as Doc), ...(l.v as Doc) });
  }
  return { all, here: change, lost };
}

/** The account's box takes only so much: the oldest conversations stay on this computer alone. */
export function trimmed(all: Entries, share: number): Entries {
  const old = Object.entries(all).filter(([k, e]) => isChat(k) && !e.gone).sort(([a, x], [b, y]) => y.at - x.at || (a < b ? -1 : 1));
  const out = new Set(old.slice(Math.floor(old.length * share)).map(([k]) => k));
  return Object.fromEntries(Object.entries(all).filter(([k]) => !out.has(k)));
}

const labelOf = (name: string): string => isChat(name) ? "conversations" : LISTS[name]?.label ?? THINGS[name]?.label
  ?? ({ settings: "settings", allow: "how much IMPEX may do without asking", keys: "model keys", vault: "the vault" } as Record<string, string>)[name] ?? name;

/** Writes the changes to this computer. A file that is overwritten at a login, or lost against a newer one, is kept in `aside` first. */
export function writeHere(p: Places, j: Joined, mode: Mode, aside: string): { changed: string[]; restart: boolean } {
  const changed = new Set<string>();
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
    if (mode === "login" && file) { const was = readDoc(path.join(p.dataDir, file)); if (was) keep(name, was); }
    if (e.gone) {
      if (!isChat(name)) continue;
      const from = chatFile(p, chatId(name)), to = path.join(p.dataDir, "sessions", "deleted");
      if (!fs.existsSync(from)) continue;
      keep(name, readDoc(from));
      fs.mkdirSync(to, { recursive: true });
      renameRetry(from, path.join(to, path.basename(from)));
    }
    else if (!isDoc(e.v)) continue;
    else if (file) write(file, e.v);
    else if (name === "vault") { if (!asVaultFile(e.v)) continue; write("vault.json", e.v); }
    else if (name === "keys") {
      const have = keysHere(p);
      for (const [k, v] of Object.entries(e.v)) if (KEY_NAMES.includes(k) && typeof v === "string" && !have[k]) { storeKey(p.dataDir, k, v); restart = true; changed.add(labelOf(name)); }
      continue;
    }
    else {
      const mine = p.settings.get() as Doc, ours = (k: string) => (name === "allow") === ALLOW.includes(k);
      if (mode === "login" && Object.keys(mine).length) keep("settings", mine);
      const patch: Doc = { ...Object.fromEntries(Object.keys(mine).filter(ours).map((k) => [k, null])), ...pick(e.v, ours) };
      try { p.settings.set(patch); } catch {
        // One value this IMPEX does not know (written by a newer one) does not cost him the others.
        for (const [k, v] of Object.entries(patch)) try { p.settings.set({ [k]: v }); } catch { /* left as it was */ }
      }
    }
    changed.add(labelOf(name));
  }
  return { changed: [...changed], restart };
}

/** For `join`: the file is there, though it was not read. */
export const existsHere = (p: Places) => (entry: string): boolean => isChat(entry) ? fs.existsSync(chatFile(p, chatId(entry)))
  : entry === "connections" && fs.existsSync(path.join(p.dataDir, LISTS.connections!.file));

/** Bytes from the account, checked. */
export function asEntries(v: unknown): Entries {
  if (!isDoc(v) || v.v !== 1 || !isDoc(v.entries)) throw new Error("The account holds something this IMPEX does not understand. Update IMPEX first.");
  return Object.fromEntries(Object.entries(v.entries).filter((e): e is [string, Entry] => isDoc(e[1]) && typeof e[1].at === "number" && (e[1].gone === true || "v" in e[1])));
}
