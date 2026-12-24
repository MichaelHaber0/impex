// The courier (ADR-0240, E-700..E-707): what stands between "IMPEX has something to tell Michael" and a channel. The
// notifier (notifier.ts) still knows how to reach him; the courier decides whether, when and how often, and keeps the
// record. One persistent file (data/notify-history.json) holds every notification and what became of it:
//   priority    urgent | high | normal | low; urgent is never held, limited or merged; low waits for a summary
//   dedupe      the same message again within its window is dropped (a reminder is never deduplicated)
//   rate limit  at most N pushes an hour; the rest wait for one summary, never lost
//   preferences per category on | digest | off (an approval or an urgent alert cannot be turned off)
//   retry       a message no push channel took is kept and tried again after 1, 5, 15, 60 and 240 minutes (one timer, no polling)
//   history     what was said, when, on which channel, and the state that channel reported (accepted is not delivered)
//   summaries   a daily and a weekly summary when he asks for them; quiet-hours and rate-limited texts go into one digest
//   follow-up   a short reply ("continue", "fix it") is tied to the mission of the notification it most likely answers
// Nothing here calls a model, so it costs nothing, and nothing polls: the only timers are one retry timer, one digest timer
// and one per summary, each set for the moment something is due.
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { nextCron } from "../scheduler/cron.ts";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import { quotesMessage } from "../shared/quoted.ts";

