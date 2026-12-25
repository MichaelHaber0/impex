// What is going on, in one place (ADR-0200, E-465): missions (background goals), the queue of scheduled work, the work
// that ended badly and is waiting for Michael (dead letters), cost against the budget, and the emergency stop. It reads
// only state IMPEX already keeps; it holds no task text beyond a clipped title and goal need, never a reply or a key.
// Served as GET /v1/ops and by the /ops command, so "why did that goal stop" needs no digging in logs.
import type { App } from "../app.ts";
import type { Goal } from "../goals/store.ts";
import { missionState, STATE_WORDS, type MissionState } from "../missions/state.ts";
import type { Job } from "../scheduler/store.ts";
import type { HaltState } from "../shared/halt.ts";
import { redactValue } from "../shared/logger.ts";
import type { HeldService } from "../tools/outcome.ts";

export interface MissionRow {
  id: string;
  title: string;
  status: Goal["status"];
  /** Work sessions done and allowed. */
  rounds: number;
  maxRounds: number;
  hoursUsed: number;
  maxHours: number;
  costUsd: number;
  /** A session is running now, or the last one was cut off (and why), or faults are being waited out. */
  state: string;
  /** ADR-0241: one of the twelve states, read from what is really happening, and why when it is held back. */
  stage: MissionState;
  stageWhy?: string;
  /** Hours until it is due, when he gave a date. */
  dueInHours?: number;
  needs?: string;
  nextRunAt: string;
}

export interface DeadLetter {
  kind: "goal" | "task";
  id: string;
  title: string;
  /** Why it ended: the goal's own `needs`, or the task's status. */
  why: string;
  at: string;
}

