// TaskQueue of the IMPEX Executive Controller (docs/exec/README.md): durable tasks with owners, priorities from the
// protocol's backlog factors, allowed status moves, evidence for "done", and the queue part of the independence benchmark.
// Pure functions plus atomic file writes; no network, no model calls, no secrets.
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

export const AGENTS = ["gpt", "claude", "codex", "opencode", "owner"] as const;
export type Agent = (typeof AGENTS)[number];
export const STATUSES = ["todo", "doing", "review", "blocked", "done", "dropped"] as const;
export type Status = (typeof STATUSES)[number];

const score1to5 = z.number().int().min(1).max(5);
const Event = z.object({
  at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?Z$/),
  by: z.enum(AGENTS),
  to: z.enum(STATUSES),
  note: z.string().max(500),
}).strict();

export const ItemSchema = z.object({
  id: z.string().regex(/^T-\d{3,}$/),
  title: z.string().min(3).max(200),
  status: z.enum(STATUSES),
  owner: z.enum(AGENTS),
  // Where the work came from: a directive (D-0001), a finding (E-43), "owner" or "claude-proactive".
  source: z.string().min(1).max(100),
  impact: score1to5,
  urgency: score1to5,
  value: score1to5,
  effort: score1to5,
  // Only Michael can do it (a merge, a deploy, money, an account, a terms decision).
  needsOwner: z.boolean(),
  dependsOn: z.array(z.string()),
  acceptance: z.string().min(3).max(500),
  evidence: z.string().max(1000).optional(),
  blockedOn: z.string().max(300).optional(),
  history: z.array(Event).min(1),
}).strict();
export type Item = z.infer<typeof ItemSchema>;

export const QueueSchema = z.object({ version: z.literal(1), items: z.array(ItemSchema) }).strict();
export type Queue = z.infer<typeof QueueSchema>;

const OPEN: ReadonlySet<Status> = new Set(["todo", "doing", "review", "blocked"]);
const NEXT: Record<Status, readonly Status[]> = {
  todo: ["doing", "blocked", "dropped"],
  doing: ["review", "blocked", "done", "todo"],
  review: ["done", "doing", "todo", "blocked", "dropped"],
  blocked: ["todo", "doing", "dropped"],
  done: [],
  dropped: [],
};

/** Every rule a queue must keep; an empty list means valid. */
export function queueProblems(raw: unknown): string[] {
  const parsed = QueueSchema.safeParse(raw);
  if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join(".") || "queue"}: ${i.message}`);
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const item of parsed.data.items) {
    if (ids.has(item.id)) problems.push(`${item.id}: duplicate id`);
    ids.add(item.id);
  }
  for (const item of parsed.data.items) {
    for (const dep of item.dependsOn) if (!ids.has(dep)) problems.push(`${item.id}: depends on unknown ${dep}`);
    if (item.status === "done" && !item.evidence?.trim()) problems.push(`${item.id}: done without evidence`);
    if (item.status === "blocked" && !item.blockedOn?.trim()) problems.push(`${item.id}: blocked without blockedOn`);
    if (item.needsOwner && item.owner !== "owner") problems.push(`${item.id}: needsOwner but owner is ${item.owner}`);
    const last = item.history[item.history.length - 1];
    if (last && last.to !== item.status) problems.push(`${item.id}: status ${item.status} but last history entry says ${last.to}`);
  }
  return problems;
}

export function loadQueue(file: string): Queue {
  const raw: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
  const problems = queueProblems(raw);
  if (problems.length) throw new Error(`Invalid queue ${file}:\n- ${problems.join("\n- ")}`);
  return QueueSchema.parse(raw);
}

/** Atomic write: a crash mid-write leaves the old file, never half a queue. */
export function saveQueue(file: string, queue: Queue): void {
  const problems = queueProblems(queue);
  if (problems.length) throw new Error(`Refusing to save an invalid queue:\n- ${problems.join("\n- ")}`);
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, `${JSON.stringify(queue, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

/** Priority from the backlog factors of the protocol (impact, urgency, strategic value, difficulty). Higher first. */
export function score(item: Item): number {
  return item.impact * 3 + item.urgency * 2 + item.value * 2 - item.effort * 2;
}

/** The next item an agent should take: its own, open for work, every dependency done, highest score. */
export function nextFor(queue: Queue, agent: Agent): Item | undefined {
  const done = new Set(queue.items.filter((i) => i.status === "done").map((i) => i.id));
  return queue.items
    .filter((i) => i.owner === agent && i.status === "todo" && i.dependsOn.every((d) => done.has(d)))
    .sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id))[0];
}

