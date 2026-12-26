// Dates in a calculation (E-1882). Free models put "2027-01-12 - 2026-12-24" or "date(2027, 11, 9) - date(2025, 5, 2)" into
// the calculator, and it answered -48, because it read a date as two subtractions; or it refused, and the model tried
// again and again. Here every date becomes the number of its day and the calculator does the rest. Whether the result is a
// day or a number of days is found by moving all dates on: a day moves with them, the time between two does not.

const DAY = 86_400_000;
const CLOCK = "[T ]\\d\\d:\\d\\d(?::\\d\\d(?:\\.\\d+)?)?(Z|[+-]\\d\\d:?\\d\\d)?";
const D = `(?<![\\d.])[12]\\d{3}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\\d|3[01])(?:${CLOCK.replace("(Z", "(?:Z")})?(?!\\d)`;
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b\\.?";
const YEAR = "([12]\\d{3})\\b", NTH = "(\\d{1,2})(?:st|nd|rd|th)?";
const re = (source: string) => new RegExp(source, "gi");
const two = (n: string) => n.padStart(2, "0");
const month = (name: string) => two(String("janfebmaraprmayjunjulaugsepoctnovdec".indexOf(name.slice(0, 3).toLowerCase()) / 3 + 1));

const DATES = re(`(?<!\\d[-+*/])${D}`), WITH_CLOCK = new RegExp(`${CLOCK}$`, "i");
const A_DATE = re(`\\b(?:today|tomorrow|yesterday|now|date\\w*)\\b|\\b${MONTH}|\\b\\d{1,2}/\\d{1,2}/${YEAR}`);
const HOW = "Write every date as YYYY-MM-DD, today's as well: 2027-01-12 - 2026-12-24 is the days between two, 2026-12-24 + 45 the date 45 days later.";

/** What models write, in this order, and what is made of it. */
const FORMS: [RegExp, (...m: string[]) => string][] = [
  [/["'“”‘’`]/g, () => ""],
  [/−/g, () => "-"],
  // "Dec 24, 2026", "3rd of march 2027", datetime.date(2026, 12, 24), date(2026-12-24), date(2026-12-24, +45)
  [re(`\\b${MONTH} ${NTH},? ${YEAR}`), (_, m, d, y) => `${y}-${month(m!)}-${two(d!)}`],
  [re(`\\b${NTH} (?:of )?${MONTH},? ${YEAR}`), (_, d, m, y) => `${y}-${month(m!)}-${two(d!)}`],
  [re(`\\b(?:datetime\\.)?date(?:time)?\\s*\\(\\s*${YEAR}\\s*,\\s*(\\d{1,2})\\s*,\\s*(\\d{1,2})\\s*\\)`), (_, y, m, d) => `${y}-${two(m!)}-${two(d!)}`],
  [re(`\\bdate(?:time)?\\s*\\(\\s*(${D})\\s*\\)`), (_, d) => d!],
  [re(`\\bdate(?:time|_?add)?\\s*\\(\\s*(${D})\\s*,([^(),]*)\\)`), (_, d, n) => `(${d} + (${n}))`],
  [re(`(${D})([-+])(?=${D})`), (_, d, op) => `${d} ${op} `],
  // "days between … and …", "… to …", date_diff(…, …)
  [re(`^(?!\\s*(?:min|max)\\b)[a-z_ ]*\\(?\\s*(${D})\\s*(?:and|,)\\s*(${D})\\s*\\)?$`), (_, a, b) => `abs(${b} - ${a})`],
  [re(`^[a-z ]*(${D})\\s*(?:to|until|till|through|–|—)\\s*(${D})$`), (_, a, b) => `${b} - ${a}`],
  // timedelta(days=45), "45 days", "6 weeks", days(… - …), (… - …).days
  [/\btimedelta\s*\(\s*(day|week)s\s*=\s*(\d+)\s*\)/gi, (_, unit, n) => `${n} ${unit}s`],
  [/\bdays\s*\(/gi, () => "("],
  [/\)\s*\.\s*days\b/gi, () => ")"],
  [/(\d+(?:\.\d+)?)\s*weeks?\b/gi, (_, n) => `(${n} * 7)`],
  [/(\d+(?:\.\d+)?)\s*days?\b/gi, (_, n) => n!],
];
const MONTHS_ON = re(`(${D})\\s*([+-])\\s*(\\d{1,4})\\s*(month|year)s?\\b`), PAIR = new RegExp(`^(abs)?[(\\s]*(${D})\\s*-\\s*(${D})[)\\s]*$`, "i");

/** The number of a day, with the part of it that has gone by where the time counts. */
function dayOf(date: string, exact = false): number {
  const day = date.slice(0, 10), at = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(at) || new Date(at).toISOString().slice(0, 10) !== day) throw new Error(`There is no such day as ${day}.`);
  return (exact ? Date.parse(date.replace(" ", "T").replace(/(?<!z|[+-]\d\d:?\d\d)$/i, "Z")) : at) / DAY;
}
/** So many months on, on the same day or the last one that month has. */
function monthsOn(day: number, months: number): number {
  const d = new Date(day * DAY), y = d.getUTCFullYear(), m = d.getUTCMonth() + months;
  return Date.UTC(y, m, Math.min(d.getUTCDate(), new Date(Date.UTC(y, m + 1, 0)).getUTCDate())) / DAY;
}

const named = (day: number, how: "long" | "short") => new Date(Math.round(day * 1440) * 60_000).toLocaleDateString("en-US", { timeZone: "UTC", weekday: how, year: "numeric", month: how, day: "numeric" });
const count = (n: number, unit: string) => (n ? [`${n} ${unit}${Math.abs(n) === 1 ? "" : "s"}`] : []);
const list = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0] ?? "");
/** "921 days (131 weeks and 4 days; 2 years, 6 months and 7 days)", "15 hours and 30 minutes (15.5 hours)" */
function between(from: number, to: number, format: (n: number) => string): string {
  const minutes = Math.round((to - from) * 1440);
  if (minutes % 1440) {
    const m = Math.abs(minutes);
    return `${minutes < 0 ? "minus " : ""}${list([...count(Math.floor(m / 1440), "day"), ...count(Math.floor(m / 60) % 24, "hour"), ...count(m % 60, "minute")])} (${format(minutes / 60)} hours)`;
  }
  const days = minutes / 1440, all = days ? count(days, "day")[0]! : "0 days";
  if (days < 14) return all;
  let months = Math.floor(days / 31);
  while (monthsOn(from, months + 1) <= to) months++;
  const calendar = list([...count(Math.floor(months / 12), "year"), ...count(months % 12, "month"), ...count(Math.round(to - monthsOn(from, months)), "day")]);
  return `${all} (${list([...count(Math.floor(days / 7), "week"), ...count(days % 7, "day")])}${months >= 2 ? `; ${calendar}` : ""})`;
}

