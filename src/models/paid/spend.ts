// The count of what the two paid Claude models cost, for good (ADR-0401). The owner's rule: never $100, ever.
// - It is a list of lines that only grows (data/claude-spend.jsonl): a call is written down at the most it can cost, and
//   flushed to the disk, before it is sent; its real cost follows when the reply says it. A call whose reply never came
//   (a crash, a timeout) stays counted in full.
// - Write first, then look: a program adds its own line and then reads the whole list, so of two programs asking at the
//   same moment at least one sees both lines. No lock is needed and none can be left behind.
// - Two machines are joined by putting their lines together. Every line has its own id, so nothing is counted twice, no
//   order matters, and a list put back from an old backup gets its missing lines back.
// - Each machine has its own share (`CLAUDE_CAPS`), so the total holds while the machines cannot reach each other.
// - A list that is missing, emptied or unreadable allows nothing. A damaged line counts as the dearest call.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { CLAUDE_CAPS, microToUsd, type SpendRole } from "../../config/paid.ts";
import { whileLocked } from "../../shared/fs-retry.ts";
import { writeFileAtomic } from "../../shared/json-store.ts";

export interface SpendCaps {
  readonly share: Readonly<Record<SpendRole, number>>;
  readonly total: number;
  readonly day: number;
  readonly call: number;
}

/** Why a call may not be made. "peer": the server's count has not been read yet. "amount": not an amount at all. */
export type SpendRefusal = "lifetime" | "day" | "task" | "peer" | "unreadable" | "amount";

export class SpendRefused extends Error {
  readonly why: SpendRefusal;
  constructor(why: SpendRefusal, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "SpendRefused";
    this.why = why;
  }
}

export interface SpendRequest {
  model: string;
  /** The most this call can cost: what is counted until the real cost is known, and what the lifetime limit looks at. */
  worst: number;
  /** What it will most likely cost: what the day's and the task's limits look at. */
  likely: number;
  task: string;
  /** What one task may spend on this model. */
  taskCap: number;
  /** In a word, why a paid model was asked ("checks"). Never a task's own words. */
  why: string;
}

export interface Reservation {
  readonly id: string;
  /** The real cost, from the reply; 0 for a call that was never made. Without it the reservation stays as it is. */
  settle(cost: number): void;
}

export interface SpendState {
  /** False: the count cannot be read, and nothing may be spent. `problem` says why. */
  ok: boolean;
  problem?: string;
  /** The server's count has to be read once before this machine may spend. */
  waiting: boolean;
  total: number;
  mine: number;
  other: number;
  today: number;
  /** Part of `total` that is still a worst case: calls that are out, or whose reply never came. */
  open: number;
  calls: number;
  byModel: Record<string, number>;
  caps: SpendCaps;
}

export interface Spend {
  readonly caps: SpendCaps;
  /** The key was entered on this machine: start the count, unless there is one already (here or in the copy). */
  begin(): void;
  /** Count a call before it is made. Throws `SpendRefused` when it may not be made. */
  reserve(r: SpendRequest): Reservation;
  state(): SpendState;
  taskSpent(task: string, model: string): number;
  /** This machine's list for the other one, without what that one has already (`theirs`: its list); "" when it lacks nothing. */
  export(theirs?: string): string;
  /** Take in the other machine's list. True when it held anything new. */
  merge(text: string): boolean;
  /** The other machine was reached and its list, if it has one, was taken in. */
  met(): void;
}

export interface SpendOptions {
  file: string;
  /** A second place on this computer, outside the data folder, so that losing the folder does not lose the count. */
  copy?: string;
  /** Where the other machine leaves its list (the server cannot fetch it). */
  inbox?: string;
  role: SpendRole;
  /** There is another machine whose count must have been read once before anything is spent here. */
  needsPeer?: () => boolean;
  caps?: SpendCaps;
  now?: () => number;
  /** Add text to the end of a file and flush it to the disk. */
  append?: (file: string, text: string) => void;
}

