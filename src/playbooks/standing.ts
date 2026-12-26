// Standing go-aheads for playbooks (ADR-0105). The drafts-first hold (gate.ts) keeps a playbook's sends and posts until
// Michael's words ask for them. For routine jobs he can say so once: "from now on send the invoice reminders
// automatically". Plain code reads that from his own message (never from a model, an email or a web page), saves it in
// data/playbook-go-aheads.json, and from then on that playbook's sends run without the hold, in scheduled and
// unattended runs too, within hard limits that no go-ahead loosens:
// - his standing rules, the business constitution and the emergency stop are checked first (the gate order);
// - spending and deleting are never covered: a payment always needs his words in that task;
// - at most `perDay` covered sends a day per go-ahead (10 unless he named a number), counted on this computer;
// - it ends when he says so ("stop sending invoice reminders automatically", "lift go-ahead 1") or on the date he gave.
import path from "node:path";
import { randomBytes } from "node:crypto";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import type { DirectiveAction } from "../directives/store.ts";
import { FORBIDS, untilIn } from "../directives/owner.ts";
import { means, PLAYBOOKS, type Playbook } from "./library.ts";
import { ownerName } from "../shared/owner.ts";

/** What a go-ahead can ever cover. Spending and deleting are left out on purpose. */
export const GO_AHEAD_ACTIONS: readonly DirectiveAction[] = ["email", "bulk_email", "messages", "posting"];
export const DEFAULT_PER_DAY = 10;
const MAX_PER_DAY = 50;

export interface GoAhead {
  id: string;
  /** The number Michael can use: "lift go-ahead 2". */
  n: number;
  playbook: string;
  actions: DirectiveAction[];
  /** His words, as he wrote them (clipped). */
  said: string;
  perDay: number;
  until?: string;
  status: "active" | "lifted";
  createdAt: string;
  endedAt?: string;
  liftedSaid?: string;
}

