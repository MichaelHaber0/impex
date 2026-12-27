// The permanent business constitution (ADR-0091): the owner's rules in his own words, compiled by plain code into
// policies the policy engine enforces before every consequential action. Kept in data/businesses/constitution.json,
// so a rule outlives conversations, restarts, model changes, compaction, sub-agents and software updates (code
// tools never write data/). Only an OwnerProof adds or lifts a rule; there is no edit: a change is a lift plus a new
// rule, so the history stays. A rule plain code cannot fully read becomes a "keywords" policy: actions that touch
// what it names need the owner's yes (the safer reading), and everything else keeps running.
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { renameRetry } from "../shared/fs-retry.ts";
import { hideContacts } from "../shared/hide-contacts.ts";
import { readOwn } from "../shared/own-files.ts";
import type { ActionKind, OwnerProof } from "./registry.ts";

export type Period = "transaction" | "day" | "week" | "month";
export type Policy =
  | { kind: "spend_limit"; period: Period; cents: number }
  | { kind: "max_discount"; pct: number }
  /** Never written to: whole addresses (`a@b.com`), domains (`b.com`) or a name within a domain (`b`). */
  | { kind: "no_contact"; domains: string[] }
  /** Never named in anything sent. */
  | { kind: "no_mention"; phrases: string[] }
  | { kind: "forbid"; action: ActionKind | "recurring_subscription" | "contact_suppressed" }
  | { kind: "require_owner"; action: ActionKind }
  | { kind: "confidential" }
  | { kind: "professional" }
  | { kind: "keywords"; words: string[] };

export interface Rule {
  id: string;
  n: number;
  said: string;
  /** Lower-case business id; absent = every business. */
  business?: string;
  policies: Policy[];
  /** False when part of the rule was read by keywords only (the safer reading). */
  exact: boolean;
  status: "active" | "lifted";
  createdAt: string;
  by: string;
  liftedAt?: string;
  liftedBy?: string;
}

const NEG = /\b(?:never(?![ -]*mind\b)|don'?t|dont|do not|must not|mustn'?t|no|not allowed to|forbid(?:den)?|prohibit(?:ed)?)\b/i;
const MODAL = /\b(?:never(?![ -]*mind\b)|don'?t|dont|do not|must not|mustn'?t|always|only|must|not allowed|no more than|at most|forbid|prohibit)\b/i;
const MONEY = String.raw`\$\s?([\d,]+(?:\.\d{1,2})?)|([\d,]+(?:\.\d{1,2})?)\s*(?:dollars|usd)`;
const PERIOD = /\b(?:per|a|an|each|every|\/)\s*(month|day|week|transaction|purchase|order|payment)\b|\b(monthly|daily|weekly)\b/i;
const STOP = new Set("never always only must dont don't do not the a an any to of for and or with without our my your their customers customer business businesses anything everything about more than less from into onto that this these those them they it its be is are was were".split(" "));

// A ban with a condition on it is not a flat ban: it stays with the keyword reading, which asks him.
const CONDITION = /\b(?:unless|until|without|except)\b/i;
const WRITES = /\b(?:send|e-?mail|contact|message|write|reply)\w*\b/i;
const ADDRESSED = /(?<!\bfrom )(?<![\w.+-])((?:[\w.+-]+)?@[a-z0-9-]+(?:\.[a-z0-9-]+)*|(?:[a-z0-9-]+\.)+(?:com|net|org|io|co|biz|us|shop|store|info))(?![\w-])/gi;
const NAMING = /\b(?:mention(?:ing)?|name[- ]?drop(?:ping)?|refer(?:ring)? to|talk(?:ing)? about|bring(?:ing)? up)\s+(.+)$/i;
const NAME = /^(?:"[^"]{3,60}"|[A-Z][\w'&.-]+(?:\s+(?:(?:&|of)\s+)?[A-Z0-9][\w'&.-]*)*)$/;