export interface OpsSnapshot {
  at: string;
  halt: HaltState;
  process: { uptimeS: number; rssMb: number; pid: number };
  missions: { active: number; blocked: number; failed: number; done: number; cancelled: number; rows: MissionRow[] };
  queue: { total: number; due: number; overdue: number; oldestOverdueMin: number };
  deadLetters: DeadLetter[];
  tasks: { recent: number; byStatus: Record<string, number> };
  /** `claude`: the paid Claude models (ADR-0401), which have a count and limits of their own. */
  cost: { todayUsd: number; dailyBudgetUsd: number; goalsUsd: number; claude?: string };
  /** The owner's iMessage line (E-470): how it stands and what happened to IMPEX's replies; absent when it is not running here. */
  imessage?: { state: string; replies: Record<string, number>; neverDelivered: number };
  /** Quiet hours (ADR-0223) and how many background texts they are holding. */
  quiet?: { hours: string; held: number };
  /** The notification courier (ADR-0240): what is waiting for a retry, what gave up, what waits for a summary. */
  courier?: { pending: number; failed: number; digest: number; held: number; last24h: number };
  /** The proactive engine (ADR-0242): open opportunities and signals it set aside. */
  proactive?: { open: number; dropped: number; toldToday: number };
  /** Failure streaks being waited out or reported (ADR-0243), as short lines. */
  recovery?: string[];
  /** Standing authorizations in force (ADR-0244), as short lines. */
  authorizations?: string[];
  /** Tasks a restart cut off that IMPEX is carrying on or waiting to (ADR-0301), as short lines. */
  resuming?: string[];
  /** Services whose tools kept failing, so no call goes to them for now (E-469): `againInS` 0 means the next call is the trial. */
  leftAlone?: Array<{ service: string; fails: number; againInS: number; trying: boolean; last: string }>;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** A scheduled job this late (after its own time, with the runner looking every few seconds) is stuck, not waiting. */
const OVERDUE_MS = 10 * 60_000;

export function missionRow(g: Goal, nowMs: number, defaultHours: number, halted = false): MissionRow {
  const stage = missionState(g, { now: nowMs, halted });
  const hours = g.maxHours ?? defaultHours;
  const state = g.running ? `running session ${g.running.round}`
    : g.cutOff && g.status === "active" ? `carrying on a session cut off (${g.cutOff.reason})`
    : g.faultSince && g.status === "active" ? `waiting out a fault since ${g.faultSince}`
    : g.status;
  return {
    id: g.id, title: clip(g.title, 80), status: g.status, rounds: g.rounds, maxRounds: g.maxRounds,
    hoursUsed: Math.round(((nowMs - Date.parse(g.startedAt ?? g.createdAt)) / 3_600_000) * 10) / 10, maxHours: hours,
    costUsd: Math.round(g.costUsd * 10000) / 10000, state, stage: stage.state, ...(stage.why ? { stageWhy: clip(stage.why, 200) } : {}),
    ...(g.dueAt ? { dueInHours: Math.round(((Date.parse(g.dueAt) - nowMs) / 3_600_000) * 10) / 10 } : {}),
    ...(g.needs ? { needs: clip(g.needs, 200) } : {}), nextRunAt: g.nextRunAt,
  };
}

/** Pure part: from plain values to the snapshot, so it is testable without an app. */
export function buildSnapshot(i: {
  now: number; halt: HaltState; goals: Goal[]; jobs: Job[]; tasks: Array<{ id: string; objective?: string; status: string; startedAt?: string }>;
  todayUsd: number; claude?: string | undefined; dailyBudgetUsd: number; defaultHours: number; uptimeS: number; rssBytes: number; pid: number;
  imessage?: OpsSnapshot["imessage"]; quiet?: OpsSnapshot["quiet"];
  courier?: OpsSnapshot["courier"]; proactive?: OpsSnapshot["proactive"]; recovery?: string[]; authorizations?: string[]; resuming?: string[]; leftAlone?: HeldService[];
}): OpsSnapshot {
  const count = (s: Goal["status"]) => i.goals.filter((g) => g.status === s).length;
  const open = i.goals.filter((g) => g.status === "active" || g.status === "blocked");
  const due = i.jobs.filter((j) => Date.parse(j.nextRunAt) <= i.now);
  const late = due.filter((j) => i.now - Date.parse(j.nextRunAt) > OVERDUE_MS);
  const byStatus: Record<string, number> = {};
  for (const t of i.tasks) byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
  const dead: DeadLetter[] = [
    ...i.goals.filter((g) => g.status === "failed" || g.status === "blocked").map((g) => ({
      kind: "goal" as const, id: g.id, title: clip(g.title, 80), why: clip(g.needs || g.status, 200), at: g.updatedAt,
    })),
    ...i.tasks.filter((t) => t.status === "failed" || t.status === "interrupted").slice(0, 10).map((t) => ({
      kind: "task" as const, id: t.id, title: clip(t.objective ?? "", 80), why: t.status, at: t.startedAt ?? "",
    })),
  ];
  return {
    at: new Date(i.now).toISOString(),
    halt: i.halt,
    process: { uptimeS: Math.round(i.uptimeS), rssMb: Math.round(i.rssBytes / 1048576), pid: i.pid },
    missions: {
      active: count("active"), blocked: count("blocked"), failed: count("failed"), done: count("done"), cancelled: count("cancelled"),
      rows: open.map((g) => missionRow(g, i.now, i.defaultHours, i.halt.halted)),
    },
    queue: {
      total: i.jobs.length, due: due.length, overdue: late.length,
      oldestOverdueMin: late.length ? Math.round(Math.max(...late.map((j) => i.now - Date.parse(j.nextRunAt))) / 60_000) : 0,
    },
    deadLetters: dead,
    tasks: { recent: i.tasks.length, byStatus },
    cost: { todayUsd: Math.round(i.todayUsd * 10000) / 10000, dailyBudgetUsd: i.dailyBudgetUsd, goalsUsd: Math.round(i.goals.reduce((n, g) => n + g.costUsd, 0) * 10000) / 10000, ...(i.claude ? { claude: i.claude } : {}) },
    ...(i.imessage ? { imessage: i.imessage } : {}),
    ...(i.quiet ? { quiet: i.quiet } : {}),
    ...(i.courier ? { courier: i.courier } : {}),
    ...(i.proactive ? { proactive: i.proactive } : {}),
    ...(i.recovery?.length ? { recovery: i.recovery } : {}),
    ...(i.authorizations?.length ? { authorizations: i.authorizations } : {}),
    ...(i.resuming?.length ? { resuming: i.resuming } : {}),
    ...(i.leftAlone?.length ? { leftAlone: i.leftAlone.map((h) => ({ service: h.service, fails: h.fails, againInS: Math.max(0, Math.ceil((h.until - i.now) / 1000)), trying: h.trying, last: clip(h.last.replace(/\s+/g, " "), 120) })) } : {}),
  };
}

export function opsSnapshot(app: App, now: () => number = Date.now): OpsSnapshot {
  // Goal titles, needs and the stop reason are model- or user-written text: everything goes through the log redaction.
  return redactValue(buildSnapshot({
    now: now(), halt: app.halt.get(), goals: app.goals.list(), jobs: app.schedule.list(),
    tasks: app.recentTasks(50).map((t) => ({ id: t.id, objective: app.logger.redact(t.objective), status: t.status, startedAt: t.startedAt })),
    todayUsd: app.usage.todaySpentUsd(), claude: app.claude.line(), dailyBudgetUsd: app.config.dailyBudgetUsd, defaultHours: app.config.goals.maxHours,
    uptimeS: process.uptime(), rssBytes: process.memoryUsage().rss, pid: process.pid,
    ...(app.imessage ? { imessage: app.imessage.summary() } : {}),
    quiet: { hours: app.quiet.describe(), held: app.notifier.heldCount() },
    ...(app.notifier.courier ? { courier: app.notifier.courier.counts() } : {}),
    proactive: app.proactive.stats(), recovery: app.recovery.lines(), authorizations: app.standing.lines(), leftAlone: app.tools.leftAlone(),
    resuming: app.resumes?.waiting().map((e) => `${clip(e.objective.replace(/\s+/g, " "), 80)}: ${e.running ? "going on now" : e.notBefore ? `tries again ${new Date(e.notBefore).toISOString()}` : "waits its turn"}`) ?? [],
  }), app.logger.redact);
}

/** The same, as the plain lines the CLI and the chat show. */
export function describeOps(o: OpsSnapshot): string {
  const lines = [
    o.halt.halted ? `EMERGENCY STOP IS ON since ${o.halt.at ?? "?"}${o.halt.reason ? ` (${o.halt.reason})` : ""}: nothing that changes anything runs.` : "Running normally (no emergency stop).",
    `Missions: ${o.missions.active} active, ${o.missions.blocked} blocked, ${o.missions.failed} failed, ${o.missions.done} done.`,
    ...o.missions.rows.map((m) => `  [${m.id}] ${m.title}: ${STATE_WORDS[m.stage]}${m.stageWhy ? ` (${m.stageWhy})` : ""}${m.state !== m.stage && m.state !== STATE_WORDS[m.stage] ? ` [${m.state}]` : ""}, session ${m.rounds}/${m.maxRounds}, ${m.hoursUsed}/${m.maxHours} h, $${m.costUsd.toFixed(4)}${m.needs ? `, needs: ${m.needs}` : ""}`),
    `Queue: ${o.queue.total} scheduled, ${o.queue.due} due now, ${o.queue.overdue} overdue${o.queue.overdue ? ` (oldest ${o.queue.oldestOverdueMin} min)` : ""}.`,
    `Waiting for you (dead letters): ${o.deadLetters.length}.`,
    ...o.deadLetters.slice(0, 8).map((d) => `  ${d.kind} ${d.id}: ${d.title} - ${d.why}`),
    `Cost today: $${o.cost.todayUsd.toFixed(4)} of $${o.cost.dailyBudgetUsd.toFixed(2)}; goals so far $${o.cost.goalsUsd.toFixed(4)}.`,
    ...(o.cost.claude ? [o.cost.claude] : []),
    ...(o.imessage ? [`iMessage line: ${o.imessage.state}${Object.keys(o.imessage.replies).length ? `; replies by state: ${Object.entries(o.imessage.replies).map(([k, v]) => `${k} ${v}`).join(", ")}` : ""}${o.imessage.neverDelivered ? `; ${o.imessage.neverDelivered} never arrived` : ""}.`] : []),
    ...(o.quiet ? [`Quiet hours: ${o.quiet.hours}${o.quiet.held ? `; holding ${o.quiet.held} background text${o.quiet.held === 1 ? "" : "s"} until they end` : ""}.`] : []),
    ...(o.courier ? [`Notifications: ${o.courier.pending} waiting for a retry, ${o.courier.failed} gave up, ${o.courier.digest} waiting for a summary, ${o.courier.held} held; ${o.courier.last24h} in the last 24 h.`] : []),
    ...(o.proactive ? [`Proactive: ${o.proactive.open} open opportunit${o.proactive.open === 1 ? "y" : "ies"}, ${o.proactive.toldToday} told today, ${o.proactive.dropped} weak or unrelated signals set aside.`] : []),
    ...(o.recovery ? [`Recovering: ${o.recovery.length}.`, ...o.recovery.map((l) => `  ${l}`)] : []),
    ...(o.resuming ? [`Going on after a restart: ${o.resuming.length}.`, ...o.resuming.map((l) => `  ${l}`)] : []),
    ...(o.leftAlone ? [`Left alone for now: ${o.leftAlone.length}.`, ...o.leftAlone.map((h) => `  ${h.service}: ${h.fails} temporary failures in a row, ${h.trying ? "being tried again now" : h.againInS ? `next try in ${h.againInS} s` : "the next call tries it again"} (${h.last})`)] : []),
    ...(o.authorizations ? [`Standing authorizations: ${o.authorizations.length}.`, ...o.authorizations.map((l) => `  ${l}`)] : []),
    `Process: up ${o.process.uptimeS} s, ${o.process.rssMb} MB.`,
  ];
  return lines.join("\n");
}