/** He means it to last and to run without him. */
const STANDING = /\b(from now on|going forward|automatically|auto-?send|without (asking|checking with) me|no need to ask|don'?t (need to )?ask( me)?( first)?|every time|always|on your own|by yourself)\b/i;
/** ...and it is a send, reply or post he lets go. */
const SENDS = /\b(send|sending|sent out|go out|reply|replying|respond|responding|answer|answering|post|posting|publish|publishing)\b/i;
/** It starts as a question. */
const QUESTION = /^\s*(why|what|how|when|where|who|which|are|is|was|were|do|does|did|have|has|had|should|would|could|will|shall|can (i|we)|may i|am i|isn'?t|aren'?t|don'?t you|didn'?t)\b/i;
/** The send verb as an instruction: at the start of a clause, or after words that give permission. */
const INSTRUCTS = /(?:^|[.,;:!]\s*|\b(?:you can|you may|please|just|always|and|then|go ahead and|feel free to|ok(?:ay)? to|allowed to|from now on,?|going forward,?|automatically)\s+)(?:send|reply|respond|answer|post|publish)\b/i;
/** A limit he gave that is not "N a day": not read, so nothing is saved rather than a bigger limit. */
const LIMITISH = /\b(up to|at most|max(?:imum)?|no more than|not more than|limit(?:ed)? to|cap(?:ped)? at|per (?:week|month|hour|minute)|an? (?:week|month|hour)|each (?:week|month|hour)|(?:once|twice) (?:a|per|each))\b/i;
const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
/** Drafts only: a go-ahead to draft is not one to send. */
const DRAFTS = /\bdrafts?\b|\bdraft(ing|ed)?\b/i;
/** An end he named. "Until I say so" is no end; any other "until ..." must be read exactly or nothing is saved. */
const OPEN_ENDED = /\buntil (i (say|tell you)( so| otherwise)?|further notice|i change my mind)\b/gi;
const NAMES_END = /\b(until|till|til|through|thru|ending|expires?|expiring|for the next)\b/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** "until December 4(, 2026)", "until 4 December", "until 2026-12-04": the end of that local day. */
export function dateEndIn(text: string, now: number): string | undefined {
  const t = text.toLowerCase();
  // The end of that local day, or undefined for a date that does not exist ("February 30").
  const at = (y: number, m: number, d: number) => {
    const day = new Date(y, m, d);
    return day.getMonth() === m && day.getDate() === d ? new Date(y, m, d + 1) : undefined;
  };
  let y: number | undefined, m: number | undefined, d: number | undefined;
  const iso = /\b(?:until|till|til|through|thru)\s+(\d{4})-(\d{2})-(\d{2})\b/.exec(t);
  const md = /\b(?:until|till|til|through|thru)\s+(?:the\s+)?([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b/.exec(t);
  const dm = /\b(?:until|till|til|through|thru)\s+(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]{3,9})\.?(?:,?\s+(\d{4}))?\b/.exec(t);
  if (iso) { y = Number(iso[1]); m = Number(iso[2]) - 1; d = Number(iso[3]); }
  else if (md && MONTHS.includes(md[1]!.slice(0, 3))) { m = MONTHS.indexOf(md[1]!.slice(0, 3)); d = Number(md[2]); y = md[3] ? Number(md[3]) : undefined; }
  else if (dm && MONTHS.includes(dm[2]!.slice(0, 3))) { m = MONTHS.indexOf(dm[2]!.slice(0, 3)); d = Number(dm[1]); y = dm[3] ? Number(dm[3]) : undefined; }
  if (m === undefined || d === undefined || d < 1 || d > 31) return undefined;
  const year = y ?? new Date(now).getFullYear();
  let end = at(year, m, d);
  if (end && y === undefined && end.getTime() <= now) end = at(year + 1, m, d);
  return end && end.getTime() > now ? end.toISOString() : undefined;
}
/** He takes it back. */
const ENDS = /\b(stop|quit|pause|no longer|don'?t|do not|never|lift|cancel|remove|end|undo|ask me (again|first|before))\b/i;
const NAMED = /\bgo-?aheads? (?:#|number |no\.? ?)?(\d+)\b/i;
/** Words for a playbook beyond its `when`, for messages about the routine itself ("the invoice reminders"). */
const ALSO: Record<string, RegExp> = {
  "chase-invoices": /\b(invoice|payment) remind\w*|\bremind\w* (customers?|clients?|people) to pay\b|\bchas\w+ (invoices?|payments?|customers?|clients?)\b/i,
  "customer-inbox": /\b(customer|client|support) (e-?mails?|repl\w*|answers?|questions?|enquir\w*|inquir\w*)\b|\brepl\w* to (customers?|clients?)\b/i,
  "content-calendar": /\b(social|scheduled|planned|content|calendar) posts?\b|\bposts? (from|on) the (content )?calendar\b/i,
  "find-leads": /\b(leads?|prospects?) (e-?mails?|outreach|follow-?ups?)\b/i,
};

export function playbookNamed(words: string): Playbook | undefined {
  return PLAYBOOKS.find((p) => ALSO[p.name]?.test(words)) ?? PLAYBOOKS.find((p) => means(p, words));
}

/** What his words would let go: the playbook's own holds, never spending or deleting. */
const coverable = (p: Playbook): DirectiveAction[] => p.holds.filter((a) => GO_AHEAD_ACTIONS.includes(a));

/** A go-ahead in his words: undefined unless he clearly lets a named playbook's sends run without him for good. */
export function goAheadIn(text: string, now: number): { playbook: Playbook; actions: DirectiveAction[]; perDay: number; until?: string } | undefined {
  const w = text.replace(/[’']/g, "'");
  if (!STANDING.test(w) || !SENDS.test(w)) return undefined;
  // A question or a description ("why are you sending them automatically?", "you're sending them on your own") is not
  // permission: the send verb must be an instruction ("send ...", "you can reply ...", "always post ...").
  if (/\?/.test(w) || QUESTION.test(w) || !INSTRUCTS.test(w)) return undefined;
  // "Automatically draft the reminders" lets nothing go out.
  if (DRAFTS.test(w) && !/\b(send|sending|sent out|go out|post|posting|publish|publishing)\b/i.test(w)) return undefined;
  // "Don't send them automatically" is the opposite; "don't ask me" is the go-ahead itself.
  const stripped = w.replace(/\bdon'?t (need to )?ask( me)?( first)?\b|\bno need to ask\b|\bwithout (asking|checking with) me\b/gi, "");
  if (FORBIDS.test(stripped) || ENDS.test(stripped)) return undefined;
  const playbook = playbookNamed(w);
  if (!playbook) return undefined;
  const actions = coverable(playbook);
  if (!actions.length) return undefined;
  const cap = /\b(?:up to|at most|max(?:imum)?(?: of)?|no more than|not more than|limit(?:ed)? to|cap(?:ped)? at)\s+(\d{1,3}|[a-z]+)\b(?:\s+\w+){0,3}?\s+(?:a|per|each)\s+day\b/i.exec(w);
  const n = cap ? (/^\d+$/.test(cap[1]!) ? Number(cap[1]) : NUMBER_WORDS.indexOf(cap[1]!.toLowerCase())) : -1;
  // A limit he named must be read exactly: "up to 2 per week" or a word we do not know saves nothing.
  if (n < 1 && LIMITISH.test(w)) return undefined;
  const perDay = n >= 1 ? Math.min(MAX_PER_DAY, n) : DEFAULT_PER_DAY;
  // An end he named must be read, or nothing is saved: a deadline misread as "no deadline" would send for ever.
  const until = untilIn(w, now) ?? dateEndIn(w, now);
  if (!until && NAMES_END.test(w.replace(OPEN_ENDED, ""))) return undefined;
  return { playbook, actions, perDay, ...(until ? { until } : {}) };
}

export interface GoAheadStore {
  list(): GoAhead[];
  active(): GoAhead[];
  add(g: Omit<GoAhead, "id" | "n" | "status" | "createdAt">): GoAhead;
  lift(id: string, said: string): GoAhead | undefined;
  /** Covered with room left today (nothing counted): the go-ahead, or undefined. */
  room(playbook: string, actions: readonly DirectiveAction[]): GoAhead | undefined;
  /** A covered call really ran: counts it against today's limit. Returns the go-ahead counted, if any. */
  use(playbook: string, actions: readonly DirectiveAction[]): GoAhead | undefined;
  /** Whether a go-ahead covers these actions but today's limit is spent. */
  spent(playbook: string, actions: readonly DirectiveAction[]): GoAhead | undefined;
}

export function createGoAheadStore(o: { dataDir: string; now?: () => number; warn?: (detail: string) => void }): GoAheadStore {
  const now = o.now ?? Date.now;
  const file = path.join(o.dataDir, "playbook-go-aheads.json");
  const countFile = path.join(o.dataDir, "playbook-go-ahead-counts.json");
  // Both files: written whole and flushed, the replaced file kept as .bak, a damaged one kept aside and the last good
  // copy restored (S-09, src/shared/json-store.ts). Owner-only permissions, as before.
  const shared = { indent: 2, mode: 0o600, now, ...(o.warn ? { warn: o.warn } : {}) };
  const goAheadDisk = jsonFile<{ goAheads: GoAhead[] }>(file, {
    ...shared, holds: "standing go-aheads",
    parse: (data) => {
      const list = objectOf(data).goAheads;
      return { goAheads: Array.isArray(list) ? (list as GoAhead[]).filter((g) => g && typeof g.id === "string" && Array.isArray(g.actions)) : [] };
    },
    empty: () => ({ goAheads: [] }),
  });
  type Counts = { day?: string; used?: Record<string, number> };
  const countDisk = jsonFile<Counts>(countFile, { ...shared, holds: "counts of today's sends", parse: (data) => objectOf(data) as Counts, empty: () => ({}) });
  /** For a change: a file that cannot be read this time throws, so a save never erases what it could not see. */
  const loadForChange = (): GoAhead[] => goAheadDisk.read().goAheads;
  // For a send: one that cannot be read this time lets nothing past the hold (as before: no go-ahead was seen).
  const load = (): GoAhead[] => { try { return loadForChange(); } catch { return []; } };
  const save = (list: GoAhead[]) => goAheadDisk.write({ goAheads: list });
  const live = (g: GoAhead) => g.status === "active" && (!g.until || Date.parse(g.until) > now());
  // Local day: "10 a day" is his day, not UTC's.
  const day = () => {
    const d = new Date(now());
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const covering = (playbook: string, actions: readonly DirectiveAction[]) =>
    load().filter(live).find((g) => g.playbook === playbook && actions.every((a) => g.actions.includes(a)));
  /** Today's counts; undefined when they could not be read this time (then nothing more is sent, and nothing reset). */
  const counts = (): Counts | undefined => { try { return countDisk.read(); } catch { return undefined; } };

  return {
    list: () => load().sort((a, b) => a.n - b.n),
    active: () => load().filter(live).sort((a, b) => a.n - b.n),
    add(g) {
      const all = loadForChange();
      const same = all.find((x) => live(x) && x.playbook === g.playbook);
      const stamp = new Date(now()).toISOString();
      if (same) Object.assign(same, { status: "lifted", endedAt: stamp, liftedSaid: "replaced by a newer go-ahead" });
      const made: GoAhead = {
        ...g, said: g.said.replace(/\s+/g, " ").trim().slice(0, 300), actions: [...new Set(g.actions)].filter((a) => GO_AHEAD_ACTIONS.includes(a)),
        perDay: Math.max(1, Math.min(MAX_PER_DAY, Math.floor(g.perDay))),
        id: `g_${randomBytes(4).toString("hex")}`, n: all.reduce((m, x) => Math.max(m, x.n), 0) + 1, status: "active", createdAt: stamp,
      };
      save([...all, made]);
      return made;
    },
    lift(id, said) {
      const all = loadForChange();
      const g = all.find((x) => x.id === id);
      if (!g || g.status !== "active") return undefined;
      Object.assign(g, { status: "lifted", endedAt: new Date(now()).toISOString(), liftedSaid: said.replace(/\s+/g, " ").trim().slice(0, 300) });
      save(all);
      return g;
    },
    room(playbook, actions) {
      const g = covering(playbook, actions);
      if (!g) return undefined;
      const c = counts();
      if (!c) return undefined;
      return c.day === day() && (c.used?.[g.id] ?? 0) >= g.perDay ? undefined : g;
    },
    use(playbook, actions) {
      const g = covering(playbook, actions);
      if (!g) return undefined;
      const c = counts();
      if (!c) return g; // the send ran; its count is not saved over counts that could not be read
      const used = c.day === day() ? { ...(c.used ?? {}) } : {};
      used[g.id] = (used[g.id] ?? 0) + 1;
      countDisk.write({ day: day(), used });
      return g;
    },
    spent(playbook, actions) {
      const g = covering(playbook, actions);
      if (!g) return undefined;
      const c = counts();
      return c && c.day === day() && (c.used?.[g.id] ?? 0) >= g.perDay ? g : undefined;
    },
  };
}

export type GoAheadChange = { kind: "set"; goAhead: GoAhead } | { kind: "lift"; goAheads: GoAhead[] };

/**
 * Michael's own message, before the task runs: a clear go-ahead is saved, a clear take-back is applied. Called only for
 * messages he wrote himself, never for a scheduled or background run, and never with text a model or a page wrote.
 */
export function applyGoAheadMessage(store: GoAheadStore, text: string, o: { now: number }): GoAheadChange | undefined {
  const words = text.trim();
  if (!words || words.length > 600) return undefined;
  const active = store.active();
  if (active.length && ENDS.test(words.replace(/\bdon'?t (need to )?ask( me)?( first)?\b|\bno need to ask\b/gi, ""))) {
    const n = NAMED.exec(words)?.[1];
    const p = playbookNamed(words);
    const hit = active.filter((g) => (n ? g.n === Number(n) : p ? g.playbook === p.name : false));
    // "Stop sending automatically" with nothing named ends them all only when "automatic" or "go-ahead" is in his words.
    const all = !n && !p && /\b(automatic\w*|go-?aheads?|on your own|without asking)\b/i.test(words) ? active : [];
    const ended = [...hit, ...all.filter((g) => !hit.includes(g))].map((g) => store.lift(g.id, words)).filter((g): g is GoAhead => Boolean(g));
    if (ended.length) return { kind: "lift", goAheads: ended };
  }
  const found = goAheadIn(words, o.now);
  if (!found) return undefined;
  return {
    kind: "set",
    goAhead: store.add({ playbook: found.playbook.name, actions: found.actions, said: words, perDay: found.perDay, ...(found.until ? { until: found.until } : {}) }),
  };
}

/** What the task is told, so the reply confirms it in one line. */
export function goAheadNote(c: GoAheadChange): string {
  if (c.kind === "set") {
    const g = c.goAhead;
    return `[IMPEX playbooks - automatic note] ${ownerName()}'s message saved standing go-ahead ${g.n}: the ${g.playbook} playbook may now ` +
      `send what it prepares without waiting for his word, up to ${g.perDay} a day${g.until ? ` until ${g.until.slice(0, 10)}` : ""}. ` +
      `Payments always still need his word, and his standing rules still apply. Confirm it in one short line and say he can end it with "lift go-ahead ${g.n}".`;
  }
  return `[IMPEX playbooks - automatic note] ${ownerName()}'s message ended go-ahead ${c.goAheads.map((g) => g.n).join(" and ")} ` +
    `(${c.goAheads.map((g) => g.playbook).join(", ")}): those sends wait for his word again. Confirm it in one short line.`;
}
