// The proactive opportunity engine (ADR-0242, owner directive 2026-12-13 section 4). It decides whether something IMPEX
// noticed is worth Michael's attention, and says nothing otherwise. Every signal must belong to something he already
// has: a mission, a scheduled task or a connected source. A signal about nothing he asked for is dropped, and that is
// counted, so busywork cannot happen by accident. It never starts work by itself: "I can do X. Say Continue." is as far as
// it goes (ADR-0086: his own ideas only; his "Continue." is then him asking). Nothing here polls: signals come from
// events (a goal changed, an event arrived on a connected source, a deadline timer) or from his own question "what else
// can you improve?".
//
// Scoring, in plain code (0..1 each): urgency, benefit and confidence make the base; relevance (a running mission 1, a
// task .8, a source .6, anything else 0 = dropped) and preference (0 when he muted this kind) scale it; risk and resources
// (cost) subtract. Nothing scores high just for existing.
//   score = (.40 urgency + .35 benefit + .25 confidence) x (.6 + .4 relevance) x (.3 + .7 preference) - .20 risk - .10 resources
//   < .25 ignore; < .50 digest (waits for the summary); otherwise notify; with a proposed action: ask (notify + the offer).
import path from "node:path";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import type { Category, Priority } from "../notify/courier.ts";

export type SignalKind = "deadline" | "change" | "stalled" | "failing" | "blocked" | "improvement";
export interface Subject { kind: "mission" | "job" | "source"; id: string }

export interface Signal {
  kind: SignalKind;
  subject: Subject;
  /** Plain words made by IMPEX's own code: never text copied from a page, email or event (they are untrusted). */
  text: string;
  /** Same key = same opportunity: it is told once, not every time it is noticed. */
  key: string;
  urgency: number;
  benefit: number;
  confidence: number;
  risk: number;
  resources: number;
  /** What IMPEX proposes to do, if he says so ("Continue."). */
  action?: string;
}

export type Decision = "ignore" | "digest" | "notify" | "ask";

export interface Opportunity extends Signal {
  id: string;
  title: string;
  at: string;
  score: number;
  decision: Decision;
  status: "open" | "told" | "dismissed";
  /** What it belongs to was written with his private business data, and the words name it (E-1498). */
  private?: true;
}

export type Ingested = { dropped: string } | { opportunity: Opportunity; told: boolean };

interface Doc { next: number; list: Opportunity[]; dropped: number }
const KEEP = 100;
/** At most this many notify/ask decisions a day; more wait for the summary. */
export const DAILY_TELLS = 5;

export interface Engine {
  /** `quiet`: record and score it but do not message him (he is asking right now, so the answer is the message). */
  ingest(s: Signal, o?: { quiet?: boolean }): Promise<Ingested>;
  /** Look at the real state for what is worth his attention (his "what else can you improve?"): nobody is messaged, he is asking. */
  scan(): Promise<Opportunity[]>;
  open(): Opportunity[];
  dismiss(ref: string | number): Opportunity | undefined;
  stats(): { open: number; dropped: number; toldToday: number };
  /** Re-arm the single deadline timer. Called when goals change; never a loop. */
  arm(): void;
  stop(): void;
}

export const relevanceOf = (kind: Subject["kind"], active: boolean): number => (!active ? 0 : kind === "mission" ? 1 : kind === "job" ? 0.8 : 0.6);

export function scoreOf(s: Pick<Signal, "urgency" | "benefit" | "confidence" | "risk" | "resources">, relevance: number, preference: number): number {
  const base = 0.40 * s.urgency + 0.35 * s.benefit + 0.25 * s.confidence;
  const v = base * (0.6 + 0.4 * relevance) * (0.3 + 0.7 * preference) - 0.20 * s.risk - 0.10 * s.resources;
  return Math.round(Math.max(0, Math.min(1, v)) * 100) / 100;
}

export const decide = (score: number, hasAction: boolean): Decision => (score < 0.25 ? "ignore" : score < 0.5 ? "digest" : hasAction ? "ask" : "notify");

const CATEGORY: Record<SignalKind, Category> = { deadline: "deadline", change: "monitor", stalled: "opportunity", failing: "problem", blocked: "problem", improvement: "opportunity" };

export interface EngineDeps {
  dataDir: string;
  now: () => number;
  enabled: () => boolean;
  /** The objective a signal belongs to: its title and whether that is private, or undefined when it is not (or no longer) something he has. */
  resolve(s: Subject): { title: string; active: boolean; private?: boolean | undefined } | undefined;
  /** Whether he muted this kind of thing (alert mutes, notification preferences). */
  muted(category: Category): boolean;
  tell(text: string, o: { category: Category; priority: Priority; key: string; missionId?: string; title: string; deferrable: boolean; private?: true }): Promise<unknown>;
  /** Goals with a due date, for the deadline timer. */
  deadlines(): Array<{ id: string; title: string; dueAt: string }>;
  /** What the real state shows, for scan(). */
  signals(): Signal[];
  warn?(detail: string): void;
}

