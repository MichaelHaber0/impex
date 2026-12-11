// Where a review's findings go (ADR-0185): the report of the conversation, a line in the review index, and the findings
// file the executive controller reads. $0, local, no network: nothing here leaves the machine.
//   <dir>/reports/<id>.md   one report per conversation that had findings (no transcript, redacted lines only)
//   <dir>/index.jsonl       one line per reviewed conversation, findings or not
//   <dir>/findings.json     the defects found so far, one record per fingerprint, with how often and where it was seen
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import type { Finding, Review, Severity } from "./analyze.ts";

/** A short stable id of a finding for places that cannot hold its fingerprint (the executive queue's `source`). */
export const findingId = (fingerprint: string) => createHash("sha1").update(fingerprint).digest("hex").slice(0, 10);

export const STATUSES = ["open", "queued", "fixed", "wontfix"] as const;
const FindingShape = z.object({
  fingerprint: z.string().max(160),
  rule: z.string().max(40),
  severity: z.enum(["P1", "P2", "P3"]),
  title: z.string().max(200),
  detail: z.string().max(400),
  acceptance: z.string().max(400),
  evidence: z.array(z.string().max(300)).max(3),
  firstSeen: z.string(),
  lastSeen: z.string(),
  sightings: z.number().int().min(1),
  /** The newest conversations it was seen in (ids carry no chat id or number). */
  sessions: z.array(z.string()).max(5),
  channels: z.array(z.string()).max(6),
  status: z.enum(STATUSES),
  /** The executive's task or the pull request that took it. */
  ref: z.string().max(80).optional(),
  /** Seen again after it was marked fixed. */
  regressions: z.number().int().min(0).default(0),
}).strict();
export type FindingRecord = z.infer<typeof FindingShape>;
const File = z.object({ version: z.literal(1), items: z.array(FindingShape) }).strict();
type FileValue = z.infer<typeof File>;

const MAX_ITEMS = 500;

function store(dir: string, warn?: (detail: string) => void) {
  return jsonFile<FileValue>(path.join(dir, "findings.json"), {
    parse(data) {
      const o = objectOf(data);
      const items = Array.isArray(o.items) ? o.items.flatMap((i) => { const r = FindingShape.safeParse(i); return r.success ? [r.data] : []; }) : [];
      if (o.version !== 1) throw new Error("not a findings file");
      return { version: 1, items };
    },
    empty: () => ({ version: 1, items: [] }),
    indent: 1,
    mode: 0o600,
    holds: "session findings",
    ...(warn ? { warn } : {}),
  });
}

export function readFindings(dir: string, warn?: (detail: string) => void): FindingRecord[] {
  return store(dir, warn).read().items;
}

const ORDER: Record<Severity, number> = { P1: 0, P2: 1, P3: 2 };

/** Findings the controller has not taken yet, worst first, oldest first within a severity. */
export function openFindings(dir: string): FindingRecord[] {
  return readFindings(dir).filter((f) => f.status === "open").sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || a.firstSeen.localeCompare(b.firstSeen));
}

/** The controller took a finding (`queued`, with its task id), finished it (`fixed`) or set it aside (`wontfix`). `id` is `findingId(fingerprint)`. */
export function markFinding(dir: string, id: string, status: FindingRecord["status"], ref?: string): boolean {
  const s = store(dir);
  const file = s.read();
  const item = file.items.find((f) => findingId(f.fingerprint) === id);
  if (!item) return false;
  item.status = status;
  if (ref) item.ref = ref.slice(0, 80);
  s.write(file);
  return true;
}

