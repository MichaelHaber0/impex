// A message IMPEX answers with a program of its own, before any model is asked (ADR-0398): it must also work while no
// model does. The conversation, the task history and the reply look like those of any other turn, so "which one was the
// fastest?" can follow it.
import { randomUUID } from "node:crypto";
import type { Reply, Session } from "../orchestrator.ts";
import type { StepRecord, TaskRecord } from "./agent.ts";

export interface DirectTurn {
  /** The tool that does the same when a model calls it: how the step is recorded. */
  tool: string;
  input: Record<string, unknown>;
  run: () => Promise<{ text: string; modelCalls: number }>;
}

export interface DirectTurnOptions {
  now: () => number;
  save: (session: Session) => void;
  record: (r: TaskRecord) => void;
  onStep?: (step: StepRecord) => void;
}

const NO_TOKENS = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

export async function directTurn(session: Session, text: string, act: DirectTurn, o: DirectTurnOptions): Promise<Reply> {
  const began = o.now();
  const iso = () => new Date(o.now()).toISOString();
  const startedAt = iso();
  const keep = (reply: string, status: TaskRecord["status"], modelCalls: number, error?: string): StepRecord => {
    const step: StepRecord = { tool: act.tool, input: act.input, ok: status === "done", output: reply.slice(0, 500), latencyMs: o.now() - began, risk: "reversible" };
    session.messages.push({ role: "user", text, at: startedAt }, { role: "assistant", text: reply, at: iso() });
    o.save(session);
    o.record({
      id: randomUUID(), sessionId: session.id, objective: text, status, startedAt, endedAt: iso(), modelCalls,
      tokens: { input: 0, output: 0 }, costUsd: 0, steps: [step], ...(error ? { error } : {}),
    });
    return step;
  };
  let done: Awaited<ReturnType<DirectTurn["run"]>>;
  try {
    done = await act.run();
  } catch (e) {
    const cancelled = (e as { kind?: unknown } | null)?.kind === "CANCELLED";
    keep(cancelled ? "(Stopped before it was finished.)" : "(This failed.)", cancelled ? "cancelled" : "failed", 0, e instanceof Error ? e.message : String(e));
    throw e;
  }
  const step = keep(done.text, "done", done.modelCalls);
  o.onStep?.(step);
  // No model wrote this answer, so none is named for it.
  return { text: done.text, provider: "groq", model: "", stopReason: "end", status: "done", tokens: { ...NO_TOKENS }, costUsd: 0, latencyMs: o.now() - began, notices: [], steps: [step] };
}
