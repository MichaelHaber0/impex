// What the readers of a bash line (command-text.ts) and of a PowerShell line (powershell-text.ts) give back, and the marks that
// stand in it for texts, for what runs inside a word and for escaped characters.

export interface CarriedText {
  body: string;
  /** Its opening had quotes: the shell gives it on as it stands. Without them the shell runs the `$(...)` and backticks in it. */
  literal: boolean;
  /** Its closing line is there. Without one the shell takes everything to the end, or refuses the command. */
  closed: boolean;
}

export interface SplitCommand {
  /** The command without comments and carried texts. A mark stands where text number n was given (`carriedIn` reads it). */
  command: string;
  texts: CarriedText[];
  /** What runs inside double quotes (`"$(node a.js)"`), which a split into words takes for one word. */
  quoted: string[];
  /** The command with a mark in place of each `$(...)`, backticks, `<(...)` and, in PowerShell, of what an argument holds in brackets (`filledIn` reads it). */
  line: string;
  /** What each of those runs, with the marks of those within it. */
  runs: string[];
}

export const MARK = "\u0001";
export const MARKED = /<<\u0001(\d+)/g;
/** The numbers of the texts marked in these words. */
export const carriedIn = (words: readonly string[]): number[] => words.flatMap((w) => [...w.matchAll(MARKED)].map((m) => Number(m[1])));

export const FILL = "\u0002";
/** Ends the mark of what stands in the brackets of an argument (PowerShell): `(FILL 0 INNER)`, `{FILL 0 INNER}`. */
export const INNER = "\u0003";
export const FILLED = /\u0002(\d+)[\u0002\u0003]/g;
/** The numbers of the commands whose output fills a part of these words. */
export const filledIn = (words: readonly string[]): number[] => words.flatMap((w) => [...w.matchAll(FILLED)].map((m) => Number(m[1])));
/** Such a word as it was written. */
export const unfilled = (word: string, runs: readonly string[]): string => word.replace(FILLED, (mark, n: string) => {
  const inner = unfilled(runs[Number(n)] ?? "", runs);
  return mark.endsWith(INNER) ? inner : `$(${inner})`;
});

/** What means something to the shell unless it is escaped. `\;` is left as it is: it ends find's -exec. */
export const SPECIAL = /["'()|&{}<>#$`]/;
// An escaped one is only a character. A letter of its own stands for it, so that no check takes it for a quote or a bracket.
const LETTERS = /[\ue000-\ue07f]/g;
export const asLetter = (c: string): string => String.fromCharCode(0xe000 + c.charCodeAt(0));
/** The text as the shell hands it on: `\"` is `"` for the program that gets it. */
export const handedOn = (text: string): string => text.replace(LETTERS, (l) => String.fromCharCode(l.charCodeAt(0) - 0xe000));
/** For a check that looks at words alone. */
export const lettersAway = (text: string): string => text.replace(LETTERS, "_");
/** A command line that holds none of these marks yet. */
export const unmarked = (text: string): string => text.replaceAll(MARK, "").replaceAll(FILL, "").replaceAll(INNER, "").replace(LETTERS, "");
