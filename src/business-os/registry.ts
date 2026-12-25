// The businesses IMPEX operates (ADR-0091). Each one is a profile (identity, objectives, mode, standing permissions,
// budget, schedules, data rules, lead profile, knowledge) plus its own folder: data/businesses/<id>/ with its database,
// constitution and backups. Nothing here is specific to one company: Saunders Wholesale is a profile (saunders.ts).
// Profiles change only through `update`, and the fields that grant authority (mode, permissions, budget, dryRun,
// data authorization) change only with an OwnerProof: the owner's own message, the signed-in dashboard or the local CLI.
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { renameRetry } from "../shared/fs-retry.ts";
import { readOwn } from "../shared/own-files.ts";

export const MODES = ["advisory", "approval", "autonomous"] as const;
export type Mode = (typeof MODES)[number];

/** What a standing permission covers. Each one is off until the owner turns it on. */
export const ACTION_KINDS = [
  "leads.discover", "crm.write", "marketing.import", "marketing.send", "support.reply", "followup.send", "orders.sync", "spend",
  "website.change", "price.change", "records.delete", "external.other",
] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

/** Who is changing a protected setting. Only these three are the owner; a model, an email or a page never is. */
export type OwnerProof = { via: "message"; said: string } | { via: "dashboard" } | { via: "cli" };

const slug = z.string().regex(/^[a-z][a-z0-9-]{1,39}$/);
const cents = z.number().int().min(0).max(100_000_000);
const segment = z.object({ name: z.string().min(1).max(40), keywords: z.array(z.string().min(2).max(60)).max(30), points: z.number().int().min(0).max(40) });
const product = z.object({ sku: z.string().min(1).max(80), name: z.string().min(1).max(160), priceCents: cents.optional(), unit: z.string().max(80).optional(), sizes: z.array(z.string().max(30)).max(12).default([]) });

/** A time zone name the clock accepts (Intl throws a RangeError on any other, including ""). */
function knownTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return name.length > 0;
  } catch {
    return false;
  }
}

