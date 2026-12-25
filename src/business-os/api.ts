// The owner's controls (ADR-0091), served only behind IMPEX's login: what every business is doing, and the settings
// only he may change. A request that reaches here is the owner's ("dashboard"); the policy engine refuses any tool
// call that tries to come this way.
import { z } from "zod";
import { buildReport, readiness } from "./report.ts";
import { decideApproval, fingerprint, listApprovals, Marketing } from "./marketing.ts";
import { describePolicy } from "./constitution.ts";
import { ACTION_KINDS, MODES, type OwnerProof } from "./registry.ts";
import type { BusinessContext, BusinessOs } from "./index.ts";
import type { Providers } from "./runtime.ts";

export interface ApiDeps {
  os: BusinessOs;
  providers(ctx: BusinessContext): Providers;
  /** Stores a business credential in the vault; throws while it is locked. */
  setSecret(name: string, value: string): void;
  runNow?: () => Promise<unknown>;
  /** Somebody else's copy: the owner's own business is not in it (ADR-0412). */
  copy?: boolean;
}

const OWNER: OwnerProof = { via: "dashboard" };
const cents = z.number().int().min(0).max(100_000_000);
const text = z.string().max(400);
const settings = z.object({
  enabled: z.boolean(), mode: z.enum(MODES), dryRun: z.boolean(),
  permissions: z.partialRecord(z.enum(ACTION_KINDS), z.boolean()),
  budget: z.object({ monthlyCents: cents, dailyCents: cents, perTransactionCents: cents, categories: z.array(text).max(20), merchants: z.array(text).max(50), recurringAllowed: z.boolean() }).partial().strict(),
  schedules: z.record(z.string(), z.union([z.number(), z.boolean()])),
  data: z.object({ historicalAuthorized: z.boolean(), defaultReorderDays: z.number().int() }).partial().strict(),
  marketing: z.object({ dailyLimit: z.number().int(), reserveForCustomers: z.number().int(), maxPerRun: z.number().int(), cooldownDays: z.number().int(), minGapDays: z.number().int() }).partial().strict(),
  knowledge: z.object({ facts: z.array(text).max(100), confidentialTerms: z.array(text).max(100), signature: text }).partial().strict(),
  objectives: z.array(text).max(20),
  leads: z.object({ targetPerDay: z.number().int(), minScore: z.number().int(), segments: z.array(z.object({ name: text, keywords: z.array(text).max(30), points: z.number().int() }).strict()).max(30), negativeKeywords: z.array(text).max(100), markets: z.array(text).max(100) }).partial().strict(),
  support: z.object({ mailAccount: z.string().max(40), replyPerDay: z.number().int() }).partial().strict(),
}).partial().strict();

type Reply = { status: number; data: unknown };
const ok = (data: unknown): Reply => ({ status: 200, data });
const bad = (status: number, error: string): Reply => ({ status, data: { error } });

export function overview(d: ApiDeps): unknown {
  const { os } = d;
  const now = os.now();
  return {
    copy: d.copy ?? false,
    stop: os.stop.state(),
    rules: os.constitution.list().filter((r) => r.status === "active").map((r) => ({ n: r.n, said: r.said, business: r.business, means: r.policies.map(describePolicy).join("; ") })),
    businesses: os.registry.list().map((p) => {
      const ctx = os.open(p.id);
      const providers = d.providers(ctx);
      return {
        profile: p, readiness: readiness(p, os.serviceOn(), os.unsafe()),
        connected: { marketing: providers.marketing?.name, inbox: providers.inbox?.name, leadSources: providers.sources.map((s) => s.name) },
        report: buildReport(ctx, os, now, now - 7 * 86_400_000),
        approvals: listApprovals(ctx),
        upcoming: ctx.queue.upcoming(now, 10),
        errors: ctx.queue.list({ status: ["dead", "failed"], limit: 10 }).map((j) => ({ kind: j.kind, error: j.lastError, at: j.updatedAt })),
        activity: ctx.db.auditSince(now - 7 * 86_400_000, 40),
      };
    }),
  };
}

