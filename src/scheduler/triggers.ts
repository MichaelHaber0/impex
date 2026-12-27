// Triggers (ADR-0066): "when X happens, do Y". A scheduled job with a trigger is checked by plain code on its
// schedule (no model call, so it costs nothing), and IMPEX only wakes up to act when the trigger fires:
// a web page changed, a feed has a new item, an email matching a search arrived, a site went down / came back, or a file
// came into a folder (folder-watch.ts).
// The first check only takes a baseline. What happened is handed to the run as data, never as instructions.
import crypto from "node:crypto";
import { htmlToText } from "../shared/html.ts";
import { parseFeed } from "../tools/builtin/world.ts";
import { fetchPublicFollowing, isBlockedHost, readCapped } from "../tools/builtin/fetch-url.ts";
import { describeFolder, lookAtFolder, type FolderPlaces, type FolderTrigger } from "./folder-watch.ts";

export type Trigger =
  | { kind: "web"; url: string; contains?: string; notifyOnly?: boolean }
  | { kind: "feed"; url: string; contains?: string; notifyOnly?: boolean }
  | { kind: "email"; query: string; account?: string; notifyOnly?: boolean }
  | { kind: "uptime"; url: string; notifyOnly?: boolean }
  | FolderTrigger;

export interface TriggerState {
  /** web: the watched text last time (clipped) and its fingerprint. */
  text?: string;
  hash?: string;
  /** feed and email: what was already seen. */
  seen?: string[];
  /** uptime: failed checks in a row, and whether "down" was already reported. */
  fails?: number;
  reported?: boolean;
  /** folder: what is there (a short code of each name, and of its size and time where changes count), and what is still settling. */
  files?: string[];
  waiting?: Record<string, { stamp: string; at: number; since: number }>;
  /** The baseline is taken. */
  ready?: boolean;
  /** folder: a run failed because no model was free; what came is worked on once this moment has passed. */
  rest?: number;
  /** Looks in a row that fired: a page that changes every time is a job that runs every time (E-2155). */
  row?: number;
}

/** `tell`: something he hears once although nothing fired. `again`: look once more after so many milliseconds. */
export interface TriggerResult { fired: boolean; what?: string; state: TriggerState; tell?: string; again?: number }

export interface TriggerDeps {
  fetch?: typeof fetch;
  /** Gmail search, when Gmail is connected. */
  /** `account`: which Gmail account (ADR-0085); `ref` is the id as the email tools take it (with its account). */
  searchMail?: (query: string, max: number, signal?: AbortSignal, account?: string) => Promise<Array<{ id: string; ref?: string; from: string; subject: string; date: string; snippet: string }>>;
  signal?: AbortSignal;
  /** Is this mail from a sender Michael muted (ADR-0107)? Given the From header. Such mail is taken as seen and never fires an email watch. */
  muted?: (from: string) => boolean;
  now?: () => number;
  places?: FolderPlaces;
}

const SEEN_MAX = 300;
const TEXT_MAX = 30_000;

export function describeTrigger(t: Trigger): string {
  const how = t.notifyOnly ? " (just tells you)" : "";
  switch (t.kind) {
    case "web": return `when ${t.url} changes${t.contains ? ` (lines with "${t.contains}")` : ""}${how}`;
    case "feed": return `when ${t.url} has a new item${t.contains ? ` about "${t.contains}"` : ""}${how}`;
    case "email": return `when an email matching "${t.query}" arrives${t.account ? ` in the ${t.account} account` : ""}${how}`;
    case "uptime": return `when ${t.url} goes down or comes back${how}`;
    case "folder": return `${describeFolder(t)}${how}`;
  }
}

/** Refuses addresses that are not ordinary public web pages (the same rule as fetch_url). */
export function checkTriggerUrl(url: string): void {
  let u: URL;
  try { u = new URL(url); } catch { throw new Error(`Not a web address: ${url}`); }
  if (!/^https?:$/.test(u.protocol)) throw new Error("Only http and https pages can be watched.");
  if (isBlockedHost(u.hostname)) throw new Error("That address is on this computer's own network; only public pages can be watched.");
}

const norm = (s: string) => s.replace(/[ \t]+/g, " ").split("\n").map((l) => l.trim()).filter(Boolean);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** What is new, a line each. A watch that had to wait for its turn finds many at once (E-2160): all that one look at a mailbox fetches. */
const LISTED = 20;
const listed = <T>(fresh: T[], line: (x: T) => string) => `${fresh.slice(0, LISTED).map(line).join("\n")}${fresh.length > LISTED ? `\n(+${fresh.length - LISTED} more)` : ""}`;

/** The lines added and removed between two versions of a page, short. */
export function lineDiff(before: string, after: string, max = 15): string {
  const a = norm(before), b = norm(after);
  const had = new Set(a), has = new Set(b);
  const added = b.filter((l) => !had.has(l));
  const removed = a.filter((l) => !has.has(l));
  const out: string[] = [];
  if (added.length) out.push(`New or changed:\n${added.slice(0, max).map((l) => `+ ${clip(l, 300)}`).join("\n")}${added.length > max ? `\n(+${added.length - max} more lines)` : ""}`);
  if (removed.length) out.push(`Gone:\n${removed.slice(0, Math.ceil(max / 2)).map((l) => `- ${clip(l, 200)}`).join("\n")}${removed.length > Math.ceil(max / 2) ? `\n(${removed.length - Math.ceil(max / 2)} more)` : ""}`);
  return out.join("\n\n") || "The page changed (only spacing or layout).";
}

