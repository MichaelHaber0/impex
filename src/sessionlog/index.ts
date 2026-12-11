// The conversation recorder as the rest of IMPEX uses it (ADR-0185): `createSessionLog` joins the recorder, the review
// and the delivery of findings, and gives the chat hub small calls that take its own types. Everything is best-effort:
// no call throws, so recording can never stop a chat.
import path from "node:path";
import type { Reply } from "../orchestrator.ts";
import type { StepRecord } from "../brain/agent.ts";
import { analyzeConversation, type Review } from "./analyze.ts";
import { keepText, type EventInput, type Level, type StepSummary } from "./events.ts";
import { deliverReview } from "./findings.ts";
import { createSessionRecorder, type ClosedConversation, type SessionRecorder } from "./recorder.ts";
import { createShipper } from "./ship.ts";

export interface SessionLogOptions {
  /** The folder the whole record lives in (IMPEX_SESSION_REPORTS_DIR, default <data>/session-reports). */
  dir: string;
  idleMs: number;
  /** The logger's redaction of credentials. */
  redact: (text: string) => string;
  warn?: (event: string, data?: Record<string, unknown>) => void;
  now?: () => number;
  /** Told of each finished review (tests, a log line). */
  onReview?: (review: Review) => void;
  /** Where findings are also sent when the controller runs on another machine (the PC; `ship.ts`): true when it has them. */
  ship?: (review: Review) => Promise<boolean>;
}

export interface ChatRef { channel: string; chat: string | number; level: Level }

export interface SessionLog {
  readonly dir: string;
  readonly recorder: SessionRecorder;
  inbound(ref: ChatRef, input: { text: string; files?: number; outcome?: "task" | "command" | "answer" | "control" }): void;
  /** A request was handled: its reply, how long it took. */
  task(ref: ChatRef, reply: Reply, ms: number): void;
  note(ref: ChatRef, event: EventInput): void;
  /** The conversation is over (a new one began). */
  end(ref: Pick<ChatRef, "channel" | "chat">, reason: string): Promise<void>;
  /** Sweeps now and every minute; idempotent. */
  start(): void;
  stop(): void;
}

function summarize(step: StepRecord, owner: boolean, redact: (s: string) => string): StepSummary {
  return {
    tool: step.tool.slice(0, 80),
    ok: step.ok,
    ...(step.denied ? { denied: true } : {}),
    ...(step.approved !== undefined ? { approved: step.approved } : {}),
    ...(step.risk ? { risk: step.risk } : {}),
    ...(step.unknown ? { unknown: true } : {}),
    ...(step.rejected ? { rejected: true } : {}),
    ...(step.errorClass ? { errorClass: step.errorClass } : {}),
    ...(Number.isFinite(step.latencyMs) ? { ms: Math.max(0, Math.round(step.latencyMs)) } : {}),
    // A failed call's own words: Michael's chat only, and never the text of a tool that read outside content.
    ...(owner && !step.ok && !step.untrusted && step.output ? { error: keepText(step.output, redact, 240) } : {}),
  };
}

export function createSessionLog(o: SessionLogOptions): SessionLog {
  const now = o.now ?? Date.now;
  const warn = o.warn ?? (() => {});
  const shipper = o.ship ? createShipper({ dir: o.dir, send: o.ship, warn }) : undefined;
  const recorder = createSessionRecorder({
    dir: o.dir,
    idleMs: o.idleMs,
    now,
    warn,
    async onClose(conversation: ClosedConversation) {
      const review = analyzeConversation(conversation);
      deliverReview(o.dir, review, new Date(now()).toISOString(), (detail) => warn("session_findings_warning", { detail }));
      o.onReview?.(review);
      if (shipper && review.findings.length) await shipper.ship(review);
    },
  });
  let retry: ReturnType<typeof setInterval> | undefined;
  const safe = (fn: () => void) => { try { fn(); } catch (e) { warn("session_record_failed", { detail: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); } };

  return {
    dir: o.dir,
    recorder,
    inbound(ref, input) {
      safe(() => recorder.event(ref, {
        t: "in", len: input.text.length, ...(input.files ? { files: input.files } : {}), ...(input.outcome ? { outcome: input.outcome } : {}),
        ...(ref.level === "owner" && input.text ? { text: keepText(input.text, o.redact) } : {}),
      }));
    },
    task(ref, reply, ms) {
      safe(() => {
        const owner = ref.level === "owner";
        recorder.event(ref, {
          t: "task", ms: Math.max(0, Math.round(ms)), status: reply.status, len: reply.text.length,
          steps: reply.steps.slice(0, 60).map((s) => summarize(s, owner, o.redact)),
          ...(reply.notices.length ? { notices: reply.notices.slice(0, 12).map((n) => keepText(n, o.redact, 240)) } : {}),
          ...(reply.model ? { models: [`${reply.provider}/${reply.model}`.slice(0, 80)] } : {}),
          ...(owner && reply.text ? { text: keepText(reply.text, o.redact) } : {}),
        });
      });
    },
    note(ref, event) { safe(() => recorder.event(ref, event)); },
    async end(ref, reason) { try { await recorder.close(ref, reason); } catch (e) { warn("session_close_failed", { detail: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); } },
    start() {
      recorder.start();
      if (shipper && !retry) {
        retry = setInterval(() => void shipper.retry().catch(() => {}), 60_000);
        retry.unref?.();
      }
    },
    stop() { recorder.stop(); if (retry) clearInterval(retry); retry = undefined; },
  };
}

export const defaultSessionDir = (dataDir: string) => path.join(dataDir, "session-reports");
export { analyzeConversation, type Review } from "./analyze.ts";
export { acceptRemoteReview, writeSessionPointer, readSessionPointer } from "./ship.ts";
export { openFindings, markFinding, readFindings, findingId, type FindingRecord } from "./findings.ts";

/**
 * What the public iMessage line gets (its `session` option): every event of an account's conversation is kept as metadata
 * only, whatever it carries, under a keyed hash of the account id. The line passes it only when the pilot turns it on.
 */
export function publicLineHook(log: SessionLog): (account: string, event: EventInput) => void {
  return (account, event) => {
    const { text: _text, steps: _steps, notices: _notices, ...bare } = event;
    log.note({ channel: "imessage-public", chat: account, level: "metadata" }, bare);
  };
}
