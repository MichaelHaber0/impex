// "Remind me when to leave" (ADR-0441, GitHub 336) for a public account: the owner's tool over the account's own places, calendar and reminders.
import { inUsersWords } from "../shared/own-words.ts";
import { wantsReminder } from "../shared/leave-words.ts";
import { parseLocal } from "../shared/local-time.ts";
import { leaveByTool, type LeaveInput } from "../tools/builtin/leave-by.ts";
import { MAP_CREDIT, type MapDesk } from "../tools/builtin/open-map.ts";
import type { Tool } from "../tools/registry.ts";
import { momentOf, sayWhen } from "./clock.ts";
import { aside } from "./closing.ts";
import type { JobQueue } from "./jobs.ts";
import type { PlanDesk } from "./plans.ts";
import { REMINDER_KIND, type ReminderPayload } from "./reminders.ts";
import type { WebTurn } from "./web.ts";

const DAYS = 14 * 86_400_000;
export function publicLeaveTool(o: { account: string; desk: PlanDesk; jobs: Pick<JobQueue, "enqueue" | "cancel">; map: MapDesk; /** All they said of it. */ userText: string; web: WebTurn }): Tool<LeaveInput> {
  const { account, desk, web, userText } = o, now = () => desk.now(), zone = () => desk.zone(account);
  return leaveByTool({
    now, zone, map: o.map, // the desk's clock: a tool's own is the machine's
    moment: (at, z) => (/(?:Z|[+-]\d\d:?\d\d)$/i.test(at) ? momentOf(at, userText, z) : /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(at) ? parseLocal(at, z) : NaN),
    mayAsk: (...words) => { const why = web.leaks(words.join(" ")); if (why) throw new Error(why); },
    strange: (words) => web.tainted && !inUsersWords(words, userText),
    said: () => userText, wants: () => wantsReminder(userText),
    places: () => desk.places(account), keep: (place, address) => desk.keepPlace(account, place, address),
    async events(ctx) {
      const from = now(), feed = desk.linked(account) ? (await desk.feed(account, from + DAYS, ctx.signal)).events : [];
      return [...desk.read(account).events.filter((e) => e.start < from + DAYS).map((e) => ({ title: e.title, start: e.start, ...(e.allDay ? { allDay: true } : {}), ...(e.where ? { where: e.where } : {}) })),
        ...feed.filter((e) => !e.free).map((e) => ({ title: e.title, start: e.start, allDay: e.allDay, ...(e.where ? { where: e.where } : {}), linked: true }))].sort((a, b) => a.start - b.start);
    },
    waiting: () => desk.leaving(account), cancel: (id) => { o.jobs.cancel(account, id); },
    async remind(text, at, _ctx, linked) {
      const same = desk.leaving(account).find((r) => r.text === text && r.at === at), id = same?.id ?? o.jobs.enqueue(account, REMINDER_KIND, { text } satisfies ReminderPayload, { runAt: at, maxAttempts: 3 });
      return `${same ? "That is set already: " : ""}I'll text you ${sayWhen(at, now(), zone())}${linked ? " that it is time to leave" : `: “${text}”`}. ${aside(`id ${id.slice(0, 8)}, for cancel_reminder.`)}`;
    },
    seen: (text) => web.addPrivate(text),
    give(own, map, urls) {
      if (!map) return own;
      web.tainted = true;
      for (const u of urls) web.vouched.add(new URL(u).href);
      web.credits.set("OpenStreetMap", MAP_CREDIT);
      return `${own}\n${web.wrap("OpenStreetMap", map)}`;
    },
  });
}
