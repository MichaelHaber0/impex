// Idle-proofing for the executive controller (owner rule, 2026-12-04: "something should always be running, nothing
// completely idle"). When GPT cannot direct (resting, over its daily allowance, unavailable, malformed twice), the
// controller does NOT wait for it and does NOT write a directive in its name. It picks the next piece of work itself,
// from sources that already exist in the repository, and marks the item `self-directed`:
//   1. work GPT already authorized (a queue item with source D:...), then any other open Claude item in the queue
//   2. an open row of docs/engineering/ISSUES.md that Claude is responsible for, worst severity first
//   3. a rotating maintenance sweep (small, reversible, verifiable), so the queue never runs dry
// Everything stays on a `claude/exec-t-nnn` branch with the same checks and Codex audit; nothing is accepted without GPT
// (the item ends in `review`), nothing owner-only is ever picked, and a daily cap bounds the allowance used.
import type { IssueRow } from "./documents.ts";
import { OWNER_ONLY } from "./protocol.ts";
import { nextFor } from "./queue.ts";
import { findingId, type FindingRecord } from "../sessionlog/findings.ts";
import type { Item, NewItem, Queue } from "./queue.ts";

export const SELF_NOTE = "self-directed";

export interface Sweep { slug: string; title: string; acceptance: string; impact: number; value: number; effort: number }

/** Maintenance sweeps: reversible, branch-only, each with an acceptance a command can show. Roadmap items come from the queue. */
export const SWEEPS: readonly Sweep[] = [
  { slug: "flaky-tests", title: "Sweep: find and fix a flaky or slow unit test", impact: 3, value: 3, effort: 2,
    acceptance: "Run the unit suite twice, name any test whose result or time differs, fix its cause with a test that failed before; `npm run check` passes" },
  { slug: "guard-gap", title: "Sweep: pin one unguarded safety rule of AGENTS.md Code Review Rules with a test", impact: 4, value: 3, effort: 2,
    acceptance: "Pick one rule, break it in a throwaway edit and confirm no test fails, then add the test that does; `npm run check` passes" },
  { slug: "doc-drift", title: "Sweep: reconcile STATUS.md, TASKS.md and docs/capabilities.md with main", impact: 2, value: 3, effort: 1,
    acceptance: "Every claim corrected is backed by a command or a file reference in the commit message; no code change" },
  { slug: "dead-code", title: "Sweep: remove one verified piece of dead code or an obsolete TODO in src/", impact: 2, value: 2, effort: 1,
    acceptance: "A grep proves no reference remains; `npm run check` passes; behaviour unchanged" },
];

const SEVERITY: Record<string, number> = { P0: 0, P1: 1, P2: 2, P3: 3 };

/** Owner-only words anywhere in the text: such work is left for Michael, never picked by the controller. */
export function ownerOnlyText(text: string): string[] {
  return OWNER_ONLY.filter(([, re]) => re.test(text)).map(([name]) => name);
}