async function get(url: string, deps: TriggerDeps, timeoutMs = 20_000): Promise<Response> {
  const f = deps.fetch ?? fetch;
  const signal = deps.signal ? AbortSignal.any([deps.signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
  // A watched address can redirect, or its name can resolve, to this computer's own network (E-430): check every hop.
  const { res } = await fetchPublicFollowing(new URL(url), { fetch: f, signal, headers: { "user-agent": "Mozilla/5.0 (compatible; IMPEX watch)", accept: "text/html,application/xhtml+xml,application/xml,*/*" } });
  return res;
}

export async function checkTrigger(t: Trigger, prev: TriggerState, deps: TriggerDeps): Promise<TriggerResult> {
  switch (t.kind) {
    case "folder": return lookAtFolder(t, prev, (deps.now ?? Date.now)(), deps.places);
    case "web": {
      const res = await get(t.url, deps);
      if (!res.ok) throw new Error(`${t.url} answered HTTP ${res.status}`);
      const type = res.headers.get("content-type") ?? "";
      const raw = (await readCapped(res)).text;
      let text = /html/i.test(type) || /<html|<body/i.test(raw.slice(0, 2000)) ? htmlToText(raw, { lines: true }) : raw;
      if (t.contains) {
        const needle = t.contains.toLowerCase();
        text = norm(text).filter((l) => l.toLowerCase().includes(needle)).join("\n");
      }
      text = norm(text).join("\n").slice(0, TEXT_MAX);
      const hash = crypto.createHash("sha256").update(text).digest("hex");
      const state: TriggerState = { text, hash, ready: true };
      if (!prev.ready || prev.hash === hash) return { fired: false, state };
      return { fired: true, what: `${t.url} changed.\n\n${lineDiff(prev.text ?? "", text)}`, state };
    }
    case "feed": {
      const res = await get(t.url, deps);
      if (!res.ok) throw new Error(`${t.url} answered HTTP ${res.status}`);
      let items = parseFeed((await readCapped(res)).text, 40);
      if (t.contains) { const n = t.contains.toLowerCase(); items = items.filter((i) => `${i.title} ${i.summary ?? ""}`.toLowerCase().includes(n)); }
      const key = (i: { link?: string; title: string }) => i.link || i.title;
      const seen = new Set(prev.seen ?? []);
      const fresh = items.filter((i) => !seen.has(key(i)));
      const state: TriggerState = { seen: [...new Set([...items.map(key), ...(prev.seen ?? [])])].slice(0, SEEN_MAX), ready: true };
      if (!prev.ready || !fresh.length) return { fired: false, state };
      return { fired: true, what: `${fresh.length} new item${fresh.length === 1 ? "" : "s"} in ${t.url}:\n${listed(fresh, (i) => `- ${clip(i.title, 200)}${i.link ? ` (${i.link})` : ""}`)}`, state };
    }
    case "email": {
      if (!deps.searchMail) throw new Error("Gmail is not connected, so emails cannot be watched.");
      const mails = await deps.searchMail(t.query, 20, deps.signal, t.account);
      const seen = new Set(prev.seen ?? []);
      const fresh = mails.filter((m) => !seen.has(m.id) && !deps.muted?.(m.from));
      const state: TriggerState = { seen: [...new Set([...mails.map((m) => m.id), ...(prev.seen ?? [])])].slice(0, SEEN_MAX), ready: true };
      if (!prev.ready || !fresh.length) return { fired: false, state };
      return { fired: true, what: `${fresh.length} new email${fresh.length === 1 ? "" : "s"} matching "${t.query}"${t.account ? ` in the ${t.account} account` : ""}:\n${listed(fresh, (m) => `- From ${clip(m.from, 80)}: "${clip(m.subject, 120)}" (${m.date}, id ${m.ref ?? m.id}). ${clip(m.snippet, 160)}`)}`, state };
    }
    case "uptime": {
      let ok = false;
      let detail = "";
      try {
        const res = await get(t.url, deps, 15_000);
        ok = res.status < 500;
        detail = `HTTP ${res.status}`;
        await res.body?.cancel().catch(() => {});
      } catch (e) {
        detail = e instanceof Error ? e.message : String(e);
      }
      const fails = ok ? 0 : (prev.fails ?? 0) + 1;
      if (ok && prev.reported) return { fired: true, what: `${t.url} is back up (${detail}).`, state: { fails: 0, reported: false, ready: true } };
      if (!ok && fails >= 2 && !prev.reported) return { fired: true, what: `${t.url} is down: ${detail} (${fails} checks in a row).`, state: { fails, reported: true, ready: true } };
      return { fired: false, state: { fails, reported: Boolean(prev.reported), ready: true } };
    }
  }
}
