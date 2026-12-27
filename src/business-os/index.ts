// The Business OS in one object (ADR-0091): the registry of businesses, the constitution, the emergency stop, the
// policy engine, and for each business its own database with its CRM, job queue and budget. Everything a business
// keeps is in data/businesses/<id>/; a context is opened by id and never reaches another business's folder.
import path from "node:path";
import { BusinessDb } from "./db.ts";
import { JobQueue } from "./queue.ts";
import { Crm } from "./crm.ts";
import { Budget, effectiveLimits, type Limits } from "./budget.ts";
import { Constitution, constitutionRuleIn, describePolicy, withoutNames, type Rule } from "./constitution.ts";
import { BusinessRegistry, type BusinessProfile, type OwnerProof } from "./registry.ts";
import { EmergencyStop } from "./stop.ts";
import { PolicyEngine, policyGate, type Origin } from "./policy.ts";
import { createDirectiveStore, describeRule, type DirectiveGate } from "../directives/store.ts";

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
  /** Whether the runtime that does the work is switched on here; the entry points say. */
  serviceOn(): boolean;
  /** Why the Business OS must not run on this computer right now, if it must not; the entry points say. */
  unsafe(): string | undefined;
  /** The context of a registered business. Throws for an unknown id. */
  open(id: string): BusinessContext;
  ids(): string[];
  /** The id of the business he or a tool named, by id or name. Throws for a name that is no business. */
  idOf(name: string): string;
  gate(directives: DirectiveGate, origin: () => Origin): DirectiveGate;
  /** The owner's own chat message, read for a constitution rule or the lifting of one. Returns a note for the model. */
  onOwnerMessage(text: string): string | undefined;
  close(): void;
}

/** A shell command or a click that IMPEX runs without asking could rewrite the owner's controls, so the Business OS
 *  does not run beside it. `auto` and `full` are the same here: both run computer control unasked. */
export const unsafeReason = (computerControl: boolean, autonomy: string, fenced = false): string | undefined =>
  computerControl && autonomy !== "ask" && !fenced
    ? `IMPEX can use this computer without asking (computer control is on and autonomy is ${autonomy}), so the Business OS does not run here. Set autonomy to ask, or run the businesses on a computer without computer control`
    : undefined;

// An instruction that opens the message: not a question, a negation, a condition or a mention.
const LIFT = /^(?:(?:impex|please|ok(?:ay)?|hey|yes)[,:]?\s+)*(?:lift|remove|cancel|drop|delete|end)\s+(?:the\s+)?(?:business\s+)?rule\s+b\s?(\d{1,3})\b/i;
const NOT_A_LIFT = /\?\s*$|\b(?:don'?t|do not|never|not|keep|if|when|unless|after|until|before)\b/i;

export const ruleNote = (r: Rule): string =>
  `[Saved by code as rule B${r.n} of the business constitution${r.business ? ` for ${r.business}` : " for every business"}: "${r.said}" → ${r.policies.map(describePolicy).join("; ")}. ` +
  `It is enforced before every action from now on. Confirm it to Michael in one line, and that "lift rule B${r.n}" ends it.]`;

export function createBusinessOs(o: { dataDir: string; now?: () => number }): BusinessOs {
  const now = o.now ?? Date.now;
  const registry = new BusinessRegistry(o.dataDir, now);
  const constitution = new Constitution(o.dataDir, now);
  const stop = new EmergencyStop(o.dataDir, now);
  const contexts = new Map<string, BusinessContext>();
  const directives = createDirectiveStore({ dataDir: o.dataDir, now }); // the same file the chat writes, read anew each time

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
    unsafe: () => os.unsafe(),
    standing: (call, count) => { const d = count ? directives.check(call)?.directive : directives.holds(call); return d && describeRule(d); },
    suppressed: (business, email) => { try { return open(business).crm.isSuppressed(email); } catch { return false; } },
    audit: (business, event, detail) => { if (business) try { open(business).db.audit(now(), event, String(detail.tool ?? ""), detail); } catch { /* an unknown business has no audit */ } },
  });

  // The stop cancels what is queued, at once, for the businesses it covers.
  stop.onStop((scope) => {
    for (const id of scope === "*" ? registry.list().map((p) => p.id) : [scope]) {
      try { open(id).queue.cancelPending(now(), "emergency stop"); } catch { /* not a registered business */ }
    }
  });

  const os: BusinessOs = {
    dataDir: o.dataDir, registry, constitution, stop, policy, now, open, serviceOn: () => true, unsafe: () => undefined,
    ids: () => registry.list().map((p) => p.id),
    idOf(name) {
      const wanted = name.trim().toLowerCase();
      const all = registry.list();
      const hit = all.find((p) => p.id === wanted) ?? all.find((p) => p.name.toLowerCase() === wanted);
      if (!hit) throw new Error(`No business "${name.trim()}". Known: ${all.map((p) => p.id).join(", ") || "none"}.`);
      return hit.id;
    },
    gate: (directives, origin) => policyGate(policy, directives, origin),
    onOwnerMessage(text) {
      const t = text.replace(/\s+/g, " ").trim();
      const owner: OwnerProof = { via: "message", said: t.slice(0, 400) };
      const lift = LIFT.exec(t);
      if (lift && t.length <= 200 && !NOT_A_LIFT.test(t)) {
        const r = constitution.lift(Number(lift[1]), owner);
        return r ? `[Rule B${r.n} of the business constitution ("${withoutNames(r)}") was lifted by Michael's message just now. Confirm it in one line.]`
          : `[There is no active business rule B${lift[1]}. Tell Michael which rules exist.]`;
      }
      if (!constitutionRuleIn(t)) return undefined;
      const lower = t.toLowerCase();
      const named = registry.list().filter((p) => new RegExp(`(?<![a-z0-9])(?:${[p.id, p.name.toLowerCase()].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![a-z0-9])`).test(lower));
      return ruleNote(constitution.add(t, { ...(named.length === 1 ? { business: named[0]!.id } : {}), owner }));
    },
    close() { for (const c of contexts.values()) c.db.close(); contexts.clear(); },
  };
  return os;
}

export type { Origin } from "./policy.ts";
