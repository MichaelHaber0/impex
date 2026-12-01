import { z } from "zod";
import { BLOCKED_HOST, FREE_MAIL, hashKey } from "./sales.ts";
import type { SalesHistory } from "./sales-history.ts";

export const segments = {
  bedding: { term: "independent bedding sheets store", points: 21 },
  mattress: { term: "independent mattress store sells sheets", points: 19 },
  decor: { term: "independent home decor linens retailer", points: 14 },
  wholesale: { term: "bedding linen wholesaler distributor", points: 20 },
  discount: { term: "independent discount variety store bedding", points: 15 },
  reseller: { term: "independent reseller bedding linens outlet", points: 16 },
  online: { term: "independent online bed sheets retailer", points: 18 },
  hospitality: { term: "hospitality linen supplier case bedding sheets", points: 16 },
} as const;
export const segmentSchema = z.enum(Object.keys(segments) as [keyof typeof segments, ...(keyof typeof segments)[]]);
export type Segment = keyof typeof segments;
const httpsUrl = z.url({ protocol: /^https$/ });
const NON_BED_LINENS = /\b(?:animal|farm|poultry|horse|pet|livestock|reptile|hamster|rabbit|rodent|coop|stall) bedding\b/gi;
export const humanBeddingText = (text: string) => text.replace(NON_BED_LINENS, ' ');
const emailSchema = z.email().max(254).transform((value) => value.toLowerCase());
const stateSchema = z.string().regex(/^[A-Z]{2}$/);

export const prospectSchema = z.object({
  name: z.string().trim().min(2).max(160),
  website: httpsUrl.max(600),
  source: httpsUrl.max(600),
  contactSource: httpsUrl.max(600),
  locationSource: httpsUrl.max(600).optional(),
  city: z.string().trim().min(2).max(100),
  state: stateSchema,
  category: segmentSchema,
  email: emailSchema.optional(),
  phone: z.string().regex(/^\d{10}$/).optional(),
  productEvidence: z.string().min(5).max(300),
  identityEvidence: z.string().min(3).max(300),
  locationEvidence: z.string().min(3).max(300),
  bulkEvidence: z.string().min(3).max(300).optional(),
  independenceEvidence: z.string().min(3).max(200).optional(),
}).strict();
export type Prospect = z.infer<typeof prospectSchema>;

export const BEDDING = /\b(?:bed sheets?|sheet sets?|bed(?:ding| linen)|duvets?|comforters?|bed blankets?|bamboo sheets?|bed pillows?|pillowcases?|sheets? (?:and|&) (?:bed )?pillows?)\b/i;
export const canonicalHost = (url: string) => new URL(url).hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
export const emailKey = (email: string) => hashKey("email:" + email.toLowerCase());

export type Learning = Partial<Record<string, { n: number; profitCents: number }>>;

export function qualify(input: unknown, history?: SalesHistory, learning: Learning = {}) {
  const parsed = prospectSchema.safeParse(input);
  if (!parsed.success) return { score: 0, reason: "missing or invalid first-party evidence" } as const;
  const prospect = parsed.data;
  const host = canonicalHost(prospect.website);
  const emailHost = prospect.email?.split("@")[1];
  if (host === "saunderswholesale.com" || BLOCKED_HOST.test(host) || host !== canonicalHost(prospect.source) ||
    host !== canonicalHost(prospect.contactSource) || (prospect.locationSource && host !== canonicalHost(prospect.locationSource)) || (!prospect.phone && !prospect.email) ||
    (emailHost && emailHost !== host && !emailHost.endsWith("." + host) && !FREE_MAIL.test(prospect.email!))) {
    return { score: 0, reason: "unverified business domain or public contact" } as const;
  }
  if (!BEDDING.test(humanBeddingText(prospect.productEvidence))) return { score: 0, reason: "no first-party bedding evidence" } as const;
  const geo = history?.states[prospect.state]?.buyers ?? 0;
  const signals = [
    ["category fit", segments[prospect.category].points],
    ["first-party bedding assortment", 29],
    ["business and location evidence", 12],
    ["published contact", prospect.email && prospect.phone ? 9 : 6],
    ["case, wholesale or purchasing evidence", prospect.bulkEvidence ? 15 : 0],
    ["independent operation evidence", prospect.independenceEvidence ? 6 : 0],
    ["fulfilled buyers in state", Math.min(8, Math.round(2 * Math.log2(1 + geo)))],
  ] as const;
  const adaptive = [prospect.category, prospect.state, prospect.category + "/" + prospect.state].reduce((sum, key) => {
    const segment = learning[key];
    return sum + (segment && segment.n >= 10 ? Math.max(-3, Math.min(3, Math.round(segment.profitCents / (segment.n + 12) / 2_500))) : 0);
  }, 0);
  const score = Math.max(0, Math.min(100, signals.reduce((sum, [, value]) => sum + value, adaptive)));
  const keys = ["site:" + host, "business:" + hashKey(prospect.name.toLowerCase().replace(/[^a-z0-9]+/g, "") + "/" + prospect.city.toLowerCase() + "/" + prospect.state)];
  if (prospect.email) keys.push(emailKey(prospect.email));
  if (prospect.phone) keys.push(hashKey("phone:" + prospect.phone));
  return { score, prospect, keys, signals, adaptive } as const;
}

export const consentSchema = z.object({
  email: emailSchema,
  consentId: z.string().min(8).max(200),
  source: httpsUrl.max(600),
  verifiedAt: z.iso.datetime({ offset: true }),
  marketingEmail: z.literal(true),
  doubleOptIn: z.literal(true),
  revoked: z.boolean(),
}).strict();
export type Consent = z.infer<typeof consentSchema>;
export function eligible(consent: Consent, now: number, trustedOrigin: string): boolean {
  const age = now - Date.parse(consent.verifiedAt);
  return !consent.revoked && new URL(consent.source).origin === trustedOrigin && age >= 0 && age <= 730 * 86_400_000 &&
    !/^(?:info|support|sales|contact|admin|hello|noreply|no-reply)@/i.test(consent.email);
}

