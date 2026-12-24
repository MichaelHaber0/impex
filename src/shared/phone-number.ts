// Phone numbers as people write them: "+1 (202) 555-0101" and "2025550101" are one number.

const digits = (s: string) => s.replace(/\D/g, "");

/** Written as a phone number and nothing else. */
export const isNumber = (plain: string) => /^\+?[\d\s().-]{7,20}$/.test(plain) && digits(plain).length >= 7;

/** The same number, however each is written (a leading US 1 may be left out). */
export function sameNumber(a: string, b: string): boolean {
  const x = digits(a), y = digits(b);
  return x.length >= 7 && (x === y || (x.length === 10 && y === `1${x}`) || (y.length === 10 && x === `1${y}`));
}

/** Everything in this text that is long enough to be a phone number. */
export const numbersIn = (text: string): string[] => text.match(/\+?\d[\d\s().-]{5,}\d/g) ?? [];

/**
 * What is written as a telephone number: with a "+", in groups of three, three and four, or bare after a word like "call".
 * Dates, amounts and order numbers are not (E-1205).
 */
export const phonesIn = (text: string): string[] => [...text.matchAll(/(?<![\w+])(?:\+\d[\d\s().-]{6,18}\d|(?:1[\s.-]?)?(?:\(\d{3}\)\s?|\d{3}[\s.-])\d{3}[\s.-]\d{4})(?![\w-])|\b(?:phone|tel|telephone|mobile|cell|call|text|sms|whatsapp|number)\b[^\d\n]{0,25}(?<![\w-])(1?\d{10})(?![\w-])/gi)].map((m) => m[1] ?? m[0]);

/** The phone number `to` is, when one of these texts holds it; undefined when it is no number or nobody wrote it. */
export function writtenNumber(to: string, said: readonly string[]): string | undefined {
  const plain = to.trim();
  if (!isNumber(plain)) return undefined;
  return said.some((t) => numbersIn(t).some((other) => sameNumber(other, plain))) ? plain : undefined;
}
