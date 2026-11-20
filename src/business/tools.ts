// Michael's handles on the Saunders outreach (ADR-0064): how it is going, and pause/resume.
import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import { controlFile, dailyCap, isPaused, loadControl, loadSales, loadSalesSettings, salesFile, salesWaitingFor, saveControl, sentToday, weeklyReport } from "./sales.ts";

export const SALES_GROUP = "sales";
export const SALES_DESCRIPTION = "the Saunders Wholesale outreach you run by yourself (finding stores, emailing them, answers): its numbers, pause and resume";

export function salesTools(o: { dataDir: string; hasGmailClient: boolean; maxPerDay: number; now?: () => number }): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const file = salesFile(o.dataDir);
  const clock = o.now ?? Date.now;
  const none = z.object({}).strict();
  const status: Tool<z.infer<typeof none>> = {
    name: "sales_status",
    description: "How the Saunders Wholesale outreach is going: emails sent, answers, stores handed to Michael, what it is waiting for. It runs by itself on the server; this only reads its numbers.",
    risk: "read_only",
    group: SALES_GROUP,
    input: none,
    async run() {
      const now = clock();
      const st = loadSales(file, now);
      const waiting = salesWaitingFor(loadSalesSettings(o.dataDir), o.hasGmailClient);
      const control = loadControl(controlFile(file));
      return `${weeklyReport(st, now, waiting, control)}\nToday: ${sentToday(st, now)} of ${dailyCap(st, now, o.maxPerDay)} emails sent.${isPaused(control, now) ? "" : " Running."}`;
    },
  };
  const controlInput = z
    .object({
      action: z.enum(["pause", "resume"]),
      days: z.number().int().min(1).max(60).optional().describe("Pause for this many days; leave out to pause until resumed."),
      reason: z.string().max(200).optional(),
    })
    .strict();
  const control: Tool<z.infer<typeof controlInput>> = {
    name: "sales_pause",
    description: "Pause or resume the Saunders Wholesale outreach emails (finding stores and answering replies keep going while paused).",
    risk: "reversible",
    group: SALES_GROUP,
    input: controlInput,
    async run({ action, days, reason }) {
      const cf = controlFile(file);
      if (action === "resume") {
        saveControl(cf, {});
        return "Saunders outreach resumed: emails go out again in business hours.";
      }
      saveControl(cf, { paused: { reason: reason ?? "paused by Michael", ...(days ? { until: new Date(clock() + days * 86_400_000).toISOString() } : {}) } });
      return `Saunders outreach paused${days ? ` for ${days} day${days === 1 ? "" : "s"}` : " until resumed"}.`;
    },
  };
  return [status, control];
}
