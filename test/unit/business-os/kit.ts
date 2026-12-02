// Shared pieces for the Business OS tests (ADR-0091). Everything here is synthetic: no real customer, no real
// provider, no network. Names and addresses are made up (example.com and .test domains).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BusinessDb } from "../../../src/business-os/db.ts";
import { profileSchema, type BusinessProfile, type OwnerProof, type ProfileInput } from "../../../src/business-os/registry.ts";

export const tmp = (prefix = "impex-bos-"): string => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
export const DAY = 86_400_000;
export const HOUR = 3_600_000;
/** Wednesday 2026-12-02, 10:00 in New York. */
export const T0 = Date.parse("2026-12-02T15:00:00Z");
export const OWNER: OwnerProof = { via: "cli" };
export const memDb = (): BusinessDb => new BusinessDb(":memory:");

export function profile(over: Partial<Omit<ProfileInput, "createdAt" | "updatedAt">> = {}): BusinessProfile {
  const t = new Date(T0).toISOString();
  return profileSchema.parse({ id: "acme", name: "Acme Linens", website: "https://acme-linens.example.com", createdAt: t, updatedAt: t, ...over });
}

/** A clock a test moves by hand. */
export function clock(start = T0): { now: () => number; set: (t: number) => void; add: (ms: number) => void } {
  let t = start;
  return { now: () => t, set: (v) => { t = v; }, add: (ms) => { t += ms; } };
}

const HEAD = "Date,Name,Email,Phone,Status,Items,Total,Shipping Paid,Promo Codes,Tracking,Ship To,Notes";
export interface CsvOrder { date: string; name?: string; email?: string; phone?: string; status?: string; items?: string; total?: string; shipTo?: string; tracking?: string }
const q = (v: string | undefined) => `"${(v ?? "").replace(/"/g, '""')}"`;
/** The store's order export, in its real column layout, with made-up rows. */
export function ordersCsv(rows: CsvOrder[]): string {
  return [HEAD, ...rows.map((r) => [r.date, r.name ?? "Test Buyer", r.email ?? "", r.phone ?? "", r.status ?? "shipped", r.items ?? "2x Bamboo Sheet Set - Case of 12 — Queen", r.total ?? "$240.00", "$20.00", "", r.tracking ?? "", r.shipTo ?? "1 Main St, Austin, TX 78701", ""].map(q).join(","))].join("\r\n") + "\r\n";
}
export function signupsCsv(rows: Array<{ date: string; phone?: string; email?: string; name?: string }>): string {
  return ["Date,Phone,Email,Name", ...rows.map((r) => [r.date, r.phone ?? "", r.email ?? "", r.name ?? ""].map(q).join(","))].join("\r\n") + "\r\n";
}

// A whole business on mocks: registered, switched on by the "owner", with the approved template's fingerprint.
import { createBusinessOs, type BusinessOs, type BusinessContext } from "../../../src/business-os/index.ts";
import { Marketing, MockMarketing, fingerprint } from "../../../src/business-os/marketing.ts";
import { Leads, type LeadCandidate } from "../../../src/business-os/leads.ts";

export interface World { os: BusinessOs; ctx: BusinessContext; mock: MockMarketing; marketing: Marketing; leads: Leads; clk: ReturnType<typeof clock>; notes: Array<{ text: string; critical: boolean }>; dataDir: string }
export function world(o: { id?: string; mode?: "advisory" | "approval" | "autonomous"; permissions?: Record<string, boolean>; historical?: boolean; os?: BusinessOs; marketing?: Record<string, unknown>; start?: number } = {}): World {
  const clk = clock(o.start ?? T0);
  const dataDir = o.os?.dataDir ?? tmp();
  const os = o.os ?? createBusinessOs({ dataDir, now: clk.now });
  const id = o.id ?? "acme";
  const mock = new MockMarketing();
  os.registry.create({
    id, name: id === "acme" ? "Acme Linens" : `${id[0]!.toUpperCase()}${id.slice(1)} Co`, website: `https://${id}-linens.example.com`,
    leads: { segments: [{ name: "hotels", keywords: ["hotel", "motel", "inn"], points: 40 }, { name: "rentals", keywords: ["vacation rental", "airbnb"], points: 30 }], negativeKeywords: ["casino"], markets: ["Austin TX", "Dallas TX"], minScore: 50, targetPerDay: 300 },
    knowledge: { facts: ["Orders ship within 3 business days.", "The minimum order is 1 case.", "Returns are accepted within 30 days."], products: [{ sku: "BS-Q", name: "Bamboo Sheet Set", priceCents: 24_000, unit: "case of 12", sizes: ["Queen", "King"] }], signature: "Acme Linens Sales" },
  });
  os.registry.update(id, {
    enabled: true, mode: o.mode ?? "autonomous",
    permissions: o.permissions ?? { "leads.discover": true, "crm.write": true, "marketing.import": true, "marketing.send": true, "support.reply": true, "followup.send": true, "orders.sync": true },
    data: { historicalAuthorized: o.historical ?? true },
    marketing: { provider: "mock", templateCampaignId: 1, approvedFingerprint: fingerprint(mock.template), ...(o.marketing ?? {}) },
  } as never, OWNER);
  const ctx = os.open(id);
  const notes: Array<{ text: string; critical: boolean }> = [];
  const marketing = new Marketing(ctx, { provider: mock, policy: os.policy, notify: (text, critical) => notes.push({ text, critical }) });
  return { os, ctx, mock, marketing, leads: new Leads(ctx), clk, notes, dataDir };
}

/** n opted-in signups (synthetic), the newest last. */
export function addSignups(w: World, n: number, prefix = "buyer", optIn = true): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const email = `${prefix}${i}@inn${i}.example.com`;
    w.ctx.crm.addSignup({ email, name: `Buyer ${i}`, at: T0 - (n - i) * 60_000, source: "form", optIn }, T0);
    out.push(email);
  }
  return out;
}

export const hotel = (i: number, over: Partial<LeadCandidate> = {}): LeadCandidate => ({
  name: `Lone Star Hotel ${i}`, website: `https://lonestar${i}.example.com`, email: `gm@lonestar${i}.example.com`, phone: `512555${String(1000 + i).slice(-4)}`,
  city: "Austin", state: "TX", description: "Independent hotel with 80 rooms; purchasing replaces sheet sets twice a year.", evidence: [`https://lonestar${i}.example.com/about`, "state hotel registry"], verified: true, ...over,
});
