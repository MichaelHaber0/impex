// npm run eval:business:readout -- [business] [--data <dir>] [--days 7] [--show-recipients] [--json]
//
// What a business in the Business OS (ADR-0091) did during its dry run, what holds it today, and what it would send
// if the owner activated it now: to how many people, which ones it would skip and why, under which rule. Saunders is
// the default business. S-01 of docs/superpowers/plans/2026-12-04-simplify-impex.md.
//
// Read-only. The business folder (`<data>/businesses`) is copied to a temporary folder and everything runs on the
// copy: the live database, profile, rules and stop switch are never opened for writing, nothing is sent (the email
// provider is the recording mock), no model and no network are used. The simulation of activation lifts only the
// activation steps that are the owner's to take (switch on, leave dry run, approve a template, grant the send
// permission) and keeps everything else he decided: his rules, exclusions, opt-outs, the emergency stop and whether
// past customers may be emailed. It cannot research new leads (no network): Day A shows the people already on file.
//
// The printout has counts, rules and reasons only, no customer data, so it may go into a report. `--show-recipients`
// adds the addresses that would be emailed: for the owner's own screen, never for a file in the repository.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createBusinessOs, type BusinessContext, type BusinessOs } from "../src/business-os/index.ts";
import type { Decision } from "../src/business-os/policy.ts";
import { readiness } from "../src/business-os/report.ts";
import { Cycle } from "../src/business-os/workflow.ts";
import { Leads } from "../src/business-os/leads.ts";
import { Marketing, MockMarketing, fingerprint, listApprovals, type DispatchResult } from "../src/business-os/marketing.ts";
import { isEntryPoint } from "../src/shared/entry.ts";

export interface Gate { gate: string; holds: boolean; why: string; rule?: string }
export interface WouldSend {
  day: "A" | "B";
  audience: string;
  /** People on file the day would consider. */
  considered: number;
  status: DispatchResult["status"];
  reason?: string;
  /** How many would get the email. */
  recipients: number;
  skipped: Record<string, number>;
  addresses?: string[];
}
export interface Readout {
  business: string; name: string; enabled: boolean; mode: string; dryRun: boolean; provider: string; stopped?: string;
  /** What still keeps it from running by itself (the daily report's own list). */
  blockers: string[];
  /** The gates in front of today's send, in the order the code checks them. */
  gates: Gate[];
  activity: {
    days: number; cycles: Record<string, number>; refusals: Array<{ reason: string; rule?: string; count: number }>;
    events: Record<string, number>; approvalsWaiting: string[]; campaigns: Record<string, number>;
  };
  data: { customers: number; buyers: number; prospective: number; signups: number; prospects: number; suppressed: number; followUpsDue: number; historicalAuthorized: boolean };
  ifActivated: WouldSend[];
}

const DAY_MS = 86_400_000;
const AUDIENCE = { A: "people who asked to hear from the business and have not bought", B: "customers: reorders due first, then recent, frequent and valuable buyers" } as const;

/** A copy of `<dataDir>/businesses` in a new temporary folder. The live files are only read. */
function copyOf(dataDir: string): string {
  const from = path.join(dataDir, "businesses");
  if (!fs.existsSync(from)) throw new Error(`No Business OS data in ${dataDir} (no businesses folder).`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "impex-business-readout-"));
  fs.cpSync(from, path.join(tmp, "businesses"), { recursive: true });
  return tmp;
}

const verdict = (gate: string, d: Decision): Gate =>
  d.decision === "allow" ? { gate, holds: false, why: "allowed" } : { gate, holds: true, why: `${d.decision}: ${d.reason}`, ...(d.rule ? { rule: d.rule } : {}) };

function gatesOf(osys: BusinessOs, ctx: BusinessContext): Gate[] {
  const p = ctx.profile();
  const m = p.marketing;
  const live = m.provider !== "none";
  const send = osys.policy.decide({ business: ctx.id, kind: "marketing.send", tool: "campaign_send", input: {}, risk: "consequential", origin: "worker" }, "ask");
  const importing = osys.policy.decide({ business: ctx.id, kind: "marketing.import", tool: "contact_import", input: {}, risk: "consequential", origin: "worker" }, "ask");
  const paused = ctx.db.get<{ reason: string }>("marketing_paused");
  return [
    { gate: "email provider", holds: !live, why: live ? `${m.provider} is set` : "no email marketing provider is connected" },
    { gate: "dry run", holds: p.dryRun && live, why: p.dryRun ? "in dry run: a real provider is never used, every send is refused before it is prepared" : "off" },
    { gate: "deliverability pause", holds: Boolean(paused), why: paused?.reason ?? "not paused" },
    { gate: "approved template", holds: !m.templateCampaignId || !m.approvedFingerprint, why: m.approvedFingerprint ? `template ${m.templateCampaignId} approved` : `template ${m.templateCampaignId ?? "(none)"} is not approved by the owner` },
    verdict("policy: send", send),
    verdict("policy: add contacts to the provider", importing),
  ];
}

