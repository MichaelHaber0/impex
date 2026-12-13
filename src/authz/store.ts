// Standing authorizations (ADR-0244, owner directive 2026-12-13 section 21): Michael says once "you may send the Saunders
// follow-ups for the next week" and the missions that need it stop asking. Each one has a scope (what kind of action),
// a subject (which mission or scheduled task, or everywhere for the harmless scopes), limits (uses a day, uses in all,
// an end time), and an audit trail. It can be revoked at any time by his words.
//
// What this is NOT: a way around anything. Spending and deleting are never grantable (the $0 rule, and an undo that
// does not exist); a bulk send is never covered (the standing rules and playbooks keep it); his standing rules, the
// emergency stop and the business constitution are checked before this is asked; a task that read outside text
// (tainted) loses it, exactly as it loses a grant. It is created only from his own words in an attended message (see
// tools.ts), never by a scheduled run, a page, an email or a model's own idea.
import path from "node:path";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import { actionsOf, type ActionCall } from "../directives/store.ts";

/** What can be authorized. Reading needs nothing (read-only calls never ask), so it is not a scope. */
export const SCOPES = ["create_artifacts", "edit_files", "install_dependencies", "run_code", "send_communications", "publish", "deploy", "access_accounts"] as const;
export type Scope = (typeof SCOPES)[number];
/** Never grantable: money (the $0 rule) and deleting (nothing undoes it). */
export const REFUSED_SCOPES = ["spend", "delete"] as const;

export const SCOPE_WORDS: Record<Scope, string> = {
  create_artifacts: "creating documents, images and other new files",
  edit_files: "editing files",
  install_dependencies: "installing dependencies",
  run_code: "running code and commands",
  send_communications: "sending messages and email (never a bulk send)",
  publish: "publishing and posting",
  deploy: "deploying and releasing",
  access_accounts: "using connected accounts",
};

/** Scopes that must name a mission or a scheduled task: they reach other people or the outside world. */
export const NEEDS_SUBJECT: readonly Scope[] = ["install_dependencies", "send_communications", "publish", "deploy", "access_accounts"];

const TOOL_SCOPE: Array<[Scope, RegExp]> = [
  ["deploy", /(?:^|_)(?:deploy|release|ship)(?:_|$)|^vercel_|^netlify_/],
  ["install_dependencies", /^install_|(?:^|_)(?:npm|pip|apt)_install|^add_dependenc/],
  ["access_accounts", /^connect_|^connection_|(?:^|_)(?:login|sign_?in|oauth)(?:_|$)/],
  ["create_artifacts", /^(?:create_artifact|write_document|generate_image|qr_code|data_table)$/],
  ["edit_files", /^(?:write_file|edit_code|write_code|edit_file|apply_patch)$/],
  ["run_code", /^(?:run_command|shell|run_checks|run_tool|process_start)$/],
];

export interface StandCall extends ActionCall {}

/** The scope a call falls in, "refused" for what is never covered, undefined for what is simply not a scope. */
export function scopeOf(call: ActionCall): Scope | "refused" | undefined {
  const acts = actionsOf(call);
  if (acts.has("spending") || acts.has("deleting") || acts.has("bulk_email")) return "refused";
  if (acts.has("email") || acts.has("messages")) return "send_communications";
  if (acts.has("posting")) return "publish";
  const t = call.tool.toLowerCase();
  for (const [scope, re] of TOOL_SCOPE) if (re.test(t)) return scope;
  return undefined;
}

export interface Authorization {
  id: string;
  n: number;
  scope: Scope;
  /** His words that gave it (shortened). */
  said: string;
  /** Applies only to this mission (a goal id) or scheduled task; both absent: anywhere. */
  mission?: string;
  job?: string;
  /** Uses allowed per day and in all (a use is one call; never money: money is never covered). */
  perDay: number;
  total: number;
  used: number;
  day: string;
  usedToday: number;
  until: string;
  status: "active" | "revoked";
  createdAt: string;
  revokedAt?: string;
  revokedSaid?: string;
}

export interface AuditEntry { at: string; n: number; scope: Scope; event: "granted" | "used" | "revoked" | "refused"; tool?: string; note?: string }

export const DEFAULT_DAYS = 30;
export const MAX_DAYS = 90;
export const DEFAULT_PER_DAY = 20;
export const DEFAULT_TOTAL = 200;
const AUDIT_MAX = 300;

interface Doc { next: number; list: Authorization[]; audit: AuditEntry[] }

export interface Subject { mission?: string; job?: string }

export interface StandingStore {
  list(): Authorization[];
  active(): Authorization[];
  get(ref: number | string): Authorization | undefined;
  grant(a: { scope: Scope; said: string; mission?: string; job?: string; perDay?: number; total?: number; until?: string }): Authorization;
  revoke(ref: number | string, said: string): Authorization | undefined;
  revokeAll(said: string): Authorization[];
  /** The authorization that covers this call for this subject, never one that is spent, expired or revoked. No change is made. */
  match(call: ActionCall, subject: Subject): Authorization | undefined;
  /** Count one use before the call runs (at most N, never N+1: a kill between this and the call loses one use, never gains one). */
  consume(id: string, tool: string): void;
  audit(limit?: number): AuditEntry[];
  /** Short lines for /ops and the prompt-free views. */
  lines(): string[];
  onChange(fn: () => void): void;
}

export const describeAuth = (a: Authorization): string => {
  const where = a.mission ? `mission ${a.mission}` : a.job ? `task ${a.job}` : "anywhere";
  return `${a.n}. ${SCOPE_WORDS[a.scope]}, ${where}, ${Math.max(0, a.total - a.used)} of ${a.total} uses left (${a.perDay}/day), until ${a.until.slice(0, 10)}`;
};