/** The result of a calculation with dates in it, in words; nothing when there is no date in it. */
export function dateSum(expression: string, evaluate: (src: string) => number, format: (n: number) => string): string | undefined {
  let s = expression.trim();
  for (const [form, made] of FORMS) s = s.replace(form, made);
  const dates = s.match(DATES) ?? [];
  if (!dates.length) {
    if (expression.search(A_DATE) >= 0) throw new Error(HOW);
    return undefined;
  }
  for (let t = ""; t !== s;) { t = s; s = s.replace(MONTHS_ON, (_, d: string, sign: string, n: string, unit: string) => new Date(monthsOn(dayOf(d), Number(sign + n) * (/year/i.test(unit) ? 12 : 1)) * DAY).toISOString().slice(0, 10)); }
  // Counted to the minute only when every date has a time, and all of them in the same way.
  const clocks = dates.map((d) => WITH_CLOCK.exec(d)), exact = clocks.every(Boolean), zoned = clocks.filter((c) => c?.[1]).length;
  if (exact && zoned && zoned < dates.length) throw new Error("Give both times in the same time zone.");
  const pair = PAIR.exec(s);
  if (pair) {
    const a = dayOf(pair[2]!, exact), b = dayOf(pair[3]!, exact), [from, to] = pair[1] && a < b ? [a, b] : [b, a];
    // With their weekdays: a model that has to add one makes it up ("Christmas is on Thursday", live, 2026).
    return `${between(from, to, format)}${exact ? "" : `, from ${named(from, "short")} to ${named(to, "short")}`}`;
  }
  const at = (moved: number) => evaluate(s.replace(DATES, (d) => `(${dayOf(d, exact) + moved})`));
  let result: number;
  try { result = at(0); } catch (e) { throw new Error(/no such day/.test((e as Error).message) ? (e as Error).message : `${(e as Error).message}. ${HOW}`); }
  const one = at(1) - result, far = at(1000) - result, near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  if (near(one, 0) && near(far, 0)) return format(result);
  if (!near(one, 1) || !near(far, 1000)) throw new Error("Of two dates one can only subtract one from the other, and to one date add or subtract days.");
  const iso = new Date(Math.round(result * 1440) * 60_000).toISOString();
  const alone = s === dates[0] && s === expression.trim(), closed = /^[\d+-]+$/.test(expression.trim());
  return `${named(result, "long")}${alone ? "" : ` (${iso.slice(0, exact ? 16 : 10).replace("T", " ")})`}${closed ? `; as a subtraction ${format(evaluate(expression))}` : ""}`;
}