function activityOf(ctx: BusinessContext, since: number, days: number): Readout["activity"] {
  const rows = ctx.db.sql.prepare("SELECT event, detail FROM audit WHERE at > ?").all(since) as Array<{ event: string; detail: string | null }>;
  const events: Record<string, number> = {};
  const cycles: Record<string, number> = {};
  const refusals = new Map<string, { reason: string; rule?: string; count: number }>();
  for (const r of rows) {
    events[r.event] = (events[r.event] ?? 0) + 1;
    let d: { campaign?: string; reason?: string; rule?: string } = {};
    try { d = r.detail ? JSON.parse(r.detail) : {}; } catch { /* unreadable detail: counted by event only */ }
    if (r.event === "cycle_run") cycles[d.campaign ?? "unknown"] = (cycles[d.campaign ?? "unknown"] ?? 0) + 1;
    if (r.event === "policy_deny" || r.event === "policy_ask") {
      const reason = `${r.event === "policy_ask" ? "asked: " : ""}${(d.reason ?? "").slice(0, 160)}`;
      const k = `${reason}|${d.rule ?? ""}`;
      const cur = refusals.get(k) ?? { reason, ...(d.rule ? { rule: d.rule } : {}), count: 0 };
      cur.count++;
      refusals.set(k, cur);
    }
  }
  const campaigns: Record<string, number> = {};
  for (const k of ctx.db.get<string[]>("campaigns") ?? []) {
    const c = ctx.db.get<{ status: string; at: number }>(`campaign:${k}`);
    if (c && c.at > since) campaigns[c.status] = (campaigns[c.status] ?? 0) + 1;
  }
  return { days, cycles, events, campaigns, refusals: [...refusals.values()].sort((a, b) => b.count - a.count), approvalsWaiting: listApprovals(ctx).map((a) => `${a.summary} (${a.reason})`) };
}