export function createStandingStore(o: { dataDir: string; now?: () => number; warn?: (detail: string) => void }): StandingStore {
  const now = o.now ?? Date.now;
  const stamp = () => new Date(now()).toISOString();
  const day = () => stamp().slice(0, 10);
  const listeners: Array<() => void> = [];
  const disk = jsonFile<Doc>(path.join(o.dataDir, "authorizations.json"), {
    indent: 2, mode: 0o600, now, holds: "standing authorizations", ...(o.warn ? { warn: o.warn } : {}),
    parse: (data) => {
      const doc = objectOf(data);
      const list = Array.isArray(doc.list) ? (doc.list as Authorization[]).filter((a) => a && typeof a.id === "string" && typeof a.scope === "string" && (SCOPES as readonly string[]).includes(a.scope)) : [];
      const audit = Array.isArray(doc.audit) ? (doc.audit as AuditEntry[]).filter((e) => e && typeof e.at === "string") : [];
      return { next: typeof doc.next === "number" ? doc.next : list.reduce((m, a) => Math.max(m, a.n), 0) + 1, list, audit };
    },
    empty: () => ({ next: 1, list: [], audit: [] }),
  });
  // Enforcement never lapses because a read failed: keep the last copy read. A change reads fresh and throws if it cannot.
  let lastGood: Doc = { next: 1, list: [], audit: [] };
  const read = (): Doc => { try { lastGood = structuredClone(disk.read()); } catch { /* keep the last copy */ } return structuredClone(lastGood); };
  const save = (doc: Doc) => {
    doc.audit = doc.audit.slice(-AUDIT_MAX);
    disk.write(doc);
    lastGood = structuredClone(doc);
    for (const fn of listeners) try { fn(); } catch { /* a listener never stops a save */ }
  };
  const live = (a: Authorization): boolean => a.status === "active" && Date.parse(a.until) > now() && a.used < a.total && !((a.day === day() ? a.usedToday : 0) >= a.perDay);
  const log = (doc: Doc, a: Authorization, event: AuditEntry["event"], extra: Partial<AuditEntry> = {}) => { doc.audit.push({ at: stamp(), n: a.n, scope: a.scope, event, ...extra }); };

  return {
    list: () => read().list.sort((x, y) => x.n - y.n),
    active: () => read().list.filter((a) => live(a)).sort((x, y) => x.n - y.n),
    get(ref) {
      const list = read().list;
      return typeof ref === "number" || /^\d+$/.test(String(ref)) ? list.find((a) => a.n === Number(ref)) : list.find((a) => a.id === ref);
    },
    grant(g) {
      const doc = disk.read();
      const asked = g.until ? Date.parse(g.until) : NaN;
      const until = new Date(Number.isFinite(asked) && asked > now() ? Math.min(asked, now() + MAX_DAYS * 86_400_000) : now() + DEFAULT_DAYS * 86_400_000).toISOString();
      const a: Authorization = {
        id: `au_${Math.abs(Math.floor(now() * 1000 + doc.next)).toString(36)}${doc.next}`, n: doc.next, scope: g.scope, said: g.said.replace(/\s+/g, " ").trim().slice(0, 300),
        ...(g.mission ? { mission: g.mission } : {}), ...(g.job ? { job: g.job } : {}),
        perDay: Math.max(1, Math.min(g.perDay ?? DEFAULT_PER_DAY, 500)), total: Math.max(1, Math.min(g.total ?? DEFAULT_TOTAL, 5000)),
        used: 0, day: day(), usedToday: 0, until, status: "active", createdAt: stamp(),
      };
      doc.next += 1;
      doc.list.push(a);
      log(doc, a, "granted", { note: g.mission ? `mission ${g.mission}` : g.job ? `task ${g.job}` : "anywhere" });
      save(doc);
      return a;
    },
    revoke(ref, said) {
      const doc = disk.read();
      const a = typeof ref === "number" || /^\d+$/.test(String(ref)) ? doc.list.find((x) => x.n === Number(ref)) : doc.list.find((x) => x.id === ref);
      if (!a || a.status !== "active") return undefined;
      a.status = "revoked"; a.revokedAt = stamp(); a.revokedSaid = said.replace(/\s+/g, " ").trim().slice(0, 300);
      log(doc, a, "revoked");
      save(doc);
      return a;
    },
    revokeAll(said) {
      const doc = disk.read();
      const hit = doc.list.filter((a) => a.status === "active");
      for (const a of hit) { a.status = "revoked"; a.revokedAt = stamp(); a.revokedSaid = said.replace(/\s+/g, " ").trim().slice(0, 300); log(doc, a, "revoked"); }
      if (hit.length) save(doc);
      return hit;
    },
    match(call, subject) {
      const scope = scopeOf(call);
      if (!scope || scope === "refused") return undefined;
      return read().list.find((a) => live(a) && a.scope === scope
        && (a.mission ? a.mission === subject.mission : a.job ? a.job === subject.job : !NEEDS_SUBJECT.includes(a.scope)));
    },
    consume(id, tool) {
      const doc = disk.read();
      const a = doc.list.find((x) => x.id === id);
      if (!a) return;
      if (a.day !== day()) { a.day = day(); a.usedToday = 0; }
      a.used += 1; a.usedToday += 1;
      log(doc, a, "used", { tool });
      save(doc);
    },
    audit: (limit = 30) => read().audit.slice(-limit),
    lines() {
      const act = this.active();
      return act.length ? act.map(describeAuth) : [];
    },
    onChange: (fn) => { listeners.push(fn); },
  };
}
