// What the window's pages do, as tools, so the owner's phone can do all of it (ADR-0145 addendum "everything from
// iMessage"). Every dashboard action that has no other tool lives here, and `manageAction` is the very function the
// window's buttons call, so a chat and the window can never drift apart. Approvals are NOT here on purpose: a model
// answering an approval would be an injection hole, so they are hub commands (/approvals, /approve, /deny).
// Never here: vault password entry and API keys (a credential does not travel over text), and the live browser panel
// (the browser tools already do that work).
import { z } from "zod";
import fs from "node:fs";
import path from "node:path";
import type { App } from "../../app.ts";
import { NotAttempted } from "../outcome.ts";
import type { Tool } from "../registry.ts";
import { manage, manageAction, PRESETS } from "../../manage.ts";
import { runChecks, setupStatus, fixFromApp } from "../../setup/from-app.ts";
import { CHORE_IDS } from "../../setup/chores.ts";
import { AUTONOMY_LEVELS } from "../../governor.ts";
import { WHERE } from "../../override/guardrails.ts";
import { exportMemory } from "../../memory/export.ts";
import { costReport, formatCostReport, readUsage } from "../../models/cost-report.ts";
import { showsKept } from "../../models/private-data.ts";

export const DASHBOARD_GROUP = "dashboard";
export const DASHBOARD_DESCRIPTION = "IMPEX's own pages: settings, autonomy, setup, logs, workflows, reconnecting services, backups, memory fixes";
export const DASHBOARD_GRANTED = ["settings_show", "setup_status", "log_tail", "proposals_show", "approvals_show", "vault_status", "memory_correct", "memory_confirm", "memory_export", "cost_report", "imessage_status"];

/** The settings whose change widens what IMPEX may do alone, or where its data goes: always a consequential call. */
const SENSITIVE_SETTINGS = ["autonomy", "privateRouting", "executionMode"];

