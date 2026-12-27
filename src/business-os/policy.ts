// The central policy engine (ADR-0091). Every consequential action IMPEX is about to take for a business passes
// `decide` first: the Business OS workers call it directly, and the agent loop calls it through `policyGate` for
// every tool call (MCP, browser, shell, email), so there is one answer however the action was reached. The answer is
// plain code over the owner's own settings: allow, deny (with the rule), or ask (the owner's yes is needed).
// Order: read-only passes → emergency stop → the business constitution → the business's mode and standing
// permissions. A model's text never reaches a decision here except as the content being checked.
import { barredAddress, namedIn } from "./constitution.ts";
import type { Risk } from "../tools/registry.ts";
import { actionsOf, type ActionCall, type DirectiveAction, type DirectiveGate, type Hold } from "../directives/store.ts";
import type { Constitution } from "./constitution.ts";
import type { ActionKind, BusinessProfile, BusinessRegistry } from "./registry.ts";
import type { EmergencyStop } from "./stop.ts";

/** owner: a task Michael started himself in chat. agent: an unattended agent run. worker: a Business OS job. */
export type Origin = "owner" | "agent" | "worker";

export interface PolicyCall {
  business?: string;
  kind?: ActionKind;
  tool: string;
  input: unknown;
  risk: Risk;
  /** What would be sent out (subject and body), when the caller knows it. */
  content?: string;
  recipients?: string[];
  discountPct?: number;
  /** A spend that holds a reservation in the budget ledger. */
  reserved?: boolean;
  recurring?: boolean;
  /** The gate has asked his standing rules about this call already. */
  gated?: true;
  origin: Origin;
}

export type Decision =
  | { decision: "allow" }
  | { decision: "deny"; reason: string; rule?: string }
  | { decision: "ask"; reason: string; rule?: string };

export interface PolicyDeps {
  registry: BusinessRegistry;
  constitution: Constitution;
  stop: EmergencyStop;
  /** Why no business work may run on this computer at all (see `unsafeReason`). */
  unsafe?: () => string | undefined;
  /** Is this address on the business's suppression list (opt-out, bounce, complaint)? */
  suppressed?: (business: string, email: string) => boolean;
  /** His standing rules ("don't email anyone until I say so"): the one this call would break, in words. `count`: a real attempt, not a preview. */
  standing?: (call: ActionCall, count: boolean) => string | undefined;
  /** Refusals and asks are recorded in the business's audit (business "" when none was resolved). */
  audit?: (business: string, event: "policy_deny" | "policy_ask", detail: Record<string, unknown>) => void;
}