export function createEngine(d: EngineDeps): Engine {
  const disk = jsonFile<Doc>(path.join(d.dataDir, "opportunities.json"), {
    indent: 2, now: d.now, holds: "proactive opportunities", ...(d.warn ? { warn: d.warn } : {}),
    parse: (data) => {
      const doc = objectOf(data);
      const list = Array.isArray(doc.list) ? (doc.list as Opportunity[]).filter((o) => o && typeof o.id === "string" && typeof o.key === "string") : [];
      return { next: typeof doc.next === "number" ? doc.next : list.length + 1, list, dropped: typeof doc.dropped === "number" ? doc.dropped : 0 };
    },
    empty: () => ({ next: 1, list: [], dropped: 0 }),
  });
  const day = () => new Date(d.now()).toISOString().slice(0, 10);
  const toldToday = (doc: Doc) => doc.list.filter((o) => o.status === "told" && o.at.slice(0, 10) === day() && (o.decision === "notify" || o.decision === "ask")).length;
  let timer: NodeJS.Timeout | undefined;
  const warned = new Set<string>();

  const self: Engine = {
    async ingest(s, opts = {}) {
      const doc = disk.read();
      if (!d.enabled()) return { dropped: "the proactive engine is off" };
      const subject = d.resolve(s.subject);
      if (!subject || !subject.active) { doc.dropped += 1; disk.write(doc); return { dropped: "it does not belong to a mission, task or source he has" }; }
      const category = CATEGORY[s.kind];
      const score = scoreOf(s, relevanceOf(s.subject.kind, true), d.muted(category) ? 0 : 1);
      let decision = decide(score, Boolean(s.action));
      // The same opportunity is told once; noticing it again changes nothing unless it became urgent enough to be told.
      const same = doc.list.find((o) => o.key === s.key && o.status !== "dismissed" && d.now() - Date.parse(o.at) < (s.kind === "deadline" ? 72 : 24) * 3_600_000);
      if (same && same.status === "told") return { opportunity: same, told: false };
      if (decision === "ignore") { doc.dropped += 1; disk.write(doc); return { dropped: `its score (${score}) is too low to matter` }; }
      // A day's allowance of interruptions: the rest waits for the summary.
      if ((decision === "notify" || decision === "ask") && toldToday(doc) >= DAILY_TELLS) decision = "digest";
      const mark = subject.private ? { private: true as const } : {};
      const o: Opportunity = same ?? { ...s, id: `op_${doc.next}`, title: subject.title, at: new Date(d.now()).toISOString(), score, decision, status: "open" };
      Object.assign(o, { score, decision, ...mark });
      if (!same) { doc.next += 1; doc.list.push(o); }
      doc.list = doc.list.slice(-KEEP);
      // Written before it is told, so a kill in between tells it again rather than never (the courier de-duplicates by key).
      disk.write(doc);
      if (opts.quiet) return { opportunity: o, told: false };
      const text = decision === "ask" && s.action ? `${s.text} ${s.action} Say "Continue." and I will.` : s.text;
      const priority: Priority = s.kind === "deadline" && s.urgency >= 0.8 ? "high" : decision === "digest" ? "low" : "normal";
      try {
        await d.tell(text, { category, priority, key: `op:${s.key}`, ...(s.subject.kind === "mission" ? { missionId: s.subject.id } : {}), title: `${subject.title}`, deferrable: decision === "digest", ...mark });
        const after = disk.read();
        const rec = after.list.find((x) => x.id === o.id);
        if (rec) { rec.status = "told"; disk.write(after); }
      } catch (e) { d.warn?.(`opportunity not told: ${e instanceof Error ? e.message : String(e)}`); }
      return { opportunity: o, told: true };
    },
    async scan() {
      if (!d.enabled()) return [];
      for (const s of d.signals()) await self.ingest(s, { quiet: true });
      return self.open();
    },
    open: () => disk.read().list.filter((o) => o.status !== "dismissed").sort((a, b) => b.score - a.score),
    dismiss(ref) {
      const doc = disk.read();
      const o = doc.list.find((x) => x.id === String(ref) || x.id === `op_${ref}`);
      if (!o) return undefined;
      o.status = "dismissed";
      disk.write(doc);
      return o;
    },
    stats() {
      const doc = disk.read();
      return { open: doc.list.filter((o) => o.status !== "dismissed").length, dropped: doc.dropped, toldToday: toldToday(doc) };
    },
    arm() {
      if (timer) clearTimeout(timer);
      timer = undefined;
      if (!d.enabled()) return;
      // The nearest deadline that is still ahead and not yet warned; one timer, set again whenever goals change.
      const lead = (due: number, from: number) => Math.max(6 * 3_600_000, Math.min(48 * 3_600_000, (due - from) * 0.1));
      let best: { id: string; title: string; dueAt: string; at: number } | undefined;
      for (const g of d.deadlines()) {
        const due = Date.parse(g.dueAt);
        if (Number.isNaN(due) || due <= d.now() || warned.has(`${g.id}:${g.dueAt}`)) continue;
        const at = due - lead(due, d.now());
        if (!best || at < best.at) best = { ...g, at };
      }
      if (!best) return;
      const pick = best;
      timer = setTimeout(() => {
        // A timer cannot wait longer than about 24 days: a far deadline wakes early and only sets the timer again.
        if (d.now() < pick.at - 1000) return self.arm();
        warned.add(`${pick.id}:${pick.dueAt}`);
        const hours = Math.max(1, Math.round((Date.parse(pick.dueAt) - d.now()) / 3_600_000));
        void self.ingest({
          kind: "deadline", subject: { kind: "mission", id: pick.id }, key: `deadline:${pick.id}:${pick.dueAt}`,
          text: `"${pick.title}" is due in about ${hours} hour${hours === 1 ? "" : "s"} and is not finished yet.`,
          urgency: hours <= 24 ? 0.9 : 0.7, benefit: 0.8, confidence: 0.9, risk: 0, resources: 0,
          action: "I can focus on it first.",
        }).finally(() => self.arm());
      }, Math.min(Math.max(pick.at - d.now(), 1000), 2 ** 31 - 1));
      timer.unref?.();
    },
    stop() { if (timer) clearTimeout(timer); timer = undefined; },
  };
  return self;
}
