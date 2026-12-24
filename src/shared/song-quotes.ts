// Lines of a song in an answer a model wrote, held against the song (ADR-0378, E-1539). Asked for a card "with a line from Daisy
// Bell", a model writes one that sounds like it, also with the real lines in front of it. Pure code for both lines: a line that is
// nearly right gets the song's own words, one that is in none of the texts is named, and the caller has it written again. And
// what such an answer says about a line that somebody only typed: that it is out of a song, and out of which one.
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
const SMALL = new Set("a an and as at but by for from in into is it n nor of on or so the to up with de la le les el los en und der die das".split(" "));

/** Outside what it quotes a reply speaks of a song, or of something else that has lines. */
const OF_A_SONG = /\b(?:songs?|lyrics?|chorus|refrain|sings?|sang|sung|singing|singer|tune|anthem|band|carol|hymn|lullaby|nursery rhyme)\b|[\u{1F3B5}\u{1F3B6}\u{1F3A4}\u266A\u266B]/iu;
const OF_OTHERS = /\b(?:poems?|poets?|poetry|novels?|books?|films?|movies?|plays?|speech|bible|psalms?|scripture|prayer|proverb|episode|sitcom)\b/i;
const GOES_ON = /\b(?:goes on|continues|next (?:line|lyric|part|verse|bit|comes)|(?:line|part) (?:that |which )?(?:follows|comes next))\b/i;
/** What a reply may start with before it names the song. */
const AHA = String.raw`(?:(?:a+h+|o+h+|aha|oo+h|(?:ha)+h?|(?:he){2,}|hey|yes|yep|yup|nice(?: one)?|great (?:song|line|one|choice)|good one|(?:i )?love (?:it|that(?: one| song)?|this(?: one| song))|(?:a |what a )?classic)\b[\s,!.]*)?`;
/** "That's “”", "this is a line from “”", or the title comes first: what was typed is out of that. */
const IT_IS = new RegExp(String.raw`\b(?:that['’]?s|that is|this is|it['’]?s|it is|those are|these are|sounds like|(?:lines?|lyrics?|words) (?:from|of)|(?:is|are|comes?) from)\b[^.!?\n]{0,80}(?:“”|\*)|^[^\p{L}\p{N}“*]*${AHA}(?:“”|\*)|^[^“\n.!?]{1,50}\s[—–-]\s[*_]*“”`, "iu");
/** Without quotes: "That's Bohemian Rhapsody by Queen". */
const IT_IS_BARE = /\b(?:[Tt]hat['’]?s|[Tt]his is|[Ii]t['’]?s|[Ss]ounds like|[Ff]rom)\s+(?:from\s+)?\p{Lu}[^.!?\n“]{1,60}\sby\s+(?:the\s+)?[\p{Lu}\p{N}]/u;
/** “Title” by Singer; Singer — “Title”; Singer's “Title”. */
const BY = /(?:“([^”\n]{1,80})”|(?<![\p{L}\p{N}])"([^"\n]{1,80})"|\*{1,3}([^*"“\n]{1,80})\*{1,3})[*_]*,?\s+by\s+[*_]*([\p{L}\p{N}][^\n,.!?()*_"“”—–:;\u{1F3B5}\u{1F3B6}]{1,60})/u;
const SINGER_FIRST = /(?:^|[.!?\n\u{1F3B5}\u{1F3B6}]\s{0,3}|\b(?:[Tt]hat['’]?s|[Tt]his is|[Ii]t['’]?s|[Ff]rom|of)\s+)[*_]*([\p{Lu}\p{N}][^"“*\n.!?—–:]{1,50}?)[*_]*(?:\s+[—–-]\s+|['’]s?\s+)[*_]*["“]([^"”\n]{1,80})["”]/u;
/** What stands before the singer: "That's the opening line of |Queen's “…”". */
const BEFORE_SINGER = /^(?:[Tt]hat['’]?s|[Tt]his is|[Ii]t['’]?s|[Tt]hose are|[Yy]ou['’]?re (?:quoting|singing))\s+(?:(?:\p{Ll}[\p{L}'’-]*\s+)*(?:of|from|by)\s+(?=[\p{Lu}\p{N}]))?/u;
/** "You're quoting “…”": what they typed is out of that. */
const YOU_SING = /\byou['’]?re (?:quoting|singing)\b[^.!?\n]{0,60}(?:“”|\*)/i;
const outside = (reply: string): string => reply.replace(/“[^“”\n]*”|(?<![\p{L}\p{N}])"[^"\n]*"/gu, "“”");

/** The song a reply names, and who it says sings it. */
export function songIn(reply: string): { title: string; artist: string } | undefined {
  const by = BY.exec(reply), first = by ? null : SINGER_FIRST.exec(reply);
  const title = by ? by[1] ?? by[2] ?? by[3] : first?.[2], artist = by ? by[4]!.split(/\s+(?:from|in|is|was|on|off|released|which|and it)\b/)[0] : first?.[1]!.replace(BEFORE_SINGER, "");
  return title && artist ? { title: title.replace(/[.,!?]+$/, "").trim(), artist: artist.trim() } : undefined;
}
/** A reply that is about a song, whatever else is in it. */
export const tellsOfSong = (reply: string): boolean => { const said = outside(reply); return OF_A_SONG.test(said) || !OF_OTHERS.test(said) && (GOES_ON.test(said) || YOU_SING.test(said) || songIn(reply) !== undefined || IT_IS_BARE.test(said)); };
/** A reply that says which song the words before it are out of, or how they go on. */
export const tellsWhich = (reply: string): boolean => { const said = outside(reply); return tellsOfSong(reply) && (GOES_ON.test(said) || YOU_SING.test(said) || IT_IS.test(said) || IT_IS_BARE.test(said)); };
/** The same about words that could also be a question ("what child is this"): it says that they are a line, or its first words name the song. */
const A_LINE = /\b(?:lines?|lyrics?|words|chorus|hook|verse) (?:from|of|to|in)\b[^.!?\n]{0,80}(?:“”|\*)/i;
const NAMES_IT = new RegExp(String.raw`^[^\p{L}\p{N}“*]*${AHA}(?:(?:that['’]?s|this is|it['’]?s|sounds like)\b[^.!?\n]{0,60}(?:“”|\*)|(?:“”|\*+[^*\n]{1,80}\*+)(?:\s+by\s+(?:(?!(?:is|was|would|will|can|could|has|had|are|for|if)\b)[^\s.!?“”(—–]+\s*){1,6})?\s*(?:$|[.!?(—–\n\u{1F3B5}\u{1F3B6}]))`, "iu");
export const tellsALine = (reply: string): boolean => { const said = outside(reply); return tellsWhich(reply) && (GOES_ON.test(said) || YOU_SING.test(said) || A_LINE.test(said) || NAMES_IT.test(said) || IT_IS_BARE.test(said.slice(0, 120))); };

/** "The Sound of Silence": nearly every word of a title is written large, and of a line only the first one. */
function isTitle(quote: string): boolean {
  const words = wordsOf(quote).filter((w) => !SMALL.has(w.toLowerCase()));
  return words.filter((w) => /^[\p{Lu}\p{N}]/u.test(w)).length >= Math.max(1, words.length * 0.75);
}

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
