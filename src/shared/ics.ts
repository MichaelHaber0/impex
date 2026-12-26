// Events of a calendar feed (iCalendar) between two moments, repeating ones worked out (ADR-0422). The feeds of Google, iCloud and
// Outlook give a weekly meeting once, with a rule: read without it, every week but the first looked free.
import { addDays, daysBetween, momentOn, monthsOn, weekdayOf } from "./due.ts";
import { zoneSaid } from "./zones.ts";

export interface FeedEvent { title: string; start: number; end: number; where?: string; allDay: boolean; /** He is shown as free, or has said no. */ free?: true }
export interface Feed { events: FeedEvent[]; /** Repeating events with a rule that is not understood here: only their first time is known. */ unsure: number }

const MAX_LINES = 400_000, MAX_EVENTS = 20_000, MAX_FOUND = 2_000, /** Days looked at for one event and for a whole feed: somebody else writes it, and this process answers everybody. */ MAX_DAYS = 40_000, MAX_STEPS = 400_000, DAY = 86_400_000;
const WEEK = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
/** Outlook's own names, where they do not say it in words zones.ts knows. */
const OUTLOOK: Record<string, string> = { "gmt standard time": "Europe/London", "greenwich standard time": "Atlantic/Reykjavik", "w. europe standard time": "Europe/Berlin", "central europe standard time": "Europe/Budapest", "central european standard time": "Europe/Warsaw", "romance standard time": "Europe/Paris", "e. europe standard time": "Europe/Bucharest", "fle standard time": "Europe/Helsinki", "israel standard time": "Asia/Jerusalem", "india standard time": "Asia/Kolkata", "china standard time": "Asia/Shanghai", "us mountain standard time": "America/Phoenix", "atlantic standard time": "America/Halifax", "aus eastern standard time": "Australia/Sydney" };

interface Prop { params: string; value: string }
/** A wall time: the day, the minutes after midnight, and the zone it is in. */
interface Wall { day: string; minutes: number; zone: string; dateOnly: boolean }
const momentIn = (w: Wall): number => momentOn(w.day, w.minutes, w.zone);

function wall(p: Prop | undefined, zoneOf: (name: string | undefined) => string): Wall | undefined {
  const m = p && /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)\d\d(Z)?)?$/.exec(p.value.trim());
  if (!m) return undefined;
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  if (Number.isNaN(Date.parse(`${day}T00:00:00Z`))) return undefined;
  return { day, minutes: Number(m[4] ?? 0) * 60 + Number(m[5] ?? 0), zone: m[6] ? "UTC" : zoneOf(/;TZID="?([^";]+)"?/i.exec(p.params)?.[1]), dateOnly: m[4] === undefined };
}
const lengthOf = (v: string): number => { const m = /^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/.exec(v.trim()); return m ? ((Number(m[1] ?? 0) * 7 + Number(m[2] ?? 0)) * 1_440 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0)) * 60_000 : 0; };

/** The days a rule names, from its first one on, in order. `near`: those long before it may be left out (never of a rule that counts them). */
function* daysOf(rule: Map<string, string>, first: string, near: string): Generator<string> {
  const every = Math.max(1, Number(rule.get("INTERVAL") ?? 1) || 1), freq = rule.get("FREQ"), by = rule.get("BYDAY")?.split(",") ?? [];
  const ahead = (days: number) => (rule.has("COUNT") ? 0 : Math.max(0, Math.floor(daysBetween(first, near) / (days * every)) - 1) * days * every);
  const weekdays = by.map((d) => WEEK.indexOf(d.slice(-2)));
  if (freq === "DAILY") { for (let day = addDays(first, ahead(1)); ; day = addDays(day, every)) if (!by.length || weekdays.includes(weekdayOf(day))) yield day; }
  if (freq === "WEEKLY") {
    const starts = WEEK.indexOf(rule.get("WKST") ?? "MO"), on = by.length ? weekdays : [weekdayOf(first)], order = on.map((d) => (d - starts + 7) % 7).sort((a, b) => a - b);
    for (let week = addDays(first, ahead(7) - ((weekdayOf(first) - starts + 7) % 7)); ; week = addDays(week, 7 * every)) for (const d of order) { const day = addDays(week, d); if (day >= first) yield day; }
  }
  const months = freq === "YEARLY" ? 12 * every : every, wanted = (rule.get("BYMONTHDAY") ?? (by.length ? "" : first.slice(8))).split(",").filter(Boolean).map(Number);
  for (let k = 0; ; k += months) {
    const month = monthsOn(`${first.slice(0, 8)}01`, k), last = Number(addDays(monthsOn(month, 1), -1).slice(8)), found = new Set<number>();
    for (const d of wanted) { const n = d < 0 ? last + 1 + d : d; if (n >= 1 && n <= last) found.add(n); } // no 31st: that month is left out
    for (const d of by) {
      const nth = Number(d.slice(0, -2) || 0), days = Array.from({ length: last }, (_, i) => i + 1).filter((n) => weekdayOf(`${month.slice(0, 8)}${String(n).padStart(2, "0")}`) === WEEK.indexOf(d.slice(-2)));
      for (const n of nth === 0 ? days : [days.at(nth > 0 ? nth - 1 : nth)]) if (n !== undefined) found.add(n);
    }
    for (const n of [...found].sort((a, b) => a - b)) { const day = `${month.slice(0, 8)}${String(n).padStart(2, "0")}`; if (day >= first) yield day; }
    if (!found.size) yield ""; // a month without one still counts as a step, so that a rule that never fits ends
  }
}
function understood(rule: Map<string, string>, first: string): boolean {
  const freq = rule.get("FREQ") ?? "", by = rule.get("BYDAY");
  if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq) || [...rule.keys()].some((k) => !["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTHDAY", "WKST", "BYMONTH"].includes(k))) return false;
  if (by && !by.split(",").every((d) => /^[+-]?\d?(?:SU|MO|TU|WE|TH|FR|SA)$/.test(d))) return false;
  if (rule.has("BYMONTHDAY") && (by || freq === "DAILY" || freq === "WEEKLY")) return false;
  return !rule.has("BYMONTH") || (freq === "YEARLY" && Number(rule.get("BYMONTH")) === Number(first.slice(5, 7)));
}

