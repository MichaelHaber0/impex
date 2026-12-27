// Phone numbers as people write them: "+1 (202) 555-0101" and "2025550101" are one number.

const digits = (s: string) => s.replace(/\D/g, "");

/** Written as a phone number and nothing else. */
export const isNumber = (plain: string) => /^\+?[\d\s().-]{7,20}$/.test(plain) && digits(plain).length >= 7;

/** The same number, however each is written (a leading US 1 may be left out). */
export function sameNumber(a: string, b: string): boolean {
  const x = digits(a), y = digits(b);
  return x.length >= 7 && (x === y || (x.length === 10 && y === `1${x}`) || (y.length === 10 && x === `1${y}`));
}

/** The same number with and without its country code, "00" for the "+", or the 0 in front of an area code: "054-123-4567" is "+972 54 123 4567". */
function sameAbroad(a: string, b: string): boolean {
  const [short, long] = [a, b].map((d) => digits(d).replace(/^0{1,2}/, "")).sort((x, y) => x.length - y.length) as [string, string];
  return short.length >= 8 && long.length - short.length <= 3 && long.endsWith(short);
}

/** Everything in this text that is long enough to be a phone number. Numbers that stand beside each other are one: see `holdsNumber`. */
export const numbersIn = (text: string): string[] => text.match(/\+?\d[\d\s().-]{5,}\d/g) ?? [];

/**
 * Whether a text holds this number, also right beside other digits (E-1205): one number per line, "212 555 0101 10am",
 * "(212) 555-0101 4.5 stars". `abroad`: a country code that one of the two leaves out makes no difference.
 */
export function holdsNumber(text: string, wanted: string, abroad = false): boolean {
  return numbersIn(text).some((run) => {
    const groups = run.match(/\d+/g) ?? [];
    return groups.some((_, i) => {
      for (let j = i, got = ""; j < groups.length && got.length < 16; j++) {
        got += groups[j];
        if (sameNumber(got, wanted) || (abroad && sameAbroad(got, wanted))) return true;
      }
      return false;
    });
  });
}

/**
 * What is written as a telephone number: with a "+", in groups of three, three and four, or bare after a word like "call".
 * Dates, amounts ("+10 000 000") and order numbers are not (E-1205).
 */
export const phonesIn = (text: string): string[] => [...text.matchAll(/(?<![\w+])(?:\+\d[\d\s().-]{6,18}\d|(?:1[\s.-]?)?(?:\(\d{3}\)\s?|\d{3}[\s.-])\d{3}[\s.-]\d{4})(?![\w-])|\b(?:phone|tel|telephone|mobile|cell|call|text|sms|whatsapp|number)\b[^\d\n]{0,25}(?<![\w-])(1?\d{10})(?![\w-])/gi)].map((m) => m[1] ?? m[0]).filter((n) => !/0{5}$/.test(digits(n)));

/** The phone number `to` is, when one of these texts holds it; undefined when it is no number or nobody wrote it. */
export function writtenNumber(to: string, said: readonly string[]): string | undefined {
  const plain = to.trim();
  if (!isNumber(plain)) return undefined;
  return said.some((t) => holdsNumber(t, plain)) ? plain : undefined;
}
