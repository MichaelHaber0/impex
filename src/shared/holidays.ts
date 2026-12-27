// Days on which a place's ordinary opening hours often do not hold (E-1858, ADR-0400). "Is Target open tomorrow", asked on
// December 23, was answered with the hours of any Thursday. Worked out here, not looked up; only days that put people before a
// closed door, not a calendar of every feast, and nothing for a country whose days are not known here.
const CHRISTMAS = new Set("us ca gb ie au nz za de at ch li fr be nl lu it es pt mt dk se no fi is pl cz sk hu si hr ee lv lt gr cy mx br ar cl co pe uy py bo ec ve cr pa gt hn sv ni do pr ph".split(" "));
const BOXING = new Set(["gb", "ca", "au", "nz", "za"]);

const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));
const isoOf = (t: Date) => t.toISOString().slice(0, 10);
const plus = (iso: string, days: number) => isoOf(new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000));
/** The n-th weekday of a month (0 = Sunday); -1: the last one. */
function nth(y: number, m: number, weekday: number, n: number): string {
  if (n < 0) { const end = utc(y, m + 1, 0); return isoOf(utc(y, m, end.getUTCDate() - ((end.getUTCDay() - weekday + 7) % 7))); }
  return isoOf(utc(y, m, 1 + ((weekday - utc(y, m, 1).getUTCDay() + 7) % 7) + (n - 1) * 7));
}
/** Easter Sunday of the western churches (the anonymous Gregorian rule). */
export function easter(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, e = b % 4, g = Math.floor((8 * b + 13) / 25), h = (19 * a + b - Math.floor(b / 4) - g + 15) % 30;
  const l = (32 + 2 * e + 2 * Math.floor(c / 4) - h - (c % 4)) % 7, k = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * k + 114;
  return isoOf(utc(y, Math.floor(n / 31), (n % 31) + 1));
}

/** `offices`: banks, post and public offices close, most shops do not. */
export interface Holiday { name: string; offices?: true }
export function holidayOn(iso: string, country: string): Holiday | undefined {
  if (!CHRISTMAS.has(country)) return undefined;
  const y = Number(iso.slice(0, 4)), day = iso.slice(5), us = country === "us" || country === "pr", west = country !== "gr" && country !== "cy" ? easter(y) : "";
  const fixed = ({ "12-24": "Christmas Eve", "12-25": "Christmas Day", "12-31": "New Year's Eve", "01-01": "New Year's Day" } as Record<string, string>)[day]
    ?? (day === "12-26" && !us ? (BOXING.has(country) ? "Boxing Day" : "the second day of Christmas") : undefined);
  if (fixed) return { name: fixed };
  if (iso === west) return { name: "Easter Sunday" };
  if (west && !us) { if (iso === plus(west, -2)) return { name: "Good Friday" }; if (iso === plus(west, 1)) return { name: "Easter Monday" }; }
  if (!us) return undefined;
  const thanks = nth(y, 11, 4, 4);
  const big = ({ [`${y}-07-04`]: "Independence Day", [nth(y, 5, 1, -1)]: "Memorial Day", [nth(y, 9, 1, 1)]: "Labor Day", [thanks]: "Thanksgiving", [plus(thanks, 1)]: "the day after Thanksgiving" } as Record<string, string>)[iso];
  if (big) return { name: big };
  const office = ({ [nth(y, 1, 1, 3)]: "Martin Luther King Jr. Day", [nth(y, 2, 1, 3)]: "Presidents' Day", [`${y}-06-19`]: "Juneteenth", [nth(y, 10, 1, 2)]: "Columbus Day", [`${y}-11-11`]: "Veterans Day" } as Record<string, string>)[iso];
  return office ? { name: office, offices: true } : undefined;
}

/** What to say under opening hours when today or one of the two days after is such a day. `today`: the user's own day. */
export function holidayNote(today: string, country: string | undefined): string | undefined {
  const days = [0, 1, 2].flatMap((n) => {
    const iso = plus(today, n), h = holidayOn(iso, country ?? "");
    return h ? [{ ...h, when: n === 0 ? "today" : n === 1 ? "tomorrow" : new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`)) }] : [];
  });
  if (!days.length) return undefined;
  const list = days.map((d) => `${d.when} is ${d.name}`).join(", ");
  return `${list[0]!.toUpperCase()}${list.slice(1)}${days.every((d) => d.offices)
    ? ", a federal holiday: banks, post offices and public offices are closed, most shops are open. Say so."
    : ": the hours above are the ordinary ones, and many places close early or stay closed. Say so."}`;
}
