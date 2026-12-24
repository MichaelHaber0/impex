// The count of what the two paid Claude models cost, for good (ADR-0401). The owner's rule: never $100, ever.
// - It is a list of lines that only grows (data/claude-spend.jsonl): a call is written down at the most it can cost, and
//   flushed to the disk, before it is sent; its real cost follows when the reply says it. A call whose reply never came
//   (a crash, a timeout) stays counted in full.
// - Write first, then look: a program adds its own line and then reads the whole list, so of two programs asking at the
//   same moment at least one sees both lines. No lock is needed and none can be left behind.
// - Two machines are joined by putting their lines together. Every line has its own id, so nothing is counted twice and no
//   order matters.
// - Each machine has its own share (`CLAUDE_CAPS`), so the total holds while the two cannot reach each other.
// - Of a pair, each keeps the other's count honest: after every start a machine spends only once the other one's list was
//   compared with its own (which brings back what an old backup or a clean-up took away), and never more than
//   `CLAUDE_CAPS.unseen` beyond what the other one knows of. So a second copy of a machine, or one that lost its link to
//   the other one, stops within that amount.
// - The most that was ever known to be spent here, and whether this machine is one of a pair, are kept in a small file of
//   their own (`mark`). What the list lacks to that amount was taken out of the list, and goes on counting.
// - A list that is missing, emptied or unreadable allows nothing. A damaged line counts as the dearest call.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { CLAUDE_CAPS, microToUsd, type SpendRole } from "../../config/paid.ts";
import { whileLocked } from "../../shared/fs-retry.ts";
import { writeFileAtomic } from "../../shared/json-store.ts";

export interface SpendCaps {
  /** What each machine of a pair may ever spend. */
  readonly share: Readonly<Record<SpendRole, number>>;
  /** What a machine may ever spend that was never joined with another one. */
  readonly alone: number;
  readonly total: number;
  readonly day: number;
  readonly call: number;
  /** How much a machine of a pair may have spent, at worst, that the other one does not know of. */
  readonly unseen: number;
}

/** Why a call may not be made. "peer": the other machine has to know first what was spent here. "amount": not an amount at all. */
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
  /** The other machine's count has to be compared with this one before anything is spent here. */
  waiting: boolean;
  total: number;
  mine: number;
  /** What this machine may ever spend. */
  share: number;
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
  /** For the other machine: the lines it lacks (`theirs`: its list), and a sign of how much of its own spending is known here. "" when there is no count here. */
  export(theirs?: string): string;
  /** Take in the other machine's list. True when it held anything new. */
  merge(text: string): boolean;
  /** The other machine was reached, this is its list as it is there, and it was taken in. */
  met(theirs: string): void;
}

export interface SpendOptions {
  file: string;
  /** A second place on this computer, outside the data folder, so that losing the folder does not lose the count. */
  copy?: string;
  /** Where the other machine leaves its list (the server cannot fetch it). */
  inbox?: string;
  /** Where the most that was ever known to be spent here is kept, and that this machine is one of a pair. */
  mark?: string;
  role: SpendRole;
  /** There is another machine whose count belongs to the total. A machine that met one once is never alone again. */
  needsPeer?: () => boolean;
  caps?: SpendCaps;
  now?: () => number;
  /** Add text to the end of a file and flush it to the disk. */
  append?: (file: string, text: string) => void;
}

interface Call { on?: SpendRole; at?: number; day?: string; task?: string; model?: string; max: number; cost?: number }
/** `gone`: what is known to have been spent here and is not in the list any more. `paired`: this machine met another one, says the list or what is kept beside it. */
interface Parsed { begun: boolean; met: boolean; paired: boolean; calls: Map<string, Call>; damaged: number; gone: number; keys: Set<string>; lines: Array<{ key: string; text: string }> }

