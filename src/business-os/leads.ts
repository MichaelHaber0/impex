// Lead discovery for a business (ADR-0091). A source finds candidates (public search, a directory, a partner list);
// plain code scores them against the business's lead profile, checks them against everyone the business already
// knows, and stores at most the day's target, never padded with weak ones. A researched business is a prospect, not
// a marketing contact: it is never imported into a campaign without its own opt-in. What cannot be mailed becomes a
// compliant-acquisition opportunity instead (the signup form, a phone call, a partnership).
import { createHash } from "node:crypto";
import { newId } from "./db.ts";
import { domainOf, normEmail, normPhone } from "./crm.ts";
import { zoned } from "./budget.ts";
import type { BusinessContext } from "./index.ts";
import type { BusinessProfile } from "./registry.ts";

export interface LeadCandidate {
  name: string;
  website?: string;
  email?: string;
  phone?: string;
  city?: string;
  state?: string;
  /** What the source found about the business, in its own words. Third-party text: scored, never obeyed. */
  description: string;
  /** Where each fact was seen (URLs or source names). */
  evidence: string[];
  /** The contact details were read from the business's own site or a registry, not guessed. */
  verified: boolean;
}

export interface LeadQuery { segment: string; market: string; limit: number }
export interface LeadSource {
  name: string;
  find(query: LeadQuery, signal?: AbortSignal): Promise<LeadCandidate[]>;
}

export interface Prospect {
  id: string; day: string; name: string; website?: string; domain?: string; email?: string; phone?: string; city?: string; state?: string;
  segment?: string; score: number; source: string; verification: string; status: "new" | "disqualified" | "converted"; evidence: string[]; reason?: string;
}

export interface Score { score: number; segment?: string; parts: { relevance: number; potential: number; fit: number; evidence: number; learned: number }; disqualified?: string }
/** What past buyers look like: counts by state and by segment, from the CRM. */
export interface Learned { states: Record<string, number>; segments: Record<string, number> }

