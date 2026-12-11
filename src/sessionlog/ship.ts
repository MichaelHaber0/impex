// Getting a review's findings to the machine where the executive controller reads them (ADR-0185 follow-up, E-383).
// The server's IMPEX reviews its own conversations there; the controller runs on the PC. The PC already holds an open
// tunnel to the server (the bridge, ADR-0057), so the server posts the findings of each finished review to the PC's own
// IMPEX through it (`POST /v1/session-findings`, same bearer token as the rest of the bridge). Nothing new is opened.
//   - the review is written to <dir>/outbox first and removed only when the PC answered, so a PC that is off or a tunnel
//     that is down delays the findings, never loses them; `retry` runs every minute;
//   - the PC merges a review once (its id is in index.jsonl), so a lost answer and a second post change nothing;
//   - the PC re-redacts and re-masks every line it takes, whatever the sender claims.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { redactRecord } from "../shared/logger.ts";
import type { Review } from "./analyze.ts";
import { scrubContacts } from "./events.ts";
import { deliverReview } from "./findings.ts";

const line = (max: number) => z.string().max(max);
const WireFinding = z.object({
  rule: line(40), severity: z.enum(["P1", "P2", "P3"]), title: line(200), detail: line(400), fingerprint: line(160),
  evidence: z.array(line(300)).max(3), acceptance: line(400),
}).strict();
export const WireReview = z.object({
  id: line(80), channel: line(24), level: z.enum(["owner", "metadata"]), startedAt: line(40), endedAt: line(40), reason: line(24),
  stats: z.object({ requests: z.number(), tasks: z.number(), toolCalls: z.number(), toolFailures: z.number(), replies: z.number(), approvals: z.number() }).strict(),
  findings: z.array(WireFinding).max(60),
}).strict();

const clean = (s: string) => scrubContacts(redactRecord(s, []));

/**
 * The PC's side: takes a review another machine made. A review already merged (same id) changes nothing. Returns
 * whether it was merged, or why not.
 */
export function acceptRemoteReview(dir: string, body: unknown, now: string): { ok: true; merged: boolean } | { ok: false; error: string } {
  const parsed = WireReview.safeParse(body);
  if (!parsed.success) return { ok: false, error: `Not a review: ${parsed.error.issues[0]?.path.join(".") || "shape"}.` };
  const r = parsed.data;
  // Ids carry the channel and a keyed hash, never a chat id; still, nothing but a plain id may become a file name.
  if (!/^[\w.-]{3,80}$/.test(r.id)) return { ok: false, error: "Not a review id." };
  const id = `remote-${r.id}`.slice(0, 80);
  const index = path.join(dir, "index.jsonl");
  if (fs.existsSync(index) && fs.readFileSync(index, "utf8").split("\n").some((l) => l.includes(`"id":${JSON.stringify(id)}`))) return { ok: true, merged: false };
  const review: Review = {
    ...r, id, channel: `remote:${r.channel}`.slice(0, 24),
    findings: r.findings.map((f) => ({ ...f, title: clean(f.title), detail: clean(f.detail), acceptance: clean(f.acceptance), evidence: f.evidence.map(clean) })),
  };
  deliverReview(dir, review, now);
  return { ok: true, merged: true };
}

export interface ShipperOptions {
  dir: string;
  /** Posts one review to the PC; true only when the PC answered that it has it. Never throws. */
  send: (review: Review) => Promise<boolean>;
  warn?: (event: string, data?: Record<string, unknown>) => void;
}

export function createShipper(o: ShipperOptions) {
  const outbox = path.join(o.dir, "outbox");
  async function attempt(file: string): Promise<boolean> {
    let review: Review;
    try { review = WireReview.parse(JSON.parse(fs.readFileSync(file, "utf8"))) as Review; }
    catch { fs.rmSync(file, { force: true }); return false; } // not a review: nothing to wait for
    let ok = false;
    try { ok = await o.send(review); } catch { /* the PC is away */ }
    if (ok) fs.rmSync(file, { force: true });
    return ok;
  }
  return {
    /** Queues the review, then tries once. */
    async ship(review: Review): Promise<boolean> {
      if (!review.findings.length) return true;
      try {
        fs.mkdirSync(outbox, { recursive: true, mode: 0o700 });
        const file = path.join(outbox, `${review.id.replace(/[^\w.-]/g, "_")}.json`);
        fs.writeFileSync(file, JSON.stringify(review), { mode: 0o600 });
        return await attempt(file);
      } catch (e) {
        o.warn?.("session_ship_failed", { detail: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
        return false;
      }
    },
    /** Tries what is still waiting, oldest first; stops at the first failure (the PC is away). Returns how many went. */
    async retry(): Promise<number> {
      let sent = 0;
      let names: string[] = [];
      try { names = fs.readdirSync(outbox).filter((n) => n.endsWith(".json")).sort(); } catch { return 0; }
      for (const name of names) {
        if (!(await attempt(path.join(outbox, name)))) break;
        sent++;
      }
      return sent;
    },
  };
}

/**
 * The live IMPEX tells the controller where its reviews are: the controller runs from its own clone, so it cannot find
 * the live data folder by itself. One line in the user's home, read by `readSessionPointer`.
 */
export function sessionPointerFile(home = os.homedir()): string {
  return path.join(home, ".impex", "session-reports-dir");
}
export function writeSessionPointer(dir: string, home = os.homedir()): void {
  try {
    const file = sessionPointerFile(home);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (!fs.existsSync(file) || fs.readFileSync(file, "utf8").trim() !== dir) fs.writeFileSync(file, dir + "\n");
  } catch { /* a read-only home: the config key still works */ }
}
export function readSessionPointer(home = os.homedir()): string | undefined {
  try {
    const dir = fs.readFileSync(sessionPointerFile(home), "utf8").trim();
    return dir && fs.existsSync(dir) ? dir : undefined;
  } catch { return undefined; }
}