/** No line of the list is shorter than this, so a damaged stretch hides at most its length divided by this many calls. */
const SHORTEST_LINE = 100;
/** After this long no reply comes any more: a call without a cost stays at its worst case for good. */
const OVER = 3_600_000;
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
      fs.writeFileSync(fd, text);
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
  if (l.t === "met") return { key: "met", apply: (p) => void (p.met = true) };
  if (l.t === "call") {
    if (!isAmount(l.max) || !ROLES.has(l.on) || typeof l.day !== "string") return undefined;
    const call = { on: l.on as SpendRole, at: Date.parse(String(l.at)), day: l.day, task: String(l.task), model: String(l.model), max: l.max };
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
  const p: Parsed = { begun: false, met: false, paired: false, calls: new Map(), damaged: 0, gone: 0, keys: new Set(), lines: [] };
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

/** The sign the PC leaves with its lines at every exchange, also when nothing is new. It is never part of a list. */
function signIn(text: string): { id: string; seen: number } | undefined {
  for (const raw of text.split("\n").reverse()) {
    if (!raw.includes('"here"')) continue;
    try {
      const l = JSON.parse(raw) as Record<string, unknown>;
      if (l.t === "here" && typeof l.id === "string" && l.id && isAmount(l.seen)) return { id: l.id, seen: l.seen };
    } catch { /* not whole */ }
  }
  return undefined;
}

export function createSpend(o: SpendOptions): Spend {
  const caps = o.caps ?? CLAUDE_CAPS;
  const now = o.now ?? Date.now;
  const append = o.append ?? appendFlushed;
  const at = () => new Date(now()).toISOString();
  const metLine = () => JSON.stringify({ t: "met", id: o.role, at: at() });
  let copyWhole = false; // the copy holds every line of the list
  let shown: number | undefined; // what the other machine knows of this one's spending; undefined until they have compared since this program started

  const costOf = (c: Call) => c.cost ?? c.max;
  const sum = (p: Parsed, pick: (c: Call, id: string) => boolean, of = costOf) => { let n = 0; for (const [id, c] of p.calls) if (pick(c, id)) n += of(c); return n; };
  const isMine = (c: Call) => c.on === undefined || c.on === o.role;
  /** The costs that are known. Unlike the whole count, which holds calls that are out at their worst case, this never gets smaller. */
  const known = (p: Parsed) => sum(p, isMine, (c) => c.cost ?? 0);
  /** What a list says one machine has spent for certain: its known costs, and the calls that no reply can come to any more. */
  const certain = (p: Parsed, on: SpendRole) => sum(p, (c) => c.on === on, (c) => c.cost ?? (Math.abs(now() - (c.at ?? NaN)) <= OVER ? 0 : c.max));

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
      if (copyWhole) appendFlushed(o.copy, text);
      else writeFileAtomic(o.copy, read(o.file) ?? "", 0o600);
    } catch { /* the list itself is what counts */ }
  };

  /** Bring lines from elsewhere into the list. One without its beginning is set aside and begun anew, with every line that can still be read in it. */
  const take = (from: Parsed, current: string | undefined): boolean => {
    const mine = parse(current ?? "", caps.call);
    const news = from.lines.filter((l) => !mine.keys.has(l.key));
    if (!mine.begun) {
      if (!from.begun) return false;
      if (current) fs.renameSync(o.file, `${o.file}.corrupt-${now()}`);
      add([...news, ...mine.lines].map((l) => l.text), "");
      return true;
    }
    if (!news.length) return false;
    add(news.map((l) => l.text), current ?? "");
    return true;
  };

  /** Hold the list against what is kept beside it, and raise that where the list says more. */
  const recall = (p: Parsed): void => {
    p.paired = p.met;
    if (!o.mark) return;
    let kept: Record<string, unknown> = {};
    try { kept = JSON.parse(read(o.mark) ?? "{}") as Record<string, unknown> ?? {}; } catch { /* written anew */ }
    const most = isAmount(kept[o.role]) ? kept[o.role] as number : 0;
    const sum = known(p);
    p.gone = Math.max(0, most - sum);
    p.paired ||= kept.met === true;
    if (sum <= most && p.paired === (kept.met === true)) return;
    try { writeFileAtomic(o.mark, `${JSON.stringify({ ...kept, met: p.paired, [o.role]: Math.max(sum, most) })}\n`, 0o600); } catch { /* the list itself is what counts */ }
  };

  /** Signs that lay in the inbox before this program started say nothing about the list it found. */
  let heard: string | undefined; // the last sign's id; undefined while that is not known
  const hear = (left: string | undefined): void => {
    const sign = signIn(left ?? "");
    if (heard !== undefined && sign && sign.id !== heard) shown = sign.seen;
    heard = sign?.id ?? "";
  };
  if (o.inbox) try { hear(read(o.inbox)); } catch { /* the first one that can be read is an old one, then */ }

  const lost = (e?: unknown) => new SpendRefused("unreadable", `The count of what Claude has cost so far ${e === undefined ? "is missing or damaged" : `could not be read or written (${(e as NodeJS.ErrnoException).code ?? "error"})`}, so nothing more is spent.`, { cause: e });

  /** The list as it is now, with what the copy and the other machine add to it. Throws `SpendRefused` when there is none. */
  const load = (): { text: string; p: Parsed } => {
    try {
      let text = read(o.file);
      let p = parse(text ?? "", caps.call);
      const c = readCopy();
      copyWhole = false; // what is taken from it goes back into it with the whole list
      if (c && take(c, text)) { text = read(o.file); p = parse(text ?? "", caps.call); }
      copyWhole = c !== undefined && [...p.keys].every((k) => c.keys.has(k));
      if (o.inbox) {
        const left = read(o.inbox);
        if (left !== undefined && take(parse(left, caps.call), text)) { text = read(o.file); p = parse(text ?? "", caps.call); }
        hear(left);
      }
      if (text === undefined || !p.begun) throw lost();
      recall(p);
      return { text, p };
    } catch (e) {
      throw e instanceof SpendRefused ? e : lost(e);
    }
  };

  const isPaired = (p: Parsed) => p.paired || (o.needsPeer?.() ?? false);
  const shareOf = (p: Parsed) => isPaired(p) ? caps.share[o.role] : caps.alone;
  /** Not compared since the start, or lines the other machine has seen are missing here: the next exchange brings them. */
  const waiting = (p: Parsed) => isPaired(p) && (shown === undefined || sum(p, (c) => c.on === o.role) < shown);

  /** Whether one more call fits beside everything in the list but itself. */
  const refusal = (p: Parsed, r: SpendRequest, id?: string): SpendRefused | undefined => {
    const others = (pick: (c: Call) => boolean) => sum(p, (c, i) => i !== id && pick(c));
    const lacking = p.damaged + p.gone;
    if (others(() => true) + lacking + r.worst > caps.total) return new SpendRefused("lifetime", `The lifetime limit of ${usd(caps.total)} for Claude is used up.`);
    if (others(isMine) + lacking + r.worst > shareOf(p)) return new SpendRefused("lifetime", `This computer's lifetime share of ${usd(shareOf(p))} for Claude is used up.`);
    if (isPaired(p) && others((c) => c.on === o.role) + r.worst - (shown ?? 0) > caps.unseen) return new SpendRefused("peer", "The other computer does not know yet what was spent here.");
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
      const say = (...news: object[]) => {
        let current = "";
        try { current = read(o.file) ?? ""; } catch { /* the line starts on its own anyway */ current = "?"; }
        add(news.map((l) => JSON.stringify(l)), current);
      };
      let before = load();
      if (waiting(before.p)) throw new SpendRefused("peer", "Nothing is spent here until this count was compared with the other computer's.");
      if (before.p.gone) {
        // Nobody has those lines any more: what they were worth becomes a line, or the next costs would seem to fill the hole.
        const sum = { id: `gone-${o.role}-${known(before.p)}-${before.p.gone}`, at: at() }; // two programs that see the same hole write the same line
        try { say({ t: "call", ...sum, day: "", on: o.role, model: "", task: "", why: "gone", max: before.p.gone }, { t: "cost", ...sum, cost: before.p.gone }); } catch (e) { throw lost(e); }
        before = load();
      }
      const no = refusal(before.p, r);
      if (no) throw no;
      const id = randomUUID();
      try { say({ t: "call", id, at: at(), day: dayOf(now()), on: o.role, model: r.model, task: r.task, why: r.why, max: r.worst }); } catch (e) { throw lost(e); }
      const after = load();
      if (!after.p.calls.has(id)) throw lost();
      const settle = (cost: number) => {
        if (!isAmount(cost)) return;
        try { say({ t: "cost", id, at: at(), cost }); load(); } catch { /* the reservation stays, which is never less than the cost */ }
      };
      const late = refusal(after.p, r, id); // another program asked at the same moment
      if (late) { settle(0); throw late; }
      return { id, settle };
    },

    state() {
      const none = { total: 0, mine: 0, share: caps.share[o.role], other: 0, today: 0, open: 0, calls: 0, byModel: {}, caps };
      let p: Parsed;
      try { p = load().p; } catch (e) { return { ok: false, problem: (e as Error).message, waiting: false, ...none }; }
      const day = dayOf(now());
      const byModel: Record<string, number> = {};
      for (const c of p.calls.values()) if (c.model && costOf(c) > 0) byModel[c.model] = (byModel[c.model] ?? 0) + costOf(c);
      const total = sum(p, () => true) + p.damaged + p.gone;
      const mine = sum(p, isMine) + p.damaged + p.gone;
      return {
        ok: true, waiting: waiting(p), total, mine, share: shareOf(p), other: total - mine, today: sum(p, (c) => isMine(c) && c.day === day),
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
      const lines = p.lines.filter((l) => !far.keys.has(l.key)).map((l) => l.text);
      if (!p.met && !far.met) lines.push(metLine()); // whoever takes this list in has met this machine
      lines.push(JSON.stringify({ t: "here", id: randomUUID(), at: at(), seen: certain(p, o.role === "pc" ? "server" : "pc") }));
      return `${lines.join("\n")}\n`;
    },

    merge(text) {
      const from = parse(text, caps.call);
      let current: string | undefined;
      try { current = load().text; } catch { try { current = read(o.file); } catch { return false; } }
      const news = take(from, current);
      const sign = signIn(text);
      if (sign) shown = sign.seen;
      return news;
    },

    met(theirs) {
      const { text, p } = load();
      if (!p.met) add([metLine()], text);
      shown = certain(parse(theirs, caps.call), o.role);
    },
  };
}