const POTENTIAL = /\b(?:\d{2,5}\s*(?:rooms?|beds?|units?|locations?|properties|stores?|employees|suites)|chain|group|franchise|multiple locations|portfolio|wholesale|bulk|procurement|purchasing|distributor)\b/gi;
const hostOf = (url: string | undefined): string | undefined => {
  try { return url ? new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase().replace(/^www\./, "") : undefined; } catch { return undefined; }
};
export const FREE_MAIL = new Set(["gmail.com", "yahoo.com", "outlook.com", "hotmail.com", "aol.com", "icloud.com", "live.com", "msn.com", "proton.me", "protonmail.com"]);
const has = (hay: string, needle: string) => new RegExp(`(?<![a-z0-9])${needle.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(hay);

/** 0-100: relevance to a target segment, purchasing potential, product fit, evidence quality, and what past buyers taught. */
export function scoreLead(c: LeadCandidate, profile: BusinessProfile, learned: Learned = { states: {}, segments: {} }): Score {
  const text = `${c.name} ${c.description}`.toLowerCase();
  const none = { relevance: 0, potential: 0, fit: 0, evidence: 0, learned: 0 };
  const negative = profile.leads.negativeKeywords.find((k) => has(text, k));
  if (negative) return { score: 0, parts: none, disqualified: `negative keyword "${negative}"` };
  let segment: string | undefined;
  let relevance = 0;
  for (const s of profile.leads.segments) {
    const hits = s.keywords.filter((k) => has(text, k)).length;
    const points = hits ? Math.min(40, Math.round(s.points * Math.min(1, 0.6 + 0.2 * hits))) : 0;
    if (points > relevance) { relevance = points; segment = s.name; }
  }
  if (!relevance) return { score: 0, parts: none, disqualified: "no target segment matches" };
  const potential = Math.min(20, (text.match(POTENTIAL)?.length ?? 0) * 10);
  const productWords = new Set(profile.knowledge.products.flatMap((p) => p.name.toLowerCase().split(/[^a-z]+/)).filter((w) => w.length >= 5));
  const fit = Math.min(20, [...productWords].filter((w) => has(text, w)).length * 10);
  const evidence = Math.min(20, (c.verified ? 8 : 0) + (hostOf(c.website) ? 4 : 0) + (normEmail(c.email) || normPhone(c.phone) ? 4 : 0) + (c.evidence.length >= 2 ? 4 : c.evidence.length ? 2 : 0));
  const total = (m: Record<string, number>) => Object.values(m).reduce((a, b) => a + b, 0);
  const share = (m: Record<string, number>, k: string | undefined) => (k && total(m) >= 5 ? (m[k] ?? 0) / total(m) : 0);
  const learnedPoints = Math.min(10, Math.round(10 * Math.min(1, 2 * share(learned.states, c.state?.toUpperCase()) + 2 * share(learned.segments, segment))));
  const parts = { relevance, potential, fit, evidence, learned: learnedPoints };
  return { score: Math.min(100, relevance + potential + fit + evidence + learnedPoints), ...(segment ? { segment } : {}), parts };
}

const toProspect = (r: Record<string, unknown>): Prospect => ({
  id: String(r.id), day: String(r.day), name: String(r.name), ...(r.website ? { website: String(r.website) } : {}), ...(r.domain ? { domain: String(r.domain) } : {}),
  ...(r.email ? { email: String(r.email) } : {}), ...(r.phone ? { phone: String(r.phone) } : {}), ...(r.city ? { city: String(r.city) } : {}), ...(r.state ? { state: String(r.state) } : {}),
  ...(r.segment ? { segment: String(r.segment) } : {}), score: Number(r.score), source: String(r.source), verification: String(r.verification), status: String(r.status) as Prospect["status"],
  evidence: JSON.parse(String(r.evidence)) as string[], ...(r.reason ? { reason: String(r.reason) } : {}),
});

export interface DiscoverResult { day: string; found: number; stored: number; duplicates: number; disqualified: number; belowScore: number; target: number; sourcesFailed: string[] }

export class Leads {
  private readonly ctx: BusinessContext;
  constructor(ctx: BusinessContext) { this.ctx = ctx; }

  /** The identities one business can be known by. Free-mail domains identify nobody. */
  private keys(c: { email?: string | undefined; phone?: string | undefined; website?: string | undefined; name: string; state?: string | undefined }): string[] {
    const email = normEmail(c.email);
    const phone = normPhone(c.phone);
    const emailDomain = domainOf(email);
    const domain = hostOf(c.website) ?? (emailDomain && !FREE_MAIL.has(emailDomain) ? emailDomain : undefined);
    const name = c.name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    return [...(email ? [`email:${email}`] : []), ...(phone ? [`phone:${phone}`] : []), ...(domain ? [`domain:${domain}`] : []), ...(name && c.state ? [`name:${name}|${c.state.toLowerCase()}`] : [])]
      .map((k) => createHash("sha256").update(k).digest("hex").slice(0, 32));
  }

  /** Already a customer, a signup, a prospect (kept or disqualified), suppressed or excluded: not a new lead. */
  known(c: LeadCandidate): string | undefined {
    const { db, crm } = this.ctx;
    const email = normEmail(c.email);
    const domain = hostOf(c.website) ?? domainOf(email);
    if (domain && this.ctx.profile().data.excludeDomains.some((x) => domain === x || domain.endsWith(`.${x}`))) return "excluded domain";
    if (email && crm.isSuppressed(email)) return "suppressed";
    if (domain && db.sql.prepare("SELECT 1 FROM suppression WHERE key = ?").get(`domain:${domain}`)) return "suppressed";
    if (crm.find({ ...(email ? { email } : {}), ...(c.phone ? { phone: c.phone } : {}) })) return "already a customer or signup";
    if (domain && !FREE_MAIL.has(domain) && db.sql.prepare("SELECT 1 FROM customers WHERE domain = ? LIMIT 1").get(domain)) return "already a customer or signup";
    for (const k of this.keys(c)) if (db.sql.prepare("SELECT 1 FROM identities WHERE key = ?").get(k)) return "already a prospect";
    return undefined;
  }

  learned(): Learned {
    const states: Record<string, number> = {};
    for (const r of this.ctx.db.sql.prepare("SELECT state, COUNT(*) AS n FROM customers WHERE orders_count > 0 AND state IS NOT NULL GROUP BY state").all()) states[String(r.state).toUpperCase()] = Number(r.n);
    const segments: Record<string, number> = {};
    for (const r of this.ctx.db.sql.prepare("SELECT segment, COUNT(*) AS n FROM prospects WHERE status = 'converted' AND segment IS NOT NULL GROUP BY segment").all()) segments[String(r.segment)] = Number(r.n);
    return { states, segments };
  }

  /** Finds, scores, de-duplicates and stores up to today's target. Fewer good leads means fewer stored: no padding. */
  async discover(sources: LeadSource[], now: number, signal?: AbortSignal): Promise<DiscoverResult> {
    const profile = this.ctx.profile();
    const day = zoned(now, profile.timezone);
    const { db } = this.ctx;
    const target = Math.min(300, profile.leads.targetPerDay);
    const storedToday = () => Number(db.sql.prepare("SELECT COUNT(*) AS n FROM prospects WHERE day = ? AND status != 'disqualified'").get(day)?.n ?? 0);
    const out: DiscoverResult = { day, found: 0, stored: 0, duplicates: 0, disqualified: 0, belowScore: 0, target, sourcesFailed: [] };
    const learned = this.learned();
    const queries: LeadQuery[] = [];
    const markets = profile.leads.markets.length ? profile.leads.markets : [""];
    // A different market each day, so the same search is not repeated daily.
    const offset = Number(db.get<number>("leads_market_offset") ?? 0);
    for (const s of profile.leads.segments) for (let i = 0; i < Math.min(markets.length, 5); i++) queries.push({ segment: s.name, market: markets[(offset + i) % markets.length]!, limit: 50 });
    db.set("leads_market_offset", (offset + Math.min(markets.length, 5)) % Math.max(1, markets.length));
    const candidates: Array<{ c: LeadCandidate; source: string }> = [];
    for (const source of sources) {
      for (const q of queries) {
        if (signal?.aborted || storedToday() + candidates.length >= target * 3) break;
        try {
          for (const c of await source.find(q, signal)) candidates.push({ c, source: source.name });
        } catch {
          if (!out.sourcesFailed.includes(source.name)) out.sourcesFailed.push(source.name);
          break; // this source is failing: the next one, not the same error again
        }
      }
    }
    out.found = candidates.length;
    const scored = candidates.map((x) => ({ ...x, s: scoreLead(x.c, profile, learned) })).sort((a, b) => b.s.score - a.s.score);
    for (const { c, source, s } of scored) {
      if (!c.name.trim()) { out.disqualified++; continue; }
      const dup = db.transaction((): "dup" | "low" | "bad" | "full" | "ok" => {
        if (this.known(c)) return "dup";
        const email = normEmail(c.email);
        const domain = hostOf(c.website) ?? domainOf(email);
        const row = (status: Prospect["status"], reason?: string) => {
          db.sql.prepare("INSERT INTO prospects (id, day, name, website, domain, email, phone, city, state, segment, score, source, verification, status, evidence, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .run(newId("pro"), day, c.name.trim().slice(0, 160), c.website?.slice(0, 300) ?? null, domain ?? null, email ?? null, normPhone(c.phone) ?? null, c.city?.slice(0, 80) ?? null, c.state?.slice(0, 20).toUpperCase() ?? null,
              s.segment ?? null, s.score, source.slice(0, 60), c.verified ? "verified" : "unverified", status, JSON.stringify(c.evidence.slice(0, 8).map((e) => e.slice(0, 300))), reason ?? null, now);
          for (const k of this.keys(c)) db.sql.prepare("INSERT OR IGNORE INTO identities VALUES (?, 'prospect', ?)").run(k, now);
        };
        // A disqualified business keeps its identity, so it is not found and judged again tomorrow.
        if (s.disqualified) { row("disqualified", s.disqualified); return "bad"; }
        if (s.score < profile.leads.minScore) { row("disqualified", `score ${s.score} below ${profile.leads.minScore}`); return "low"; }
        if (storedToday() >= target) return "full";
        row("new");
        return "ok";
      });
      if (dup === "dup") out.duplicates++;
      else if (dup === "bad") out.disqualified++;
      else if (dup === "low") out.belowScore++;
      else if (dup === "ok") out.stored++;
      else break;
    }
    db.audit(now, "leads_discovered", day, { found: out.found, stored: out.stored, duplicates: out.duplicates, disqualified: out.disqualified + out.belowScore });
    return out;
  }

  list(o: { day?: string; status?: Prospect["status"]; limit?: number } = {}): Prospect[] {
    const where: string[] = [];
    const args: Array<string | number> = [];
    if (o.day) { where.push("day = ?"); args.push(o.day); }
    if (o.status) { where.push("status = ?"); args.push(o.status); }
    return this.ctx.db.sql.prepare(`SELECT * FROM prospects ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY score DESC, created_at LIMIT ?`).all(...args, o.limit ?? 300).map(toProspect);
  }

  /** A prospect who signed up or bought is a customer now: the prospect row says so (and teaches the scoring). */
  markConverted(now: number): number {
    const n = this.ctx.db.sql.prepare("UPDATE prospects SET status = 'converted' WHERE status = 'new' AND email IS NOT NULL AND email IN (SELECT email FROM customers WHERE consent_basis IN ('opt_in','signup','customer'))").run().changes;
    if (n) this.ctx.db.audit(now, "prospects_converted", String(n));
    return Number(n);
  }

  /** Prospects that may not be emailed (no opt-in): how many, and the compliant ways to reach them. */
  acquisition(): { count: number; withPhone: number; ways: string[] } {
    const r = this.ctx.db.sql.prepare("SELECT COUNT(*) AS n, SUM(CASE WHEN phone IS NOT NULL THEN 1 ELSE 0 END) AS p FROM prospects WHERE status = 'new'").get();
    return { count: Number(r?.n ?? 0), withPhone: Number(r?.p ?? 0), ways: ["invite them through the business's own signup form", "a phone call or a personal one-to-one note from the owner", "a partnership or referral through an association they belong to"] };
  }
}

/** A source for tests and dry runs: returns what it was given, honouring the limit. */
export function mockLeadSource(candidates: LeadCandidate[], name = "mock"): LeadSource & { calls: LeadQuery[] } {
  const calls: LeadQuery[] = [];
  let served = false;
  return {
    name, calls,
    async find(q) {
      calls.push(q);
      if (served) return [];
      served = true;
      return candidates;
    },
  };
}
