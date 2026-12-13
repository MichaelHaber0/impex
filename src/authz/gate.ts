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

export function standingGate(store: StandingStore): StandingGate {
  return {
    match(call) {
      const origin = currentTaskOrigin();
      return store.match(call, { ...(origin?.mission ? { mission: origin.mission } : {}), ...(origin?.job ? { job: origin.job } : {}) })?.id;
    },
    use: (id, tool) => store.consume(id, tool),
  };
}
