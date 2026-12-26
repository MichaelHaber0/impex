// What the owner wrote, as it is meant (E-1414): "1.250 €", "1'250" and "twelve hundred and fifty euros" are one price, "7am" is 07:00,
// "+44 20 7946 1958" and "020 7946 1958" are one line, "Weißmüller" and "Weissmueller" one name. It tells the facts they gave from the
// ones nobody gave, and from the ones a pattern takes for made up. Lenient on purpose: a fact found in their words is theirs.

const spelled = (t: string): string => t.replace(/[äöüÄÖÜ]/g, (c) => ({ ä: "ae", ö: "oe", ü: "ue", Ä: "Ae", Ö: "Oe", Ü: "Ue" })[c]!);
/** A text as words, for comparing: no accents, no case, no marks. */
export const fold = (t: string): string => t.replace(/ß/g, "ss").normalize("NFKD").replace(/[\u0300-\u036f'\u2019]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** The ways a word with an umlaut is typed. */
export const typings = (t: string): string[] => [...new Set([t, spelled(t)])];

/** A number as people write it: 1250, 1,250.00, 1.250, 1'250, 1 250, 18,5. Every pattern here has its bound: the text can be long. */
export const NUMBER = "\\d{1,15}(?:(?:[.,'\\u2019]|[ \\u00a0\\u202f](?=\\d{3}(?!\\d)))\\d{1,15}){0,6}";
const BIG: Readonly<Record<string, number>> = { k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, million: 1e6, bn: 1e9, billion: 1e9, hundred: 100, dozen: 12 };
/** "5 m" is a length as often as five million, so both count. "5k" is never 5 (E-2139). */
const METRES = /^m$/i;
export const MAGNITUDE = "(?:k|thousand|mn?|million|bn|billion|hundred|dozen)";
const tidy = (n: string): string => n.replace(/^0+(?=\d)/, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
/** Everything a written number can mean ("1.250" is 1250 or 1.25); a date such as 12.05.2026 is three numbers. */
function readings(n: string): string[][] {
  const t = n.replace(/['\u2019 \u00a0\u202f]/g, ""), marks = t.match(/[.,]/g) ?? [], grouped = /^\d{1,3}([.,])\d{3}(?:\1\d{3})*$/.test(t);
  if (!marks.length) return [[tidy(t)]];
  if (marks.length > 1 && new Set(marks).size === 1 && !grouped) return t.split(/[.,]/).map((x) => [tidy(x)]);
  const cut = Math.max(t.lastIndexOf("."), t.lastIndexOf(",")), whole = t.slice(0, cut).replace(/[.,]/g, ""), rest = t.slice(cut + 1);
  return [[...(grouped ? [tidy(whole + rest)] : []), ...(grouped && marks.length > 1 ? [] : [tidy(`${whole}.${rest}`)])]];
}

const UNITS = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
/** The numbers written as words: "two hundred and fifty", "twenty-five", "nineteen eighty-seven". */
function numberWords(text: string): number[] {
  const out: number[] = [];
  let sum = 0, part = 0, open = false, before: number | undefined;
  const close = (next: boolean) => {
    if (open) {
      const n = sum + part;
      out.push(n);
      if (before !== undefined && before >= 11 && before <= 20 && n >= 10 && n < 100) out.push(before * 100 + n);
      before = next ? n : undefined;
    } else if (!next) before = undefined;
    sum = part = 0;
    open = false;
  };
  for (const w of text.toLowerCase().match(/[a-z]+|[^a-z\s-]/g) ?? []) {
    const unit = UNITS.indexOf(w), ten = TENS.indexOf(w);
    if (unit >= 0) { if (open && (part % 10 !== 0 || part % 100 === 10 || unit > 9 && part % 100 !== 0)) close(true); part += unit; open = true; }
    else if (ten >= 0) { if (open && part % 100 !== 0) close(true); part += (ten + 2) * 10; open = true; }
    else if (w === "hundred") { part = (part || 1) * 100; open = true; }
    else if (w === "thousand") { sum += (part || 1) * 1000; part = 0; open = true; }
    else if (w !== "and" || !open) close(false);
  }
  close(false);
  return out;
}

export const TIME = /(?<![\d.,:])([01]?\d|2[0-4])(?:[:.]([0-5]\d))?\s?([ap])\.?m\b\.?|(?<![\d.,:])([01]?\d|2[0-4]):([0-5]\d)(?![\d:])/gi;
/** The minutes since midnight of a match of `TIME`. */
export const minutesOf = (m: RegExpMatchArray): number => (m[3] ? (Number(m[1]) % 12 + (/p/i.test(m[3]) ? 12 : 0)) * 60 + Number(m[2] ?? 0) : Number(m[4]) * 60 + Number(m[5]));
const DAY = 24 * 60;
/** Opening hours without minutes: "9-17", "10 until 14". Two times only in a line about days or opening. */
export const HOURS = /(?<![\d.,:])([01]?\d|2[0-4])\s?(?:[-\u2013\u2014]|to|till|until|bis)\s?([01]?\d|2[0-4])(?![\d:]|[.,]\d|\s?[ap]\.?m\b)/gi;
export const aboutHours = (line: string): boolean => /\b(?:mon|tue|wed|thu|fri|sat|sun)(?:day|s|sday|nesday|rs|rsday|urday)?s?\b|\b(?:daily|every ?day|week(?:days?|ends?)|open|opening|hours)\b/i.test(line);

export const EMAIL = /[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){1,5}/g;
const PHONE = /(?<![\w.,])[+(]?\d(?:[\s().\/\u00a0-]{0,3}\d){6,14}(?!\w)/g;
const digits = (t: string): string => t.replace(/\D/g, "");
/** Runs of digits that are no telephone number: two years, a date, a number written in groups. */
const noPhone = (t: string): boolean => /^\d{4}\s?[-\u2013]\s?\d{4}$|^\d{1,4}[-./]\d{1,2}[-./]\d{1,4}$|^[1-9]\d{0,2}(?:[ .\u00a0]\d{3})+$/.test(t);
export const phonesIn = (t: string): RegExpMatchArray[] => [...t.matchAll(PHONE)].filter((m) => !noPhone(m[0]));
/** One line as it can be written: whole, without the country code, without the zero in front. */
function lines(phone: string): string[] {
  const d = digits(phone), out = [d];
  if (/^\s*\(?(?:\+|00)/.test(phone)) for (const cc of [1, 2, 3]) out.push(d.replace(/^00/, "").slice(cc).replace(/^0/, ""));
  else if (/^0/.test(d) || /^1\d{10}$/.test(d)) out.push(d.slice(1));
  return out.filter((x) => x.length >= 7);
}

export interface OwnersWords {
  /** The words stand there, one after the other. */
  has(phrase: string): boolean;
  number(written: string): boolean;
  /** A time of day in minutes; "9 to 5" can be 17:00. */
  time(at: number): boolean;
  phone(written: string): boolean;
  email(address: string): boolean;
  /** An address, also in another order or without its commas. */
  address(line: string): boolean;
  /** Opening hours: every time and number of the line is theirs, and its days are. */
  hours(line: string): boolean;
}

export function ownersWords(text: string): OwnersWords {
  const all = typings(text).map((t) => ` ${fold(t)} `).join("\n"), has = (p: string) => typings(p).some((x) => { const w = fold(x); return w !== "" && all.includes(` ${w} `); });
  const numbers = new Set<string>(numberWords(text).map(String)), times = new Set<number>();
  for (const m of text.matchAll(new RegExp(`(${NUMBER})(?:\\s?(${MAGNITUDE})\\b)?`, "gi"))) for (const r of readings(m[1]!).flat()) {
    if (!m[2] || METRES.test(m[2])) numbers.add(r);
    if (m[2]) numbers.add(String(Number(r) * BIG[m[2].toLowerCase()]!));
  }
  for (const m of text.matchAll(TIME)) { times.add(minutesOf(m) % DAY); if (!m[3]) times.add((minutesOf(m) + DAY / 2) % DAY); }
  for (const n of numbers) if (/^\d{1,2}$/.test(n) && Number(n) <= 24) { times.add(Number(n) * 60 % DAY); times.add((Number(n) * 60 + DAY / 2) % DAY); }
  const phones = phonesIn(text).map((m) => digits(m[0])), emails = new Set((text.match(EMAIL) ?? []).map((e) => e.toLowerCase()));
  const number = (written: string): boolean => {
    const m = new RegExp(`(${NUMBER})(?:\\s?(${MAGNITUDE})\\b)?`, "i").exec(written);
    return m !== null && readings(m[1]!).every((any) => any.some((r) => ((!m[2] || METRES.test(m[2])) && numbers.has(r)) || (m[2] !== undefined && numbers.has(String(Number(r) * BIG[m[2].toLowerCase()]!)))));
  };
  const time = (at: number) => times.has(at % DAY);
  const everyDay = /\b(?:every ?day|daily|all week|(?:7|seven) days|24\/7)\b/i.test(text);
  return {
    has, number, time, email: (e) => emails.has(e.toLowerCase()),
    phone: (p) => has(p) || lines(p).some((x) => phones.some((y) => y.endsWith(x))),
    address: (line) => fold(line).split(" ").every((w) => (w.length < 3 && !/\d/.test(w)) || has(w)),
    hours: (line) => {
      if (has(line)) return true;
      const at = [...line.matchAll(TIME)].map(minutesOf), bare = line.replace(TIME, " "), rest = bare.replace(HOURS, " "), days = rest.toLowerCase().match(/\b(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*/g) ?? [];
      for (const m of bare.matchAll(HOURS)) at.push(Number(m[1]) * 60, Number(m[2]) * 60);
      return at.length > 0 && at.every(time) && (rest.match(new RegExp(NUMBER, "g")) ?? []).every(number) && (everyDay || days.every((d) => all.includes(` ${d.slice(0, 3)}`)));
    },
  };
}