export interface Move {
  to: Status;
  by: Agent;
  note: string;
  now: string;
  evidence?: string;
  blockedOn?: string;
}

/** Moves one item; returns a new queue. Throws with the rule that refused it. */
export function moveItem(queue: Queue, id: string, move: Move): Queue {
  const item = queue.items.find((i) => i.id === id);
  if (!item) throw new Error(`No item ${id}`);
  if (!NEXT[item.status].includes(move.to)) throw new Error(`${id}: ${item.status} -> ${move.to} is not allowed`);
  // Michael may move anything. The executive (GPT) judges finished work: it accepts or rejects an item in
  // review, and drops or re-queues work it directed. Otherwise only the item's owner moves it.
  const executiveJudges = move.by === "gpt" && (item.status === "review" || (item.status === "todo" && move.to === "dropped"));
  if (move.by !== "owner" && move.by !== item.owner && !executiveJudges) throw new Error(`${id}: owned by ${item.owner}, not ${move.by}`);
  if (item.needsOwner && move.to === "done" && move.by !== "owner") throw new Error(`${id}: only the owner can finish an owner-only item`);
  const evidence = move.evidence ?? item.evidence;
  if (move.to === "done" && !evidence?.trim()) throw new Error(`${id}: done needs evidence (a command and its result, or a merged PR)`);
  if (move.to === "blocked" && !move.blockedOn?.trim()) throw new Error(`${id}: blocked needs what it is blocked on`);
  const updated: Item = {
    ...item,
    status: move.to,
    ...(evidence ? { evidence } : {}),
    history: [...item.history, { at: move.now, by: move.by, to: move.to, note: move.note }],
  };
  if (move.to === "blocked") updated.blockedOn = move.blockedOn;
  else delete updated.blockedOn;
  return { ...queue, items: queue.items.map((i) => (i.id === id ? updated : i)) };
}

export type NewItem = Omit<Item, "id" | "status" | "history" | "evidence" | "blockedOn">;

export function addItem(queue: Queue, input: NewItem, by: Agent, now: string): { queue: Queue; item: Item } {
  const max = queue.items.reduce((m, i) => Math.max(m, Number(i.id.slice(2))), 0);
  const item = ItemSchema.parse({ ...input, id: `T-${String(max + 1).padStart(3, "0")}`, status: "todo", history: [{ at: now, by, to: "todo", note: "added" }] });
  const next = { ...queue, items: [...queue.items, item] };
  const problems = queueProblems(next);
  if (problems.length) throw new Error(problems.join("; "));
  return { queue: next, item };
}

export interface QueueBench {
  total: number;
  open: number;
  done: number;
  doneWithoutOwner: number;
  ownerOnlyOpen: number;
  blocked: number;
  blockedOnOwner: number;
  /** Share of finished items that needed no owner action, 0..1, or null when nothing is finished. */
  autonomyRate: number | null;
}

/** The queue part of the owner-independence benchmark (docs/exec/BENCHMARK.md). */
export function queueBench(queue: Queue): QueueBench {
  const items = queue.items;
  const done = items.filter((i) => i.status === "done");
  const doneWithoutOwner = done.filter((i) => !i.needsOwner && i.history.every((h) => h.by !== "owner")).length;
  const blocked = items.filter((i) => i.status === "blocked");
  return {
    total: items.length,
    open: items.filter((i) => OPEN.has(i.status)).length,
    done: done.length,
    doneWithoutOwner,
    ownerOnlyOpen: items.filter((i) => i.needsOwner && OPEN.has(i.status)).length,
    blocked: blocked.length,
    blockedOnOwner: blocked.filter((i) => /\bowner\b|michael/i.test(i.blockedOn ?? "")).length,
    autonomyRate: done.length ? doneWithoutOwner / done.length : null,
  };
}
