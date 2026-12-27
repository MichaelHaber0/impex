/** Whether a text has anything to see: not only blanks, control and zero-width characters, or bytes that could not be read (GitHub 220, 257). */
export const hasInk = (text: string): boolean => /[^\s\p{Cc}\p{Cf}\u{FFFD}\u2800\u3164\u115F\u1160\uFFA0]/u.test(text);
/** The first `n` characters, never half of an emoji. */
export const wholeStart = (text: string, n: number): string => text.slice(0, /[\uD800-\uDBFF]/.test(text[n - 1] ?? "") ? n - 1 : n);