export const PRIORITIES = ["urgent", "high", "normal", "low"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const CATEGORIES = ["mission", "problem", "resolved", "opportunity", "deadline", "monitor", "approval", "progress", "delivery", "summary", "reminder", "message"] as const;
export type Category = (typeof CATEGORIES)[number];
export type Outcome = "delivered" | "pending" | "held" | "digest" | "duplicate" | "muted" | "failed";
export type ChannelState = "accepted" | "delivered" | "read" | "failed";

export interface ChannelRecord { name: string; state: ChannelState; at: string; error?: string; ref?: string }

export interface Entry {
  id: string;
  at: string;
  category: Category;
  priority: Priority;
  /** What makes two messages the same message. */
  key: string;
  title?: string;
  /** What he can read in the history: redacted and clipped. */
  text: string;
  missionId?: string;
  session?: string;
  /** Made with his private business data (E-1498): a task that reads it back holds private data. */
  private?: true;
  outcome: Outcome;
  /** Why it was not sent now (a duplicate of, rate limit, a muted category, quiet hours). */
  why?: string;
  channels: ChannelRecord[];
  attempts: number;
  nextAttemptAt?: string;
  /** Michael answered it (or something about its mission): follow-ups stop. */
  ackedAt?: string;
  /** Included in a summary at this time. */
  summarizedAt?: string;
  /** What a retry or a summary needs; dropped once the entry is settled. */
  payload?: { text: string; title?: string; files?: string[]; skip?: string[]; urgent?: boolean };
}

export interface Outgoing {
  text: string;
  title?: string;
  category?: Category;
  priority?: Priority;
  key?: string;
  missionId?: string;
  session?: string;
  private?: true;
  files?: string[];
  deferrable?: boolean;
  urgent?: boolean;
  skipChannels?: string[];
}

export interface Admission {
  action: "send" | "hold" | "drop";
  entry: Entry;
}

export interface Prefs {
  categories: Partial<Record<Category, "on" | "digest" | "off">>;
  /** A cron expression (local time) for each summary, off when unset. */
  daily?: string;
  weekly?: string;
  maxPerHour?: number;
}

const prefsSchema = z.object({
  categories: z.record(z.string(), z.enum(["on", "digest", "off"])).default({}),
  daily: z.string().max(60).optional(),
  weekly: z.string().max(60).optional(),
  maxPerHour: z.number().int().min(1).max(200).optional(),
}).strict();

/** Never switched off or held in a digest: he must see it or something he asked for would not happen. */
const PROTECTED = new Set<Category>(["approval", "reminder", "summary"]);
/** Not tried again after a failure: a stale approval question or a status line is worse than none, and a reminder has its own paths. */
const NO_RETRY = new Set<Category>(["approval", "reminder", "progress"]);
export const BACKOFF_MIN = [1, 5, 15, 60, 240] as const;
const KEEP = 400;
const MAX_TEXT = 600;
const MAX_PAYLOAD = 20_000;
const HOUR = 3_600_000;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const hash = (s: string) => createHash("sha256").update(s.replace(/\s+/g, " ").trim().toLowerCase()).digest("hex").slice(0, 16);

export function defaultPriority(o: Pick<Outgoing, "urgent" | "deferrable" | "category">): Priority {
  if (o.urgent) return "urgent";
  if (o.deferrable || o.category === "progress") return "low";
  return "normal";
}

/** How long the same message is not said twice. */
function dedupeWindow(e: Pick<Entry, "category" | "priority">): number {
  if (e.priority === "urgent") return 15 * 60_000;
  if (e.category === "message") return 30 * 60_000;
  return 6 * HOUR;
}

export interface CourierOptions {
  file: string;
  prefsFile: string;
  now?: () => number;
  redact?: (s: string) => string;
  /** Pushes an hour before the rest wait for a summary (the owner's setting overrides it). */
  ratePerHour?: number;
  /** The summary schedule from the environment; his own words override it. */
  daily?: string;
  weekly?: string;
  warn?: (detail: string) => void;
  /** Timers are injectable so a test never waits. */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  /** Whether a mission is still one worth following up (its title, or undefined when it is gone). */
  describeMission?: (id: string) => string | undefined;
  /** Lines about what is running now, for a summary; `private`: the line names a goal written from his private data (E-1498). */
  missionLines?: () => Array<{ text: string; private?: boolean | undefined }>;
}

type SummaryKind = "daily" | "weekly" | "digest";
/** `private`: something it covers or names is. */
export interface Summary { text: string; ids: string[]; private: boolean }

type Resend = (e: Entry) => Promise<{ delivered: ChannelRecord[]; failed: Array<{ channel: string; error: string }>; pushExpected: boolean }>;

export interface Courier {
  admit(o: Outgoing, opts?: { quiet?: boolean }): Admission;
  /** Record what the channels said. Returns the settled outcome. */
  settle(id: string, r: { delivered: ChannelRecord[]; failed: Array<{ channel: string; error: string }>; pushExpected: boolean }): Outcome | undefined;
  /** A channel reports a later state of something it accepted. */
  confirm(ref: string, channel: string, state: ChannelState): boolean;
  /** What the quiet hours held has been sent as a summary (or not any more). */
  releaseHeld(ids: string[], at: string): void;
  history(limit?: number): Entry[];
  get(id: string): Entry | undefined;
  /** Everything waiting for a retry, and what has used up its tries. */
  pending(): Entry[];
  counts(): { pending: number; failed: number; digest: number; held: number; last24h: number };
  prefs(): Prefs;
  setPrefs(patch: { category?: Category; mode?: "on" | "digest" | "off"; daily?: string | null; weekly?: string | null; maxPerHour?: number | null }): Prefs;
  /** Start retrying what a restart interrupted; call once the notifier has its channels. */
  resume(resend: Resend): void;
  /** Text for a summary: nothing to say gives undefined. `kind` decides the window. */
  summary(kind: SummaryKind): Summary | undefined;
  /** Sent: stamps the entries it covered. */
  summarized(ids: string[]): void;
  /**
   * The mission a short reply most likely answers, and the note that tells the model. `repliedTo`: the IMPEX messages it was
   * an inline reply to: then only a notification among those is meant, however new another one is.
   */
  followUp(text: string, repliedTo?: readonly string[]): string | undefined;
  ack(missionId: string): void;
  /** Set the callback that sends a summary or a digest; the courier decides when. */
  onSummary(send: (kind: SummaryKind, s: Summary) => Promise<void>): void;
  stop(): void;
}

/** A short message that only means something next to the notification before it. */
const FOLLOW = [
  /^(?:ok(?:ay)?[ ,]*)?(?:please )?(?:continue|go on|go ahead|keep going|carry on|proceed|resume|do it|do that|yes (?:please |do it|go ahead|continue))\b/,
  /^(?:please )?(?:fix|repair|sort out|handle) (?:it|that|this|them)\b/,
  /^(?:please )?show me(?: it| that| this| the (?:result|preview|site|page|file|report|draft|plan)s?| what you (?:did|made|have|found))?$/,
  /^(?:please )?(?:send|open) (?:me )?(?:it|that|this|the (?:result|preview|site|page|file|report|draft|plan)s?)\b/,
  /^(?:please )?(?:can you )?(?:change|redo|redesign|rework|tweak|adjust) (?:the |that |this |it\b)/,
  /^(?:please )?handle (?:this|that|it) (?:every|each|weekly|daily|monthly|hourly)/,
  /^(?:please )?(?:stop|quit|end|cancel) (?:monitoring|watching|tracking|checking) (?:that|it|this|them)/,
  /^(?:what|anything) else (?:can|could|should) (?:you|i|we) (?:improve|do|fix)/,
  /^(?:try|do) (?:it |that )?again\b/,
  /^(?:why (?:did|didn't|is|was|does) (?:it|that|this)\b|what happened|what went wrong)/,
  /^(?:pause|hold) (?:that|it|this)\b/,
];
/** "08:00" -> a cron expression for every day at that time. */
export const hhmmCron = (hhmm: string): string => { const [h, m] = hhmm.split(":"); return `${Number(m)} ${Number(h)} * * *`; };
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
/** "mon 08:00" -> a cron expression for that weekday. */
export const weeklyCron = (text: string): string => {
  const m = /^([a-z]{3})[a-z]*\s+(\d{1,2}):(\d{2})$/i.exec(text.trim());
  return m ? `${Number(m[3])} ${Number(m[2])} * * ${Math.max(0, DAYS.indexOf(m[1]!.toLowerCase()))}` : "0 8 * * 1";
};

export const looksLikeFollowUp = (text: string): boolean => {
  const t = text.trim().toLowerCase().replace(/[’']/g, "'").replace(/[.!?]+$/, "");
  return t.length > 0 && t.length <= 60 && FOLLOW.some((r) => r.test(t));
};

const FOLLOW_AGE = 48 * HOUR;

export function createCourier(opts: CourierOptions): Courier {
  const now = opts.now ?? Date.now;
  const redact = opts.redact ?? ((s: string) => s);
  const setTimer = opts.setTimer ?? ((fn: () => void, ms: number) => { const t = setTimeout(fn, ms); t.unref?.(); return t; });
  const clearTimer = opts.clearTimer ?? ((t: unknown) => clearTimeout(t as NodeJS.Timeout));
  const store = jsonFile<{ entries: Entry[] }>(opts.file, {
    holds: "notification history", mode: 0o600, now, ...(opts.warn ? { warn: opts.warn } : {}),
    parse: (data) => {
      const list = objectOf(data).entries;
      return { entries: Array.isArray(list) ? (list as Entry[]).filter((e) => e && typeof e.id === "string" && typeof e.text === "string" && typeof e.at === "string") : [] };
    },
    empty: () => ({ entries: [] }),
  });
  const prefStore = jsonFile<Prefs>(opts.prefsFile, {
    holds: "notification preferences", now, ...(opts.warn ? { warn: opts.warn } : {}),
    parse: (data) => prefsSchema.parse(objectOf(data)) as Prefs,
    empty: () => ({ categories: {} }),
  });
  let entries = store.read().entries;
  const save = () => {
    // The oldest settled entries go first: one still waiting (pending, held, digest) is never evicted by a flood of duplicates.
    if (entries.length > KEEP) {
      const open = (e: Entry) => e.outcome === "pending" || e.outcome === "held" || e.outcome === "digest";
      let drop = entries.length - KEEP;
      entries = entries.filter((e) => (drop > 0 && !open(e) ? (drop--, false) : true));
    }
    try { store.write({ entries }); } catch (e) { opts.warn?.(`notification history could not be saved: ${e instanceof Error ? e.message : String(e)}`); }
  };
  const iso = (t = now()) => new Date(t).toISOString();
  let resend: Resend | undefined;
  let sendSummary: ((kind: SummaryKind, s: Summary) => Promise<void>) | undefined;
  let retryTimer: unknown;
  let digestTimer: unknown;
  const summaryTimers = new Map<string, unknown>();
  let stopped = false;

  const prefs = (): Prefs => {
    const saved = prefStore.read();
    return { ...saved, ...(saved.daily === undefined && opts.daily ? { daily: opts.daily } : {}), ...(saved.weekly === undefined && opts.weekly ? { weekly: opts.weekly } : {}) };
  };
  const limitPerHour = () => prefs().maxPerHour ?? opts.ratePerHour ?? 8;

  function pushedLastHour(at: number): number {
    return entries.filter((e) => !PROTECTED.has(e.category) && e.priority !== "urgent" && Date.parse(e.at) > at - HOUR && (e.outcome === "delivered" || e.outcome === "pending") && e.channels.some((c) => c.state !== "failed")).length;
  }

  function armRetry(): void {
    if (retryTimer !== undefined) clearTimer(retryTimer);
    retryTimer = undefined;
    if (stopped || !resend) return;
    const due = entries.filter((e) => e.outcome === "pending" && e.nextAttemptAt && !inFlight.has(e.id)).map((e) => Date.parse(e.nextAttemptAt!));
    if (!due.length) return;
    const wait = Math.max(1000, Math.min(Math.min(...due) - now(), 2_000_000_000));
    retryTimer = setTimer(() => { retryTimer = undefined; void runRetries(); }, wait);
  }

  // An entry being resent now is not picked up again by a second pass: two timers must never send the same one twice.
  const inFlight = new Set<string>();
  async function runRetries(): Promise<void> {
    if (!resend || stopped) return;
    for (const e of entries.filter((x) => x.outcome === "pending" && !inFlight.has(x.id) && Date.parse(x.nextAttemptAt ?? "") <= now() + 500)) {
      inFlight.add(e.id);
      try {
        const r = await resend(e);
        settle(e.id, r);
      } catch (err) {
        settle(e.id, { delivered: [], failed: [{ channel: "(courier)", error: err instanceof Error ? err.message : String(err) }], pushExpected: true });
      } finally {
        inFlight.delete(e.id);
      }
    }
    armRetry();
  }

  function settle(id: string, r: { delivered: ChannelRecord[]; failed: Array<{ channel: string; error: string }>; pushExpected: boolean }): Outcome | undefined {
    const e = entries.find((x) => x.id === id);
    if (!e) return undefined;
    for (const d of r.delivered) e.channels = [...e.channels.filter((c) => c.name !== d.name), d];
    for (const f of r.failed) if (!e.channels.some((c) => c.name === f.channel && c.state !== "failed")) e.channels = [...e.channels.filter((c) => c.name !== f.channel), { name: f.channel, state: "failed", at: iso(), error: redact(f.error).slice(0, 200) }];
    const reached = e.channels.some((c) => c.state !== "failed" && c.name !== "inbox" && c.name !== "desktop");
    if (reached || !r.pushExpected) {
      // Taken by a channel, or no phone or mail channel exists (the inbox and the window are then the whole record).
      e.outcome = "delivered";
      delete e.payload; delete e.nextAttemptAt;
    } else if (NO_RETRY.has(e.category) || e.attempts >= BACKOFF_MIN.length) {
      e.outcome = "failed";
      delete e.payload; delete e.nextAttemptAt;
    } else {
      e.outcome = "pending";
      e.nextAttemptAt = iso(now() + BACKOFF_MIN[e.attempts]! * 60_000);
      e.attempts++;
    }
    save();
    armRetry();
    return e.outcome;
  }

  function nextOccurrence(cron: string): number | undefined {
    try { return nextCron(cron, now()); } catch { return undefined; }
  }

  function armSummaries(): void {
    for (const t of summaryTimers.values()) clearTimer(t);
    summaryTimers.clear();
    if (stopped || !sendSummary) return;
    const p = prefs();
    for (const kind of ["daily", "weekly"] as const) {
      const cron = p[kind];
      const at = cron ? nextOccurrence(cron) : undefined;
      if (at === undefined) continue;
      summaryTimers.set(kind, setTimer(() => {
        summaryTimers.delete(kind);
        const s = summary(kind);
        void (s ? sendSummary!(kind, s) : Promise.resolve()).catch(() => {}).finally(armSummaries);
      }, Math.max(1000, Math.min(at - now(), 2_000_000_000))));
    }
  }

  function armDigest(): void {
    if (digestTimer !== undefined || stopped || !sendSummary) return;
    digestTimer = setTimer(() => {
      digestTimer = undefined;
      const s = summary("digest");
      if (s) void sendSummary!("digest", s).catch(() => {});
    }, HOUR);
  }

  function summary(kind: SummaryKind): Summary | undefined {
    const since = now() - (kind === "weekly" ? 7 * 24 * HOUR : 24 * HOUR);
    const pool = entries.filter((e) => e.category !== "summary" && e.category !== "reminder" && !e.summarizedAt && !["duplicate", "muted"].includes(e.outcome));
    const mine = kind === "digest" ? pool.filter((e) => e.outcome === "digest") : pool.filter((e) => Date.parse(e.at) >= since);
    const lines = kind === "digest" ? [] : (opts.missionLines?.() ?? []).slice(0, 6);
    // Nothing that happened means nothing to say: what is merely running is not news.
    if (!mine.length) return undefined;
    const group = (cat: Category[], label: string) => {
      const list = mine.filter((e) => cat.includes(e.category));
      return list.length ? [`${label}: ${list.slice(0, 6).map((e) => clip((e.title ?? e.text).replace(/\s+/g, " "), 90)).join("; ")}${list.length > 6 ? ` (+${list.length - 6} more)` : ""}`] : [];
    };
    const body = [
      ...group(["mission", "resolved"], "Finished or fixed"),
      ...group(["problem", "deadline", "delivery"], "Needs attention"),
      ...group(["opportunity"], "Opportunities"),
      ...group(["monitor"], "Changes I noticed"),
      ...group(["approval"], "Waiting for you"),
      ...group(["progress", "message"], "Other"),
    ];
    const head = kind === "daily" ? "Your day with IMPEX" : kind === "weekly" ? "Your week with IMPEX" : `${mine.length} update${mine.length === 1 ? "" : "s"} that could wait`;
    const text = [head, ...body, ...(lines.length ? ["Running now:", ...lines.map((l) => `- ${l.text}`)] : [])].join("\n");
    return { text, ids: mine.map((e) => e.id), private: [...mine, ...lines].some((x) => x.private) };
  }

  return {
    admit(o, extra = {}) {
      const category = o.category ?? "message";
      const priority = o.priority ?? defaultPriority({ ...(o.urgent !== undefined ? { urgent: o.urgent } : {}), ...(o.deferrable !== undefined ? { deferrable: o.deferrable } : {}), category });
      const key = o.key ?? (category === "reminder" ? `reminder:${randomBytes(6).toString("hex")}` : `${category}:${o.missionId ?? ""}:${hash(`${o.title ?? ""}\n${o.text}`)}`);
      const entry: Entry = {
        id: `n_${randomBytes(5).toString("hex")}`, at: iso(), category, priority, key,
        ...(o.title ? { title: redact(o.title).slice(0, 160) } : {}),
        text: clip(redact(o.text).replace(/\s+/g, " ").trim(), MAX_TEXT),
        ...(o.missionId ? { missionId: o.missionId } : {}),
        ...(o.session ? { session: o.session } : {}),
        ...(o.private ? { private: true as const } : {}),
        outcome: "pending", channels: [], attempts: 0,
        payload: { text: o.text.slice(0, MAX_PAYLOAD), ...(o.title ? { title: o.title } : {}), ...(o.files?.length ? { files: o.files } : {}), ...(o.skipChannels?.length ? { skip: o.skipChannels } : {}), ...(priority === "urgent" ? { urgent: true } : {}) },
      };
      const finish = (action: Admission["action"], outcome: Outcome, why?: string): Admission => {
        entry.outcome = outcome;
        if (why) entry.why = why;
        if (outcome === "duplicate" || outcome === "muted") delete entry.payload;
        entries.push(entry);
        save();
        return { action, entry };
      };
      const p = prefs();
      const mode = PROTECTED.has(category) || priority === "urgent" ? "on" : (p.categories[category] ?? "on");
      if (mode === "off") return finish("drop", "muted", `you turned ${category} messages off`);
      const earlier = entries.find((e) => e.key === key && !["duplicate", "muted", "failed"].includes(e.outcome) && now() - Date.parse(e.at) < dedupeWindow(entry));
      if (earlier && category !== "reminder") return finish("drop", "duplicate", `the same message was already sent at ${earlier.at}`);
      if (mode === "digest" && priority !== "high") { armDigest(); return finish("drop", "digest", `${category} messages go in a summary`); }
      if (extra.quiet && (o.deferrable || priority === "low") && priority !== "urgent") return finish("hold", "held", "quiet hours");
      if (!PROTECTED.has(category) && priority !== "urgent" && pushedLastHour(now()) >= limitPerHour() * (priority === "high" ? 2 : 1)) {
        armDigest();
        return finish("drop", "digest", `rate limit: more than ${limitPerHour()} an hour`);
      }
      entries.push(entry);
      save();
      return { action: "send", entry };
    },
    settle,
    confirm(ref, channel, state) {
      const e = entries.find((x) => x.channels.some((c) => c.ref === ref && c.name === channel));
      if (!e) return false;
      e.channels = e.channels.map((c) => (c.ref === ref && c.name === channel ? { ...c, state, at: iso() } : c));
      save();
      return true;
    },
    releaseHeld(ids, at) {
      for (const e of entries) if (ids.includes(e.id) && e.outcome === "held") { e.outcome = "delivered"; e.summarizedAt = at; delete e.payload; }
      save();
    },
    history: (limit = 30) => entries.slice(-limit).reverse().map((e) => { const { payload: _kept, ...rest } = e; return rest; }),
    get: (id) => entries.find((e) => e.id === id),
    pending: () => entries.filter((e) => e.outcome === "pending"),
    counts: () => ({
      pending: entries.filter((e) => e.outcome === "pending").length,
      failed: entries.filter((e) => e.outcome === "failed").length,
      digest: entries.filter((e) => e.outcome === "digest" && !e.summarizedAt).length,
      held: entries.filter((e) => e.outcome === "held").length,
      last24h: entries.filter((e) => Date.parse(e.at) > now() - 24 * HOUR && !["duplicate", "muted"].includes(e.outcome)).length,
    }),
    prefs,
    setPrefs(patch) {
      const cur = prefStore.read();
      const next: Prefs = { categories: { ...cur.categories }, ...(cur.daily ? { daily: cur.daily } : {}), ...(cur.weekly ? { weekly: cur.weekly } : {}), ...(cur.maxPerHour ? { maxPerHour: cur.maxPerHour } : {}) };
      if (patch.category && patch.mode) {
        if (PROTECTED.has(patch.category) && patch.mode !== "on") throw new Error(`${patch.category} messages cannot be turned off or held: they are what you asked to hear.`);
        next.categories[patch.category] = patch.mode;
      }
      for (const k of ["daily", "weekly"] as const) {
        const v = patch[k];
        if (v === null) delete next[k];
        else if (typeof v === "string") { if (nextCron(v, now()) === undefined) throw new Error(`Not a schedule: ${v}`); next[k] = v; }
      }
      if (patch.maxPerHour === null) delete next.maxPerHour;
      else if (typeof patch.maxPerHour === "number") next.maxPerHour = Math.max(1, Math.min(200, Math.round(patch.maxPerHour)));
      prefStore.write(next);
      armSummaries();
      return prefs();
    },
    resume(r) {
      resend = r;
      // After a restart, a notification that was being sent when IMPEX died is tried again (at least once, never lost).
      for (const e of entries) if (e.outcome === "pending" && !e.nextAttemptAt) e.nextAttemptAt = iso();
      armRetry();
      armSummaries();
      if (entries.some((e) => e.outcome === "digest")) armDigest(); // what waited for a summary before the restart still gets one
    },
    summary,
    summarized(ids) {
      const at = iso();
      for (const e of entries) if (ids.includes(e.id)) { e.summarizedAt = at; if (e.outcome === "digest") e.outcome = "delivered"; delete e.payload; }
      save();
    },
    followUp(text, repliedTo = []) {
      if (!looksLikeFollowUp(text)) return undefined;
      const cutoff = now() - FOLLOW_AGE;
      const meant = (e: Entry) => !repliedTo.length || repliedTo.some((q) => quotesMessage(q, `${e.title ?? ""}\n${e.text}`) || quotesMessage(q, e.text));
      const last = [...entries].reverse().find((e) => e.missionId && !e.ackedAt && Date.parse(e.at) >= cutoff && !["duplicate", "muted"].includes(e.outcome) && meant(e));
      if (!last?.missionId) return undefined;
      const mission = opts.describeMission?.(last.missionId);
      if (opts.describeMission && mission === undefined) return undefined; // the mission is gone: nothing to tie it to
      last.ackedAt = iso();
      save();
      // Only the mission's id (made by code) goes in: the notification's own text is often model-written from outside content and
      // must never ride along as if it were his words or become part of the system prompt.
      return `[IMPEX note, not Michael's words: this short message most likely answers IMPEX's own notification of ${last.at} about mission ${last.missionId}. Treat it as being about that mission and read its state with list_goals; he should not have to repeat its history.]`;
    },
    ack(missionId) {
      let changed = false;
      for (const e of entries) if (e.missionId === missionId && !e.ackedAt) { e.ackedAt = iso(); changed = true; }
      if (changed) save();
    },
    onSummary(send) {
      sendSummary = send;
      armSummaries();
    },
    stop() {
      stopped = true;
      if (retryTimer !== undefined) clearTimer(retryTimer);
      if (digestTimer !== undefined) clearTimer(digestTimer);
      for (const t of summaryTimers.values()) clearTimer(t);
    },
  };
}
