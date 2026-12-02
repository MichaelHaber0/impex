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