/** Day `day` sent today on a copy where the owner's activation steps are taken, with the recording mock provider. */
async function wouldSend(dataDir: string, id: string, day: "A" | "B", now: number, showRecipients: boolean): Promise<WouldSend> {
  const tmp = copyOf(dataDir);
  const osys = createBusinessOs({ dataDir: tmp, now: () => now });
  try {
    const ctx = osys.open(id);
    const p = ctx.profile();
    const mock = new MockMarketing();
    mock.credits = 300; // a free Brevo plan's daily allowance
    // Only the owner's activation steps; his rules, exclusions, opt-outs, stop and consent answer stay as they are.
    osys.registry.update(id, {
      enabled: true, dryRun: false, mode: "autonomous", permissions: { ...p.permissions, "marketing.send": true, "marketing.import": true },
      marketing: { ...p.marketing, templateCampaignId: p.marketing.templateCampaignId ?? mock.template.id, approvedFingerprint: fingerprint(mock.template) },
    }, { via: "cli" });
    const marketing = new Marketing(ctx, { provider: mock, policy: osys.policy });
    const cycle = new Cycle(ctx, { leads: new Leads(ctx), marketing, sources: [] });
    const audience = day === "A" ? cycle.audienceA(now) : cycle.audienceB(now);
    const r = await marketing.dispatch({ audience, label: day, now });
    const sent = mock.allSent;
    return {
      day, audience: AUDIENCE[day], considered: audience.length, status: r.status,
      ...("reason" in r ? { reason: r.reason } : {}),
      recipients: sent.length, skipped: "skipped" in r ? r.skipped : {},
      ...(showRecipients ? { addresses: sent } : {}),
    };
  } finally {
    osys.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

export async function readout(dataDir: string, business = "saunders", o: { now?: number; days?: number; showRecipients?: boolean; serviceOn?: boolean; unsafe?: string } = {}): Promise<Readout> {
  const now = o.now ?? Date.now();
  const days = o.days ?? 7;
  const tmp = copyOf(dataDir);
  const osys = createBusinessOs({ dataDir: tmp, now: () => now });
  osys.serviceOn = () => o.serviceOn ?? true;
  osys.unsafe = () => o.unsafe;
  try {
    const id = osys.idOf(business);
    const ctx = osys.open(id);
    const p = ctx.profile();
    const seg = ctx.crm.segments(now);
    const count = (sql: string) => Number((ctx.db.sql.prepare(sql).get() as { n?: number } | undefined)?.n ?? 0);
    const stats = ctx.crm.stats();
    const stopped = osys.stop.stopped(id);
    const base: Omit<Readout, "ifActivated"> = {
      business: id, name: p.name, enabled: p.enabled, mode: p.mode, dryRun: p.dryRun, provider: p.marketing.provider,
      ...(stopped ? { stopped: stopped.reason } : {}),
      blockers: readiness(p, osys.serviceOn(), osys.unsafe()), gates: gatesOf(osys, ctx), activity: activityOf(ctx, now - days * DAY_MS, days),
      data: {
        customers: stats.customers, buyers: stats.buyers, prospective: seg.prospective.length, signups: count("SELECT COUNT(*) AS n FROM signups"),
        prospects: count("SELECT COUNT(*) AS n FROM prospects"), suppressed: count("SELECT COUNT(*) AS n FROM suppression"),
        followUpsDue: ctx.crm.dueFollowUps(now, 10_000).length, historicalAuthorized: p.data.historicalAuthorized,
      },
    };
    osys.close();
    const ifActivated = [await wouldSend(dataDir, id, "A", now, Boolean(o.showRecipients)), await wouldSend(dataDir, id, "B", now, Boolean(o.showRecipients))];
    return { ...base, ifActivated };
  } finally {
    osys.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

export function readoutText(r: Readout): string {
  const kv = (o: Record<string, number>) => Object.entries(o).map(([k, n]) => `${k} ${n}`).join(", ") || "none";
  return [
    `Business OS readout: ${r.name} (${r.business}): ${r.enabled ? "on" : "off"}, ${r.mode}, ${r.dryRun ? "dry run" : "live"}, email provider ${r.provider}${r.stopped ? `, EMERGENCY STOP: ${r.stopped}` : ""}`,
    `Not running fully: ${r.blockers.join("; ") || "nothing"}.`,
    "",
    "Gates in front of today's campaign (in the order the code checks them):",
    ...r.gates.map((g) => `  ${g.holds ? "HOLDS " : "open  "} ${g.gate}: ${g.why}${g.rule ? ` [rule ${g.rule}]` : ""}`),
    "",
    `What it did in the last ${r.activity.days} days: cycles ${kv(r.activity.cycles)}; campaigns ${kv(r.activity.campaigns)}; events ${kv(r.activity.events)}.`,
    ...r.activity.refusals.slice(0, 10).map((x) => `  refused ${x.count}x: ${x.reason}${x.rule ? ` [rule ${x.rule}]` : ""}`),
    ...(r.activity.approvalsWaiting.length ? [`Waiting for the owner: ${r.activity.approvalsWaiting.join(" | ")}`] : []),
    "",
    `On file: ${r.data.customers} customers (${r.data.buyers} buyers, ${r.data.prospective} prospective), ${r.data.signups} signups, ${r.data.prospects} researched prospects, ${r.data.suppressed} suppressed, ${r.data.followUpsDue} follow-ups due. Past customers confirmed for marketing: ${r.data.historicalAuthorized ? "yes" : "no"}.`,
    "",
    "If the owner activated it now (switched on, out of dry run, template approved, send permission; his rules, exclusions and consent answer kept):",
    ...r.ifActivated.flatMap((w) => [
      `  Day ${w.day}, ${w.audience}: ${w.considered} considered, ${w.recipients} would get the approved template${w.status === "sent" ? "" : ` (${w.status}${w.reason ? `: ${w.reason}` : ""})`}.`,
      `    skipped: ${kv(w.skipped)}`,
      ...(w.addresses ? [`    recipients: ${w.addresses.join(", ") || "none"}`] : []),
    ]),
  ].join("\n");
}

if (isEntryPoint(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
  const dataDir = path.resolve(flag("--data") ?? process.env.IMPEX_DATA_DIR ?? "data");
  const days = Number(flag("--days") ?? 7);
  const show = args.includes("--show-recipients");
  const json = args.includes("--json");
  const business = args.find((a) => !a.startsWith("--")) ?? "saunders";
  // Whether the service is on: the environment, else the one IMPEX_BUSINESS_OS line of ./.env (nothing else of that
  // file is read). Whether it may run beside computer control (the kernel fence) is the running IMPEX's call.
  let service = process.env.IMPEX_BUSINESS_OS;
  if (service === undefined) {
    try { service = /^IMPEX_BUSINESS_OS=["']?(\w+)/m.exec(fs.readFileSync(".env", "utf8"))?.[1]; } catch { /* no .env here */ }
  }
  try {
    const r = await readout(dataDir, business, { days, showRecipients: show, serviceOn: service === "on" });
    console.log(json ? JSON.stringify(r, null, 2) : readoutText(r));
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
