// The Business OS in one object (ADR-0091): the registry of businesses, the constitution, the emergency stop, the
// policy engine, and for each business its own database with its CRM, job queue and budget. Everything a business
// keeps is in data/businesses/<id>/; a context is opened by id and never reaches another business's folder.
import path from "node:path";
import { BusinessDb } from "./db.ts";
import { JobQueue } from "./queue.ts";
import { Crm } from "./crm.ts";
import { Budget, effectiveLimits, type Limits } from "./budget.ts";
import { Constitution, constitutionRuleIn, describePolicy, type Rule } from "./constitution.ts";
import { BusinessRegistry, type BusinessProfile, type OwnerProof } from "./registry.ts";
import { EmergencyStop } from "./stop.ts";
import { PolicyEngine, policyGate, type Origin } from "./policy.ts";
import type { DirectiveGate } from "../directives/store.ts";

export interface BusinessContext {
  id: string;
  /** Read from disk each time: a setting the owner changed takes effect at the next step. */
  profile(): BusinessProfile;
  db: BusinessDb;
  crm: Crm;
  queue: JobQueue;
  budget: Budget;
  limits(): Limits;
  dir: string;
}

export interface BusinessOs {
  dataDir: string;
  registry: BusinessRegistry;
  constitution: Constitution;
  stop: EmergencyStop;
  policy: PolicyEngine;
  now(): number;
  /** The context of a registered business. Throws for an unknown id. */
  open(id: string): BusinessContext;
  ids(): string[];
  gate(directives: DirectiveGate, origin: () => Origin): DirectiveGate;
  /** The owner's own chat message, read for a constitution rule or the lifting of one. Returns a note for the model. */
  onOwnerMessage(text: string): string | undefined;
  close(): void;
}

const STARTS = /^(?:(?:impex|please|ok(?:ay)?|hey|from now on|going forward|for [\w' -]{2,40}?)[,:]?\s+)*(?:never|don'?t|dont|do not|always|only|you must|must not|no more than)\b/i;
const LIFT = /\b(?:lift|remove|cancel|drop|delete|end)\s+(?:the\s+)?(?:business\s+)?rule\s+b\s?(\d{1,3})\b/i;

export const ruleNote = (r: Rule): string =>
  `[Saved by code as rule B${r.n} of the business constitution${r.business ? ` for ${r.business}` : " for every business"}: "${r.said}" → ${r.policies.map(describePolicy).join("; ")}. ` +
  `It is enforced before every action from now on. Confirm it to Michael in one line, and that "lift rule B${r.n}" ends it.]`;

export function createBusinessOs(o: { dataDir: string; now?: () => number }): BusinessOs {
  const now = o.now ?? Date.now;
  const registry = new BusinessRegistry(o.dataDir, now);
  const constitution = new Constitution(o.dataDir, now);
  const stop = new EmergencyStop(o.dataDir, now);
  const contexts = new Map<string, BusinessContext>();

  const open = (id: string): BusinessContext => {
    const found = contexts.get(id);
    if (found) return found;
    const first = registry.get(id);
    if (!first) throw new Error(`No business "${id}".`);
    const dir = registry.dir(id);
    const db = new BusinessDb(path.join(dir, "business.db"));
    const profile = () => registry.get(id) ?? first;
    const ctx: BusinessContext = {
      id, profile, db, dir, crm: new Crm(db, profile), queue: new JobQueue(db), budget: new Budget(db, first.timezone),
      limits: () => { const l = constitution.limits(id); return effectiveLimits(profile(), l.spend, l.forbids.has("recurring_subscription")); },
    };
    contexts.set(id, ctx);
    return ctx;
  };

  const policy = new PolicyEngine({
    registry, constitution, stop,
    suppressed: (business, email) => { try { return open(business).crm.isSuppressed(email); } catch { return false; } },
    audit: (business, event, detail) => { if (business) try { open(business).db.audit(now(), event, String(detail.tool ?? ""), detail); } catch { /* an unknown business has no audit */ } },
  });

  // The stop cancels what is queued, at once, for the businesses it covers.
  stop.onStop((scope) => {
    for (const id of scope === "*" ? registry.list().map((p) => p.id) : [scope]) {
      try { open(id).queue.cancelPending(now(), "emergency stop"); } catch { /* not a registered business */ }
    }
  });

  return {
    dataDir: o.dataDir, registry, constitution, stop, policy, now, open,
    ids: () => registry.list().map((p) => p.id),
    gate: (directives, origin) => policyGate(policy, directives, origin),
    onOwnerMessage(text) {
      const t = text.replace(/\s+/g, " ").trim();
      const owner: OwnerProof = { via: "message", said: t.slice(0, 400) };
      const lift = LIFT.exec(t);
      if (lift && t.length <= 200) {
        const r = constitution.lift(Number(lift[1]), owner);
        return r ? `[Rule B${r.n} of the business constitution ("${r.said}") was lifted by Michael's message just now. Confirm it in one line.]`
          : `[There is no active business rule B${lift[1]}. Tell Michael which rules exist.]`;
      }
      if (!STARTS.test(t) || !constitutionRuleIn(t)) return undefined;
      const lower = t.toLowerCase();
      const named = registry.list().filter((p) => new RegExp(`(?<![a-z0-9])(?:${[p.id, p.name.toLowerCase()].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![a-z0-9])`).test(lower));
      return ruleNote(constitution.add(t, { ...(named.length === 1 ? { business: named[0]!.id } : {}), owner }));
    },
    close() { for (const c of contexts.values()) c.db.close(); contexts.clear(); },
  };
}

export type { Origin } from "./policy.ts";
