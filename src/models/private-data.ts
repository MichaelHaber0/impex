// Private business data (S-02): Michael's mail, contacts and customer records never go to a model provider whose
// free terms let it train on what it is sent or have people read it (`keepsDataPrivate` in free-providers.ts).
// Where such data is, is decided by code, never by a model: a tool marks its result (`privateOutput`), the mark is
// kept on the message in the saved conversation and on a compaction summary, and a task that has read such data
// holds it for every model call it makes, its sub-agents and checks included. The router enforces it.
import { AsyncLocalStorage } from "node:async_hooks";
import type { ChatMessage } from "./types.ts";

interface Scope {
  held: boolean;
}

const scope = new AsyncLocalStorage<Scope>();

/**
 * Runs a task in its own scope. A task started inside another (a sub-agent, deep code) shares the outer one: data
 * one of them reads reaches the other through its objective or its result, so what one holds, both hold.
 */
export function inTaskScope<T>(holds: boolean, run: () => T): T {
  const outer = scope.getStore();
  if (outer) {
    if (holds) outer.held = true;
    return run();
  }
  return scope.run({ held: holds }, run);
}

/** The running task has read private data: from now on all of its model calls carry it. */
export function holdPrivate(): void {
  const s = scope.getStore();
  if (s) s.held = true;
}

/** Whether the running task (if any) holds private data. */
export function taskHoldsPrivate(): boolean {
  return scope.getStore()?.held === true;
}

/** Whether a model request carries private data: by its own flag, by the mark on any of its messages, or by its task. */
export function carriesPrivate(req: { privateData?: boolean; messages: readonly ChatMessage[] }): boolean {
  return req.privateData === true || taskHoldsPrivate() || req.messages.some((m) => m.privateData === true);
}
