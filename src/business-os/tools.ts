// The Business OS from chat (ADR-0091). IMPEX may look, set up a business (which starts off and powerless), stop,
// and ask the budget ledger for money. Switching on, permissions, budgets, resuming and approvals are the owner's,
// on the Business page; standing rules come from his own messages (index.ts), never from a tool.
import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import { buildReport, readiness, reportText } from "./report.ts";
import type { BusinessContext, BusinessOs } from "./index.ts";
import type { Origin } from "./policy.ts";
import { buildDataset, draftOutreach, previewCampaign, reviewText, saveDataset, submitForReview } from "./review-package.ts";
import { PRESETS, PRESET_NAMES } from "./presets.ts";

export const BUSINESS_GROUP = "business";

export function businessTools(os: BusinessOs, o: { origin: () => Origin }): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const open = (name: string): BusinessContext => os.open(os.idOf(name));
  const id = z.string().min(2).max(40).describe("The business id");
  // Every result here is a business's own data (its figures, customers, rules and budget): S-02 keeps it off models
  // whose providers may train on it.
  const tool = <S extends z.ZodType>(t: Omit<Tool<z.infer<S>>, "group" | "input"> & { input: S }): Tool<z.infer<S>> => ({ ...t, group: BUSINESS_GROUP, privateOutput: true } as Tool<z.infer<S>>);
  return [
    tool({
      name: "business_overview", description: "The businesses IMPEX operates: mode, whether stopped, what still blocks each from running by itself, and the owner's business rules.",
      risk: "read_only", input: z.object({}).strict(),
      async run() {
        const list = os.registry.list();
        if (!list.length) return "No business is set up yet.";
        return [...list.map((p) => `${p.id}: ${p.name}, ${p.enabled ? p.mode : "off"}${p.dryRun ? ", dry run" : ""}${os.stop.stopped(p.id) ? ", STOPPED" : ""}. ${readiness(p, os.serviceOn(), os.unsafe()).join("; ") || "running"}`),
          os.constitution.promptBlock()].filter(Boolean).join("\n");
      },
    }),
    tool({
      name: "business_report", description: "One business's counted figures: verified revenue, orders, emails, leads, spending, problems and growth opportunities (last 7 days by default).",
      risk: "read_only", input: z.object({ business: id, days: z.number().int().min(1).max(90).optional() }).strict(),
      async run(i) {
        const now = os.now();
        return reportText(buildReport(open(i.business), os, now, now - (i.days ?? 7) * 86_400_000));
      },
    }),
    tool({
      name: "business_customers", description: "Look up a business's customers by name, company or email fragment, with their orders.",
      risk: "read_only", untrustedOutput: true, input: z.object({ business: id, find: z.string().min(2).max(80) }).strict(),
      async run(i) {
        const { crm } = open(i.business);
        const like = `%${i.find.replace(/[%_]/g, "")}%`;
        const found = crm.customers("(email LIKE ? OR name LIKE ? OR company LIKE ?) LIMIT 10", like, like, like);
        if (!found.length) return "Nobody found.";
        return found.map((c) => `${c.name ?? "(no name)"} <${c.email ?? c.phone ?? "?"}>: ${c.status}, ${c.ordersCount} orders, $${(c.revenueCents / 100).toFixed(2)} verified`).join("\n");
      },
    }),
    tool({
      name: "business_setup", description: "Register a new business. It starts switched off, advisory, with no permissions and $0; the owner switches it on on the Business page.",
      risk: "reversible", input: z.object({ id: id.optional().describe("Leave out: it is made from the name."), name: z.string().min(2).max(120), website: z.string().max(200).optional(), preset: z.enum(PRESET_NAMES as [string, ...string[]]).optional().describe("A starting set of lead segments for a kind of business; business_configure changes it.") }).strict(),
      async run(i) {
        if (o.origin() !== "owner") throw new Error("Only Michael registers a business: ask him in chat, or he adds it on the Business page.");
        const bid = i.id ?? os.registry.idFor(i.name);
        const preset = i.preset ? PRESETS[i.preset] : undefined;
        os.registry.create({
          id: bid, name: i.name, ...(i.website ? { website: i.website } : {}),
          ...(preset ? { objectives: preset.objectives, leads: { targetPerDay: 50, minScore: 50, segments: preset.segments, negativeKeywords: preset.negativeKeywords, markets: [] } } : {}),
        });
        return `${i.name} is registered (id ${bid}). It is off until Michael switches it on at /business.`;
      },
    }),
    tool({
      name: "business_configure", description: "Set what a business is and who it sells to, in the owner's words: description, objectives, lead segments (name, keywords, points), words that rule a lead out, markets, products, facts customers may be told, signature. Replaces each list you pass. Cannot change mode, permissions, budget or approvals.",
      // It decides who IMPEX researches and what it may say for the business: always asks, and only Michael's own request counts.
      risk: "consequential",
      repeatSafe: true, // it replaces the lists with what it is given: the same call twice leaves the same business
      input: z.object({
        business: id, preset: z.enum(PRESET_NAMES as [string, ...string[]]).optional(),
        description: z.string().max(1000).optional(), objectives: z.array(z.string().min(3).max(200)).max(20).optional(),
        segments: z.array(z.object({ name: z.string().min(1).max(40), keywords: z.array(z.string().min(2).max(60)).max(30), points: z.number().int().min(0).max(40) }).strict()).max(20).optional(),
        negativeKeywords: z.array(z.string().min(2).max(60)).max(60).optional(), markets: z.array(z.string().min(2).max(80)).max(500).optional(),
        products: z.array(z.object({ name: z.string().min(1).max(160), sku: z.string().min(1).max(80).optional() }).strict()).max(200).optional(),
        facts: z.array(z.string().min(3).max(400)).max(100).optional(), signature: z.string().max(400).optional(),
      }).strict(),
      async run(i) {
        if (o.origin() !== "owner") throw new Error("Only Michael configures a business: ask him in chat, or he edits it on the Business page.");
        const bid = os.idOf(i.business);
        const preset = i.preset ? PRESETS[i.preset] : undefined;
        const current = os.registry.get(bid);
        if (!current) throw new Error(`No business "${i.business}".`);
        const slug = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "item";
        const leads = {
          ...(i.segments ?? preset?.segments ? { segments: i.segments ?? preset!.segments } : {}),
          ...(i.negativeKeywords ?? preset?.negativeKeywords ? { negativeKeywords: i.negativeKeywords ?? preset!.negativeKeywords } : {}),
          ...(i.markets ? { markets: i.markets } : {}),
        };
        const knowledge = {
          ...(i.products ? { products: i.products.map((p) => ({ sku: p.sku ?? slug(p.name), name: p.name, sizes: [] })) } : {}),
          ...(i.facts ? { facts: i.facts } : {}), ...(i.signature !== undefined ? { signature: i.signature } : {}),
        };
        // No OwnerProof is passed: the registry refuses any authority field, whatever this call says.
        const next = os.registry.update(bid, {
          ...(i.description !== undefined ? { description: i.description } : {}),
          ...(i.objectives ?? preset?.objectives ? { objectives: i.objectives ?? preset!.objectives } : {}),
          ...(Object.keys(leads).length ? { leads } : {}), ...(Object.keys(knowledge).length ? { knowledge } : {}),
        });
        return `${next.name} updated: ${next.leads.segments.length} lead segments, ${next.leads.markets.length} markets, ${next.knowledge.products.length} products, ${next.knowledge.facts.length} facts. Mode, permissions and budget are unchanged (${next.enabled ? next.mode : "off"}).`;
      },
    }),
    tool({
      name: "business_review", description: "Check the business's researched leads and get what the owner reviews before any outreach: a verified dataset (saved as a CSV), one-to-one outreach drafts, and a preview of what the approved campaign would send to people who agreed to hear from it. Sends nothing. submit puts the drafts in the owner's approval list.",
      risk: "reversible", untrustedOutput: true,
      input: z.object({ business: id, submit: z.boolean().optional().describe("Also put the drafts in the owner's approval list."), campaign: z.enum(["A", "B"]).optional().describe("A: people who signed up (default). B: buyers.") }).strict(),
      async run(i) {
        const ctx = open(i.business);
        const now = os.now();
        const ds = buildDataset(ctx);
        const drafts = draftOutreach(ctx, ds.rows);
        const preview = previewCampaign(ctx, os.policy, now, i.campaign ?? "A");
        const file = ds.rows.length ? saveDataset(ctx, ds, now) : undefined;
        const approval = i.submit && drafts.length ? submitForReview(ctx, ds, drafts, now) : undefined;
        const sample = drafts[0] ? `\nFirst draft (to ${drafts[0].to}):\nSubject: ${drafts[0].subject}\n${drafts[0].body}` : "";
        return `${reviewText(ctx, ds, drafts, preview)}${file ? `\nDataset saved: ${file}` : ""}${approval ? `\nIn the owner's approval list (${approval}); approving it sends nothing.` : ""}${sample}`;
      },
    }),
    tool({
      name: "business_stop", description: "Emergency stop: cancels queued business work and holds every external business action until the owner resumes. Without a business: all of them.",
      risk: "reversible", input: z.object({ business: id.optional(), reason: z.string().min(2).max(200) }).strict(),
      async run(i) {
        const business = i.business ? os.idOf(i.business) : undefined;
        os.stop.stop({ ...(business ? { business } : {}), reason: i.reason, by: "chat" });
        return `Stopped ${business ?? "every business"}. Only Michael can resume, on the Business page.`;
      },
    }),
    tool({
      name: "business_spend", description: "Reserve money from a business's budget before any purchase, with the business case. Reserves only; refused unless the owner's budget and rules allow it.",
      risk: "consequential",
      // The reservation is keyed: the same key never reserves twice (budget.reserve), so a repeat after a lost answer is harmless.
      repeatSafe: true,
      input: z.object({
        business: id, amountCents: z.number().int().positive(), category: z.string().min(2).max(40), merchant: z.string().min(2).max(80), recurring: z.boolean(), key: z.string().min(2).max(120),
        why: z.string().min(3).max(300), benefitCents: z.number().int().min(0), alternatives: z.array(z.string().max(200)).max(8), freeAlternative: z.boolean(),
      }).strict(),
      async run(i) {
        const ctx = open(i.business);
        const verdict = os.policy.decide({ business: ctx.id, kind: "spend", tool: "business_spend", input: { category: i.category, merchant: i.merchant }, risk: "consequential", reserved: true, recurring: i.recurring, origin: o.origin() });
        if (verdict.decision === "deny") throw new Error(verdict.reason);
        if (verdict.decision === "ask" && o.origin() !== "owner") throw new Error(verdict.reason);
        const r = ctx.budget.reserve({ amountCents: i.amountCents, category: i.category, merchant: i.merchant, recurring: i.recurring, key: i.key, justification: { benefitCents: i.benefitCents, alternatives: i.alternatives, freeAlternative: i.freeAlternative, risk: "low", why: i.why } }, ctx.limits(), os.now());
        if (!r.ok) throw new Error(r.reason);
        return `Reserved $${(i.amountCents / 100).toFixed(2)} (${r.id}). Left this month: $${(r.remainingMonthCents / 100).toFixed(2)}. Nothing has been paid yet.`;
      },
    }),
  ];
}