export async function businessApi(d: ApiDeps, route: string, method: string, body: unknown): Promise<Reply> {
  const { os } = d;
  const parts = route.replace(/^\/v1\/business\/?/, "").split("/").filter(Boolean);
  if (method === "GET") return parts.length ? bad(404, "Unknown page.") : ok(overview(d));
  if (method !== "POST") return bad(405, "Use GET or POST.");
  const read = <T>(schema: z.ZodType<T>): T => schema.parse(body ?? {});
  try {
    const [a, b, c] = parts;
    if (a === "stop" && !b) {
      const i = read(z.object({ business: z.string().max(40).optional(), reason: text.optional() }).strict());
      return ok(os.stop.stop({ ...(i.business ? { business: os.idOf(i.business) } : {}), reason: i.reason ?? "stopped from the Business page", by: "dashboard" }));
    }
    if (a === "resume" && !b) {
      const i = read(z.object({ business: z.string().max(40).optional() }).strict());
      return ok({ resumed: os.stop.resume({ ...(i.business ? { business: os.idOf(i.business) } : {}), owner: OWNER }) });
    }
    if (a === "saunders" && !b && !d.copy) return ok((await import("./saunders.ts")).setupSaunders(os));
    if (a === "create" && !b) {
      const i = read(z.object({ id: z.string().optional(), name: z.string(), website: z.string().optional() }).strict());
      return ok(os.registry.create({ id: i.id || os.registry.idFor(i.name), name: i.name, ...(i.website ? { website: i.website } : {}) }));
    }
    if (a === "run" && !b) return ok((await d.runNow?.()) ?? { note: "The Business OS runtime is not switched on (IMPEX_BUSINESS_OS=on)." });
    if (a === "rules" && !b) {
      const i = read(z.object({ said: text, business: z.string().max(40).optional() }).strict());
      return ok(os.constitution.add(i.said, { ...(i.business ? { business: i.business } : {}), owner: OWNER }));
    }
    if (a === "rules" && b === "lift") {
      const r = os.constitution.lift(read(z.object({ n: z.number().int() }).strict()).n, OWNER);
      return r ? ok(r) : bad(404, "No active rule with that number.");
    }
    if (!a || !os.registry.get(a)) return bad(404, "No such business.");
    const ctx = os.open(a);
    const now = os.now();
    if (b === "settings") {
      const patch = read(settings);
      const unsafe = patch.enabled ? os.unsafe() : undefined;
      if (unsafe) return bad(409, `Not switched on: ${unsafe}.`);
      const live = patch.dryRun === false && ctx.profile().dryRun;
      return ok(os.registry.update(a, { ...patch, ...(live ? { activation: { at: new Date(now).toISOString(), via: "dashboard" } } : {}) } as never, OWNER));
    }
    if (b === "template") {
      const i = read(z.object({ campaignId: z.number().int().positive(), approve: z.string().max(64).optional() }).strict());
      const provider = d.providers(ctx).marketing;
      if (!provider) return bad(409, "Connect the email marketing provider first.");
      const t = await provider.campaign(i.campaignId);
      const print = fingerprint(t);
      if (i.approve === undefined) return ok({ campaignId: i.campaignId, name: t.name, subject: t.subject, sender: t.sender, html: t.html.slice(0, 100_000), fingerprint: print });
      if (i.approve !== print) return bad(409, "The template changed since you looked at it. Look again before approving.");
      os.registry.update(a, { marketing: { templateCampaignId: i.campaignId, approvedFingerprint: print } } as never, OWNER);
      ctx.db.audit(now, "template_approved", String(i.campaignId), { by: "dashboard" });
      return ok({ approved: true });
    }
    if (b === "approvals") {
      const i = read(z.object({ id: z.string().max(40), approve: z.boolean() }).strict());
      return decideApproval(ctx, i.id, i.approve, "dashboard", now) ? ok({ decided: true }) : bad(404, "That is not waiting any more.");
    }
    if (b === "marketing" && c === "resume") {
      const provider = d.providers(ctx).marketing;
      if (provider) new Marketing(ctx, { provider, policy: os.policy }).resume(now);
      else ctx.db.set("marketing_paused", undefined);
      return ok({ resumed: true });
    }
    if (b === "suppress") {
      const { address } = read(z.object({ address: z.email().max(254) }).strict());
      ctx.crm.suppress(address, "owner", now);
      return ok({ suppressed: true });
    }
    if (b === "import") {
      const csv = read(z.object({ text: z.string().min(5).max(5_000_000) }).strict()).text;
      const header = csv.replace(/^﻿/, "").split(/\r?\n/, 1)[0]!;
      return ok(/(^|,)"?Total"?(,|$)/.test(header) ? { orders: ctx.crm.importOrdersCsv(csv, "store", now) } : { signups: ctx.crm.importSignupsCsv(csv, "form", now) });
    }
    if (b === "brevo-key") {
      const key = read(z.object({ key: z.string().min(20).max(200) }).strict()).key.trim();
      const ref = ctx.profile().integrations.brevo?.secretRef ?? `biz.${a}.brevo-api-key`;
      d.setSecret(ref, key);
      os.registry.update(a, { integrations: { ...ctx.profile().integrations, brevo: { kind: "brevo", secretRef: ref } } });
      return ok({ saved: true });
    }
    return bad(404, "Unknown action.");
  } catch (e) {
    if (e instanceof z.ZodError) return bad(400, e.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
    return bad(400, (e instanceof Error ? e.message : String(e)).slice(0, 300));
  }
}
