// What an answer says about a song (ADR-0378): which one it names, and whether it takes the words somebody typed for words of it.
// "That's “Daisy Bell” by ..." does. "“Fix You” by ... says it better than I can" is comfort for somebody who had a bad day: there
// the typed words are no line of a song, and they stay here (review findings 202-9 and 202-11). Pure code for both lines.
import { wordsOf } from "./song-words.ts";

export interface NamedSong { title: string; artist: string }

const SMALL = new Set("a an and as at but by for from in into is it n nor of on or so the to up with de la le les el los en und der die das".split(" "));
/** "The Sound of Silence": nearly every word of a title is written large, and of a line only the first one. */
export function isTitle(quote: string): boolean {
  const words = wordsOf(quote).filter((w) => !SMALL.has(w.toLowerCase()));
  return words.filter((w) => /^[\p{Lu}\p{N}]/u.test(w)).length >= Math.max(1, words.length * 0.75);
}

// ------------------------------------------------------------------ the song it names

/** "The Mamas & the Papas", "P!nk", "B.B. King", "Dr. Dre": only words written large, so what comes behind the name, or in the next sentence, is left out. */
const WORD = String.raw`[\p{Lu}\p{N}](?:[\p{L}\p{N}'’_-]|[.!$](?=[\p{L}\p{N}])){0,40}(?:(?<=\.\p{L})\.|(?<=\b(?:Dr|St|Mr|Mrs|Ms|Jr|Sr))\.)?`;
const SINGER = String.raw`(?:(?:[Tt]he|[Dd]e|[Ll]a) )?${WORD}(?: (?:(?:and|the|of|de|la|van|von|feat\.?|ft\.?|with|[&+x]) ){0,2}${WORD}){0,6}`;
const QUOTE = String.raw`(?:“([^“”\n]{1,80})”|(?<![\p{L}\p{N}])"([^"\n]{1,80})")`;
const NAMED = new RegExp(String.raw`(?:(?<![\p{L}\p{N}'’])(?!(?:That|This|It|He|She|Here|There|What|Who|Let)['’]s\b)(${SINGER})(\s+[—–-]\s+|['’]s?\s+))?${QUOTE}(?:,?\s+by\s+(${SINGER})|\s+[—–-]\s+(${SINGER})(?=\s*(?:$|[^\p{L}\p{N}\s])))?`, "gu");
/** Without quotes, and as a list: "That's Bohemian Rhapsody by Queen", "Song: Silent Night". */
const BARE = new RegExp(String.raw`(\b(?:[Tt]hat['’]?s|[Tt]his is|[Ii]t['’]?s|[Ss]ounds like|[Ff]rom)\s+(?:from\s+)?|^[^\p{L}\p{N}\n]*)(?!(?:Written|Sung|Performed|Made|Recorded|Inspired|Covered|Composed|Created|Produced)\b)(\p{Lu}[^.!?:\n“”"]{1,60}?)\s+by\s+(${SINGER})`, "u");
const ON_A_ROW = /^([ \t>*_-]*(?:song|title|track)(?: title| name)?[ \t*_]*:[ \t*_]*)["“]?([^"“”*_\n]{1,80})["”]?/imu, BY_A_ROW = new RegExp(String.raw`^[ \t>*_-]*(?:[Aa]rtist|[Ss]inger|[Bb]and|[Pp]erformed by|[Bb]y)[ \t*_]*:[ \t*_]*(${SINGER})`, "mu");
/** Written large and in front of a title, and no name: "Nice — “Daisy Bell”". */
const NO_SINGER = /^(?:that|this|it|he|she|here|there|what|who|where|let|the|a|an|i|ha+h?|(?:ha)+h?|yes|yeah|yep|yup|no|oh+|oo+h|ah+|aha|hey|hi|wow|well|nice|great|good|love|lovely|beautiful|classic|iconic|absolute|total|perfect|song|title|track|artist|singer|line|lyrics?|answer|maybe|probably|sounds|so|and|ok(?:ay)?|sorry|today|tonight|right|correct|exactly|sure|next|first|one|now)$/i;

/** Stands for a song that was named, and for anything else in quotes. No text of a model has them. */
const SONG = "\uE000", OTHER = "\uE001";
interface Read { said: string; songs: NamedSong[] }
/** Behind a title: "– Queen", "(Queen, 1975)", ", Queen, 1975". */
const SUNG_BY = new RegExp(String.raw`^\s*(?:[—–-]\s+${SINGER}(?=\s*(?:$|[^\p{L}\p{N}\s]))|(?:\(|,\s+)${SINGER},?\s+(?:19|20)\d\d\b)`, "u");
/** In front of one: "That's from", "a line from the classic", "You're quoting". "The best line is **Prime Plus Two**" speaks of no song. */
const OUT_OF_IT = /\b(?:that['’]?s from|(?:lines?|lyrics?|words|verses?|hook|chorus) (?:from|of|in|to)|quot(?:ing|ed)|humming|singing)(?: (?:the|an?|that|old|\w+['’]s|classic|famous|hit|single|track)){0,4}\s+$/i;
/**
 * The answer with each song it names, and what it quotes, taken out. `line`: it answers a bare line somebody typed, and then a name
 * in bold is most likely a song. Behind a question most bold is the result ("it's **5:00 PM in London**", E-2901): there it is a
 * title only with a singer, in an answer that speaks of a song, or behind "a line from".
 */
