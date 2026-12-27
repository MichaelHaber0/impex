// Events of a calendar feed (iCalendar) between two moments, repeating ones worked out (ADR-0422). The feeds of Google, iCloud and
// Outlook give a weekly meeting once, with a rule: read without it, every week but the first looked free.
import { addDays, daysBetween, momentOn, monthsOn, weekdayOf } from "./due.ts";
import { zoneSaid } from "./zones.ts";

export interface FeedEvent { title: string; start: number; end: number; where?: string; allDay: boolean; /** He is shown as free, or has said no. */ free?: true }
export interface Feed { events: FeedEvent[]; /** Events that are not worked out: a rule that is not understood here (only its first time is known), or too much to read. */ unsure: number }

const MAX_EVENTS = 20_000, MAX_FOUND = 2_000, /** Days looked at for one event. */ MAX_DAYS = 40_000, DAY = 86_400_000;
/** For a whole feed: somebody else writes it, any person can send one, and this process answers everybody. What is left then counts as `unsure`. */
const MAX_MS = 300;
/** No rule is followed further: one that never fits has to end. */
const LAST = "2200";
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
  const every = Math.max(1, Number(rule.get("INTERVAL") ?? 1) || 1), freq = rule.get("FREQ"), by = [...new Set(rule.get("BYDAY")?.split(","))];
  const ahead = (days: number) => (rule.has("COUNT") ? 0 : Math.max(0, Math.floor(daysBetween(first, near) / (days * every)) - 1) * days * every);
  const weekdays = by.map((d) => WEEK.indexOf(d.slice(-2)));
  if (freq === "DAILY") { for (let day = addDays(first, ahead(1)); ; day = addDays(day, every)) { if (day > LAST) return; yield !by.length || weekdays.includes(weekdayOf(day)) ? day : ""; } }
  if (freq === "WEEKLY") {
    const starts = WEEK.indexOf(rule.get("WKST") ?? "MO"), on = by.length ? weekdays : [weekdayOf(first)], order = [...new Set(on)].map((d) => (d - starts + 7) % 7).sort((a, b) => a - b);
    for (let week = addDays(first, ahead(7) - ((weekdayOf(first) - starts + 7) % 7)); ; week = addDays(week, 7 * every)) { if (week > LAST) return; for (const d of order) { const day = addDays(week, d); if (day >= first) yield day; } }
  }
  const months = freq === "YEARLY" ? 12 * every : every, wanted = (rule.get("BYMONTHDAY") ?? (by.length ? "" : first.slice(8))).split(",").filter(Boolean).map(Number);
  for (let k = 0; ; k += months) {
    if (monthsOn(`${first.slice(0, 8)}01`, k) > LAST) return;
    const month = monthsOn(`${first.slice(0, 8)}01`, k), last = Number(addDays(monthsOn(month, 1), -1).slice(8)), found = new Set<number>();
    for (const d of wanted) { const n = d < 0 ? last + 1 + d : d; if (n >= 1 && n <= last) found.add(n); } // no 31st: that month is left out
    for (const d of by) {
      const nth = Number(d.slice(0, -2) || 0), days = Array.from({ length: last }, (_, i) => i + 1).filter((n) => weekdayOf(`${month.slice(0, 8)}${String(n).padStart(2, "0")}`) === WEEK.indexOf(d.slice(-2)));
      for (const n of nth === 0 ? days : [days.at(nth > 0 ? nth - 1 : nth)]) if (n !== undefined) found.add(n);
    }
    for (const n of [...found].sort((a, b) => a - b)) { const day = `${month.slice(0, 8)}${String(n).padStart(2, "0")}`; if (day >= first) yield day; }
    if (!found.size) yield ""; // counts as a step
  }
}
function understood(rule: Map<string, string>, first: string): boolean {
  const freq = rule.get("FREQ") ?? "", by = rule.get("BYDAY");
  if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq) || [...rule.keys()].some((k) => !["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTHDAY", "WKST", "BYMONTH"].includes(k))) return false;
  if (!/^\d{1,3}$/.test(rule.get("INTERVAL") ?? "1")) return false;
  if (by && !by.split(",").every((d) => /^[+-]?\d?(?:SU|MO|TU|WE|TH|FR|SA)$/.test(d))) return false;
  if (rule.has("BYMONTHDAY") && (by || freq === "DAILY" || freq === "WEEKLY")) return false;
  return !rule.has("BYMONTH") || (freq === "YEARLY" && Number(rule.get("BYMONTH")) === Number(first.slice(5, 7)));
}