export const profileSchema = z.object({
  id: slug,
  name: z.string().min(2).max(120),
  website: z.url({ protocol: /^https$/ }).optional(),
  description: z.string().max(1000).default(""),
  objectives: z.array(z.string().min(3).max(200)).max(20).default([]),
  enabled: z.boolean().default(false),
  mode: z.enum(MODES).default("advisory"),
  /** Mock providers only: the default, and what development and tests use. Turning it off is the owner's activation. */
  dryRun: z.boolean().default(true),
  /** Checked when written: every day count, quiet hour and the Saturday reply hold read the clock in it. */
  timezone: z.string().refine(knownTimeZone, "an IANA time zone, such as America/New_York").default("America/New_York"),
  permissions: z.partialRecord(z.enum(ACTION_KINDS), z.boolean()).default({}),
  budget: z.object({
    monthlyCents: cents.default(0), dailyCents: cents.default(0), perTransactionCents: cents.default(0),
    categories: z.array(z.string().min(2).max(40)).max(20).default([]), merchants: z.array(z.string().min(2).max(80)).max(50).default([]),
    recurringAllowed: z.boolean().default(false),
  }).default({ monthlyCents: 0, dailyCents: 0, perTransactionCents: 0, categories: [], merchants: [], recurringAllowed: false }),
  schedules: z.object({
    cycleHour: z.number().int().min(0).max(23).default(10), reportHour: z.number().int().min(0).max(23).default(8),
    improveHour: z.number().int().min(0).max(23).default(18), orderSyncMinutes: z.number().int().min(5).max(1440).default(30),
    inboxMinutes: z.number().int().min(5).max(1440).default(15), cycle: z.boolean().default(true), report: z.boolean().default(true),
    improve: z.boolean().default(true), orderSync: z.boolean().default(true), inbox: z.boolean().default(true),
  }).default({ cycleHour: 10, reportHour: 8, improveHour: 18, orderSyncMinutes: 30, inboxMinutes: 15, cycle: true, report: true, improve: true, orderSync: true, inbox: true }),
  marketing: z.object({
    provider: z.enum(["none", "mock", "brevo"]).default("none"),
    templateCampaignId: z.number().int().positive().optional(),
    /** sha256 of the template's subject, sender and HTML as the owner approved it; a changed template is not sent. */
    approvedFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    dailyLimit: z.number().int().min(1).max(100_000).default(300),
    reserveForCustomers: z.number().int().min(0).max(1000).default(20),
    maxPerRun: z.number().int().min(1).max(100_000).default(300),
    cooldownDays: z.number().int().min(1).max(365).default(30),
    minGapDays: z.number().int().min(0).max(90).default(7),
    bounceRateStop: z.number().min(0).max(1).default(0.05),
    complaintStop: z.number().int().min(1).max(100).default(1),
  }).default({ provider: "none", dailyLimit: 300, reserveForCustomers: 20, maxPerRun: 300, cooldownDays: 30, minGapDays: 7, bounceRateStop: 0.05, complaintStop: 1 }),
  data: z.object({
    excludeDomains: z.array(z.string().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/)).max(200).default([]),
    /** The owner confirmed historical customers and signups may receive this business's marketing (spec §6). */
    historicalAuthorized: z.boolean().default(false),
    defaultReorderDays: z.number().int().min(7).max(730).default(60),
  }).default({ excludeDomains: [], historicalAuthorized: false, defaultReorderDays: 60 }),
  leads: z.object({
    targetPerDay: z.number().int().min(0).max(300).default(300),
    minScore: z.number().int().min(0).max(100).default(60),
    segments: z.array(segment).max(20).default([]),
    negativeKeywords: z.array(z.string().min(2).max(60)).max(60).default([]),
    markets: z.array(z.string().min(2).max(80)).max(500).default([]),
  }).default({ targetPerDay: 300, minScore: 60, segments: [], negativeKeywords: [], markets: [] }),
  support: z.object({
    mailAccount: z.string().max(40).optional(),
    replyPerDay: z.number().int().min(0).max(500).default(50),
  }).default({ replyPerDay: 50 }),
  knowledge: z.object({
    facts: z.array(z.string().min(3).max(400)).max(100).default([]),
    products: z.array(product).max(200).default([]),
    confidentialTerms: z.array(z.string().min(2).max(80)).max(100).default([]),
    signature: z.string().max(400).default(""),
  }).default({ facts: [], products: [], confidentialTerms: [], signature: "" }),
  integrations: z.record(z.string().regex(/^[a-z][a-z0-9_-]{1,30}$/), z.object({
    kind: z.string().max(40), secretRef: z.string().max(120).optional(), note: z.string().max(300).optional(),
  })).default({}),
  activation: z.object({ at: z.string(), via: z.string() }).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type BusinessProfile = z.infer<typeof profileSchema>;
export type ProfileInput = z.input<typeof profileSchema>;

/** Settings that grant authority: changed only with an OwnerProof. */
const PROTECTED_FIELDS = ["mode", "permissions", "budget", "dryRun", "enabled", "data", "marketing", "activation"] as const;

export const secretName = (business: string, name: string): string => `biz.${business}.${name}`;

/** A business may read only its own credentials: `biz.<its id>.*`. */
export function ownsSecret(business: string, ref: string): boolean {
  if (!ref.startsWith(`biz.${business}.`)) return false;
  const name = ref.slice(business.length + 5);
  return /^[a-z0-9][a-z0-9_-]{0,60}$/.test(name);
}

export class BusinessRegistry {
  readonly root: string;
  private readonly now: () => number;
  constructor(dataDir: string, now: () => number = Date.now) {
    this.root = path.join(dataDir, "businesses");
    this.now = now;
  }

  dir(id: string): string {
    const parsed = slug.safeParse(id);
    if (!parsed.success) throw new Error(`Not a business id: ${JSON.stringify(id).slice(0, 60)}`);
    const dir = path.join(this.root, parsed.data);
    if (path.relative(this.root, dir).startsWith("..")) throw new Error("Business folder outside the businesses root");
    return dir;
  }

  private file(id: string): string { return path.join(this.dir(id), "profile.json"); }

  list(): BusinessProfile[] {
    let names: string[] = [];
    try { names = fs.readdirSync(this.root); } catch { return []; }
    return names.filter((n) => slug.safeParse(n).success).map((n) => this.get(n)).filter((p): p is BusinessProfile => Boolean(p)).sort((a, b) => a.id.localeCompare(b.id));
  }

  get(id: string): BusinessProfile | undefined {
    try {
      return profileSchema.parse(JSON.parse(readOwn(this.file(id)).toString("utf8")));
    } catch {
      return undefined;
    }
  }

  private write(p: BusinessProfile): BusinessProfile {
    const file = this.file(p.id);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(p, null, 2), { encoding: "utf8", mode: 0o600 });
    renameRetry(`${file}.tmp`, file);
    return p;
  }

  /** A new business starts safe whatever the input says: disabled, advisory, dry run, no permissions, $0. */
  /** A free id for a new business, made from its name ("Blue Door Bakery" -> "blue-door-bakery", "-2" when taken). */
  idFor(name: string): string {
    const base = name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/^[^a-z]+/, "").slice(0, 34).replace(/-+$/, "") || "business";
    const root = base.length >= 2 ? base : `${base}-biz`;
    for (let n = 1; n < 1000; n++) {
      const id = n === 1 ? root : `${root}-${n}`;
      if (!this.get(id)) return id;
    }
    throw new Error("Could not find a free id for that name.");
  }

  create(input: Omit<ProfileInput, "createdAt" | "updatedAt">): BusinessProfile {
    const id = slug.parse(input.id);
    if (this.get(id)) throw new Error(`A business with id "${id}" already exists.`);
    const t = new Date(this.now()).toISOString();
    const p = profileSchema.parse({ ...input, enabled: false, mode: "advisory", dryRun: true, permissions: {}, budget: undefined, activation: undefined, createdAt: t, updatedAt: t });
    for (const [name, integ] of Object.entries(p.integrations)) {
      if (integ.secretRef && !ownsSecret(id, integ.secretRef)) throw new Error(`Integration ${name}: a business's credentials must be named ${secretName(id, "...")}.`);
    }
    return this.write(p);
  }

  /** Changes a profile. Protected fields need the owner. */
  update(id: string, patch: Partial<Omit<ProfileInput, "id" | "createdAt" | "updatedAt">>, owner?: OwnerProof): BusinessProfile {
    const current = this.get(id);
    if (!current) throw new Error(`No business "${id}".`);
    const touched = PROTECTED_FIELDS.filter((f) => f in patch);
    if (touched.length && !owner) throw new Error(`Only the owner can change ${touched.join(", ")} for ${current.name}.`);
    // Sections merge one level deep: a patch of { budget: { monthlyCents } } keeps the other budget fields.
    const merged: Record<string, unknown> = { ...current };
    for (const [k, v] of Object.entries(patch)) {
      const cur = (current as Record<string, unknown>)[k];
      merged[k] = v && cur && typeof v === "object" && typeof cur === "object" && !Array.isArray(v) && !Array.isArray(cur) && k !== "integrations"
        ? { ...(cur as Record<string, unknown>), ...(v as Record<string, unknown>) } : v;
    }
    const next = profileSchema.parse({ ...merged, id: current.id, createdAt: current.createdAt, updatedAt: new Date(this.now()).toISOString() });
    for (const [name, integ] of Object.entries(next.integrations)) {
      if (integ.secretRef && !ownsSecret(id, integ.secretRef)) throw new Error(`Integration ${name}: a business's credentials must be named ${secretName(id, "...")}.`);
    }
    return this.write(next);
  }
}