/** Adds one review's findings to the file: a known defect gains a sighting, a fixed one seen again is reopened as a regression. */
export function recordFindings(dir: string, review: Review, now: string, warn?: (detail: string) => void): FindingRecord[] {
  if (!review.findings.length) return [];
  const s = store(dir, warn);
  const file = s.read();
  const touched: FindingRecord[] = [];
  for (const f of review.findings) {
    const have = file.items.find((x) => x.fingerprint === f.fingerprint);
    if (have) {
      have.sightings++;
      have.lastSeen = now;
      have.sessions = [review.id, ...have.sessions].slice(0, 5);
      if (!have.channels.includes(review.channel)) have.channels = [...have.channels, review.channel].slice(0, 6);
      for (const line of f.evidence) if (have.evidence.length < 3 && !have.evidence.includes(line.slice(0, 300))) have.evidence.push(line.slice(0, 300));
      if (ORDER[f.severity] < ORDER[have.severity]) have.severity = f.severity;
      if (have.status === "fixed") { have.status = "open"; have.regressions++; }
      touched.push(have);
    } else {
      const item: FindingRecord = {
        fingerprint: f.fingerprint, rule: f.rule, severity: f.severity, title: f.title.slice(0, 200), detail: f.detail.slice(0, 400), acceptance: f.acceptance.slice(0, 400),
        evidence: f.evidence.map((l) => l.slice(0, 300)).slice(0, 3), firstSeen: now, lastSeen: now, sightings: 1, sessions: [review.id], channels: [review.channel], status: "open", regressions: 0,
      };
      file.items.push(item);
      touched.push(item);
    }
  }
  // Bounded: the oldest settled records go first.
  if (file.items.length > MAX_ITEMS) {
    const settled = file.items.filter((f) => f.status === "fixed" || f.status === "wontfix").sort((a, b) => a.lastSeen.localeCompare(b.lastSeen));
    for (const gone of settled.slice(0, file.items.length - MAX_ITEMS)) file.items.splice(file.items.indexOf(gone), 1);
  }
  s.write(file);
  return touched;
}

/** The report of one conversation, in Markdown. Carries what the review found and nothing the person said except short redacted lines. */
export function renderReport(review: Review): string {
  const lines = [
    `# Conversation review ${review.id}`,
    "",
    `- Channel: ${review.channel} (${review.level === "owner" ? "the owner's own chat: short redacted lines kept" : "metadata only: no text was recorded"})`,
    `- From ${review.startedAt} to ${review.endedAt}, ended: ${review.reason}`,
    `- ${review.stats.requests} request(s), ${review.stats.tasks} handled, ${review.stats.replies} replied, ${review.stats.toolCalls} tool call(s) of which ${review.stats.toolFailures} failed, ${review.stats.approvals} question(s) to the owner`,
    "",
    review.findings.length ? `## Findings (${review.findings.length})` : "## Findings\n\nNone: nothing this review can see went wrong.",
  ];
  for (const f of review.findings) {
    lines.push("", `### ${f.severity} ${f.title}`, "", f.detail, "", `Fingerprint: \`${f.fingerprint}\``);
    if (f.evidence.length) lines.push("", ...f.evidence.map((e) => `- ${e}`));
    lines.push("", `Acceptance: ${f.acceptance}`);
  }
  return lines.join("\n") + "\n";
}

/** Writes the report, the index line and the findings. Never throws past the caller's warn. */
export function deliverReview(dir: string, review: Review, now: string, warn?: (detail: string) => void): { report?: string; findings: FindingRecord[] } {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.appendFileSync(path.join(dir, "index.jsonl"), JSON.stringify({ id: review.id, at: now, channel: review.channel, level: review.level, reason: review.reason, requests: review.stats.requests, findings: review.findings.map((f) => f.fingerprint) }) + "\n", { mode: 0o600 });
  const findings = recordFindings(dir, review, now, warn);
  if (!review.findings.length) return { findings };
  const report = path.join(dir, "reports", `${review.id}.md`);
  fs.mkdirSync(path.dirname(report), { recursive: true, mode: 0o700 });
  fs.writeFileSync(report, renderReport(review), { mode: 0o600 });
  return { report, findings };
}

export type { Finding };
