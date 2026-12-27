// "What did you do today?" (GitHub 304, E-2300): the tool for a model, and the answer without one when his whole message asks just that.
import { z } from "zod";
import { activityText, askedActivity, findActivity, kindOf, KINDS, spanOf, type ActivityFound, type Kind } from "../../memory/activity.ts";
import { showsKept } from "../../models/private-data.ts";
import { localWhen, localZone } from "../../shared/local-time.ts";
import type { Change } from "../../undo/changes.ts";
import type { Tool } from "../registry.ts";

export interface ActivityLog {
  find(q: { since?: string | undefined; until?: string | undefined; kind?: Kind | undefined; query?: string | undefined; limit?: number | undefined }): (ActivityFound & { from: number; to: number }) | undefined;
  /** The answer to "what did you do today?", or undefined when he asks something else. */
  answer(text: string): string | undefined;
  /** `/history yesterday sent bob`: days, a kind and words, each of them optional. */
  command(arg: string | undefined): string;
}

export function createActivityLog(o: { file: string; now: () => number; changes: () => readonly Change[]; redact: (t: string) => string }): ActivityLog {
  const find: ActivityLog["find"] = (q) => {
    const span = spanOf(q.since, q.until, o.now());
    if (!span) return undefined;
    const r = findActivity(o.file, { ...span, kind: q.kind, query: q.query, ...(q.limit ? { limit: q.limit } : {}) }, o.changes());
    for (const a of r.found) a.words = o.redact(a.words);
    showsKept(...r.found);
    return { ...r, ...span };
  };
  return {
    find,
    answer(text) {
      const asked = askedActivity(text, o.now()), r = asked && find({ since: asked.when });
      return r && activityText(r, asked.when);
    },
    command(arg) {
      const words = (arg ?? "").trim(), days = /^(?:today|yesterday|(?:this|last) (?:week|month)|week|month|(?:last )?(?:mon|tues|wednes|thurs|fri|satur|sun)day|\d{4}-\d\d-\d\d)\b/i.exec(words)?.[0], left = words.slice(days?.length ?? 0).trim().split(/\s+/).filter(Boolean);
      const when = !days ? "today" : /^(?:week|month)$/i.test(days) ? `this ${days}` : days, kind = left[0] ? kindOf(left[0]) : undefined, query = left.slice(kind ? 1 : 0).join(" ");
      const r = find({ since: when, ...(/^\d/.test(when) ? { until: when } : {}), kind, ...(query ? { query } : {}) });
      return r ? activityText(r, `${/^\d/.test(when) ? "on " : ""}${when.toLowerCase()}${query ? ` with "${query}"` : ""}`) : "Ask like this: /history yesterday, /history week sent, /history 2026-12-24 files budget.";
    },
  };
}

export function activityTool(log: ActivityLog, group: string): Tool<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const input = z.object({
    since: z.string().max(40).optional().describe("today (default), yesterday, this week, last week, or an ISO date"),
    until: z.string().max(40).optional().describe("ISO date, that day included"),
    kind: z.enum(KINDS).optional(),
    query: z.string().max(100).optional().describe("A name, an address or a file name"),
  }).strict();
  const tool: Tool<z.infer<typeof input>> = {
    name: "activity_history", group, risk: "read_only", input,
    description: "What IMPEX itself sent, saved, scheduled, noted, changed or deleted, or was not allowed to, from its records, newest first. Use it for \"what did you do today?\" and \"did you email Bob this week?\".",
    async run(i) {
      const r = log.find(i);
      if (!r) throw new Error("That time was not understood. Give since as today, yesterday, this week, last week or a date like 2026-12-24.");
      return { text: activityText(r, `from ${localWhen(r.from, localZone())} to ${localWhen(r.to, localZone())}`), ...(r.found.some((a) => a.outside) ? { outside: true } : {}) };
    },
  };
  return tool;
}