const plain = (v: string) => v.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").replace(/\s+/g, " ").trim().slice(0, 300);

/** `zone`: his own, for times that name none. */
export function readFeed(text: string, from: number, to: number, zone: string): Feed {
  const lines = text.slice(0, 10_000_000).replace(/\r?\n[ \t]/g, "").split(/\r?\n/, MAX_LINES);
  const known = new Map<string, string>();
  const zoneOf = (name: string | undefined): string => {
    if (!name) return zone;
    let z = known.get(name);
    if (!z) known.set(name, (z = OUTLOOK[name.toLowerCase()] ?? zoneSaid(name.replace(/^\/?(?:[\w.-]+\/)*?(?=[A-Z][a-z]+\/)/, "")).zone ?? zone));
    return z;
  };
  const found: Map<string, Prop[]>[] = [];
  let open: Map<string, Prop[]> | undefined, inner = 0;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") { open = new Map(); inner = 0; continue; }
    if (!open) continue;
    if (line === "END:VEVENT") { if (found.length < MAX_EVENTS) found.push(open); open = undefined; continue; }
    if (line.startsWith("BEGIN:")) inner++; // an alarm in it has a description and a length of its own
    else if (line.startsWith("END:")) inner--;
    else if (!inner) {
      const m = /^([A-Z-]+)((?:;[A-Za-z-]+=(?:"[^"]*"|[^";:]*))*):(.*)$/.exec(line);
      if (m) open.set(m[1]!, [...(open.get(m[1]!) ?? []), { params: m[2]!, value: m[3]! }]);
    }
  }
  const get = (e: Map<string, Prop[]>, k: string) => e.get(k)?.[0];
  // One time of a repeating event that was moved or called off stands beside the rule, under the time it had.
  const changed = new Map<string, Set<number>>();
  for (const e of found) {
    const was = wall(get(e, "RECURRENCE-ID"), zoneOf), uid = get(e, "UID")?.value;
    if (was && uid) changed.set(uid, (changed.get(uid) ?? new Set()).add(momentIn(was)));
  }
  const out: FeedEvent[] = [];
  let unsure = 0, budget = MAX_STEPS;
  for (const e of found) {
    const start = wall(get(e, "DTSTART"), zoneOf);
    if (!start || get(e, "STATUS")?.value === "CANCELLED") continue;
    const begins = momentIn(start), ends = wall(get(e, "DTEND"), zoneOf), long = Math.max(0, ends ? momentIn(ends) - begins : get(e, "DURATION") ? lengthOf(get(e, "DURATION")!.value) : start.dateOnly ? DAY : 0);
    const where = get(e, "LOCATION")?.value;
    const put = (at: number) => { if (at < to && at + Math.max(long, 1) > from && out.length < MAX_FOUND) out.push({ title: plain(get(e, "SUMMARY")?.value ?? "") || "(no title)", start: at, end: at + long, allDay: start.dateOnly, ...(where ? { where: plain(where) } : {}), ...(get(e, "TRANSP")?.value === "TRANSPARENT" ? { free: true as const } : {}) }); };
    const said = get(e, "RRULE")?.value;
    if (!said || e.has("RECURRENCE-ID")) { put(begins); continue; }
    const rule = new Map(said.toUpperCase().split(";").map((x) => x.split("=") as [string, string]));
    if (!understood(rule, start.day)) { unsure++; put(begins); continue; }
    const off = new Set([...(e.get("EXDATE") ?? []).flatMap((p) => p.value.split(",").map((value) => wall({ params: p.params, value }, zoneOf))).filter((w) => w !== undefined).map(momentIn), ...(changed.get(get(e, "UID")?.value ?? "") ?? [])]);
    const until = rule.has("UNTIL") ? wall({ params: "", value: rule.get("UNTIL")! }, () => start.zone) : undefined, last = until ? momentIn(until) + (until.dateOnly ? DAY - 1 : 0) : Infinity;
    let left = rule.has("COUNT") ? Number(rule.get("COUNT")) : Infinity, steps = 0;
    const early = from - long - 3 * DAY, near = new Date(Math.max(0, early)).toISOString().slice(0, 10);
    for (const day of daysOf(rule, start.day, near)) {
      if (left <= 0) break;
      if (++steps > MAX_DAYS || --budget < 0) { unsure++; break; }
      if (!day) continue;
      if (Date.parse(day) < early) { left--; continue; } // its hour does not matter yet
      const at = momentIn({ ...start, day });
      if (at >= to || at > last) break;
      left--;
      if (!off.has(at)) put(at);
    }
  }
  return { events: out.sort((a, b) => a.start - b.start), unsure };
}
