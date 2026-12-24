// Calendar (.ics) and contact (.vcf) files from plain fields (ADR-0400, E-1846), for both of IMPEX's lines. A model that writes
// these formats itself gets a detail wrong and the phone then opens nothing, so it only fills in the fields. Every value is
// escaped: no text can start a line of its own. A field that cannot be used is refused in words the model can act on.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { wallToInstant } from "./local-time.ts";

export interface CardFile { name: string; mime: string; bytes: Buffer; /** What is in it, in words: the model checks it against what was asked. */ said: string }

/** A text value for a line of either format: no control characters, the format's own signs escaped, line breaks as "\n". */
export function escaped(value: string, max: number): string {
  return value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim().slice(0, max)
    .replace(/[\\;,]/g, "\\$&").replace(/\n/g, "\\n");
}

/** Folds a line to at most 75 octets (RFC 2426, RFC 5545): continuation lines begin with one space; never splits a UTF-8 character. */
export function fold(line: string): string {
  const out: string[] = [];
  let current = "", size = 0;
  for (const ch of line) {
    const bytes = Buffer.byteLength(ch);
    if (size + bytes > 75) { out.push(current); current = " "; size = 1; }
    current += ch; size += bytes;
  }
  out.push(current);
  return out.join("\r\n");
}

/** A file name from a title: letters, digits, space, dot, dash and underscore, no path. */
export function fileNameOf(title: string, ext: string): string {
  const base = title.normalize("NFKC").replace(/[^\p{L}\p{M}\p{N} ._-]+/gu, " ").replace(/\.+/g, ".").replace(/\s+/g, " ").replace(/^[\s.]+/, "").slice(0, 60).replace(/[\s.]+$/, "");
  return `${base || "IMPEX"}.${ext}`;
}

const file = (name: string, mime: string, lines: readonly string[], said: readonly string[]): CardFile =>
  ({ name, mime, bytes: Buffer.from(lines.map(fold).join("\r\n") + "\r\n", "utf8"), said: said.join("\n") });

