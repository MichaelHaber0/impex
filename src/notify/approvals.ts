// The approval desk: questions waiting for Michael in the chat window (ADR-0018, ADR-0020). It used to live
// inside the HTTP server and serve only the request that asked; background work (scheduled tasks, goals) asks
// here too, so the window shows every open question. Silence, or the asking task ending, declines.
import { randomUUID } from "node:crypto";
import type { ApprovalRequest } from "../brain/agent.ts";
import { keptPrivate } from "../models/private-data.ts";
import { questionOf, type Question } from "../shared/approval.ts";

export interface PendingApproval {
  id: string;
  session: string;
  tool: string;
  risk: string;
  reason: string;
  input: unknown;
  /** The question in plain words, with everything the call carries (E-1536). */
  say: Question;
  /** What the tool says it does, and what a page calls the controls it would press, for a server that asks him on. */
  about?: string;
  controls?: readonly string[];
  /** What the question belongs to when it is not the conversation on screen, e.g. a goal's title. */
  context?: string;
  createdAt: string;
  /** Asked by a task that holds his private business data: the question repeats it (E-1498). */
  private?: true;
}

export type Remember = "tool" | "task";
/** Who answered: his window, his phone, or somebody who has only the sign-in code (http/who.ts). */
export type AnsweredBy = "window" | "phone" | "address";

export interface ApprovalDesk {
  ask(session: string, req: ApprovalRequest, opts?: { signal?: AbortSignal; context?: string; onAnswer?: (approve: boolean, remember?: Remember, from?: AnsweredBy) => void }): Promise<boolean>;
  list(): PendingApproval[];
  /** false when the question is gone (answered or timed out). */
  answer(id: string, approve: boolean, remember?: Remember, from?: AnsweredBy): boolean;
  /**
   * An approver for one task. "Yes, always for this tool" and "yes to everything" are remembered for that
   * task only: they never outlive the function returned here.
   */
  approver(session: string, signal: AbortSignal, context?: string): (req: ApprovalRequest) => Promise<boolean>;
}

const DEFAULT_TIMEOUT_MS = 10 * 60_000;

export function createApprovalDesk(opts: { timeoutMs?: number; now?: () => number; onAsk?: (p: PendingApproval) => void } = {}): ApprovalDesk {
  const now = opts.now ?? Date.now;
  const pending = new Map<string, PendingApproval & { done(approve: boolean, remember?: Remember, from?: AnsweredBy): void }>();

  const ask: ApprovalDesk["ask"] = (session, req, o = {}) =>
    new Promise<boolean>((resolve) => {
      if (o.signal?.aborted) return resolve(false);
      const id = randomUUID();
      const done = (approve: boolean, remember?: Remember, from?: AnsweredBy) => {
        if (!pending.delete(id)) return;
        clearTimeout(timer);
        o.signal?.removeEventListener("abort", onAbort);
        if (approve) o.onAnswer?.(approve, remember, from);
        resolve(approve);
      };
      const onAbort = () => done(false);
      const timer = setTimeout(() => { req.unanswered = "silence"; done(false); }, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
      timer.unref?.();
      o.signal?.addEventListener("abort", onAbort, { once: true });
      const entry: PendingApproval = {
        id, session, tool: req.tool, risk: req.risk, reason: req.reason, input: req.input, say: questionOf(o.context ? { ...req, context: o.context } : req),
        ...(req.about ? { about: req.about } : {}),
        ...(req.controls ? { controls: req.controls } : {}),
        ...(o.context ? { context: o.context } : {}),
        createdAt: new Date(now()).toISOString(), ...keptPrivate(),
      };
      pending.set(id, { ...entry, done });
      try {
        opts.onAsk?.(entry);
      } catch {
        // telling Michael is best effort; the question still waits in the window
      }
    });

  return {
    ask,
    list: () => [...pending.values()].map(({ done: _done, ...p }) => p),
    answer(id, approve, remember, from) {
      const p = pending.get(id);
      if (!p) return false;
      p.done(approve, remember, from);
      return true;
    },
    approver(session, signal, context) {
      const always = new Set<string>();
      let everything = false;
      return (req) => {
        if (everything || always.has(req.tool)) return Promise.resolve(true);
        return ask(session, req, {
          signal,
          ...(context ? { context } : {}),
          onAnswer: (_approve, remember) => {
            if (remember === "tool") always.add(req.tool);
            if (remember === "task") everything = true;
          },
        });
      };
    },
  };
}