function today(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** How many self-directed starts happened today (UTC); read from queue history, so no extra state to corrupt. */
export function selfDirectedToday(queue: Queue, now: Date): number {
  const day = today(now);
  let n = 0;
  for (const i of queue.items) for (const h of i.history) if (h.at.startsWith(day) && h.note.startsWith(SELF_NOTE)) n++;
  return n;
}

export type Pick =
  | { kind: "queue"; id: string; why: string }
  | { kind: "issue" | "sweep"; input: NewItem; why: string }
  /** A defect the conversation review found in a live chat (ADR-0185); `findingId` is the record to mark as taken. */
  | { kind: "finding"; input: NewItem; why: string; findingId: string };

export interface PickOptions {
  perDay: number;
  now: Date;
  /** Open findings from the conversation reviews, worst first (`openFindings`). */
  findings?: readonly FindingRecord[];
}

/** The `source` of a queue item made from a conversation finding. */
export const FINDING_SOURCE = "SR:";

function findingItem(f: FindingRecord): NewItem {
  const sev = SEVERITY[f.severity] ?? 3;
  const seen = f.sightings > 1 ? ` (seen ${f.sightings} times${f.regressions ? `, came back ${f.regressions}x after a fix` : ""})` : "";
  return {
    title: `Live chat defect: ${f.title}${seen}`.slice(0, 200), owner: "claude", source: `${FINDING_SOURCE}${findingId(f.fingerprint)}`,
    impact: 5 - Math.min(sev, 3), urgency: 4 - Math.min(sev, 2), value: 4 - Math.min(sev, 2), effort: 3, needsOwner: false, dependsOn: [],
    acceptance: `${f.acceptance}. Fix the root cause with a test that failed before; \`npm run check\` passes.`.slice(0, 500),
  };
}

/** The next piece of work for Claude when GPT cannot direct; undefined when the daily cap is reached. */
export function pickSelfDirected(queue: Queue, issues: IssueRow[], opts: PickOptions): Pick | undefined {
  if (selfDirectedToday(queue, opts.now) >= opts.perDay) return undefined;
  const done = new Set(queue.items.filter((i) => i.status === "done").map((i) => i.id));
  const open = (i: Item) => ["todo", "doing", "review", "blocked"].includes(i.status);

  // 1. Work already in the queue: first what GPT authorized, then anything else Claude owns and may do alone.
  const eligible = (i: Item) => i.owner === "claude" && !i.needsOwner && i.status === "todo" && i.dependsOn.every((d) => done.has(d))
    && !ownerOnlyText(`${i.title}\n${i.acceptance}`).length;
  const authorized = queue.items.find((i) => eligible(i) && i.source.startsWith("D:"));
  if (authorized) return { kind: "queue", id: authorized.id, why: "work the executive authorized earlier" };
  const best = nextFor({ ...queue, items: queue.items.filter(eligible) }, "claude");
  if (best) return { kind: "queue", id: best.id, why: "highest-scored open item in the queue" };

  // 2. Findings backlog: only rows whose status is still "open" (fixed, fixing, blocked and verified rows are in flight or
  //    waiting for someone else), Claude's, nothing only Michael can do.
  const known = new Set(queue.items.map((i) => i.source));
  const rows = issues
    .filter((r) => /claude/i.test(r.responsible) && !known.has(r.id) && !queue.items.some((i) => i.title.includes(r.id)) && /^\W*open\b/i.test(r.status) && !/owner/i.test(`${r.status} ${r.responsible}`)
      && !ownerOnlyText(`${r.finding}\n${r.status}\n${r.acceptance}`).length)
    .sort((a, b) => (SEVERITY[a.severity] ?? 9) - (SEVERITY[b.severity] ?? 9) || a.id.localeCompare(b.id, undefined, { numeric: true }));
  const row = rows[0];
  // A defect found in a live conversation competes with the backlog by severity; the backlog wins a tie.
  const taken = new Set(queue.items.map((i) => i.source));
  const finding = (opts.findings ?? []).find((f) => f.status === "open" && !taken.has(`${FINDING_SOURCE}${findingId(f.fingerprint)}`)
    && !ownerOnlyText(`${f.title}\n${f.acceptance}`).length);
  if (finding && (!row || (SEVERITY[finding.severity] ?? 9) < (SEVERITY[row.severity] ?? 9))) {
    return { kind: "finding", why: `open ${finding.severity} defect found in a live conversation (${finding.rule})`, input: findingItem(finding), findingId: findingId(finding.fingerprint) };
  }
  if (row) {
    const sev = SEVERITY[row.severity] ?? 3;
    return {
      kind: "issue", why: `open finding ${row.id} (${row.severity}) in ISSUES.md`,
      input: {
        title: `${row.id}: ${row.finding.replace(/\s+/g, " ").slice(0, 150)}`, owner: "claude", source: row.id,
        impact: 5 - Math.min(sev, 3), urgency: 4 - Math.min(sev, 2), value: 4 - Math.min(sev, 2), effort: 3, needsOwner: false, dependsOn: [],
        acceptance: (row.acceptance || "Fix the root cause with a test that failed before; `npm run check` passes").slice(0, 500),
      },
    };
  }

  // 3. A maintenance sweep: the one whose last item is oldest (or that was never made); none while its last item is open.
  const lastAt = (slug: string): { open: boolean; at: string } | undefined => {
    const items = queue.items.filter((i) => i.source === `sweep:${slug}`);
    if (!items.length) return undefined;
    return { open: items.some(open), at: items.map((i) => i.history[i.history.length - 1]!.at).sort().pop()! };
  };
  const ready = SWEEPS.map((s) => ({ s, last: lastAt(s.slug) })).filter((x) => !x.last?.open)
    .sort((a, b) => (a.last?.at ?? "").localeCompare(b.last?.at ?? ""));
  const sweep = ready[0]?.s;
  if (!sweep) return undefined;
  return {
    kind: "sweep", why: `maintenance sweep ${sweep.slug}`,
    input: { title: sweep.title, owner: "claude", source: `sweep:${sweep.slug}`, impact: sweep.impact, urgency: 2, value: sweep.value, effort: sweep.effort, needsOwner: false, dependsOn: [], acceptance: sweep.acceptance },
  };
}