/** The address as it may stand in a file: http or https, without a name or password in it. */
function webAddress(link: string | undefined): string | undefined {
  try {
    const url = new URL(link ?? "");
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

// ---- calendar

const DAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
const RULES = { daily: "FREQ=DAILY", weekdays: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", weekly: "FREQ=WEEKLY", biweekly: "FREQ=WEEKLY;INTERVAL=2", monthly: "FREQ=MONTHLY", yearly: "FREQ=YEARLY" } as const;
export const eventsInput = z.object({
  events: z.array(z.object({
    title: z.string().trim().min(1).max(200),
    start: z.string().trim().min(8).max(40).describe("2026-12-26T19:00 on the user's own clock; only 2026-12-26 for an all-day event."),
    end: z.string().trim().min(8).max(40).optional().describe("Written the same way. Left out: one hour, or that day."),
    location: z.string().max(300).optional(),
    notes: z.string().max(4000).optional(),
    link: z.string().max(1000).optional(),
    alert_minutes: z.number().int().min(0).max(40_320).optional().describe("An alert this many minutes before."),
    repeat: z.enum(["daily", "weekdays", "weekly", "biweekly", "monthly", "yearly"]).optional(),
    repeat_days: z.array(z.enum(DAYS)).max(7).optional().describe("For weekly or biweekly on several days."),
    repeat_until: z.string().trim().max(40).optional().describe("The last date, 2027-05-14."),
    timezone: z.string().max(60).optional().describe("IANA name, only when the time given is in another zone than the user's."),
  }).strict()).min(1).max(100),
}).strict();
type EventInput = z.infer<typeof eventsInput>["events"][number];

/** A date or a wall-clock time, held as if it were UTC, and what the text said about its zone. */
interface Moment { wall: number; day: boolean; offset?: number }
function moment(said: string): Moment {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(said);
  const wall = m ? Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +(m[4] ?? 0), +(m[5] ?? 0)) : NaN;
  // Read back, so that February 31 and 25:00 are refused and not moved on to another day.
  if (!m || Number.isNaN(wall) || new Date(wall).getUTCDate() !== +m[3]! || new Date(wall).getUTCMonth() !== +m[2]! - 1) {
    throw new Error(`"${said.slice(0, 40)}" is not a date. Write it as 2026-12-26T19:00, or 2026-12-26 for a whole day.`);
  }
  const z = m[6], offset = z === undefined ? undefined : /z/i.test(z) ? 0 : (z[0] === "-" ? -1 : 1) * (+z.slice(1, 3) * 60 + +z.slice(-2));
  return { wall, day: m[4] === undefined, ...(offset !== undefined ? { offset } : {}) };
}
const stamp = (t: number) => new Date(t).toISOString().replace(/[-:]/g, "").slice(0, 15);
const DAY = 86_400_000;
const words = (t: number, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...o }).format(new Date(t)).replace(/\u202f/g, " ");
const dayOf = (t: number) => words(t, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
const timeOf = (t: number) => words(t, { hour: "numeric", minute: "2-digit" });

function oneEvent(e: EventInput, now: number): { lines: string[]; said: string } {
  const start = moment(e.start), end = e.end ? moment(e.end) : undefined;
  if (e.timezone) try { new Intl.DateTimeFormat("en-US", { timeZone: e.timezone }); } catch { throw new Error(`"${e.timezone}" is not a time zone. Use the IANA name, like Asia/Tokyo, or leave it out for the user's own time.`); }
  if (end && end.day !== start.day) throw new Error(`"${e.title}": write start and end the same way, both with a time or both without.`);
  const last = end?.wall ?? (start.day ? start.wall : start.wall + 3_600_000);
  if (last < start.wall) throw new Error(`"${e.title}" ends before it starts.`);
  // No zone in the file: the phone shows the time as it was said, wherever it is. An exact moment only when the time belongs to
  // another zone; never for a repeating event, which as a fixed moment would shift by an hour when the clocks change.
  const exact = !start.day && !e.repeat && (e.timezone !== undefined || start.offset !== undefined);
  const at = (m: number) => !exact ? stamp(m) : `${stamp(start.offset !== undefined ? m - start.offset * 60_000 : wallToInstant(m, e.timezone!))}Z`;
  const until = e.repeat && e.repeat_until ? moment(e.repeat_until).wall : undefined;
  const days = e.repeat && /^(?:bi)?weekly$/.test(e.repeat) && e.repeat_days?.length ? DAYS.filter((d) => e.repeat_days!.includes(d)).join(",") : "";
  const link = webAddress(e.link), title = escaped(e.title, 200);
  const lines = ["BEGIN:VEVENT", `UID:${randomUUID()}@impex`, `DTSTAMP:${stamp(now)}Z`,
    ...(start.day ? [`DTSTART;VALUE=DATE:${stamp(start.wall).slice(0, 8)}`, `DTEND;VALUE=DATE:${stamp(last + DAY).slice(0, 8)}`] : [`DTSTART:${at(start.wall)}`, `DTEND:${at(last)}`]),
    `SUMMARY:${title}`,
    ...(e.location?.trim() ? [`LOCATION:${escaped(e.location, 300)}`] : []), ...(e.notes?.trim() ? [`DESCRIPTION:${escaped(e.notes, 4000)}`] : []), ...(link ? [`URL:${link}`] : []),
    ...(e.repeat ? [`RRULE:${RULES[e.repeat]}${days ? `;BYDAY=${days}` : ""}${until !== undefined ? `;UNTIL=${stamp(until).slice(0, 8)}${start.day ? "" : "T235959"}` : ""}`] : []),
    ...(e.alert_minutes !== undefined ? ["BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${title}`, `TRIGGER:-PT${e.alert_minutes}M`, "END:VALARM"] : []),
    "END:VEVENT"];
  const same = Math.floor(last / DAY) === Math.floor(start.wall / DAY);
  const when = start.day ? `${dayOf(start.wall)}${same ? "" : ` to ${dayOf(last)}`}, all day` : `${dayOf(start.wall)}, ${timeOf(start.wall)} to ${same ? "" : `${dayOf(last)}, `}${timeOf(last)}`;
  const more = [e.repeat ? `repeats ${e.repeat}${days ? ` on ${days.replaceAll(",", ", ")}` : ""}${until !== undefined ? ` until ${dayOf(until)}` : ""}` : "",
    exact ? `${e.timezone ? `${e.timezone} time` : "at the offset given"}; the phone shows it in its own` : "", !e.repeat && last + DAY < now ? "this is in the past" : ""].filter(Boolean).join("; ");
  return { lines, said: `${when}: ${e.title.replace(/\s+/g, " ")}${more ? ` (${more})` : ""}` };
}

/** One calendar file with these events. */
export function eventFile({ events }: z.infer<typeof eventsInput>, now: number): CardFile {
  const made = events.map((e) => oneEvent(e, now));
  return file(fileNameOf(events[0]!.title, "ics"), "text/calendar", ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//IMPEX//IMPEX//EN", "CALSCALE:GREGORIAN", ...made.flatMap((m) => m.lines), "END:VCALENDAR"], made.map((m) => m.said));
}

// ---- contacts

export const contactsInput = z.object({
  contacts: z.array(z.object({
    name: z.string().trim().max(120).optional(),
    phones: z.array(z.string().trim().min(1).max(40)).max(6).optional(),
    emails: z.array(z.string().trim().min(3).max(200)).max(6).optional(),
    company: z.string().trim().max(120).optional(),
    job_title: z.string().trim().max(120).optional(),
    address: z.string().trim().max(300).optional(),
    website: z.string().trim().max(500).optional(),
    birthday: z.string().trim().max(40).optional().describe("1990-04-03"),
    notes: z.string().max(2000).optional(),
  }).strict()).min(1).max(200),
}).strict();

function oneContact(c: z.infer<typeof contactsInput>["contacts"][number]): { lines: string[]; said: string } {
  const called = c.name || c.company;
  if (!called) throw new Error("Each contact needs a name or a company.");
  const bad = c.phones?.find((p) => !/^[+(]?[\d\s().\-/*#+]*\d(?:\s*(?:x|ext\.?)\s*\d+)?$/i.test(p) || p.replace(/\D/g, "").length < 3);
  if (bad) throw new Error(`"${bad}" is not a phone number.`);
  const [given = "", ...family] = (c.name ?? "").split(/\s+/), link = webAddress(c.website), text = (v: string, max: number) => escaped(v, max).replaceAll("\\n", " ");
  return { said: called.replace(/\s+/g, " "), lines: ["BEGIN:VCARD", "VERSION:3.0", `N:${text(family.join(" "), 120)};${text(given, 120)};;;`, `FN:${text(called, 120)}`,
    ...(c.company ? [`ORG:${text(c.company, 120)}`] : []), ...(c.name ? [] : ["X-ABSHOWAS:COMPANY"]), ...(c.job_title ? [`TITLE:${text(c.job_title, 120)}`] : []),
    ...(c.phones ?? []).map((p) => `TEL;TYPE=CELL,VOICE:${text(p, 40)}`), ...(c.emails ?? []).map((m) => `EMAIL;TYPE=INTERNET:${text(m, 200)}`),
    ...(c.address ? [`ADR;TYPE=HOME:;;${escaped(c.address, 300)};;;;`] : []), ...(link ? [`URL:${link}`] : []),
    ...(c.birthday ? [`BDAY:${new Date(moment(c.birthday).wall).toISOString().slice(0, 10)}`] : []), ...(c.notes?.trim() ? [`NOTE:${escaped(c.notes, 2000)}`] : []), "END:VCARD"] };
}

/** One contact file with these people or companies. */
export function contactFile({ contacts }: z.infer<typeof contactsInput>): CardFile {
  const made = contacts.map(oneContact);
  return file(made.length > 1 ? `${made.length} contacts.vcf` : fileNameOf(made[0]!.said, "vcf"), "text/vcard", made.flatMap((m) => m.lines), made.map((m) => m.said));
}
