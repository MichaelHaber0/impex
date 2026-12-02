// What each execution backend can really do right now (ADR-0093): the agent is told available, unavailable,
// unauthorized, unsupported or failed, and why, from a real check, never assumed. A chargeable backend is never chosen
// while the budget for infrastructure is $0, whatever is asked (Test M).
import type { BackendStatus } from "./sandbox.ts";

export type CapabilityKind = "execution" | "browser" | "artifacts" | "desktop" | "connector";
export type CapabilityState = BackendStatus["state"] | "unauthorized";

export interface Capability {
  id: string;
  kind: CapabilityKind;
  cost: "free" | "chargeable";
  /** One line: what it can do. */
  does: string;
  status(): { state: CapabilityState; reason: string };
}

export interface Choice {
  chosen?: Capability;
  /** Every backend that was passed over, with why. */
  passed: Array<{ id: string; state: CapabilityState | "over budget"; reason: string }>;
}

export class CapabilityRegistry {
  private fixed: Capability[] = [];
  /** Capabilities that come and go at run time (each connection is one, ADR-0092), read fresh on every look. */
  private sources: Array<() => Capability[]> = [];
  private get items(): Capability[] {
    const live: Capability[] = [];
    for (const s of this.sources) { try { live.push(...s()); } catch { /* a broken source shows nothing rather than everything failing */ } }
    return [...this.fixed, ...live];
  }
  private readonly budgetUsd: () => number;
  constructor(o: { budgetUsd?: () => number } = {}) {
    this.budgetUsd = o.budgetUsd ?? (() => 0);
  }
  add(c: Capability): void {
    this.fixed = this.fixed.filter((x) => x.id !== c.id);
    this.fixed.push(c);
  }
  addSource(source: () => Capability[]): void { this.sources.push(source); }
  list(): Array<{ id: string; kind: CapabilityKind; cost: string; does: string; state: CapabilityState; reason: string }> {
    return this.items.map((c) => {
      let s: { state: CapabilityState; reason: string };
      try { s = c.status(); } catch (e) { s = { state: "failed", reason: (e as Error).message }; }
      return { id: c.id, kind: c.kind, cost: c.cost, does: c.does, ...s };
    });
  }
  /** The first available backend of a kind in the order added; chargeable ones only with a budget above $0. */
  choose(kind: CapabilityKind, prefer?: string): Choice {
    const passed: Choice["passed"] = [];
    const ordered = [...this.items.filter((c) => c.kind === kind)].sort((a, b) => Number(b.id === prefer) - Number(a.id === prefer));
    for (const c of ordered) {
      let s: { state: CapabilityState; reason: string };
      try { s = c.status(); } catch (e) { s = { state: "failed", reason: (e as Error).message }; }
      if (s.state !== "available") { passed.push({ id: c.id, state: s.state, reason: s.reason }); continue; }
      if (c.cost === "chargeable" && !(this.budgetUsd() > 0)) {
        passed.push({ id: c.id, state: "over budget", reason: "It costs money and the infrastructure budget is $0; it is never switched on without Michael's written approval and a budget." });
        continue;
      }
      return { chosen: c, passed };
    }
    return { passed };
  }
  /** A report for the model or for Michael. */
  report(): string {
    return this.list().map((c) => `- ${c.id} (${c.kind}, ${c.cost}): ${c.state}. ${c.reason}`).join("\n");
  }
}

/** Why nothing ran, in one sentence for the model. */
export function explainNoChoice(kind: CapabilityKind, choice: Choice): string {
  if (!choice.passed.length) return `No ${kind} backend is set up.`;
  return `No ${kind} backend can run this now: ${choice.passed.map((p) => `${p.id} is ${p.state} (${p.reason})`).join("; ")}.`;
}
