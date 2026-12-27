// His home and work address, and the owner's desk for "when do I have to leave" (ADR-0441, src/tools/builtin/leave-by.ts).
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { requestWords, currentTaskOrigin } from "../brain/initiative.ts";
import type { ScheduleService } from "../scheduler/remote.ts";
import { jsonFile } from "../shared/json-store.ts";
import { LEAVE_REMINDER, wantsReminder } from "../shared/leave-words.ts";
import { localIso, localWhen, localZone, parseLocal } from "../shared/local-time.ts";
import { plainWords } from "../shared/which-one.ts";
import { leaveAfterDelete, leaveByTool, leaveStillAt, type LeaveEvent, type LeaveInput, type LeaveReminder, type SavedPlace } from "../tools/builtin/leave-by.ts";
import { LOOKUP_GROUP } from "../tools/builtin/lookup.ts";
import { MapDesk } from "../tools/builtin/open-map.ts";
import type { Tool, ToolContext } from "../tools/registry.ts";
import type { Records } from "../undo/changes.ts";

const shape = z.object({ home: z.string().max(200).optional(), work: z.string().max(200).optional() });
export type Places = Partial<Record<SavedPlace, string>>;

export function createPlaces(file: string, warn?: (detail: string) => void) {
  const disk = jsonFile<Places>(file, { holds: "saved places", indent: 1, mode: 0o600, ...(warn ? { warn } : {}), parse: (data) => shape.parse(data) as Places, empty: () => ({}) });
  const read = (): Places => ({ ...disk.read() });
  const keep = (place: SavedPlace, address: string | undefined): void => { const p = read(); if (address === undefined) delete p[place]; else p[place] = address; disk.write(p); };
  const undo: Records = {
    all: () => new Map<string, unknown>(Object.entries(read()).map(([place, address]) => [place, { place, address }])),
    put: (key, value) => keep(key as SavedPlace, (value as { address: string } | undefined)?.address),
    same: (a, b) => isDeepStrictEqual(a, b),
    words: (a, b) => `The address of your ${((b ?? a) as { place: string }).place} was ${a === undefined ? "saved" : b === undefined ? "removed" : "changed"}`,
  };
  return { read, keep, undo };
}
export type PlacesStore = ReturnType<typeof createPlaces>;

const DAYS = 14 * 86_400_000;
export function ownerLeaveTool(store: PlacesStore, o: { schedules: ScheduleService; events(): ((from: number, to: number, signal: AbortSignal) => Promise<readonly LeaveEvent[]>) | undefined; map?: MapDesk }): Tool<LeaveInput> {
  return { ...leaveByTool({
    now: (ctx) => ctx.now?.() ?? Date.now(), zone: localZone, moment: (at, zone) => (/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(at) ? parseLocal(at, zone) : NaN),
    map: o.map ?? new MapDesk({ fetch: (...a) => fetch(...a) }), via: (ctx) => ctx.fetch,
    // Only his own words, not what IMPEX said in between: that may hold what a page said.
    strange: (words, ctx) => ctx.tainted === true && !` ${plainWords(`${ctx.said ?? ""}\n${requestWords()}`)} `.includes(` ${plainWords(words)} `),
    said, wants: (ctx) => !currentTaskOrigin()?.unattended && wantsReminder(said(ctx)),
    places: store.read, keep: store.keep,
    events: async (ctx) => { const from = ctx.now?.() ?? Date.now(); return o.events()?.(from, from + DAYS, ctx.signal); },
    waiting: async () => leaveReminders((await o.schedules.jobs()).jobs), cancel: (id, ctx) => o.schedules.tool("cancel_schedule", { id }, ctx),
    // His one way to set a reminder: it goes to the server where that keeps them, and back to the chat he asked in.
    remind: (message, at, ctx) => o.schedules.tool("schedule_task", { message, at: localIso(at, localZone()) }, ctx),
    give: (own, map) => [own, map].filter(Boolean).join("\n"),
  }), group: LOOKUP_GROUP };
}
const said = (ctx: ToolContext): string => [...new Set([ctx.said ?? "", ...(currentTaskOrigin()?.said ?? [])])].join("\n");

/** The reminders to leave that wait, by the words they begin with. */
export const leaveReminders = (jobs: readonly { id: string; message?: string; nextRunAt: string }[]): LeaveReminder[] =>
  jobs.flatMap((j) => (j.message && LEAVE_REMINDER.test(j.message) ? [{ id: j.id, text: j.message, at: Date.parse(j.nextRunAt) }] : []));

/** Google's calendar tools: when an event moved or is deleted, the reminder to leave for it stays where it was, and he is told so. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const withLeaveNote = (t: Tool<any>, schedules: ScheduleService): Tool<any> => (t.name !== "google_calendar_update" && t.name !== "google_calendar_delete" ? t : { ...t, async run(i: unknown, ctx: ToolContext) {
  const out = await t.run(i, ctx);
  if (typeof out !== "string" || !/^(?:Moved |Deleted\.)/.test(out)) return out;
  const say = (at: number) => localWhen(at, localZone());
  try { const waiting = leaveReminders((await schedules.jobs()).jobs); return out + (out.startsWith("Moved ") ? leaveStillAt(out, waiting, say) : leaveAfterDelete(waiting, say)); } catch { return out; }
} });
