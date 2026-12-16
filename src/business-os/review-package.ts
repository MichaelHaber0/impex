// What the owner reviews before any outreach (ADR-0257, directive section 15 and acceptance test 4): the day's researched
// leads as a CHECKED dataset, one-to-one outreach drafts for the ones that passed, and a preview of what the approved
// campaign would send to people who already agreed to hear from the business. Nothing here sends, imports or reserves
// anything: it reads the business's own database and writes, at most, one approval item and one CSV in its own folder.
// Nothing is specific to one company: every word comes from the business's profile and from the prospect's own record.
//
// Researched businesses have no marketing consent in the CRM (src/business-os/crm.ts): IMPEX does not bulk-mail them.
// The drafts are the one-to-one notes the owner may approve and send himself; the campaign preview covers only people
// the existing eligibility rules let the template reach.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { assessSource, hostOf, registrableDomain, type SourceTier } from "../research/credibility.ts";
import { zoned } from "./budget.ts";
import { normEmail, normPhone } from "./crm.ts";
import type { BusinessContext } from "./index.ts";
import { FREE_MAIL, Leads, type Prospect } from "./leads.ts";
import { requestApproval, screenAudience } from "./marketing.ts";
import type { PolicyEngine } from "./policy.ts";

export type RowStatus = "ready" | "needs_review" | "rejected";

export interface DatasetRow {
  id: string;
  name: string;
  website?: string;
  email?: string;
  phone?: string;
  city?: string;
  state?: string;
  segment?: string;
  score: number;
  source: string;
  /** verified: a business address on the business's own domain, read from its site or a registry. */
  contact: "verified" | "unverified" | "missing";
  evidence: string[];
  /** The best publisher among the evidence links, or "none". */
  bestSource: SourceTier | "none";
  /** Why a row needs a look, or is out. */
  flags: string[];
  status: RowStatus;
}

export interface Dataset {
  business: string;
  rows: DatasetRow[];
  counts: { total: number; ready: number; needsReview: number; rejected: number; verifiedContacts: number };
}