const none = z.object({}).strict();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function dashboardTools(app: App): Tool<any>[] {
  const settingsShow: Tool<z.infer<typeof none>> = {
    name: "settings_show",
    description: "IMPEX's own switches as the window's Settings page shows them (autonomy level, private routing, execution mode, and so on) and the autonomy levels there are.",
    risk: "read_only", group: DASHBOARD_GROUP, input: none,
    async run() {
      return JSON.stringify({ settings: app.settings.get(), autonomy: app.autonomy(), levels: AUTONOMY_LEVELS });
    },
  };

  const changeInput = z.object({ changes: z.record(z.string(), z.unknown()).describe('The settings to change, e.g. {"autonomy":"auto"}. Names as settings_show lists them.') }).strict();
  const settingsChange: Tool<z.infer<typeof changeInput>> = {
    name: "settings_change",
    description: "Change IMPEX's own switches, as the window's Settings page does. Only when Michael asks for it in his own words. The autonomy level, private routing and execution mode are changes to what IMPEX may do alone and always ask first.",
    risk: "reversible", group: DASHBOARD_GROUP, input: changeInput,
    riskFor: (i) => (Object.keys(i.changes).some((k) => SENSITIVE_SETTINGS.includes(k)) ? "consequential" : "reversible"),
    mustAsk: (i) => (Object.keys(i.changes).some((k) => SENSITIVE_SETTINGS.includes(k)) ? "This changes what IMPEX may do on its own." : undefined),
    fullAccessIsYes: true,
    askWhenTainted: () => true,
    async run({ changes }) {
      if ("guardrails" in changes || "guardrailsOwed" in changes) throw new NotAttempted(`${WHERE} He puts them back on there too. Nothing was changed.`); // no tool, whoever asks (ADR-0478)
      const settings = app.settings.set(changes);
      if ("autonomy" in changes) app.logger.warn("autonomy_changed", { level: app.autonomy(), via: "chat" });
      if ("privateRouting" in changes) app.logger.warn("private_routing_changed", { mode: settings.privateRouting ?? "strict", via: "chat" });
      return JSON.stringify({ settings, autonomy: app.autonomy() });
    },
  };

  const imessageStatus: Tool<z.infer<typeof none>> = {
    name: "imessage_status",
    description: "Michael's own iMessage line: whether it is connected, when his last text arrived, what happened to IMPEX's replies, and his last texts there. Use it for \"is iMessage working\", \"what was my last text\".",
    risk: "read_only", group: DASHBOARD_GROUP, input: none,
    async run() {
      return app.imessage ? app.imessage.describe() : "iMessage is not running on this machine (the line is set up and answered on the machine that holds its connection; ask there, or see Settings).";
    },
  };

  const memoryCorrect: Tool<{ id: string; text: string }> = {
    name: "memory_correct",
    description: "Correct a remembered note by its id (from recall): replaces its text and marks it certain, because it is Michael's own correction.",
    risk: "reversible", group: DASHBOARD_GROUP, keepsText: true,
    input: z.object({ id: z.string().min(1).max(100), text: z.string().min(3).max(500) }).strict(),
    async run({ id, text }) {
      const r = await manageAction(app, { kind: "memory", action: "update", id, prompt: text });
      if (r.status !== 200) throw new Error(String((r.data as { error?: string }).error ?? "Could not correct it."));
      return "Corrected and confirmed.";
    },
  };
  const memoryConfirm: Tool<{ id: string }> = {
    name: "memory_confirm",
    description: "Mark a remembered note as certain (Michael confirms it is right), by its id from recall.",
    risk: "reversible", group: DASHBOARD_GROUP, input: z.object({ id: z.string().min(1).max(100) }).strict(),
    async run({ id }) {
      const r = await manageAction(app, { kind: "memory", action: "confirm", id });
      if (r.status !== 200) throw new Error(String((r.data as { error?: string }).error ?? "No such memory."));
      return "Confirmed.";
    },
  };

  const memoryExport: Tool<z.infer<typeof none>> = {
    name: "memory_export",
    description: "Everything IMPEX remembers about Michael, one line per note with where it came from, how sure it is and whether it is current, outdated or expired. The whole record is also a download in the window (/v1/memory/export).",
    risk: "read_only", group: DASHBOARD_GROUP, input: none,
    // Notes written during a private task may carry private business data (E-93): reading them makes this task private too.
    privateOutput: true,
    async run(_i, ctx) {
      const out = exportMemory(app.memory, ctx.now());
      const by = (s: string) => out.notes.filter((n) => n.status === s).length;
      const lines = out.notes.map((n) => `- [${n.id}] ${n.status} ${n.kind}${n.source ? `, from ${n.source}` : ""}${n.confidence ? `, ${n.confidence}` : ""}${n.expiresAt ? `, until ${n.expiresAt.slice(0, 10)}` : ""}${n.private ? ", private" : ""}: ${n.text}`);
      return `${out.count} notes (${by("current")} current, ${by("outdated")} outdated, ${by("expired")} expired), exported ${out.exportedAt}.\n${lines.join("\n")}`;
    },
  };

  const costInput = z.object({ days: z.number().int().min(1).max(90).optional().describe("How many days back. Default 7.") }).strict();
  const costTool: Tool<z.infer<typeof costInput>> = {
    name: "cost_report",
    description: "What IMPEX spent on models, from its ledger: whether anything was paid, by day, by model and by session, the limits, and which per-use paid services are on. Use it for \"what did you cost me?\" and \"is it still free?\".",
    risk: "read_only", group: DASHBOARD_GROUP, input: costInput,
    async run({ days }, ctx) {
      return formatCostReport(costReport(readUsage(path.join(app.config.dataDir, "usage.jsonl")), {
        now: ctx.now(), days: days ?? 7, dailyBudgetUsd: app.config.dailyBudgetUsd, taskBudgetUsd: app.config.limits.maxCostUsd, paidServices: app.config.paidServices, claude: app.claude.line(),
      }));
    },
  };

  const wfInput = z.object({
    action: z.enum(["list", "add", "update", "remove"]),
    id: z.string().max(100).optional(), title: z.string().max(100).optional(), prompt: z.string().max(10000).optional(),
    cron: z.string().max(100).optional().describe('Five-field cron, e.g. "0 8 * * *".'), enabled: z.boolean().optional(),
  }).strict();
  const workflow: Tool<z.infer<typeof wfInput>> = {
    name: "workflow_manage",
    description: "The window's Workflows page: list, add, change or remove a workflow (a prompt IMPEX runs on a cron schedule).",
    risk: "reversible", group: DASHBOARD_GROUP, input: wfInput,
    riskFor: (i) => (i.action === "remove" ? "consequential" : i.action === "list" ? "read_only" : "reversible"),
    askWhenTainted: (i) => i.action !== "list", // its prompt later runs as his own words (E-1696)
    async run(i) {
      if (i.action === "list") { showsKept(...app.workflows.list()); return JSON.stringify(app.workflows.list()); }
      const { action, ...rest } = i;
      const r = await manageAction(app, { kind: "workflow", action, ...rest } as z.infer<typeof manage>);
      if (r.status !== 200) throw new Error(String((r.data as { error?: string }).error ?? "Could not do that."));
      return JSON.stringify(r.data);
    },
  };

  const presetInput = z.object({ preset: z.enum(Object.keys(PRESETS) as [keyof typeof PRESETS, ...Array<keyof typeof PRESETS>]), hour: z.number().int().min(0).max(23).optional() }).strict();
  const preset: Tool<z.infer<typeof presetInput>> = {
    name: "automation_preset",
    description: `Switch on one of the window's ready-made automations (${Object.keys(PRESETS).join(", ")}), at an optional hour. Does nothing if it already runs.`,
    risk: "reversible", group: DASHBOARD_GROUP, input: presetInput, askWhenTainted: () => true,
    async run(i) {
      const r = await manageAction(app, { kind: "schedule", action: "add", preset: i.preset, ...(i.hour !== undefined ? { hour: i.hour } : {}) });
      if (r.status !== 200) throw new Error(String((r.data as { error?: string }).error ?? "Could not do that."));
      return JSON.stringify(r.data);
    },
  };

  const reconnect: Tool<{ id: string }> = {
    name: "connection_reconnect",
    description: "Reconnect a connected service whose connection broke (id from list_connections). Sign-in that needs a browser is sent to Michael as a link, never done here.",
    risk: "reversible", group: DASHBOARD_GROUP, input: z.object({ id: z.string().min(1).max(100) }).strict(), untrustedOutput: true,
    async run({ id }) {
      const r = await manageAction(app, { kind: "connection", action: "reconnect", id });
      if (r.status !== 200) throw new Error(String((r.data as { error?: string }).error ?? "Could not reconnect."));
      return JSON.stringify(r.data);
    },
  };

  const vaultStatus: Tool<z.infer<typeof none>> = {
    name: "vault_status",
    description: "Whether the password vault is locked or unlocked. The password itself is only ever typed in the IMPEX window, never in a chat.",
    risk: "read_only", group: DASHBOARD_GROUP, input: none,
    async run() { return JSON.stringify((await manageAction(app, { kind: "vault", action: "status" })).data); },
  };

  const proposalsShow: Tool<z.infer<typeof none>> = {
    name: "proposals_show",
    description: "Skills and lessons IMPEX proposes to keep, waiting for Michael's yes or no (the window's Proposals).",
    risk: "read_only", group: DASHBOARD_GROUP, input: none,
    async run() { showsKept(...app.proposals.list()); return JSON.stringify(app.proposals.list()); },
  };
  const decideInput = z.object({ id: z.string().min(1).max(100), accept: z.boolean() }).strict();
  const proposalDecide: Tool<z.infer<typeof decideInput>> = {
    name: "proposal_decide",
    description: "Accept or reject one proposed skill or lesson by its id from proposals_show, when Michael says so.",
    risk: "consequential", repeatSafe: true, // a second decision finds no such proposal
    group: DASHBOARD_GROUP, input: decideInput, askWhenTainted: () => true,
    async run({ id, accept }) {
      const r = app.decideProposal(id, accept);
      if (!r) throw new Error("No such proposal.");
      return accept ? `Kept as a ${r.kind}.` : "Rejected.";
    },
  };

  const approvalsShow: Tool<z.infer<typeof none>> = {
    name: "approvals_show",
    description: "Questions waiting for Michael's yes or no. He answers them himself with /approve or /deny in the chat; you cannot answer for him.",
    risk: "read_only", group: DASHBOARD_GROUP, input: none,
    async run() {
      const waiting = app.approvals.list();
      showsKept(...waiting);
      return JSON.stringify(waiting.map((a) => ({ id: a.id, tool: a.tool, reason: a.reason, context: a.context })));
    },
  };

  const statusInput = z.object({ recheck: z.boolean().optional().describe("Run the live checks first (one small call per key).") }).strict();
  const setupStatusTool: Tool<z.infer<typeof statusInput>> = {
    name: "setup_status",
    description: "What works, what is missing and how sure we are (the window's Status page): keys, interfaces, chores IMPEX can fix itself.",
    risk: "read_only", group: DASHBOARD_GROUP, input: statusInput,
    async run({ recheck }) {
      if (recheck) await runChecks({ app });
      return JSON.stringify(setupStatus(app));
    },
  };
  const fixInput = z.object({ id: z.enum(CHORE_IDS), apply: z.boolean().optional().describe("false or absent: only say what would happen.") }).strict();
  const setupFix: Tool<z.infer<typeof fixInput>> = {
    name: "setup_fix",
    description: "Do one of the setup chores the Status page offers (repeated .env lines, old saved credentials, data folder move). Without apply it only describes the change.",
    risk: "reversible", group: DASHBOARD_GROUP, input: fixInput,
    riskFor: (i) => (i.apply === true ? "consequential" : "read_only"),
    askWhenTainted: () => true,
    async run({ id, apply }) {
      const r = await fixFromApp(app, id, apply === true);
      return JSON.stringify(r);
    },
  };

  const logInput = z.object({ limit: z.number().int().min(1).max(200).optional() }).strict();
  const logTail: Tool<z.infer<typeof logInput>> = {
    name: "log_tail",
    description: "The last lines of IMPEX's own event log (what happened, never what was said), newest last.",
    risk: "read_only", group: DASHBOARD_GROUP, input: logInput, untrustedOutput: true,
    async run({ limit }) {
      const file = path.join(app.config.dataDir, "log.jsonl");
      let lines: string[] = [];
      try {
        const size = fs.statSync(file).size;
        const fd = fs.openSync(file, "r");
        const len = Math.min(size, 256 * 1024);
        const buf = Buffer.alloc(len);
        fs.readSync(fd, buf, 0, len, size - len);
        fs.closeSync(fd);
        lines = buf.toString("utf8").split("\n").slice(size > len ? 1 : 0).filter(Boolean);
      } catch { /* no log yet */ }
      return app.logger.redact(lines.slice(-(limit ?? 40)).join("\n")) || "The log is empty.";
    },
  };

  return [settingsShow, settingsChange, imessageStatus, memoryCorrect, memoryConfirm, memoryExport, costTool, workflow, preset, reconnect, vaultStatus, proposalsShow, proposalDecide, approvalsShow, setupStatusTool, setupFix, logTail];
}