/** The addresses a rule bars from being written to. */
function bannedAddresses(t: string): string[] {
  if (!NEG.test(t) || CONDITION.test(t) || !WRITES.test(t)) return [];
  return [...new Set([...t.matchAll(ADDRESSED)].map((m) => m[1]!.toLowerCase().replace(/^@/, "")))];
}

/** The names a rule bars from being mentioned: only when they read as names (capitals or quotes), never a topic. */
function bannedNames(t: string): string[] {
  if (!NEG.test(t) || CONDITION.test(t) || t === t.toUpperCase()) return [];
  const said = NAMING.exec(t.replace(/[.!\s]+$/, ""));
  if (!said) return [];
  const target = said[1]!.replace(/\s+(?:to|in|with|at|on|when|anywhere|ever)\b[^A-Z"]*$/, "");
  const parts = target.split(/\s*,\s*(?:(?:or|and|nor)\s+)?|\s+(?:or|and|nor)\s+/).map((x) => x.replace(/^(?:the|our|a)\s+/i, "").trim()).filter(Boolean);
  return parts.length && parts.every((x) => NAME.test(x)) ? parts.map((x) => x.replace(/^"|"$/g, "")) : [];
}

const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const barredAddress = (email: string, domains: string[]): boolean => {
  const e = email.toLowerCase();
  const host = e.slice(e.lastIndexOf("@") + 1);
  return domains.some((d) => (d.includes("@") ? e === d : d.includes(".") ? host === d || host.endsWith(`.${d}`) : host.split(".").includes(d)));
};
/** Whether a text names the phrase, however it is spaced ("Mustang Group", "mustanggroup", "mustang-group"). */
export const namedIn = (text: string, phrase: string): boolean =>
  new RegExp(`(?<![a-z0-9])${phrase.split(/\s+/).map(literal).join("[\\s_.-]*")}(?![a-z0-9])`, "i").test(text);

/** A rule saved before the reader knew these bans was kept as keywords: it is read again from his own words. */
function reread(r: Rule): Rule {
  if (r.exact || typeof r.said !== "string") return r;
  const read = compileRule(r.said);
  return read.policies.some((p) => p.kind === "no_contact" || p.kind === "no_mention") ? { ...r, policies: read.policies, exact: read.exact } : r;
}

const toCents = (m: RegExpMatchArray): number => Math.round(Number((m[1] ?? m[2] ?? "0").replace(/,/g, "")) * 100);
const periodOf = (text: string): Period => {
  const m = PERIOD.exec(text);
  const p = (m?.[1] ?? m?.[2] ?? "month").toLowerCase();
  if (/^(day|daily)$/.test(p)) return "day";
  if (/^(week|weekly)$/.test(p)) return "week";
  if (/^(transaction|purchase|order|payment)$/.test(p)) return "transaction";
  return "month";
};

// Where one instruction ends and the next begins: only before a word that opens a new one.
const CLAUSE = /(?:[;.]\s+|,?\s+\b(?:and|but)\b\s+|,\s+)(?=(?:(?:also|please)\s+)?(?:never|don'?t|dont|do not|must not|always|only|you must|no more than)\b)/i;
const clauses = (said: string): string[] => said.replace(/\s+/g, " ").trim().split(CLAUSE).filter((c) => c.trim());

/** The clauses of a rule that plain code cannot read exactly: the directive reader is shown them too. */
export const unreadClauses = (said: string): string[] => clauses(said).filter((c) => !compileClause(c).exact);

/** Reads a rule, clause by clause. `policies` empty and `exact` false means it is not a rule at all (no "never/always/only..."). */
export function compileRule(said: string): { policies: Policy[]; exact: boolean } {
  const policies: Policy[] = [];
  let exact = true;
  let spending = false;
  for (const clause of clauses(said)) {
    let read = compileClause(clause);
    // "…and never more than $1,000 a month" carries on about spending.
    const amount = clause.match(new RegExp(MONEY, "i"));
    if (!read.exact && spending && amount && /\b(?:more than|over|above|exceed(?:ing)?|at most|up to|maximum|max)\b/i.test(clause)) {
      read = { policies: [{ kind: "spend_limit", period: periodOf(clause), cents: toCents(amount) }], exact: true };
    }
    spending = read.policies.some((p) => p.kind === "spend_limit") || (spending && !read.policies.length);
    policies.push(...read.policies);
    if (!read.exact) exact = false;
  }
  return { policies, exact: exact && policies.length > 0 };
}

function compileClause(said: string): { policies: Policy[]; exact: boolean } {
  const t = said.replace(/\s+/g, " ").trim();
  const lower = t.toLowerCase();
  if (!MODAL.test(t)) return { policies: [], exact: false };
  const out: Policy[] = [];
  let covered = false;
  const money = new RegExp(MONEY, "i");

  if (/\bspend(?:ing)?\b|\bbudget\b|\bpurchases?\b.*\$|\bbuy\b.*\$/i.test(t)) {
    const amount = t.match(money);
    if (amount && /\b(?:more than|over|above|exceed(?:ing)?|in excess of|at most|up to|no more than|maximum|max|budget|limit)\b/i.test(t)) {
      out.push({ kind: "spend_limit", period: periodOf(t), cents: toCents(amount) });
      covered = true;
    } else if (NEG.test(t) && /\bspend(?:ing)?\b/i.test(t)) {
      out.push({ kind: "spend_limit", period: "month", cents: 0 });
      covered = true;
    }
  }
  if (/\bdiscounts?\b|%\s*off\b/i.test(t)) {
    const pct = /(\d{1,3}(?:\.\d+)?)\s*(?:%|percent)/i.exec(t);
    out.push({ kind: "max_discount", pct: pct ? Math.min(100, Number(pct[1])) : 0 });
    covered = true;
  }
  if (/\b(?:change|modify|alter|edit|update|raise|lower|adjust|set)\b[^.]*\bprices?\b|\bprices?\b[^.]*\bchang/i.test(t) && NEG.test(t)) {
    out.push({ kind: "forbid", action: "price.change" });
    covered = true;
  }
  if (/\b(?:recurring|subscriptions?|subscribe to)\b/i.test(t) && NEG.test(t) && !/\bunsubscrib/i.test(t)) {
    out.push({ kind: "forbid", action: "recurring_subscription" });
    covered = true;
  }
  if (/\b(?:unsubscribed|opted[- ]out|opt[- ]outs?|unsubscribes?)\b/i.test(t)) {
    out.push({ kind: "forbid", action: "contact_suppressed" });
    covered = true;
  }
  if (/\b(?:disclose|share|reveal|leak|give out|expose)\b/i.test(t) && /\b(?:confidential|private|internal|secret|sensitive)\b/i.test(t)) {
    out.push({ kind: "confidential" });
    covered = true;
  }
  if (/\b(?:professional(?:ly)?|polite(?:ly)?|courteous(?:ly)?|respectful(?:ly)?)\b/i.test(t)) {
    out.push({ kind: "professional" });
    covered = true;
  }
  if (/\b(?:delete|remove|erase|wipe|purge)\b/i.test(t) && /\b(?:customers?|clients?|records?|contacts?|data|orders?)\b/i.test(t)) {
    out.push(/\bwithout\b[^.]*\b(?:authori[sz]ation|permission|approval|asking|consent)\b/i.test(t)
      ? { kind: "require_owner", action: "records.delete" } : { kind: "forbid", action: "records.delete" });
    covered = true;
  }
  if (/\b(?:website|site|store ?front|web ?page)\b/i.test(t) && /\b(?:change|edit|modify|update|publish)\b/i.test(t) && NEG.test(t)) {
    out.push({ kind: "forbid", action: "website.change" });
    covered = true;
  }
  const names = bannedNames(t);
  if (names.length) { out.push({ kind: "no_mention", phrases: names }); covered = true; }
  const addresses = bannedAddresses(t);
  if (addresses.length) { out.push({ kind: "no_contact", domains: addresses }); covered = true; }
  if (!covered) {
    const words = [...new Set(lower.replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((w) => w.length >= 4 && !STOP.has(w)))].slice(0, 8);
    if (words.length) out.push({ kind: "keywords", words });
  }
  return { policies: out, exact: covered };
}

export const describePolicy = (p: Policy): string => {
  switch (p.kind) {
    case "spend_limit": return p.cents === 0 ? "no spending" : `spending at most $${(p.cents / 100).toFixed(2)} per ${p.period}`;
    case "max_discount": return p.pct === 0 ? "no discounts" : `discounts of at most ${p.pct}%`;
    case "forbid": return `never: ${p.action.replace(/[._]/g, " ")}`;
    case "require_owner": return `owner's yes needed for: ${p.action.replace(/[._]/g, " ")}`;
    case "no_contact": return `never email: ${p.domains.map((d) => (d.includes("@") ? d : `@${d}`)).join(", ")}`;
    case "no_mention": return `never mention: ${p.phrases.join(", ")}`;
    case "confidential": return "no confidential business information in anything sent out";
    case "professional": return "professional tone in everything sent to customers";
    case "keywords": return `owner's yes needed for actions about: ${p.words.join(", ")}`;
  }
};

/** A rule, or what is said about it, without the names and addresses it is about (E-93): the way any model may read it. */
export const withoutNames = (r: Rule, text = r.said): string =>
  hideContacts(text, r.policies.flatMap((p) => (p.kind === "no_contact" ? p.domains : p.kind === "no_mention" ? p.phrases : [])));

export class Constitution {
  private readonly file: string;
  private readonly now: () => number;
  constructor(dataDir: string, now: () => number = Date.now) {
    this.file = path.join(dataDir, "businesses", "constitution.json");
    this.now = now;
  }

  // Read from disk every time: the dashboard, the chat and the workers share it, and a sync may bring the other copy.
  // No file: no rules yet. A file that cannot be read is an error, never an empty rule book: the callers fail closed.
  private load(): Rule[] {
    let text: string;
    try { text = readOwn(this.file).toString("utf8"); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw new Error(`The business constitution cannot be read (${(e as Error).message}).`);
    }
    try {
      const doc = JSON.parse(text) as { rules?: Rule[] };
      if (!doc || !Array.isArray(doc.rules)) throw new Error("no rules list");
      return doc.rules.filter((r) => r && typeof r.id === "string" && Array.isArray(r.policies)).map(reread);
    } catch (e) {
      throw new Error(`The business constitution cannot be read (${(e as Error).message}). Restore data/businesses/constitution.json from a backup.`);
    }
  }

  private save(rules: Rule[]): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify({ rules }, null, 2), { encoding: "utf8", mode: 0o600 });
    renameRetry(`${this.file}.tmp`, this.file);
  }

  list(): Rule[] { return this.load().sort((a, b) => a.n - b.n); }

  /** The rules in force for a business (its own and the ones for every business). */
  active(business?: string): Rule[] {
    return this.list().filter((r) => r.status === "active" && (!r.business || !business || r.business === business));
  }

  /** The owner adds a rule in his own words. A sentence that is not a rule ("hello") is refused. */
  add(said: string, o: { business?: string; owner: OwnerProof }): Rule {
    if (!o.owner) throw new Error("Only the owner can add a rule to the business constitution.");
    const text = said.replace(/\s+/g, " ").trim().slice(0, 400);
    const { policies, exact } = compileRule(text);
    if (!policies.length) throw new Error("That is not a rule: say what must never or always happen (for example \"Never offer discounts above 10%\").");
    const rules = this.load();
    const same = rules.find((r) => r.status === "active" && r.said === text && (r.business ?? "") === (o.business ?? ""));
    if (same) return same;
    const rule: Rule = {
      id: `r_${randomBytes(4).toString("hex")}`, n: rules.reduce((m, r) => Math.max(m, r.n), 0) + 1, said: text,
      ...(o.business ? { business: o.business.toLowerCase() } : {}), policies, exact, status: "active",
      createdAt: new Date(this.now()).toISOString(), by: o.owner.via,
    };
    this.save([...rules, rule]);
    return rule;
  }

  lift(n: number, owner: OwnerProof): Rule | undefined {
    if (!owner) throw new Error("Only the owner can lift a rule of the business constitution.");
    const rules = this.load();
    const r = rules.find((x) => x.n === n && x.status === "active");
    if (!r) return undefined;
    Object.assign(r, { status: "lifted", liftedAt: new Date(this.now()).toISOString(), liftedBy: owner.via });
    this.save(rules);
    return r;
  }

  /** The tightest value of each kind for a business: what the budget and the discount checks use. */
  limits(business: string): { spend: Partial<Record<Period, number>>; maxDiscountPct?: number; forbids: Set<string>; requireOwner: Set<string>; confidential: boolean; professional: boolean; keywords: Array<{ rule: Rule; words: string[] }> } {
    const spend: Partial<Record<Period, number>> = {};
    let maxDiscountPct: number | undefined;
    const forbids = new Set<string>();
    const requireOwner = new Set<string>();
    const keywords: Array<{ rule: Rule; words: string[] }> = [];
    let confidential = false;
    let professional = false;
    for (const r of this.active(business)) {
      for (const p of r.policies) {
        if (p.kind === "spend_limit") spend[p.period] = Math.min(spend[p.period] ?? Infinity, p.cents);
        else if (p.kind === "max_discount") maxDiscountPct = Math.min(maxDiscountPct ?? Infinity, p.pct);
        else if (p.kind === "forbid") forbids.add(p.action);
        else if (p.kind === "require_owner") requireOwner.add(p.action);
        else if (p.kind === "confidential") confidential = true;
        else if (p.kind === "professional") professional = true;
        else if (p.kind === "keywords") keywords.push({ rule: r, words: p.words });
      }
    }
    return { spend, ...(maxDiscountPct !== undefined ? { maxDiscountPct } : {}), forbids, requireOwner, confidential, professional, keywords };
  }

  /** `full`: with the names and addresses the rules are about, for a conversation that holds private data already (E-93). */
  promptBlock(full = true): string {
    let act: Rule[];
    try { act = this.active(); } catch {
      return "The owner's business constitution cannot be read right now, so code holds every external business action. Tell Michael: data/businesses/constitution.json needs restoring from a backup.";
    }
    if (!act.length) return "";
    return ["The owner's business constitution. Code enforces it before every action; only his own message changes it:",
      ...act.map((r) => {
        const show = (t: string) => (full ? t : withoutNames(r, t));
        return `- rule B${r.n}${r.business ? ` (${r.business})` : ""}: "${show(r.said)}" → ${r.policies.map((p) => show(describePolicy(p))).join("; ")}`;
      })].join("\n");
  }
}

// A rule is an instruction: it opens with the modal ("Never ...", "Please don't ...", "For Saunders, always ..."),
// so "I never said to change prices" and "The site never offers discounts, right" are not rules.
const OPENS = /^(?:(?:impex|please|ok(?:ay)?|hey|(?:new |business )?rule|from now on|going forward|for [\w' -]{2,40}?)[,:]?\s+)*(?:never|don'?t|dont|do not|always|only|you must|must not|no more than)\b/i;

/** Should the owner's chat message be read as a constitution rule (the business rules the directive reader would
 *  over-read or not know)? "Never spend money" stays with the directive reader, which holds all spending. */
export function constitutionRuleIn(text: string): boolean {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t || t.length > 400 || /\?\s*$/.test(t) || !OPENS.test(t)) return false;
  const { policies } = compileRule(t);
  return policies.some((p) => p.kind === "spend_limit" && p.cents > 0 || p.kind === "max_discount" || p.kind === "confidential" ||
    p.kind === "professional" || p.kind === "require_owner" || p.kind === "forbid" || p.kind === "no_contact" || p.kind === "no_mention");
}
