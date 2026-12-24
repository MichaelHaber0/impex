// Lines of a song in an answer a model wrote, held against the song (ADR-0378, E-1539). Asked for a card "with a line from Daisy
// Bell", a model writes one that sounds like it, also with the real lines in front of it. Pure code for both lines: a line that is
// nearly right gets the song's own words, one that is in none of the texts is named, and the caller has it written again.
import { isTitle } from "./song-named.ts";
import { fits, letters, ownWords, saysSong, wordsOf } from "./song-words.ts";

export interface CheckedLines {
  /** The answer, with half-remembered lines put right. */
  text: string;
  /** Lines given as words of a song which it does not have. */
  wrong: string[];
  /** A line of the song was asked for, and there is none in the answer. */
  missing: boolean;
  /** There is one in it. */
  real: boolean;
}

/** Paired from the left, short ones too: in `"Rise!" by Flobots goes "..."` the words between two quotes are no quote. */
const QUOTED = /“([^”\n]{1,240}(?:\n[^”\n]{1,240}){0,5})”|(?<![\p{L}\p{N}])"([^"\n]{1,240}(?:\n[^"\n]{1,240}){0,5})"|(?<![\p{L}\p{N}])['‘]((?:[^'‘’\n]|['’](?=\p{L})){1,240})['’](?![\p{L}\p{N}])/gu;
/** A line given without quotes: behind "the next line is", or on a row of its own that is marked as sung. */
const GIVEN = /\b(?:[Nn]ext|[Ff]ollowing) (?:line|lyric|verse|part|bit)s?\b[^\n.!?:,;"“]{0,30}?(?::|\b(?:is|are|goes)\b(?: like(?: this)?)?(?::|(?=[\s*_>]*\n)|(?=[\s*_>\u{1F3B5}\u{1F3B6}\u266A\u266B]+\p{Lu})))[\s*_>\u{1F3B5}\u{1F3B6}\u266A\u266B]*([^\n"“”*_\u{1F3B5}\u{1F3B6}\u266A\u266B]{8,240})/gu;
const MARKED_ROW = /^[ \t>*_]*[\u{1F3B5}\u{1F3B6}\u266A\u266B]+[ \t*_]*([^\n"“”*_\u{1F3B5}\u{1F3B6}\u266A\u266B]{8,240})[ \t*_]*[\u{1F3B5}\u{1F3B6}\u266A\u266B]*[ \t*_]*$/gmu;
/** What stands before a quote that is given as what comes next. */
const NEXT_IS = /\b(?:(?:next|following) (?:line|lyric|verse|part|bit)s?|goes on|continues)\b[^.!?\n"“”]{0,40}$/i;
/** "With a line from", "using the chorus of": the words of a song inside something else. */
const PUT_IN = /\b(?:with|using|use|include|including|add|adding|put|quot(?:e|ing)|has|have|having)\b[^.?!\n]{0,40}\b(?:lines?|lyrics?|words|verses?|chorus|hook|part)\s+(?:from|of|in|out of)\b/i;
/** Other words than the song's are what they want. */
const CHANGED = /\b(?:parod\w+|twist|spoof|puns?|adapt\w*|remix\w*|rewrit\w+|rewrite|instead of|replac\w+|chang\w+|swap\w*|(?:funny|silly|new|different|own|custom|personali[sz]ed|modern) (?:version|lyrics|words|verses?|lines?)|version (?:about|for))\b/i;
/** Next to a quote these say that it is out of a song. */
const SUNG = /\b(?:lyrics?|lines?|verses?|chorus|refrain|hook|sings?|sang|sung|singing|song|tune|goes|words)\b/i;

/**
 * `lines`: the song that was looked up for this answer, none when nothing was found. `known`: other words that may be quoted, what
 * the person wrote and what find_song told before. `sung`: what they typed is a line of a song, so what the answer quotes is one too.
 * `follows`: whether a line comes right after what they typed; one from elsewhere in the song is not "the next line".
 */
export function checkLines({ asked, answer, lines, known, sung = false, follows }: { asked: string; answer: string; lines: readonly string[]; known: readonly string[]; sung?: boolean; follows?: (line: string) => boolean }): CheckedLines {
  if ((!lines.length && !sung && !saysSong(asked)) || CHANGED.test(asked)) return { text: answer, wrong: [], missing: false, real: false };
  const heard = letters(known.join(" "));
  let real = false; // a line of the song is in it
  const odd: { quote: string; sung: boolean }[] = [];
  const own = (words: string, least: number): string | undefined => {
    const o = ownWords(words, lines);
    if (!o || !fits(words, o.score) || o.score < least) return undefined;
    real = true;
    return o.score >= 0.9 ? words : o.words + (/[.,!?…]+$/.exec(words)?.[0] ?? "");
  };
  // What the answer gives as words of the song: right, put right, or `undefined` when they are none of its words.
  const words = (quote: string, next = false): string | undefined => {
    if (wordsOf(quote).length < 4 || isTitle(quote)) return quote;
    if (next && follows && !follows(quote)) return undefined;
    if (heard.includes(letters(quote))) { real = true; return quote; }
    return own(quote, 0);
  };
  let text = answer.replace(QUOTED, (whole: string, ...groups: (string | number | undefined)[]) => {
    const quote = String(groups[0] ?? groups[1] ?? groups[2]), at = Number(groups[3]), right = words(quote, NEXT_IS.test(answer.slice(Math.max(0, at - 70), at)));
    if (right !== undefined) return whole.slice(0, 1) + right + whole.slice(-1);
    odd.push({ quote, sung: sung || SUNG.test(answer.slice(Math.max(0, at - 80), at).split("\n\n").pop()!) || SUNG.test(answer.slice(at + whole.length, at + whole.length + 40).split("\n")[0]!) });
    return whole;
  });
  for (const plain of [GIVEN, MARKED_ROW]) text = text.replace(plain, (whole: string, line: string) => {
    const quote = line.trim(), right = words(quote, plain === GIVEN);
    if (right === undefined) odd.push({ quote, sung: true });
    return right === undefined || right === quote ? whole : whole.replace(line, () => line.replace(quote, () => right));
  });
  // A line of a card on its own, without quotes.
  if (lines.length) text = text.split("\n").map((row) => {
    const [, front = "", words = "", back = ""] = /^([^\p{L}\p{N}"“'‘]*)(.*?)([^\p{L}\p{N}]*)$/u.exec(row) ?? [];
    return /["“”]/.test(row) || wordsOf(words).length < 4 || letters(words).length < 16 ? row : front + (own(words, 0.75) ?? words) + back;
  }).join("\n");
  const all = letters(text);
  real ||= lines.some((l) => [l, ...l.split(/[,;]/)].some((part) => letters(part).length >= 12 && all.includes(letters(part))));
  const missing = lines.length > 0 && !real && PUT_IN.test(asked);
  return { text, wrong: odd.filter((q) => q.sung || missing).map((q) => q.quote), missing, real };
}