interface Call { on?: SpendRole; day?: string; task?: string; model?: string; max: number; cost?: number }
interface Parsed { begun: boolean; met: Set<string>; calls: Map<string, Call>; damaged: number; keys: Set<string>; lines: Array<{ key: string; text: string }> }

/** No line of the list is shorter than this, so a damaged stretch hides at most its length divided by this many calls. */
const SHORTEST_LINE = 100;
const ROLES: ReadonlySet<unknown> = new Set(["pc", "server"]);
const isAmount = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const usd = (micro: number) => `$${microToUsd(micro).toFixed(2)}`;
const missing = (e: unknown) => (e as NodeJS.ErrnoException | undefined)?.code === "ENOENT";

/** The day on this computer's clock, as "2026-12-24". */
function dayOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function appendFlushed(file: string, text: string): void {
  whileLocked(() => {
    const fd = fs.openSync(file, "a", 0o600);
    try {
      const bytes = Buffer.from(text, "utf8");
      if (fs.writeSync(fd, bytes) !== bytes.length) throw new Error("only a part was written");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  });
}

/** One line of the list; undefined when it is not one. */
function lineOf(raw: string): { key: string; apply(p: Parsed): void } | undefined {
  let l: Record<string, unknown>;
  try { l = JSON.parse(raw) as Record<string, unknown>; } catch { return undefined; }
  if (!l || typeof l !== "object" || typeof l.id !== "string" || !l.id) return undefined;
  const id = l.id;
  if (l.t === "begin") return { key: `begin ${id}`, apply: (p) => void (p.begun = true) };
  if (l.t === "met") return { key: `met ${id}`, apply: (p) => void p.met.add(id) };
  if (l.t === "call") {
    if (!isAmount(l.max) || !ROLES.has(l.on) || typeof l.day !== "string") return undefined;
    const call = { on: l.on as SpendRole, day: l.day, task: String(l.task), model: String(l.model), max: l.max };
    return { key: `call ${id}`, apply: (p) => void p.calls.set(id, { ...call, ...(p.calls.get(id)?.cost !== undefined ? { cost: p.calls.get(id)!.cost! } : {}) }) };
  }
  if (l.t === "cost") {
    if (!isAmount(l.cost)) return undefined;
    const cost = l.cost;
    // Said twice: the higher one counts. Said without its call: it still counts.
    return { key: `cost ${id} ${cost}`, apply: (p) => { const c = p.calls.get(id) ?? { max: cost }; p.calls.set(id, { ...c, cost: Math.max(c.cost ?? 0, cost) }); } };
  }
  return undefined;
}

function parse(text: string, perCall: number): Parsed {
  const p: Parsed = { begun: false, met: new Set(), calls: new Map(), damaged: 0, keys: new Set(), lines: [] };
  for (const raw of text.split("\n")) {
    if (!raw.trim()) continue;
    const line = lineOf(raw);
    if (!line) {
      p.damaged += Math.ceil(raw.length / SHORTEST_LINE) * perCall;
      continue;
    }
    if (p.keys.has(line.key)) continue;
    p.keys.add(line.key);
    p.lines.push({ key: line.key, text: raw });
    line.apply(p);
  }
  return p;
}

export function createSpend(o: SpendOptions): Spend {
  const caps = o.caps ?? CLAUDE_CAPS;
  const now = o.now ?? Date.now;
  const append = o.append ?? appendFlushed;
  const at = () => new Date(now()).toISOString();
  let copyWhole = false; // the copy holds every line of the list
  let joined = false; // the copy was looked at once
  let most = 0; // the most lines this program has seen in the list, which only grows
  let inboxSeen = "";

  const read = (file: string): string | undefined => {
    try { return whileLocked(() => fs.readFileSync(file, "utf8")); } catch (e) { if (missing(e)) return undefined; throw e; }
  };
  const readCopy = (): Parsed | undefined => {
    if (!o.copy) return undefined;
    try { const t = read(o.copy); return t === undefined ? undefined : parse(t, caps.call); } catch { return undefined; }
  };

  /** Add lines to the list, flushed; then to the copy, as far as it goes. */
  const add = (lines: string[], current: string): void => {
    const text = `${current && !current.endsWith("\n") ? "\n" : ""}${lines.join("\n")}\n`;
    fs.mkdirSync(path.dirname(o.file), { recursive: true });
    append(o.file, text);
    if (!o.copy) return;
    try {
      if (copyWhole && fs.existsSync(o.copy)) appendFlushed(o.copy, text);
      else writeFileAtomic(o.copy, read(o.file) ?? "", 0o600);
      copyWhole = true;
    } catch { copyWhole = false; /* the list itself is what counts */ }
  };

  /** Bring lines from elsewhere into the list. A list with nothing usable in it is set aside first. */
  const take = (from: Parsed, current: string | undefined): boolean => {
    const mine = parse(current ?? "", caps.call);
    const news = from.lines.filter((l) => !mine.keys.has(l.key)).map((l) => l.text);
    if (!mine.begun) {
      if (!from.begun) return false;
      if (current !== undefined && current !== "") fs.renameSync(o.file, `${o.file}.corrupt-${now()}`);
      copyWhole = false;
      add(news, "");
      return true;
    }
    if (!news.length) return false;
    add(news, current ?? "");
    return true;
  };

  const lost = (e?: unknown) => new SpendRefused("unreadable", `The count of what Claude has cost so far ${e === undefined ? "is missing or damaged" : `could not be read or written (${(e as NodeJS.ErrnoException).code ?? "error"})`}, so nothing more is spent.`, { cause: e });

  /** The list as it is now, with what the copy and the other machine add to it. Throws `SpendRefused` when there is none. */
  const load = (): { text: string; p: Parsed } => {
    try {
      let text = read(o.file);
      let p = parse(text ?? "", caps.call);
      if (o.copy && (!joined || p.keys.size < most)) {
        const c = readCopy();
        if (c && take(c, text)) { text = read(o.file); p = parse(text ?? "", caps.call); }
        if (p.begun) {
          joined = true;
          copyWhole = c !== undefined && [...p.keys].every((k) => c.keys.has(k));
        }
      }
      if (o.inbox) {
        let stamp = "";
        try { const st = fs.statSync(o.inbox); stamp = `${st.mtimeMs}:${st.size}`; } catch { /* nothing was left there */ }
        if (stamp && stamp !== inboxSeen) {
          const left = read(o.inbox);
          if (left !== undefined && take(parse(left, caps.call), text)) { text = read(o.file); p = parse(text ?? "", caps.call); }
          inboxSeen = stamp;
        }
      }
      if (text === undefined || !p.begun || p.keys.size < most) throw lost(); // fewer lines than before: an old list was put in its place
      most = p.keys.size;
      return { text, p };
    } catch (e) {
      throw e instanceof SpendRefused ? e : lost(e);
    }
  };

  const costOf = (c: Call) => c.cost ?? c.max;
  const sum = (p: Parsed, pick: (c: Call, id: string) => boolean) => { let n = 0; for (const [id, c] of p.calls) if (pick(c, id)) n += costOf(c); return n; };
  const isMine = (c: Call) => c.on === undefined || c.on === o.role;
  const waiting = (p: Parsed) => (o.needsPeer?.() ?? false) && !p.met.has(o.role);

  /** Whether one more call fits beside everything in the list but itself. */
  const refusal = (p: Parsed, r: SpendRequest, id?: string): SpendRefused | undefined => {
    const others = (pick: (c: Call) => boolean) => sum(p, (c, i) => i !== id && pick(c));
    if (others(() => true) + p.damaged + r.worst > caps.total) return new SpendRefused("lifetime", `The lifetime limit of ${usd(caps.total)} for Claude is used up.`);
    if (others(isMine) + p.damaged + r.worst > caps.share[o.role]) return new SpendRefused("lifetime", `This computer's lifetime share of ${usd(caps.share[o.role])} for Claude is used up.`);
    const day = dayOf(now());
    if (others((c) => isMine(c) && c.day === day) + r.likely > caps.day) return new SpendRefused("day", `Today's limit of ${usd(caps.day)} for Claude is used up.`);
    if (others((c) => c.task === r.task && c.model === r.model) + r.likely > r.taskCap) return new SpendRefused("task", `This task's limit of ${usd(r.taskCap)} for ${r.model} is used up.`);
    return undefined;
  };

  return {
    caps,

    begin() {
      try { load(); return; } catch { /* no usable list yet */ }
      if (fs.existsSync(o.file)) return; // damaged, and no copy to put in its place: what was spent is not known
      add([JSON.stringify({ t: "begin", id: randomUUID(), at: at(), on: o.role })], "");
    },

    reserve(r) {
      if (!isAmount(r.worst) || r.worst === 0 || r.worst > caps.call || !isAmount(r.likely) || !isAmount(r.taskCap)) throw new SpendRefused("amount", "The cost of this call could not be bounded, so it was not made.");
      const before = load();
      if (waiting(before.p)) throw new SpendRefused("peer", "Nothing is spent here until the server's count was read once.");
      const no = refusal(before.p, r);
      if (no) throw no;
      const id = randomUUID();
      const say = (line: object) => {
        let current = "";
        try { current = read(o.file) ?? ""; } catch { /* the line starts on its own anyway */ current = "?"; }
        add([JSON.stringify(line)], current);
      };
      try { say({ t: "call", id, at: at(), day: dayOf(now()), on: o.role, model: r.model, task: r.task, why: r.why, max: r.worst }); } catch (e) { throw lost(e); }
      const after = load();
      if (!after.p.calls.has(id)) throw lost();
      const settle = (cost: number) => {
        if (!isAmount(cost)) return;
        try { say({ t: "cost", id, at: at(), cost }); } catch { /* the reservation stays, which is never less than the cost */ }
      };
      const late = refusal(after.p, r, id); // another program asked at the same moment
      if (late) { settle(0); throw late; }
      return { id, settle };
    },

    state() {
      const none = { total: 0, mine: 0, other: 0, today: 0, open: 0, calls: 0, byModel: {}, caps };
      let p: Parsed;
      try { p = load().p; } catch (e) { return { ok: false, problem: (e as Error).message, waiting: false, ...none }; }
      const day = dayOf(now());
      const byModel: Record<string, number> = {};
      for (const c of p.calls.values()) if (c.model && costOf(c) > 0) byModel[c.model] = (byModel[c.model] ?? 0) + costOf(c);
      const total = sum(p, () => true) + p.damaged;
      const mine = sum(p, isMine) + p.damaged;
      return {
        ok: true, waiting: waiting(p), total, mine, other: total - mine, today: sum(p, (c) => isMine(c) && c.day === day),
        open: sum(p, (c) => c.cost === undefined) + p.damaged, calls: [...p.calls.values()].filter((c) => costOf(c) > 0).length, byModel, caps,
      };
    },

    taskSpent(task, model) {
      try { return sum(load().p, (c) => c.task === task && c.model === model); } catch { return 0; }
    },

    export(theirs = "") {
      let p: Parsed;
      try { p = load().p; } catch { return ""; }
      const far = parse(theirs, caps.call);
      const lines = p.lines.filter((l) => !far.begun || !far.keys.has(l.key)).map((l) => l.text);
      const there: SpendRole = o.role === "pc" ? "server" : "pc"; // whoever takes this list in has met this machine
      if (!p.met.has(there) && !(far.begun && far.met.has(there))) lines.push(JSON.stringify({ t: "met", id: there, at: at() }));
      return lines.length ? `${lines.join("\n")}\n` : "";
    },

    merge(text) {
      const from = parse(text, caps.call);
      if (!from.lines.length) return false;
      let current: string | undefined;
      try { current = load().text; } catch { try { current = read(o.file); } catch { return false; } }
      return take(from, current);
    },

    met() {
      const { text, p } = load();
      if (!p.met.has(o.role)) add([JSON.stringify({ t: "met", id: o.role, at: at() })], text);
    },
  };
}