function read(reply: string, line = false): Read {
  const songs: NamedSong[] = [], clean = (t: string) => t.replace(/[\s.,!?;:]+$/, "").trim();
  const isSinger = (a: string | undefined): a is string => a !== undefined && !a.split(/\s+/).every((w) => NO_SINGER.test(w.replace(/[.'’]+$/, "")));
  const take = (title: string, artist = "") => { songs.push({ title: clean(title), artist: artist.replace(/[\s'’_-]+$/, "") }); return SONG; };
  // In bold: a title when it looks like one, else what stands in it. "**"Daisy Bell"** by **The Bicycles**" is the same without the marks.
  const music = line || A_SONG.test(reply.slice(0, 6000)) || NEXT_LINE.test(reply.slice(0, 6000));
  let said = reply.slice(0, 6000).replace(/[\uE000\uE001]/g, " ").replace(/[^\S\n]+/g, " ").replace(/\n{2,}/g, "\n\n").replace(/[*_]{1,3}(?=["“])|(?<=["”])[*_]{1,3}/g, "")
    .replace(/(?<![\p{L}\p{N}*_])([*_]{1,3})([^*_"“”\n]{1,80})\1(?![\p{L}\p{N}])/gu, (whole, __, inside: string, at: number, all: string) => (isTitle(inside) && !inside.trim().endsWith(":") && !/\bby\s+$/.test(all.slice(0, at)) && (/^\s+by\s+\p{Lu}/u.test(all.slice(at + whole.length, at + whole.length + 20)) || wordsOf(inside).length > 1 && (music || OUT_OF_IT.test(all.slice(0, at)) || !/\d/.test(inside) && SUNG_BY.test(all.slice(at + whole.length)))) ? `“${inside.trim()}”` : inside));
  const row = ON_A_ROW.exec(said);
  if (row) said = said.replace(row[0], () => `It's “${clean(row[2]!)}”${BY_A_ROW.test(said) ? ` by ${BY_A_ROW.exec(said)![1]}` : ""}.`);
  said = said.replace(BARE, (whole: string, front: string, title: string, artist: string) => (isTitle(title) && (/\p{L}/u.test(front) || /^\s*(?:$|[^\p{L}\p{N}\s])/u.test(said.slice(whole.length))) ? `${front}“${title}” by ${artist}` : whole));
  said = said.replace(NAMED, (whole: string, first: string | undefined, link: string | undefined, curly: string | undefined, straight: string | undefined, by: string | undefined, behind: string | undefined) => {
    const title = curly ?? straight ?? "", front = first === undefined ? "" : first + link!, rest = by === undefined && behind !== undefined && !isSinger(behind) ? whole.slice(whole.lastIndexOf(behind) - 3) : "";
    if (by === undefined && !isTitle(title)) return front + OTHER + (behind === undefined ? "" : ` — ${behind}`);
    const artist = by ?? (isSinger(first) ? first : isSinger(behind) ? behind : undefined);
    return (artist === first && first !== undefined ? "" : front) + take(title, artist) + rest;
  });
  return { said, songs };
}

// ------------------------------------------------------------------ and what it says of the words that were typed

const A_SONG = /\b(?:songs?|lyrics?|chorus|refrain|sings?|sang|sung|singing|singer|tune|anthem|band|carol|hymn|lullaby|nursery rhyme)\b|[\u{1F3B5}\u{1F3B6}\u{1F3A4}\u266A\u266B]/iu;
const NEXT_LINE = /\b(?:next|opening) (?:line|lyric|verse)s?\b/i;
const OF_OTHERS = /\b(?:poems?|poets?|poetry|novels?|books?|films?|movies?|plays?|speech|bible|psalms?|scripture|prayer|proverb|episode|sitcom)\b/i;
/** What an answer may start with before it names the song. */
const AHA = String.raw`(?:(?:a+h+|o+h+|aha|oo+h+|wow|(?:ha)+h*|(?:he){2,}|hey|yes|yep|yup|yeah|mm+|nice(?: one)?|good one|(?:great|good) (?:song|line|one|choice|tune|pick)|(?:i )?love (?:it|that(?: one| song)?|this(?: one| song))|i (?:know|recogni[sz]e|remember) (?:that|this)(?: one| song)?|(?:what )?an? (?:\w+ )?classic|classic|beautiful|lovely|iconic)\b[\s,!.—–-]*){0,3}`;
/** "The opening line of", "from the old song", "the start of the chorus to". */
const PART = String.raw`(?:(?:the|an?|one|of|from|by|in|out|to|very|opening|first|second|third|last|final|start|beginning|end|famous|classic|great|iconic|lovely|old|beautiful|well-known|traditional|folk|song|hit|lyrics?|lines?|words?|chorus|hook|verses?|bridge|refrain|hymn|carol|spiritual|anthem|tune|ballad|lullaby|nursery rhyme)\s+)*`;
/** Behind the name the sentence is over, or says more about the song itself: "..., a carol", "... in 1965", "... — it goes on". Not "... says it best" or "... kind of day". */
const OVER = String.raw`\s*(?:$|[.!?…()\n${SONG}\u{1F300}-\u{1FAFF}\u2600-\u27BF\u266A\u266B]|[—–-]+\s*(?:$|(?:it|the|next|from|do|want|a|an|one|though|released|written|\d+)\b)|:\s*[${SONG}${OTHER}]|[,;]?\s*(?:right|i think|i believe|to me|for sure|and (?:it|the next|the song)|(?:originally |first )?(?:released|written|recorded|sung|performed|composed)|made famous|which (?:goes|continues))\b|,\s*(?:an?|the|that|from|one of)\s+(?:[\w'’-]+\s+){0,5}(?:song|hymn|carol|spiritual|waltz|ballad|lullaby|nursery rhyme|classic|tune|anthem|hit|album|musical)\b|,?\s*(?:from|in)\s+(?:the\s+)?(?:\d|(?-i:\p{Lu})))`;
const IT_IS = new RegExp(String.raw`(?:\b(?:that|this|it|those|these|(?:that|this|those|these|the) (?:lines?|lyrics?|words?|verse|one|song|title))(?:['’]?s| is| are| was| would be| must be| has to be| comes?| sounds? like| looks? like)\s+(?:definitely |probably |actually |just |totally )?|(?:^|[.!?\n—–-])\s*(?:sounds?|looks?) (?:a lot )?like\s+|^[^\p{L}\p{N}${SONG}${OTHER}]*${AHA})${PART}(?<!\b(?:the|an?)\s+)${SONG}${OVER}`, "iu");
/** "A line from ...", "You're quoting ...", "... stuck in your head", "Singer: title" at the start of it. */
const OUT_OF = new RegExp(String.raw`\b(?:lines?|lyrics?|words|chorus|hook|verse) (?:from|of|to|in)\s+(?:[\w'’-]+\s+){0,4}${SONG}${OVER}|\byou(?:['’]?re| are| were| just| must be)?\s+(?:just )?(?:quot(?:ing|ed)|singing|humming|thinking of)\b[^.!?\n${SONG}]{0,40}${SONG}|${SONG} (?:is |got )?stuck in\b|[\u{1F3B5}\u{1F3B6}\u266A\u266B]\s*[—–-]+\s*${SONG}${OVER}`, "iu");
/** How it goes on: "the next line is", "It continues: ...". */
const LINE_COMES = new RegExp(String.raw`\bnext (?:line|lyric|verse)s?\b(?! (?:on|in) (?:your|my)\b)|\b(?:goes on|continues|(?:line|part) (?:that |which )?(?:follows|comes next)|next (?:up|comes))\b[^.!?\n:${SONG}${OTHER}]{0,25}(?::|[${SONG}${OTHER}])`, "iu");

const claims = ({ said }: Read): boolean => LINE_COMES.test(said) && (A_SONG.test(said) || !OF_OTHERS.test(said)) || (IT_IS.test(said) || OUT_OF.test(said)) && !(OF_OTHERS.test(said) && !A_SONG.test(said));

/** The song an answer names: the one it says the words are out of, else the first. Something in quotes that could be anything (a file, a book) is none. `line`: see `read`. */
export function songSaid(reply: string, line = false): NamedSong | undefined {
  const r = read(reply, line), at = IT_IS.exec(r.said) ?? OUT_OF.exec(r.said);
  if (!A_SONG.test(r.said) && (OF_OTHERS.test(r.said) || !claims(r) && !r.songs.some((s) => s.artist))) return undefined;
  const before = at ? r.said.slice(0, at.index + at[0].indexOf(SONG)).split(SONG).length - 1 : 0;
  return r.songs[before] ?? r.songs[0];
}
/** It says plainly that what was typed is out of a song, or how that goes on: "That's “X” by Y.", "a line from “X”", "“X”! It goes on: ...". */
export const saysWhichSong = (reply: string, line = false): boolean => claims(read(reply, line));
/**
 * Somebody named the work and its maker themselves ("my favourite book is dune by frank herbert"), and the answer only says it
 * again: nothing was taken for a line of a song (E-2901).
 */
export function saidItThemselves(typed: string, named: NamedSong): boolean {
  const flat = (t: string) => wordsOf(t.toLowerCase()).join(" "), mine = ` ${flat(typed)} `;
  return named.artist !== "" && mine.includes(` ${flat(named.artist)} `) && mine.includes(` ${flat(named.title)} `);
}
/** It speaks of a song in so many words, not only of something with a title. */
export const speaksOfSong = (reply: string): boolean => A_SONG.test(read(reply).said);

/** What was typed is a song to it, with no name for it: "Great song!", "That's a classic!", "Are those lyrics?", "You're singing!" A line, a hit and "that one" are there without music too. */
const taken = (nouns: string, bare = nouns) => new RegExp(String.raw`\b(?:that|this|those|these)\s+(?:(?:great|good|old|classic|catchy|beautiful|lovely|sad|famous|iconic|fun|little|whole|song)\s+){0,2}(?:${nouns})\b`
  + String.raw`|(?:^|[.!?…,\n—–]\s*)(?:(?:oh|ooh|ah|aha|(?:ha)+h*|hey|yes|yeah|wow|such an?|what an?)[\s,!]+)*(?:(?:great|good|nice|lovely|beautiful|catchy|cool|awesome|amazing|solid|excellent|classic|love(?:ly)?|old|famous)\s+(?:${nouns})|${bare}|singing)\b(?!\s+(?:for|about|like|helps?|can|is|are)\b)`
  + String.raw`|\b(?:that|this|it)(?:['’]?s| is)\s+(?:from\s+)?(?:an?|the|one of the)\s+(?:[\w'’-]+\s+){0,3}(?:${nouns})\b(?!\s+(?:for|about|like)\b)`
  + String.raw`|\b(?:is|are) (?:that|this|it|those|these) (?:from |out of )?(?:an? |the |some |your )?(?:[\w'’-]+ )?(?:${nouns})\b|\b(?:which|what) song (?:is|are|was) (?:that|this|it|those)\b|\bsounds? like (?:an? |some |the )?(?:song )?(?:lyrics?|line (?:from|of))\b|\byou(?:['’]?re| are) singing\b`
  + String.raw`|^[^\p{L}\p{N}]*[\u{1F3B5}\u{1F3B6}\u266A\u266B][^\p{L}\p{N}]*$`, "iu");
const SURELY = String.raw`songs?|tunes?|lyrics?|classic(?!\s+\p{L})|chorus|melody|anthem|banger|hymn|carol|lullaby`, TAKEN = taken(SURELY), TAKEN_TOO = taken(String.raw`${SURELY}|tracks?|lines?|verse|hook|jam|hit|one`, SURELY);
const OF_ITS_OWN = /\b(?:an?|one|some|any|every|many|most|no|your|my|the|sad|love|good|country|favou?rite)\s+(?:(?!(?:that|this|those|these)\b)[\w'’-]+\s+){0,2}(?:songs?|tunes?|lyrics?|music|playlist)\b|\bsongs\b|^\W*music\b/i;

/**
 * Whether an answer takes the words before it for words of a song. Only then is "which song?" or "go on" about those words. After
 * "There's a song for exactly this feeling" or "“X” by Y was written for nights like this" it is about the song in the answer, and
 * what somebody told before it stays here. Without a name the first song it speaks of decides.
 */
export function takesForSong(reply: string, line = false): boolean {
  const r = read(reply, line);
  if (claims(r)) return true;
  const as = r.songs.length ? null : (A_SONG.test(r.said) ? TAKEN_TOO : TAKEN).exec(r.said);
  return as !== null && as.index <= (OF_ITS_OWN.exec(r.said)?.index ?? Infinity);
}
/**
 * It has a song of its own in it, whatever that has to do with what was typed. What keeps somebody's words here reads every title in
 * bold as one: "I'd put on **Here Comes the Sun**. It helps a little." (E-2909).
 */
export const hasItsOwnSong = (reply: string): boolean => { const r = read(reply, true); return (r.songs.length > 0 || A_SONG.test(r.said)) && !takesForSong(reply, true); };
