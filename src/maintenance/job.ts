// When maintenance cycles run (ADR-0273). Not a model job on the schedule (src/scheduler/ runs a model task per job; a
// health check needs no model and costs nothing): one timer for every watched product of every tenant, set for the
// moment the next one is due (15 minutes after a green check, 2 minutes after a first failure, the recovery back-off for
// a passing outage). It is woken early by events: a product added, or a repair goal that changed state (goals.watchAll).
// Nothing polls in a tight loop, and two cycles of one product never overlap.
import type { Maintenance } from "./cycle.ts";

export interface MaintenanceJob {
  start(): void;
  stop(): void;
  /** Run what is due now (a product added, a repair goal ended), then re-arm. */
  wake(): void;
  /** A goal changed: wake when it is one of the repairs. */
  goalChanged(goalId: string, status: string): void;
  /** For tests and /ops: when the timer fires next. */
  armedFor(): number | undefined;
}

export interface MaintenanceJobOptions {
  /** Every tenant's maintenance (the owner's alone on the PC). */
  tenants: () => Maintenance[];
  now?: () => number;
  enabled?: () => boolean;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  /** Halted by Michael's emergency stop: nothing runs while it is on (it is looked at when the timer fires). */
  halted?: () => boolean;
  /** The longest the timer waits even with nothing due (default 15 min), so a product added elsewhere is seen. */
  everyMs?: number;
  warn?: (detail: string) => void;
}

export function maintenanceCycleJob(o: MaintenanceJobOptions): MaintenanceJob {
  const now = o.now ?? Date.now;
  const setTimer = o.setTimer ?? ((fn: () => void, ms: number) => { const t = setTimeout(fn, ms); t.unref?.(); return t; });
  const clearTimer = o.clearTimer ?? ((t: unknown) => clearTimeout(t as NodeJS.Timeout));
  const everyMs = o.everyMs ?? 15 * 60_000;
  let timer: unknown;
  let at: number | undefined;
  let running = false;
  let again = false;
  let stopped = true;
  /** Products to look at now whatever their schedule (a repair goal of theirs ended). */
  const urgent: Array<{ m: Maintenance; id: string }> = [];

  const arm = () => {
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
    at = undefined;
    if (stopped || (o.enabled && !o.enabled())) return;
    const due = o.tenants().map((m) => m.nextDueAt()).filter((x): x is number => x !== undefined);
    const next = Math.min(now() + everyMs, ...due);
    at = next;
    timer = setTimer(() => { timer = undefined; void run(); }, Math.min(Math.max(next - now(), 1000), 2 ** 31 - 1));
  };

  async function run(): Promise<void> {
    if (running) { again = true; return; }
    running = true;
    try {
      do {
        again = false;
        if (o.halted?.() || (o.enabled && !o.enabled())) break;
        for (const u of urgent.splice(0)) {
          try { await u.m.runHealthCycle(u.id); } catch (e) { o.warn?.(`maintenance cycle failed: ${e instanceof Error ? e.message : String(e)}`); }
        }
        for (const m of o.tenants()) {
          try { await m.runDue(); } catch (e) { o.warn?.(`maintenance cycle failed: ${e instanceof Error ? e.message : String(e)}`); }
        }
      } while (again && !stopped);
    } finally {
      running = false;
      arm();
    }
  }

  return {
    start() { stopped = false; arm(); },
    stop() { stopped = true; if (timer !== undefined) clearTimer(timer); timer = undefined; at = undefined; },
    wake() { if (!stopped) void run(); },
    goalChanged(goalId, status) {
      if (stopped || status === "active") return;
      for (const m of o.tenants()) {
        const id = m.productForGoal(goalId);
        if (id && !urgent.some((u) => u.m === m && u.id === id)) urgent.push({ m, id });
      }
      if (urgent.length) void run();
    },
    armedFor: () => at,
  };
}