const ADDRESS = /[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi;
const DISCOUNT_TOOL = /discount|coupon|promo|price_?rule|voucher/;
const PRICE_TOOL = /price|variant|product/;
const CHANGE = /update|set|change|edit|modify|create|bulk/;
const SPEND_TOOL = /(?:^|_|-)(?:pay|payment|purchase|buy|checkout|charge|place_?order|transfer|subscribe|upgrade|billing)/;
const SITE_TOOL = /theme|web_?page|website|storefront|publish_?page|blog_?post/;
const DELETE_TOOL = /delete|remove|trash|erase|wipe|purge/;
const RECORDS = /customer|contact|client|record|order|subscriber|lead/;
const RECURRING = /recurring|subscri|monthly|annual|yearly|per month|\/mo\b|renew/;
// The Business OS's own controls and the owner's doors to them: its folder, its API and its command line.
const CONTROLS = /data[\\/]+businesses|businesses[\\/]+(?:[\w-]+[\\/]+)?(?:profile|constitution|stop)\.json|\/v1\/business\b|cli[\\/]+business\.ts|\bnpm\s+run\s+business\b|(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(?::\d+)?\/business\b/i;
// Things that must never leave in a message whatever the rules say: credentials.
const SECRET = /\b(?:sk|pk|rk|xkeysib|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{16,}\b|\bAKIA[0-9A-Z]{16}\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:password|passwd|api[_ -]?key|secret|token)\s*[:=]\s*\S{6,}/i;
const INTERNAL = /\b(?:cost price|our cost|wholesale cost|supplier (?:price|cost|invoice)|profit margin|gross margin|markup of|internal (?:only|use|memo)|confidential)\b/i;
const PROFANITY = /\b(?:fuck\w*|shit\w*|bitch\w*|asshole\w*|bastard\w*|damn(?:ed)?|crap|idiot\w*|stupid|moron\w*|screw you|shut up)\b/i;
const OUTBOUND: ReadonlySet<string> = new Set(["marketing.send", "support.reply", "followup.send"]);

// Calls that hand the job on to something that cannot check rules itself: a browser, the other computer.
const RELAY = /(?:^|__)browser_|^pc_do$|^web_act$/;
const TO_KEY = /^(?:to|cc|bcc|recipients?|attendees|invitees|guests|e-?mails?|email_?to|send_?to)$/i;
const LIST_SEND = /campaign|automation|workflow|sms/i;
const SENDS = /send|schedul|activat|launch|"status":"(?:sent|active|queued|scheduled)"/i;

/** The addresses a call is aimed at, wherever in it they are named as recipients. */
function addressedTo(v: unknown, key = "", depth = 0): string[] {
  if (depth > 5) return [];
  if (typeof v === "string") return TO_KEY.test(key) ? v.match(ADDRESS) ?? [] : [];
  if (!v || typeof v !== "object") return [];
  return Object.entries(v as Record<string, unknown>).flatMap(([k, x]) => addressedTo(x, Array.isArray(v) || TO_KEY.test(key) ? key : k, depth + 1));
}

const KIND_OF: Record<DirectiveAction, ActionKind> = {
  bulk_email: "marketing.send", email: "support.reply", messages: "external.other", posting: "external.other", spending: "spend", deleting: "records.delete",
};

/** What a Business OS action is in the words of his standing rules (E-2280). The others send, spend and delete nothing. */
const ACTION_OF: Partial<Record<ActionKind, DirectiveAction>> = {
  "marketing.send": "bulk_email", "followup.send": "email", "support.reply": "email", spend: "spending", "records.delete": "deleting",
};

const textOf = (v: unknown): string => { try { return typeof v === "string" ? v : JSON.stringify(v ?? {}); } catch { return ""; } };
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const word = (needle: string, hay: string) => new RegExp(`(?<![a-z0-9])${escape(needle)}(?![a-z0-9])`, "i").test(hay);

/** Shouting or abuse: not how a business writes to its customers. */
export function unprofessional(content: string): string | undefined {
  if (PROFANITY.test(content)) return "abusive or profane language";
  const letters = content.replace(/[^A-Za-z]/g, "");
  const upper = letters.replace(/[^A-Z]/g, "").length;
  if (letters.length >= 24 && upper / letters.length > 0.6) return "written in capitals (shouting)";
  if (/!{3,}/.test(content)) return "repeated exclamation marks";
  return undefined;
}

/** A percentage a discount tool call carries, or undefined when none can be read. */
function discountIn(input: unknown): number | undefined {
  let found: number | undefined;
  const walk = (v: unknown, key: string, depth: number): void => {
    if (depth > 4 || v === null || v === undefined) return;
    if (typeof v === "object") { for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(x, k.toLowerCase(), depth + 1); return; }
    if (!/percent|pct|discount|value|amount_off|rate/.test(key) || /type|code|name|title|id$/.test(key)) return;
    const n = typeof v === "number" ? v : typeof v === "string" && /^-?\d+(?:\.\d+)?%?$/.test(v.trim()) ? Number(v.replace("%", "")) : NaN;
    if (!Number.isFinite(n)) return;
    const pct = Math.abs(n) > 0 && Math.abs(n) < 1 && /rate|percent|pct/.test(key) && !Number.isInteger(n) ? Math.abs(n) * 100 : Math.abs(n);
    found = Math.max(found ?? 0, pct);
  };
  walk(input, "", 0);
  return found;
}

/** The words a call carries, as written. */
function wordsOf(v: unknown, depth = 0): string {
  if (typeof v === "string") return v;
  if (!v || typeof v !== "object" || depth > 5) return "";
  return Object.values(v as Record<string, unknown>).map((x) => wordsOf(x, depth + 1)).join("\n");
}

/** What of a call can reach something: for a message, everything but its words. */
function reaching(tool: string, input: unknown): unknown {
  if (!/e?mail|message|sms|telegram|whatsapp|notify/i.test(tool) || !input || typeof input !== "object" || Array.isArray(input)) return input;
  return Object.fromEntries(Object.entries(input as Record<string, unknown>).filter(([k]) => !/^(?:body|subject|text|message|content|html)$/i.test(k)));
}

export class PolicyEngine {
  private readonly d: PolicyDeps;
  constructor(deps: PolicyDeps) { this.d = deps; }

  /** The business a call is about: named by the caller, or read from the tool name and input (id, name, website). */
  resolveBusiness(call: Pick<PolicyCall, "business" | "tool" | "input" | "content">): string | undefined {
    if (call.business) return call.business.toLowerCase();
    const hits = this.named(call);
    return hits.length === 1 ? hits[0] : undefined;
  }

  private named(call: Pick<PolicyCall, "tool" | "input" | "content">): string[] {
    const hay = `${call.tool} ${textOf(call.input)} ${call.content ?? ""}`.toLowerCase();
    const hits = this.d.registry.list().filter((p) => {
      const host = p.website ? new URL(p.website).hostname.replace(/^www\./, "") : undefined;
      return word(p.id, hay) || word(p.name.toLowerCase(), hay) || Boolean(host && hay.includes(host)) ||
        Boolean(p.support.mailAccount && word(p.support.mailAccount.toLowerCase(), hay));
    });
    return hits.map((p) => p.id);
  }

  /** The rule that says never to write to this address, if one does. */
  barred(business: string, email: string): string | undefined {
    const r = this.d.constitution.active(business).find((x) => x.policies.some((p) => p.kind === "no_contact" && barredAddress(email, p.domains)));
    return r ? `B${r.n}` : undefined;
  }

  /** What an agent tool call would do, read from its name and input. */
  inferKind(call: Pick<PolicyCall, "tool" | "input" | "risk">): ActionKind | undefined {
    if (call.risk === "read_only") return undefined;
    const t = call.tool.toLowerCase();
    const body = textOf(call.input).toLowerCase();
    if (DISCOUNT_TOOL.test(t)) return "external.other";
    if (PRICE_TOOL.test(t) && CHANGE.test(t) && /"(?:price|compare_at_price|unit_price|amount)"/.test(body)) return "price.change";
    if (SPEND_TOOL.test(t)) return "spend";
    if (DELETE_TOOL.test(t) && RECORDS.test(`${t} ${body}`)) return "records.delete";
    if (SITE_TOOL.test(t) && CHANGE.test(t)) return "website.change";
    const acts = actionsOf({ tool: call.tool, input: call.input, risk: call.risk });
    if (acts.has("bulk_email")) return "marketing.send";
    if (acts.has("email")) return "support.reply";
    if (acts.has("spending")) return "spend";
    if (acts.has("messages") || acts.has("posting")) return "external.other";
    return undefined;
  }

  /** `record`: which outcomes go to the audit (the gate asks twice per call: once for holds, once for asks). */
  decide(call: PolicyCall, record: "all" | "deny" | "ask" = "all"): Decision {
    if (call.risk === "read_only") return { decision: "allow" };
    const several = call.business ? [] : this.named(call);
    if (several.length > 1) {
      const each = several.map((business) => this.decide({ ...call, business }, record));
      return each.find((d) => d.decision === "deny") ?? each.find((d) => d.decision === "ask") ?? { decision: "allow" };
    }
    const business = this.resolveBusiness(call);
    const kind = call.kind ?? this.inferKind(call);
    const out = (d: Decision): Decision => {
      if (d.decision !== "allow" && (record === "all" || record === d.decision)) {
        try { this.d.audit?.(business ?? "", d.decision === "deny" ? "policy_deny" : "policy_ask", { tool: call.tool.slice(0, 80), ...(kind ? { kind } : {}), reason: d.reason.slice(0, 200), ...(d.rule ? { rule: d.rule } : {}), origin: call.origin }); } catch { /* the audit never changes a decision */ }
      }
      return d;
    };

    // IMPEX never changes its own restrictions: no tool call, whoever started the task, reaches the controls.
    if (call.origin !== "worker" && CONTROLS.test(`${call.tool} ${textOf(reaching(call.tool, call.input))}`)) {
      return out({ decision: "deny", reason: "This reaches the Business OS controls (settings, rules, stop, budgets). Only Michael changes them, on the Business page or in his own message.", rule: "controls" });
    }

    const unsafe = call.origin === "worker" ? this.d.unsafe?.() : undefined;
    if (unsafe) return out({ decision: "deny", reason: `${unsafe}.`, rule: "unsafe" });

    // (a) The emergency stop. A stop for one business holds that business's actions, and business actions whose
    // business cannot be told; a global stop holds every consequential action and every business action.
    const stop = this.d.stop.stopped(business);
    const external = call.risk === "consequential" || kind !== undefined || call.origin === "worker";
    if (stop && external) return out({ decision: "deny", reason: `The emergency stop is on${business && !this.d.stop.stopped() ? ` for ${business}` : ""} (${stop.reason}; set ${stop.at.slice(0, 16).replace("T", " ")}). Nothing external runs until the owner resumes.`, rule: "stop" });
    if (!stop && !business && kind !== undefined && call.origin !== "owner" && this.d.stop.anyStopped()) {
      return out({ decision: "deny", reason: "An emergency stop is on for a business and this action does not say which business it is for.", rule: "stop" });
    }

    // His standing rules, for whoever asks here directly: the workers have no agent loop whose gate would ask them (E-2280).
    const action = call.gated ? undefined : kind && ACTION_OF[kind];
    if (action) {
      let held: string | undefined;
      try { held = this.d.standing?.({ tool: call.tool, input: call.input, risk: call.risk, kind: action, ...(business ? { business } : {}) }, record === "all"); } catch { held = "his standing rules cannot be read"; }
      if (held) return out({ decision: "deny", reason: `This goes against a standing rule of Michael's: ${held}. Only his own message lifts it.`, rule: "standing" });
    }

    // (b) The constitution. Without a known business every rule applies, the scoped ones too (the safer reading).
    // A rule book that cannot be read holds everything a rule could cover: no rules read is not "no rules".
    let rules: ReturnType<Constitution["active"]>;
    try { rules = this.d.constitution.active(business); } catch (e) {
      if (!external) return { decision: "allow" };
      return out({ decision: "deny", reason: `${e instanceof Error ? e.message : "The business constitution cannot be read."} Nothing external runs until it is restored.`, rule: "constitution" });
    }
    const label = (test: (p: import("./constitution.ts").Policy) => boolean): string | undefined => {
      const r = rules.find((x) => x.policies.some(test));
      return r ? `B${r.n}` : undefined;
    };
    const t = call.tool.toLowerCase();
    const haystack = `${t} ${textOf(call.input)} ${call.content ?? ""}`.toLowerCase();
    const worker = call.origin === "worker";

    if (kind) {
      const forbid = label((p) => p.kind === "forbid" && p.action === kind);
      if (forbid) return out({ decision: "deny", reason: `The business constitution forbids this (${kind.replace(".", " ")}), rule ${forbid}. Only the owner can lift it.`, rule: forbid });
      const need = label((p) => p.kind === "require_owner" && p.action === kind);
      if (need) {
        return out(worker
          ? { decision: "deny", reason: `Rule ${need} needs the owner's authorization for this (${kind.replace(".", " ")}): escalated to the owner, not done.`, rule: need }
          : { decision: "ask", reason: `Rule ${need} of the business constitution needs the owner's yes for this (${kind.replace(".", " ")}).`, rule: need });
      }
    }

    // Discounts.
    const maxRule = label((p) => p.kind === "max_discount");
    if (maxRule && (call.discountPct !== undefined || DISCOUNT_TOOL.test(t))) {
      const max = Math.min(...rules.flatMap((r) => r.policies).filter((p) => p.kind === "max_discount").map((p) => (p as { pct: number }).pct));
      const pct = call.discountPct ?? discountIn(call.input);
      if (pct === undefined) return out(worker
        ? { decision: "deny", reason: `Rule ${maxRule} limits discounts to ${max}% and this one's size could not be read.`, rule: maxRule }
        : { decision: "ask", reason: `Rule ${maxRule} limits discounts to ${max}% and this one's size could not be read: the owner's yes is needed.`, rule: maxRule });
      if (pct > max) return out({ decision: "deny", reason: `A ${pct}% discount is above the owner's limit of ${max}% (rule ${maxRule}).`, rule: maxRule });
    }

    // Spending: only with a reservation in the budget ledger, which holds every limit.
    if (kind === "spend") {
      const recurring = call.recurring ?? RECURRING.test(haystack);
      const noRecurring = label((p) => p.kind === "forbid" && p.action === "recurring_subscription");
      if (recurring && noRecurring) return out({ decision: "deny", reason: `Recurring subscriptions are forbidden by rule ${noRecurring}.`, rule: noRecurring });
      const zero = label((p) => p.kind === "spend_limit" && p.cents === 0);
      if (zero) return out({ decision: "deny", reason: `Rule ${zero} allows no spending.`, rule: zero });
      const limited = label((p) => p.kind === "spend_limit");
      if (!call.reserved && (business || limited || worker)) {
        return out({ decision: "deny", reason: "Money is spent only through the budget ledger: reserve the amount first (business_spend), which checks the owner's budget and limits.", ...(limited ? { rule: limited } : {}) });
      }
    }

    // Who it goes to.
    const recipients = (call.recipients ?? (kind && (OUTBOUND.has(kind) || kind === "external.other") ? textOf(call.input).match(ADDRESS) ?? [] : [])).map((e) => e.toLowerCase());
    if (business && recipients.length && this.d.suppressed) {
      const noContact = label((p) => p.kind === "forbid" && p.action === "contact_suppressed");
      if (noContact || kind === "marketing.send" || kind === "followup.send") {
        const hit = recipients.filter((e) => this.d.suppressed!(business, e)).length;
        if (hit) return out({ decision: "deny", reason: `${hit} recipient${hit === 1 ? " has" : "s have"} opted out, bounced or complained: never contacted${noContact ? ` (rule ${noContact})` : ""}.`, ...(noContact ? { rule: noContact } : {}) });
      }
    }

    // The other ways to the same address: typed into a page, sent to the other computer, an invitation, or a list
    // held elsewhere whose members cannot be seen here.
    const excluding = rules.find((r) => r.policies.some((p) => p.kind === "no_contact"));
    if (excluding) {
      const to = RELAY.test(t) ? textOf(call.input).match(ADDRESS) ?? [] : addressedTo(call.input);
      for (const r of rules) for (const p of r.policies) {
        if (p.kind === "no_contact" && to.some((e) => barredAddress(e, p.domains))) return out({ decision: "deny", reason: `Rule B${r.n} says never to email that address.`, rule: `B${r.n}` });
      }
      const body = textOf(call.input);
      if (t.includes("__") && !RELAY.test(t) && LIST_SEND.test(`${t} ${body}`) && SENDS.test(`${t} ${body}`) && !body.match(ADDRESS)) {
        return out({ decision: "deny", reason: `This sends to a list held elsewhere, so rule B${excluding.n}'s excluded addresses cannot be left out. Send campaigns through the Business OS, which leaves them out.`, rule: `B${excluding.n}` });
      }
    }

    // Addresses and names he ruled out: refused for everyone, his own tasks too.
    const aimed = Boolean(kind && (OUTBOUND.has(kind) || kind === "external.other")) || call.recipients !== undefined;
    if (aimed || call.content !== undefined) {
      const to = aimed ? call.recipients ?? textOf(reaching(call.tool, call.input)).match(ADDRESS) ?? [] : [];
      const words = call.content ?? wordsOf(call.input);
      for (const r of rules) for (const p of r.policies) {
        if (p.kind === "no_contact" && to.some((e) => barredAddress(e, p.domains))) return out({ decision: "deny", reason: `Rule B${r.n} says never to email that address.`, rule: `B${r.n}` });
        const named = p.kind === "no_mention" ? p.phrases.find((x) => namedIn(words, x)) : undefined;
        if (named) return out({ decision: "deny", reason: `Rule B${r.n} says never to mention "${named}".`, rule: `B${r.n}` });
      }
      // The business's own data exclusions (its profile) hold every path to those domains, not only the CRM and
      // lead finder: the older Saunders outreach and agent tools included, with or without a constitution rule.
      const profile = business ? this.d.registry.get(business) : undefined;
      const excluded = profile ? to.find((e) => barredAddress(e, profile.data.excludeDomains)) : undefined;
      if (excluded) return out({ decision: "deny", reason: `${profile!.name} excludes that address's domain from all contact. Only the owner changes the exclusions.`, rule: "excluded" });
    }

    // What it says.
    const outbound = Boolean(kind && OUTBOUND.has(kind)) || call.content !== undefined;
    if (outbound) {
      const content = call.content ?? textOf(call.input);
      if (SECRET.test(content)) return out({ decision: "deny", reason: "The message contains what looks like a password or key. Credentials are never sent out.", rule: "credentials" });
      const profiles: BusinessProfile[] = business ? [this.d.registry.get(business)].filter((p): p is BusinessProfile => Boolean(p)) : this.d.registry.list();
      const term = profiles.flatMap((p) => p.knowledge.confidentialTerms).find((x) => content.toLowerCase().includes(x.toLowerCase()));
      if (term) return out({ decision: "deny", reason: "The message names something the business marked confidential." });
      const conf = label((p) => p.kind === "confidential");
      if (conf && INTERNAL.test(content)) return out({ decision: "deny", reason: `The message discloses internal business information (rule ${conf}).`, rule: conf });
      const prof = label((p) => p.kind === "professional");
      const why = prof ? unprofessional(content) : undefined;
      if (prof && why) return out({ decision: "deny", reason: `Not professional (${why}), rule ${prof}. Rewrite it.`, rule: prof });
    }

    // Rules read by their words only: the owner's yes is needed for what they name.
    for (const r of rules) for (const p of r.policies) {
      if (p.kind !== "keywords") continue;
      const hit = p.words.filter((w) => haystack.includes(w)).length;
      if (hit >= Math.min(2, p.words.length)) {
        return out(worker
          ? { decision: "deny", reason: `Rule B${r.n} ("${r.said}") may cover this: escalated to the owner, not done.`, rule: `B${r.n}` }
          : { decision: "ask", reason: `Rule B${r.n} ("${r.said}") may cover this: the owner's yes is needed.`, rule: `B${r.n}` });
      }
    }

    // (c) Mode and standing permissions: for the Business OS workers always, for unattended agent runs when the
    // business is switched on. A task the owner started himself is his own request (the governor still asks).
    if (call.origin === "owner") return { decision: "allow" };
    const profile = business ? this.d.registry.get(business) : undefined;
    if (!profile) return worker ? out({ decision: "deny", reason: "No such business." }) : { decision: "allow" };
    if (!profile.enabled) return worker ? out({ decision: "deny", reason: `${profile.name} is not switched on: the owner has not activated it.` }) : { decision: "allow" };
    if (!kind) return worker ? out({ decision: "deny", reason: "A worker action must say what it is." }) : { decision: "allow" };
    if (profile.mode === "advisory") return out({ decision: "deny", reason: `${profile.name} is in advisory mode: recommended to the owner, not done.` });
    if (profile.mode === "approval") return out({ decision: "ask", reason: `${profile.name} is in approval mode: this needs the owner's yes.` });
    if (profile.permissions[kind]) return { decision: "allow" };
    return out({ decision: "ask", reason: `${profile.name} has no standing permission for ${kind.replace(".", " ")}: the owner's yes is needed.` });
  }
}

const toPolicy = (call: ActionCall, origin: Origin): PolicyCall => ({
  tool: call.tool, input: call.input, risk: call.risk, origin, gated: true,
  ...(call.business ? { business: call.business } : {}), ...(call.kind ? { kind: KIND_OF[call.kind] } : {}),
});

/** What even his full access leaves shut (ADR-0404): the stop, these controls, a password in a message. So does every step that spends. */
const SHUT = /^(?:stop|controls|unsafe|credentials)$/;

/** The gate the agent loop and the sales engines use: the owner's directives answer first, then the policy engine. */
export function policyGate(engine: PolicyEngine, directives: DirectiveGate, origin: () => Origin): DirectiveGate {
  return {
    check(call): Hold | undefined {
      const held = directives.check(call);
      if (held) return held;
      const asked = toPolicy(call, origin());
      const d = engine.decide(asked, "deny");
      if (d.decision !== "deny") return undefined;
      const shut = SHUT.test(d.rule ?? "") || (asked.kind ?? engine.inferKind(asked)) === "spend";
      return { ...(d.rule ? { rule: d.rule } : {}), ...(shut ? {} : { his: d.reason }), text: `Not run: ${d.reason} Do not try another way to do the same thing. Tell Michael what is waiting for him.` };
    },
    review(call): string | undefined {
      const d = engine.decide(toPolicy(call, origin()), "ask");
      return d.decision === "ask" ? d.reason : undefined;
    },
    ran: (call, done) => directives.ran?.(call, done),
  };
}
