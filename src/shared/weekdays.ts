// Does a weekday fit its date (E-1603, E-1777)? A model adds one by itself and is often wrong: "Friday, December 23, 2026" is a
// Wednesday. The owner's verifier and the public line (E-1884) hold their answers against the calendar with this.
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** Full names in either case, short ones only with a capital ("the sun may" is no date). The first three letters name the entry. */
const DAY_NAME = "((?:[Ss]un|[Mm]on|[Tt]ues|[Ww]ednes|[Tt]hurs|[Ff]ri|[Ss]atur)day\\b|(?:Sun|Mon|Tues?|Wed|Thu(?:rs?)?|Fri|Sat)\\b\\.?)";
const MONTH_NAME = `((?:${MONTHS.map((m) => `[${m[0]}${m[0]!.toLowerCase()}]${m.slice(1)}`).join("|")})\\b|(?:Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\\b\\.?)`;
const TO = "[ \\t]{0,3}(?:[\u2013\u2014/&,-]|to\\b|and\\b|or\\b|through\\b|until\\b)[ \\t]{0,3}"; // between the ends of a range, or two of a list
const DAY_NUMBER = `(\\d{1,2})(?!\\d)(?:st|nd|rd|th)?(?!${TO.replace(",", "")}\\d{1,2}(?!\\d))`;
const YEAR = "(?:,?[ \\t]{1,3}(\\d{4})(?!\\d))?";
const MONTH_FIRST = new RegExp(`${MONTH_NAME}[ \\t]{1,3}${DAY_NUMBER}${YEAR}`, "g");
const DAY_FIRST = new RegExp(`(?<!\\d)${DAY_NUMBER}(?:[ \\t]{1,3}of)?[ \\t]{1,3}${MONTH_NAME}${YEAR}`, "g");
const ISO_DATE = /(?<![\w-])(\d{4})-(\d\d)-(\d\d)(?![\w-])/g;
const BESIDE = "[ \\t,(|:*_\u2013\u2014-]{1,8}"; // "Friday, ", "**Friday** (", "| Friday | "
const DATED = "\u27e6(\\d*)-(\\d+)-(\\d+)\u27e7"; // a date found, in one form for all of them
const DAY_THEN_DATE = new RegExp(`(?<!${DAY_NAME}${TO})${DAY_NAME}${BESIDE}(?:the )?${DATED}`, "g");
const DATE_THEN_DAY = new RegExp(`${DATED}(?:${BESIDE}|[ \\t]{1,3}(?:is|was|falls on|fell on|will be)[ \\t]{1,3}(?:on[ \\t]{1,3})?(?:an?[ \\t]{1,3})?)${DAY_NAME}(?!${TO}${DAY_NAME})(?!${BESIDE}(?:the )?${DATED})`, "g");

/** From this year on every country counts its days in one calendar. */
const SAME_EVERYWHERE = 1924;

/**
 * The first weekday in an answer that is not its date's own ("Friday, December 23, 2026" is a Wednesday, E-1603). Only a
 * weekday written right beside its date counts, never one end of a range. A date without a year may be of any year the
 * answer names, else it is the one nearest to today. An older date is left alone (E-1777): "Saturday, 14 October 1066" is right in
 * the calendar of its time, and Greece kept that one until 1923. The words returned are the calendar's, none of the model's.
 */
export function wrongWeekday(answer: string, now: number): { date: string; is: string; not: string; yearNamed: boolean } | undefined {
  const at = (names: readonly string[], word: string) => names.findIndex((n) => n.slice(0, 3).toLowerCase() === word.slice(0, 3).toLowerCase());
  const mark = (year: string | undefined, month: number, day: string) => `\u27e6${year ?? ""}-${month}-${day}\u27e7`;
  const text = answer
    .replace(ISO_DATE, (_, y: string, m: string, d: string) => mark(y, Number(m), d))
    .replace(MONTH_FIRST, (_, m: string, d: string, y?: string) => mark(y, at(MONTHS, m) + 1, d))
    .replace(DAY_FIRST, (_, d: string, m: string, y?: string) => mark(y, at(MONTHS, m) + 1, d));
  if (/\b(?:BCE?|AD|CE)\b/.test(answer)) return undefined;
  const named = [...answer.matchAll(/(?<![\d$€£])(?:1\d|2[01])\d\d(?!\d|\s?[$€£])/g)].map((m) => Number(m[0]));
  const pairs = [
    ...[...text.matchAll(DAY_THEN_DATE)].map((m) => ({ at: m.index, day: m[2]!, year: m[3]!, month: Number(m[4]), date: Number(m[5]) })),
    ...[...text.matchAll(DATE_THEN_DAY)].map((m) => ({ at: m.index, day: m[4]!, year: m[1]!, month: Number(m[2]), date: Number(m[3]) })),
  ].sort((a, b) => a.at - b.at);
  for (const p of pairs) {
    const timeIn = (year: number) => Date.UTC(year, p.month - 1, p.date);
    const thisYear = new Date(now).getUTCFullYear();
    const nearest = [thisYear - 1, thisYear, thisYear + 1].sort((a, b) => Math.abs(timeIn(a) - now) - Math.abs(timeIn(b) - now))[0]!;
    const years = (p.year ? [Number(p.year)] : [...named, nearest]).filter((y) => new Date(timeIn(y)).getUTCDate() === p.date && p.month >= 1 && p.month <= 12);
    const said = at(WEEKDAYS, p.day);
    const dayIn = (year: number) => new Date(timeIn(year)).getUTCDay();
    if (!years.length || years.some((y) => y < SAME_EVERYWHERE || dayIn(y) === said)) continue;
    return { date: `${MONTHS[p.month - 1]} ${p.date}, ${years[0]}`, is: WEEKDAYS[dayIn(years[0]!)]!, not: WEEKDAYS[said]!, yearNamed: p.year !== "" };
  }
  return undefined;
}

/** What the calendar says, for the model and for the person. */
export const calendarSays = (d: { date: string; is: string; not: string }): string => `${d.date} is a ${d.is}, not a ${d.not}.`;