const clean = (s: string, max = 80): string => s.replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** Checks the prospects of the business that are still new. Reads only. */
export function buildDataset(ctx: BusinessContext, o: { day?: string; limit?: number } = {}): Dataset {
  const profile = ctx.profile();
  const prospects = new Leads(ctx).list({ status: "new", ...(o.day ? { day: o.day } : {}), limit: o.limit ?? 300 });
  const seenDomain = new Map<string, string>();
  const seenEmail = new Map<string, string>();
  const rows: DatasetRow[] = [];
  for (const p of prospects) {
    const email = normEmail(p.email);
    const domain = p.domain ?? hostOf(p.website ?? "");
    const flags: string[] = [];
    const reject: string[] = [];
    if (domain && profile.data.excludeDomains.some((x) => domain === x || domain.endsWith(`.${x}`))) reject.push("excluded domain");
    if (email && ctx.crm.isSuppressed(email)) reject.push("suppressed (opted out, bounced or complained)");
    if (email && ctx.crm.find({ email })) reject.push("already a customer or signup");
    const dupDomain = domain && !FREE_MAIL.has(domain) ? seenDomain.get(registrableDomain(domain)) : undefined;
    const dupEmail = email ? seenEmail.get(email) : undefined;
    if (dupDomain ?? dupEmail) reject.push(`duplicate of ${dupDomain ?? dupEmail}`);
    if (domain && !FREE_MAIL.has(domain)) seenDomain.set(registrableDomain(domain), clean(p.name));
    if (email) seenEmail.set(email, clean(p.name));

    const emailDomain = email?.split("@")[1];
    let contact: DatasetRow["contact"] = "missing";
    if (email) {
      contact = "unverified";
      if (emailDomain && FREE_MAIL.has(emailDomain)) flags.push("free-mail address: a person, not the business");
      else if (domain && emailDomain && registrableDomain(emailDomain) !== registrableDomain(domain)) flags.push("email domain differs from the website");
      else if (p.verification === "verified") contact = "verified";
      else flags.push("contact not read from the business's own site or a registry");
    } else flags.push(p.phone ? "no email: a call or a visit only" : "no contact details");

    const links = p.evidence.filter((e) => /^https?:\/\//i.test(e));
    const best = links.map((u) => ({ u, c: assessSource(u) })).sort((a, b) => b.c.score - a.c.score)[0];
    if (!p.evidence.length) flags.push("no evidence recorded");
    else if (!links.length) flags.push("evidence is not a link");
    else if (best && best.c.score < 40) flags.push(`only low-credibility evidence (${best.c.tier})`);

    const status: RowStatus = reject.length ? "rejected" : contact === "verified" && !flags.length ? "ready" : "needs_review";
    rows.push({
      id: p.id, name: clean(p.name, 160), ...(p.website ? { website: clean(p.website, 300) } : {}), ...(email ? { email } : {}),
      ...(normPhone(p.phone) ? { phone: normPhone(p.phone)! } : {}), ...(p.city ? { city: clean(p.city) } : {}), ...(p.state ? { state: clean(p.state, 20) } : {}),
      ...(p.segment ? { segment: clean(p.segment) } : {}), score: p.score, source: clean(p.source, 60), contact,
      evidence: p.evidence.map((e) => clean(e, 300)), bestSource: best ? best.c.tier : "none", flags: [...reject, ...flags], status,
    });
  }
  const n = (s: RowStatus) => rows.filter((r) => r.status === s).length;
  return { business: ctx.id, rows, counts: { total: rows.length, ready: n("ready"), needsReview: n("needs_review"), rejected: n("rejected"), verifiedContacts: rows.filter((r) => r.contact === "verified").length } };
}

/** A spreadsheet cell that cannot run as a formula when opened (a name that starts with = + - or @ gets a quote in front). */
const cell = (v: unknown): string => {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function datasetCsv(ds: Dataset): string {
  const head = ["name", "website", "email", "phone", "city", "state", "segment", "score", "contact", "status", "best_source", "flags", "evidence"];
  return [head.join(","), ...ds.rows.map((r) => [r.name, r.website, r.email, r.phone, r.city, r.state, r.segment, r.score, r.contact, r.status, r.bestSource, r.flags.join("; "), r.evidence.join(" | ")].map(cell).join(","))].join("\r\n") + "\r\n";
}

export interface OutreachDraft {
  prospect: string;
  to: string;
  subject: string;
  body: string;
  /** What in the record the draft rests on. */
  basis: string[];
  /** Always "draft": nothing in IMPEX sends it. */
  status: "draft";
}

/**
 * One-to-one notes for the rows that passed every check. Only the business's own words go in (its description, the
 * facts its owner configured, its product names and signature) and what the prospect's record says about them: no
 * invented claim, no price, no promise. The owner reads and sends them, or does not.
 */
export function draftOutreach(ctx: BusinessContext, rows: DatasetRow[]): OutreachDraft[] {
  const p = ctx.profile();
  const product = p.knowledge.products[0]?.name ?? p.name;
  const facts = p.knowledge.facts.slice(0, 2);
  return rows.filter((r) => r.status === "ready" && r.email).map((r) => {
    const host = r.website ? hostOf(r.website) : undefined;
    const lines = [
      `Hello ${r.name} team,`,
      "",
      `I'm writing from ${p.name}.${p.description ? ` ${p.description}` : ""}`,
      ...(facts.length ? ["", ...facts] : []),
      "",
      `We came across ${r.name}${host ? ` through ${host}` : ""}${r.segment ? ` and thought a business like yours (${r.segment}) might be a fit` : ""}. If you would like details, just reply to this email.`,
      "If you would rather not hear from us, reply \"no thanks\" and we will not contact you again.",
      "",
      p.knowledge.signature || p.name,
    ];
    return {
      prospect: r.id, to: r.email!, subject: `${product} for ${r.name}`.slice(0, 120), body: lines.join("\n"),
      basis: [...(r.segment ? [`segment: ${r.segment}`] : []), ...r.evidence.slice(0, 2)], status: "draft" as const,
    };
  });
}

export interface CampaignPreview {
  label: "A" | "B";
  audience: number;
  /** How many the next approved send would reach, by the same rules the send uses. */
  wouldSend: number;
  skipped: Record<string, number>;
  capacityToday: number;
  /** What stops a send today, in the owner's words. Empty: nothing stops it but the owner's approval. */
  blockers: string[];
  /** What only the provider can say, so the preview did not check it: the send does. */
  notChecked: string[];
  /** The settings say the owner approves each send (approval mode, or no standing permission). */
  needsApproval: boolean;
  /** Masked sample of who would get it. */
  sample: string[];
}

const mask = (email: string): string => email.replace(/^(.).*(@.*)$/, "$1***$2");

/** What the next send of day A (people who asked to hear from the business) or B (buyers) would do. Reads only; nothing is reserved or sent. */
export function previewCampaign(ctx: BusinessContext, policy: PolicyEngine, now: number, label: "A" | "B" = "A"): CampaignPreview {
  const p = ctx.profile();
  const m = p.marketing;
  const day = zoned(now, p.timezone);
  const blockers: string[] = [];
  if (!p.enabled) blockers.push(`${p.name} is switched off`);
  if (!m.templateCampaignId || !m.approvedFingerprint) blockers.push("the owner has not approved a template campaign");
  if (ctx.db.get("marketing_paused")) blockers.push("marketing is paused after a deliverability problem");
  if (!p.permissions["marketing.send"]) blockers.push("no standing permission to send marketing");
  if (p.dryRun) blockers.push("dry run: a real provider is not used until the owner activates the business");
  // The same rules the send asks (only a refusal is written to the audit, as it would be for the send).
  for (const [kind, tool] of [["marketing.send", "campaign_send"], ["marketing.import", "contact_import"]] as const) {
    const verdict = policy.decide({ business: ctx.id, kind, tool, input: { label }, risk: "consequential", origin: "worker" }, "deny");
    if (verdict.decision === "deny") blockers.push(verdict.reason.replace(/\s+/g, " ").slice(0, 200));
  }
  // As Marketing.capacity: the daily limit left, less the reserve for customers, then the per-run and 300 caps.
  const capacity = Math.max(0, Math.min(m.dailyLimit - ctx.db.used(day, "sends") - m.reserveForCustomers, m.maxPerRun, 300));
  const segs = ctx.crm.segments(now);
  const audience = label === "A" ? segs.prospective : segs.buyers;
  const skipped: Record<string, number> = {};
  const { chosen } = screenAudience(ctx, policy, audience, { capacity, now, templateKey: (m.approvedFingerprint ?? "").slice(0, 16), skip: (why) => { skipped[why] = (skipped[why] ?? 0) + 1; } });
  return {
    label, audience: audience.length, wouldSend: chosen.length, skipped, capacityToday: capacity, blockers,
    notChecked: ["that the template at the email provider is still the one the owner approved", "the provider's remaining credits", "which addresses the provider already blocks"],
    needsApproval: p.mode !== "autonomous" || !p.permissions["marketing.send"],
    sample: chosen.slice(0, 5).map((c) => mask(c.email!)),
  };
}

/** Puts the drafts in the owner's approval list (idempotent per day and content). Approving it sends nothing: it records that the owner read them. */
export function submitForReview(ctx: BusinessContext, ds: Dataset, drafts: OutreachDraft[], now: number): string {
  const p = ctx.profile();
  const day = zoned(now, p.timezone);
  // The key follows the TEXT as well as the people: changed drafts are a new item, never a stale yes or no.
  const digest = createHash("sha256").update(drafts.map((d) => `${d.prospect}\n${d.subject}\n${d.body}`).sort().join("\u0000")).digest("hex").slice(0, 12);
  return requestApproval(ctx, {
    key: `outreach-review:${day}:${digest}`, kind: "outreach.review",
    summary: `Review ${drafts.length} outreach draft${drafts.length === 1 ? "" : "s"} for ${p.name} (nothing is sent)`,
    payload: { day, ready: ds.counts.ready, needsReview: ds.counts.needsReview, rejected: ds.counts.rejected, prospects: drafts.map((d) => d.prospect).slice(0, 300), samples: drafts.slice(0, 5).map((d) => ({ to: d.to, subject: d.subject, body: d.body.slice(0, 1200) })) },
    reason: "Researched businesses have not agreed to marketing email; these are one-to-one drafts for the owner to read and send himself",
  }, now);
}

/** Writes the checked dataset where the business keeps its files and returns the path. */
export function saveDataset(ctx: BusinessContext, ds: Dataset, now: number): string {
  const dir = path.join(ctx.dir, "exports");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `leads-${zoned(now, ctx.profile().timezone)}.csv`);
  fs.writeFileSync(file, datasetCsv(ds), "utf8");
  return file;
}

export function reviewText(ctx: BusinessContext, ds: Dataset, drafts: OutreachDraft[], preview: CampaignPreview): string {
  const p = ctx.profile();
  const c = ds.counts;
  const top = ds.rows.filter((r) => r.status === "ready").slice(0, 8).map((r) => `- ${r.name} (${r.segment ?? "no segment"}, score ${r.score}, ${r.email}) — evidence: ${r.bestSource}`);
  const flagged = ds.rows.filter((r) => r.status !== "ready").slice(0, 6).map((r) => `- ${r.name}: ${r.flags.join("; ") || "needs a look"}`);
  return [
    `${p.name}: ${c.total} researched lead${c.total === 1 ? "" : "s"}. ${c.ready} ready (verified business address, evidence, no flags), ${c.needsReview} need a look, ${c.rejected} out (excluded, suppressed, a customer already, or a duplicate).`,
    ...(top.length ? ["Ready:", ...top] : []),
    ...(flagged.length ? ["Needs a look or out:", ...flagged] : []),
    `${drafts.length} one-to-one outreach draft${drafts.length === 1 ? "" : "s"} prepared. They are drafts: nothing has been sent, and researched businesses are not added to any email campaign.`,
    `Approved-template campaign (day ${preview.label}): it would reach ${preview.wouldSend} of ${preview.audience} people who agreed to hear from ${p.name}, within a capacity of ${preview.capacityToday} today.${preview.blockers.length ? ` Not sending today: ${preview.blockers.join("; ")}.` : ""} Not checked here: ${preview.notChecked.join("; ")}.${preview.needsApproval ? " Each send waits for the owner's yes." : ""}`,
  ].join("\n");
}
