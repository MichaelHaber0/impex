// The agent loop's view of standing authorizations (ADR-0244): which one covers a call that would otherwise ask, and the
// moment it is used. The subject (which mission or scheduled task is running) comes from the task's origin, so a
// grant for one mission never covers another, and a model cannot name a different one.
import { currentTaskOrigin } from "../brain/initiative.ts";
import type { ActionCall } from "../directives/store.ts";
import type { StandingStore } from "./store.ts";

export interface StandingGate {
  /** The id of the authorization that covers this call here, or undefined. Changes nothing. */
  match(call: ActionCall): string | undefined;
  /** The call is going to run on the strength of it: count the use and write it to the audit log. */
  use(id: string, tool: string): void;
}

/** `jobFor`: the job subject a mission's work is also covered by (a maintenance repair goal runs under the product's own grant,
 *  ADR-0273), with the call as that grant sees it (paths made relative to the product's folder); undefined = not covered that way. */
export function standingGate(store: StandingStore, jobFor?: (mission: string, call: ActionCall) => { job: string; call?: ActionCall } | undefined): StandingGate {
  return {
    match(call) {
      const origin = currentTaskOrigin();
      const cover = origin?.job ? undefined : origin?.mission ? jobFor?.(origin.mission, call) : undefined;
      const job = origin?.job ?? cover?.job;
      return store.match(cover?.call ?? call, { ...(origin?.mission ? { mission: origin.mission } : {}), ...(job ? { job } : {}) })?.id;
    },
    use: (id, tool) => store.consume(id, tool),
  };
}