/** A copy of its own: a piece cut from a text keeps the whole text in memory, and one title kept a calendar of 2 MB (E-2242). */
const alone = (s: string) => Buffer.from(s, "utf16le").toString("utf16le");
const plain = (v: string) => alone(v.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").replace(/\s+/g, " ").trim().slice(0, 300));

/** What an event is read for; any other line of it is passed over. */
const WANTED = new Set(["DTSTART", "DTEND", "DURATION", "SUMMARY", "LOCATION", "STATUS", "TRANSP", "UID", "RRULE", "EXDATE", "RECURRENCE-ID"]);
/** "NAME;PARAM=x:value"; a colon inside quotes is part of a parameter. */
function propOf(line: string): [string, Prop] | undefined {
  const name = /^[A-Z-]{3,13}(?=[;:])/.exec(line)?.[0];
  if (!name || !WANTED.has(name)) return undefined;
  let at = name.length, quoted = false;
  for (const end = Math.min(line.length, 2_000); at < end && (quoted || line[at] !== ":"); at++) if (line[at] === '"') quoted = !quoted;
  return line[at] === ":" ? [name, { params: line.slice(name.length, at), value: line.slice(at + 1) }] : undefined;
}

/** `zone`: his own, for times that name none. */
export function readFeed(text: string, from: number, to: number, zone: string): Feed {
  const until = performance.now() + MAX_MS, late = () => performance.now() > until;
  const known = new Map<string, string>();
  const zoneOf = (name: string | undefined): string => {
    if (!name) return zone;
    let z = known.get(name);
    if (!z) known.set(name, (z = OUTLOOK[name.toLowerCase()] ?? zoneSaid(name.slice(0, 100).replace(/^\/?(?:[\w.-]+\/)*?(?=[A-Z][a-z]+\/)/, ""), false).zone ?? zone));
    return z;
  };
  const found: Map<string, Prop[]>[] = [];
  let open: Map<string, Prop[]> | undefined, inner = 0, unsure = 0, n = 0;
  for (const line of text.slice(0, 10_000_000).replace(/\r?\n[ \t]/g, "").split(/\r?\n/)) {
    if (++n % 1_000 === 0 && late()) { unsure++; break; }
    if (line === "BEGIN:VEVENT") { open = new Map(); inner = 0; continue; }
    if (!open) continue;
    if (line === "END:VEVENT") { if (found.length < MAX_EVENTS) found.push(open); else unsure++; open = undefined; continue; }
    if (line.startsWith("BEGIN:")) inner++; // an alarm in it has a description and a length of its own
    else if (line.startsWith("END:")) inner--;
    else if (!inner) {
      const p = propOf(line), had = p && open.get(p[0]);
      if (had) { if (p[0] === "EXDATE") had.push(p[1]); } else if (p) open.set(p[0], [p[1]]);
    }
  }
  const get = (e: Map<string, Prop[]>, k: string) => e.get(k)?.[0];
  // Days far from the ones asked for need no clock: most of a calendar is long over. Two days cover every zone.
  const dayOf = (v: string | undefined) => (v && /^\s*\d{8}/.test(v) ? v.trim().slice(0, 8) : undefined), short = (t: number) => new Date(Math.max(0, t)).toISOString().slice(0, 10).replaceAll("-", ""), after = short(to + 2 * DAY);
  // One time of a repeating event that was moved or called off stands beside the rule, under the time it had.
  const changed = new Map<string, Set<number>>();
  for (const e of found) {
    if (!e.has("RECURRENCE-ID") || late()) continue;
    const was = wall(get(e, "RECURRENCE-ID"), zoneOf), uid = get(e, "UID")?.value;
    if (was && uid) changed.set(uid, (changed.get(uid) ?? new Set()).add(momentIn(was)));
  }
  const out: FeedEvent[] = [];
  for (const [k, e] of found.entries()) {
    if (late()) { unsure += found.length - k; break; }
    const first = dayOf(get(e, "DTSTART")?.value), once = !e.has("RRULE") || e.has("RECURRENCE-ID"), ended = dayOf(get(e, "DTEND")?.value) ?? (e.has("DURATION") ? undefined : first);
    if (!first || first > after || (once && ended && ended < short(from - 2 * DAY))) continue;
    const start = wall(get(e, "DTSTART"), zoneOf);
    if (!start || get(e, "STATUS")?.value === "CANCELLED") continue;
    const begins = momentIn(start), ends = wall(get(e, "DTEND"), zoneOf), long = Math.max(0, ends ? momentIn(ends) - begins : get(e, "DURATION") ? lengthOf(get(e, "DURATION")!.value) : start.dateOnly ? DAY : 0);
    const where = get(e, "LOCATION")?.value;
    const put = (at: number) => { if (at < to && at + Math.max(long, 1) > from && out.length < MAX_FOUND) out.push({ title: plain(get(e, "SUMMARY")?.value ?? "") || "(no title)", start: at, end: at + long, allDay: start.dateOnly, ...(where ? { where: plain(where) } : {}), ...(get(e, "TRANSP")?.value === "TRANSPARENT" ? { free: true as const } : {}) }); };
    const said = get(e, "RRULE")?.value;
    if (!said || e.has("RECURRENCE-ID")) { put(begins); continue; }
    const rule = new Map(said.toUpperCase().split(";").map((x) => x.split("=") as [string, string]));
    if (!understood(rule, start.day)) { unsure++; put(begins); continue; }
    const early = from - long - 3 * DAY, near = short(early), off = new Set(changed.get(get(e, "UID")?.value ?? ""));
    for (const p of e.get("EXDATE") ?? []) for (const value of p.value.split(",")) {
      const day = dayOf(value);
      if (!day || day < near || day > after) continue;
      if (late()) break;
      const w = wall({ params: p.params, value }, zoneOf);
      if (w) off.add(momentIn(w));
    }
    const stops = rule.has("UNTIL") ? wall({ params: "", value: rule.get("UNTIL")! }, () => start.zone) : undefined, last = stops ? momentIn(stops) + (stops.dateOnly ? DAY - 1 : 0) : Infinity;
    let left = rule.has("COUNT") ? Number(rule.get("COUNT")) : Infinity, steps = 0;
    for (const day of daysOf(rule, start.day, new Date(Math.max(0, early)).toISOString().slice(0, 10))) {
      if (left <= 0) break;
      if (++steps > MAX_DAYS || (steps % 32 === 0 && late())) { unsure++; break; }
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
