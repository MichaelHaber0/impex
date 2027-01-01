// find_song (ADR-0378): names a song from words in it, misspelled or half remembered, and reads the line that comes next
// out of its lyrics. Asked for lyrics, a model writes something that rhymes and names a song that fits the mood (E-1520), so
// the words always come from a source here. Three free public services, no key: Apple's music search and Deezer's find a song
// by its words; LRCLIB has the text, and a song is only named once the person's words are found in it.
// Lyrics are somebody's property: a reply quotes a line or two and links to the rest, and a conversation never gets more than
// QUOTED lines of the song it is about.
import { z } from "zod";
import type { Tool, ToolContext, ToolOutput } from "../registry.ts";
import { hasItsOwnSong, saidItThemselves, saysWhichSong, songSaid, speaksOfSong, takesForSong } from "../../shared/song-named.ts";
import { checkLines } from "../../shared/song-quotes.ts";
import { comesNext, couldBeSung, enough, fits, hear, letters, ownWords, singerSaid, songAsk, songFollowUp, songLines, surely, wordsOf, type Heard, type SongAsk } from "../../shared/song-words.ts";
import { mended, slips } from "../../shared/typos.ts";
import { readCapped } from "./fetch-url.ts";

export const SONG_GROUP = "songs";
export const SONG_DESCRIPTION = "a song from its words, its next line";

const UA = { "user-agent": "IMPEX/1.0 (personal assistant)", accept: "application/json" };
const TIMEOUT_MS = 8_000;
const MAX_BYTES = 3 * 1024 * 1024;
/** Candidates whose text is read for one question, different texts of one song compared, and lines of a song quoted in a conversation. */
const CHECKED = 6;
const VERSIONS = 8;
/** The same when the songs of one name are told apart: the library's first page holds twenty texts, of a few different songs. */
const NAMESAKES = 24;
/** Other songs with the same words that are remembered, for "no". */
const OTHERS = 3;
/** Under how many of a song's names the library and the count of plays are asked: each one more is a question to both. */
const NAMES = 4;
const QUOTED = 6;
/** A song most people know: Deezer's count for its best played recording, or so many singers with a text of it. */
const PLAYED = 400_000;
const SUNG_BY = 5;
/** Replies about songs that are remembered in a conversation: what they quoted may be quoted again. */
const TOLD = 12;
/** Songs of a conversation whose quoted lines are counted. */
const COUNTED = 50;
/** Conversations whose song is remembered. Each holds a few lyrics texts, and the public line has 180 MB for everything. */
const REMEMBERED = 100;

export interface Song { title: string; artist: string }
interface Candidate extends Song {
  released: number;
  /** Sung by many and nobody's in particular (a standard, a nursery rhyme): naming one of its singers would be wrong. */
  standard?: boolean;
  /** This very song, not another one of its name: its singer was named, or the other one was not meant. */
  meant?: boolean;
  /** Who said that this singer sings it: the person, or somebody's guess. */
  credited?: "asked" | "guessed";
  /** Another song of the same name that is about as well known. */
  rival?: boolean;
  /** Few people play or sing it: they may know the words from another song, one the searches did not show. */
  unsure?: boolean;
}
/** A song a conversation is about, and how far it was quoted. */
export interface SongPlace extends Song {
  standard?: boolean;
  words: string;
  lines: string[];
  /** The line to quote next, how many were quoted, and the other songs the words fit too. */
  next: number;
  quoted: number;
  /** How many lines of the songs before it were quoted: going to another song and back does not start the count again. */
  before?: readonly { title: string; quoted: number }[];
  others: Match[];
  /** Songs the person said it is not. */
  not: Rejected[];
  /** It was asked for by its title. */
  byTitle?: boolean;
  /** The words are this song's, not only like them, and it is one that people know. */
  sure?: boolean;
  /** The singer an answer named, whose song it is not. */
  notBy?: string;
  /** What was handed out last: the lines, the one they start with, one that is quoted on its own, and how many were quoted before. */
  gave?: { from: number; lines: readonly string[]; hook?: string; quoted: number };
  /** The last reply about it, and those before it, about other songs too. */
  answer?: string;
  told?: string[];
  at: number;
}
interface Match extends Candidate { lines: string[]; score: number; line: number; rest: string }
type Rejected = Pick<Match, "title" | "lines">;

const HOUR = 3_600_000;
/** How long the words of a message are kept: for the answer that is being written. */
const KEPT_MS = 10 * 60_000;
/**
 * Words of the person, and what may be done with them. `asked`: they asked about them, so the music services may be. `typed`: a bare
 * line, which could also be a private sentence, so a song an answer names is looked up by its name, and they are held against its
 * text here. `told`: something else they told, no words of a song. `not`: a song that was read and does not have them; `theirs`: it
 * is by the singer who was named.
 */
interface Kept { words: string; as: "asked" | "typed" | "told"; at: number; not?: Song & { theirs: boolean } }
/** What each conversation's song is, for "next line" and "no, another one". Lives as long as the process; an hour each. */
export class SongDesk {
  private readonly places = new Map<string, SongPlace>();
  private readonly words = new Map<string, Kept>();
  get(conversation: string, now: number): SongPlace | undefined {
    const p = this.places.get(conversation);
    if (p && now - p.at > HOUR) { this.places.delete(conversation); return undefined; }
    return p;
  }
  put(conversation: string, place: SongPlace): void {
    const told = [...(this.places.get(conversation)?.told ?? []), place.answer ?? ""].slice(-TOLD);
    this.places.delete(conversation);
    this.places.set(conversation, { ...place, told });
    if (this.places.size > REMEMBERED) this.places.delete(this.places.keys().next().value as string);
  }
  /** Remembers words of the person for the answer that is being written; no `words`: forgets them. */
  keep(conversation: string, now: number, words?: string, as: Kept["as"] = "asked"): void {
    const before = this.kept(conversation, now);
    this.words.delete(conversation);
    if (words !== undefined) this.words.set(conversation, before?.words === words && before.as === as ? { ...before, at: now } : { words, as, at: now });
    if (this.words.size > REMEMBERED) this.words.delete(this.words.keys().next().value as string);
  }
  kept(conversation: string, now: number): Kept | undefined {
    const k = this.words.get(conversation);
    return k && now - k.at <= KEPT_MS ? k : undefined;
  }
  /**
   * What the person got to read decides where a song goes on and how much of it was quoted: a model may leave out a line it was
   * given, and "continue" would skip it then (live, 2026-12-24).
   */
  read(conversation: string, text: string, since: number): void {
    const p = this.places.get(conversation), gave = p?.gave;
    if (!p || !gave || p.at < since) return;
    const row = letters(text), words = ` ${wordsOf(text.toLowerCase()).join(" ")} `;
    const has = (line: string) => { const l = letters(line); return l.length >= 10 ? row.includes(l) : l.length > 0 && words.includes(` ${wordsOf(line.toLowerCase()).join(" ")} `); };
    const lines = [...gave.lines, ...p.lines.slice(gave.from + gave.lines.length)].slice(0, QUOTED);
    let next = 0, seen = 0;
    lines.forEach((l, i) => { if (i <= Math.max(next, gave.lines.length - 1) && has(l)) { next = i + 1; seen += 1; } });
    // An answer about something else, to another message that was on its way at the same time, says nothing about the song.
    if (!seen && !row.includes(letters(shortTitle(p.title)))) return;
    p.next = gave.from + next;
    // Lines a model knew by itself count too; the one they typed does not.
    const typed = letters(p.words), known = new Set(p.lines.map((l, i) => (i === gave.from - 1 ? "" : letters(l))).filter((l) => l.length >= 10 && row.includes(l) && !typed.includes(l)));
    p.quoted = gave.quoted + Math.max(known.size, seen + (gave.hook && has(gave.hook) ? 1 : 0));
  }
}

async function getJson(ctx: ToolContext, url: string): Promise<unknown> {
  const res = await ctx.fetch(url, { headers: UA, signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(TIMEOUT_MS)]) });
  if (!res.ok) { await res.body?.cancel(); throw new Error(`HTTP ${res.status} from ${new URL(url).hostname}`); }
  const { text, cut } = await readCapped(res, MAX_BYTES);
  if (cut) throw new Error(`An answer over ${MAX_BYTES / 1024 / 1024} MB from ${new URL(url).hostname}`);
  return JSON.parse(text);
}

const str = (v: unknown): string => (typeof v === "string" ? v.replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 150) : "");
const list = (v: unknown, key: string): Record<string, unknown>[] => {
  const l = (v as Record<string, unknown> | null)?.[key];
  return Array.isArray(l) ? l.filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null) : [];
};
const IN_BRACKETS = /\s*[([]([^)\]]*)[)\]]/g;
/** What stands in brackets names a recording, not the song: "(feat. Rod Stewart)", "(Radio Edit)", "(Summer Version)". */
const A_VERSION = /^(?:feat|ft|with|\d{4}|single|album|mono|stereo|deluxe|bonus|radio|original|official|explicit|clean|from)\b|\b(?:live|version|remix|re-?master(?:ed)?|acoustic|karaoke|instrumental|soundtrack)\b|\b(?:mix|edit|cover|demo|sessions?|take)$/i;
/** How it starts, in quotes behind the title, as old and classical songs are listed: `The Star-Spangled Banner, "O say, can you see ..." (USA)`. */
const STARTS = /(?<=[\p{L}\p{N}!?.)\]])\s*[,:;–—-]\s*["“][^"“”]{8,}["”].*$/u;
/** "In a Broken Dream (feat. Rod Stewart) - 2024 Remaster" is the song "In a Broken Dream". */
export const plainTitle = (t: string): string => t.replace(STARTS, "").replace(IN_BRACKETS, (part, inside: string) => (A_VERSION.test(inside.trim()) || letters(inside) === letters(t.replace(IN_BRACKETS, "")) ? "" : part))
  .replace(/\s+-\s+(?:.*\b(?:remaster(?:ed)?|remix|version|live|edit|mix|mono|stereo|single|acoustic|instrumental|karaoke)\b.*)$/i, "").replace(/\s+(?:feat|ft)\.?\s.*$/i, "").trim() || t;
const IMITATION = /\b(?:karaoke|tribute|made famous|in the style of|originally performed|lullaby|8-?bit|piano version|instrumental|cover(?:s|ed)?|sing-?along|backing track|workout)\b/i;
const same = (a: string, b: string) => { const x = letters(a), y = letters(b); return x === y || slips(x, y, 2) <= (Math.min(x.length, y.length) >= 8 ? 1 : 0); };
/** The title without anything in brackets: "Sweet Caroline (Good Times Never Seemed So Good)" is told as "Sweet Caroline" by most. */
const shortTitle = (t: string): string => { const p = plainTitle(t); return p.replace(IN_BRACKETS, "").trim() || p; };
const sameTitle = (a: string, b: string) => same(a, b) || same(shortTitle(a), shortTitle(b));
/** What texts are compared by, worked out once for each: all its letters, and its pairs of neighbouring words. */
const prints = new WeakMap<readonly string[], { all: string; pairs: Set<string> }>();
function print(lines: readonly string[]): { all: string; pairs: Set<string> } {
  let p = prints.get(lines);
  if (!p) {
    const words = lines.join(" ").toLowerCase().normalize("NFKD").replace(/['\u2019\u2018`\u00B4]/g, "").match(/[\p{L}\p{N}]+/gu) ?? [];
    prints.set(lines, p = { all: letters(lines.join(" ")), pairs: new Set(words.slice(1).map((w, i) => `${words[i]} ${w}`)) });
  }
  return p;
}
/**
 * Two texts of one song, whatever each is called: a good third of the word pairs of the shorter one are in the other. Versions of a
 * song share half of them and more, however the lines are broken; two different songs never more than a quarter, whether they have
 * the name in common or one quotes the other (measured on 2,192 texts: docs/evals/song-lookup-2026-12-22.md).
 */
function sameText(a: readonly string[], b: readonly string[]): boolean {
  const [x, y] = [print(a), print(b)], [short, long] = x.pairs.size <= y.pairs.size ? [x, y] : [y, x];
  if (!short.pairs.size) return x.all === y.all;
  let n = 0;
  for (const p of short.pairs) if (long.pairs.has(p)) n++;
  return n >= short.pairs.size * 0.35;
}

/**
 * The line as a music search understands it: whole words instead of texted ones, common typos put right, the first dozen or so,
 * then its end and its start. The searches do not rank a line by its words alone, and now and then only the typed letters find
 * the song: with typos the same parts are asked for as they were typed too.
 */
function phrasings(words: string): string[] {
  const plain = words.toLowerCase().replace(/['’`´]/g, "").replace(/\bevery ?day\b/g, "every day").replace(/\bu\b/g, "you").replace(/\bur\b/g, "your").replace(/\br\b/g, "are")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ");
  const solid = plain.filter((w, i) => !(i < 2 && /^(?:cuz|cause|coz|cos|because|and|oh|ooh|yeah|so|but|like|well|hey)$/.test(w)));
  const typed = words.replace(/\s+/g, " ").trim().slice(0, 120);
  const parts = (l: readonly string[]) => [l.slice(0, 14).join(" "), ...(l.length > 8 ? [l.slice(-8).join(" "), l.slice(0, 7).join(" ")] : l.includes("by") ? [l.filter((w) => w !== "by").join(" ")] : [])];
  const [whole, ...ends] = parts(solid.map(mended));
  const ways = [...new Set([whole!, typed, ...ends, ...parts(solid).slice(1)].map((s) => s.trim()).filter(enough))];
  return ways.length ? ways : [typed];
}

/** What Apple finds. `titles`: only songs that are called that, where any words would find the singer of that name too. */
async function apple(phrase: string, ctx: ToolContext, titles = false): Promise<Candidate[]> {
  const found = await getJson(ctx, `https://itunes.apple.com/search?term=${encodeURIComponent(phrase)}&entity=song${titles ? "&attribute=songTerm" : ""}&limit=8`);
  return list(found, "results").map((r) => ({ title: str(r.trackName), artist: str(r.artistName), released: Date.parse(str(r.releaseDate)) || Infinity }));
}

/** What the two music searches suggest for a phrase, best first. Throws only when neither answered; `half`: one did not. */
async function suggested(phrase: string, ctx: ToolContext): Promise<{ list: Candidate[]; half: boolean }> {
  const [first, deezer] = await Promise.allSettled([apple(phrase, ctx), getJson(ctx, `https://api.deezer.com/search?q=${encodeURIComponent(phrase)}&limit=8`)]);
  if (first.status === "rejected" && deezer.status === "rejected") throw first.reason instanceof Error ? first.reason : new Error(String(first.reason));
  const a = first.status === "fulfilled" ? first.value : [];
  const d = deezer.status === "fulfilled" ? list(deezer.value, "data").map((r) => ({ title: str(r.title), artist: str((r.artist as { name?: unknown } | undefined)?.name), released: Infinity })) : [];
  const all = Array.from({ length: Math.max(a.length, d.length) }, (_, i) => [a[i], d[i]]).flat().filter((x) => x !== undefined && x.title && x.artist).map((x) => ({ ...x!, title: plainTitle(x!.title) }));
  const out: Candidate[] = [];
  for (const c of all) {
    const known = out.find((o) => same(o.title, c.title) && same(o.artist, c.artist));
    if (known) known.released = Math.min(known.released, c.released);
    else out.push(c);
  }
  const imitation = (c: Song) => IMITATION.test(`${c.title} ${c.artist}`);
  return { list: [...out.filter((c) => !imitation(c)), ...out.filter(imitation)], half: first.status === "rejected" || deezer.status === "rejected" };
}

interface Text extends Song { lines: string[] }
/** The lyrics texts there are for a song; with an empty `artist`, everybody's. */
type Library = (title: string, artist: string) => Promise<Text[]>;
/** One question's view of the lyrics library: the same song is asked for once. */
function library(ctx: ToolContext): Library {
  const asked = new Map<string, Promise<Text[]>>();
  const read = async (title: string, artist: string): Promise<Text[]> => {
    const rows = await getJson(ctx, `https://lrclib.net/api/search?track_name=${encodeURIComponent(title)}${artist ? `&artist_name=${encodeURIComponent(artist)}` : ""}`);
    return list({ rows }, "rows").map((r) => ({ title: plainTitle(str(r.trackName)), artist: str(r.artistName), lines: songLines(typeof r.plainLyrics === "string" ? r.plainLyrics : "") })).filter((t) => t.lines.length > 0).slice(0, 20);
  };
  return (title, artist) => {
    const key = `${letters(title)}|${letters(artist)}`;
    let answer = asked.get(key);
    if (!answer) { answer = read(title, artist); asked.set(key, answer); answer.catch(() => asked.delete(key)); }
    return answer;
  };
}

type HeardText = Heard & { text: Text };
/** Where the words are in each of these texts; the same text under another entry is not compared again. */
function heardIn(words: string, of: readonly Text[], versions = VERSIONS): HeardText[] {
  const seen = new Map<string, Heard | undefined>();
  const out: HeardText[] = [];
  for (const t of of) {
    const key = print(t.lines).all;
    if (!seen.has(key) && seen.size < versions) seen.set(key, hear(words, t.lines));
    const h = seen.get(key);
    if (h && fits(words, h.score)) out.push({ text: t, ...h });
  }
  return out;
}

/** The person's words in one of the texts of this song, when they are there. */
function inTexts(words: string, c: Candidate, of: readonly Text[]): Match | undefined {
  const best = heardIn(words, of).reduce<HeardText | undefined>((b, h) => (!b || h.score > b.score ? h : b), undefined);
  return best && { ...c, lines: best.text.lines, score: best.score, line: best.line, rest: best.rest };
}

interface Singer { artist: string; texts: HeardText[]; plays: number }
interface Played { artist: string; plays: number }
/** The first singer named, without "The": how one singer is known again under "X", "The X" and "X feat. Y". */
const singerKey = (a: string) => letters(a.replace(/\s+(?:feat|ft|featuring|with)\b.*$|\s*[,&、/•].*$/i, "").replace(/^the\s+/i, ""));
const NOBODY = /^(?:various(?: artists?)?|v\.?\s?a\.?|unknown(?: artist)?|traditional|anonymous)$/i;

/** How much each singer's recording of a title is played, by Deezer's own count. */
async function played(title: string, ctx: ToolContext): Promise<Played[]> {
  const found = list(await getJson(ctx, `https://api.deezer.com/search?q=${encodeURIComponent(title)}&limit=15`), "data");
  return found.filter((r) => sameTitle(str(r.title), title)).map((r) => ({ artist: str((r.artist as { name?: unknown } | undefined)?.name), plays: typeof r.rank === "number" ? r.rank : 0 }));
}

/** An "oh" or a "well" in front of a line that one singer has and another one leaves out. */
const FILLER = /^(?:oh|ooh|well|yes|yeah|and)+(?=.{6})/;
/** How a text goes on after the words. */
const goesOn = (h: HeardText): string => letters(`${h.rest} ${h.text.lines[h.line + 1] ?? ""}`).replace(FILLER, "").slice(0, 14);

/**
 * The texts of each song. Several songs can go by one name and have a line in common ("The Power of Love" is four), and a singer
 * of one must never be told with the words of another.
 */
function apart(of: readonly HeardText[]): HeardText[][] {
  const songs: HeardText[][] = [];
  for (const h of of) {
    const [home, ...more] = songs.filter((s) => s.some((o) => sameText(o.text.lines, h.text.lines)));
    if (!home) { songs.push([h]); continue; }
    home.push(h, ...more.flat());
    for (const s of more) songs.splice(songs.indexOf(s), 1);
  }
  return songs;
}

/** Everybody who sings a song, with their texts of it and how much they are played. */
function singersOf(song: readonly HeardText[], plays: readonly Played[], also?: string): Singer[] {
  const singers: Singer[] = [];
  // "Jimi Hendrix" and "The Jimi Hendrix Experience" are one singer.
  const known = (artist: string) => { const k = singerKey(artist); return singers.find((s) => { const o = singerKey(s.artist); return o === k || Math.min(o.length, k.length) >= 8 && (o.startsWith(k) || k.startsWith(o)); }); };
  const add = (artist: string, more: { text?: HeardText; plays?: number }) => {
    if (NOBODY.test(artist) || !singerKey(artist)) return;
    let s = known(artist);
    if (!s) singers.push(s = { artist, texts: [], plays: 0 });
    if (more.text) s.texts.push(more.text);
    s.plays = Math.max(s.plays, more.plays ?? 0);
  };
  if (also) add(also, {});
  for (const h of song) add(h.text.artist, { text: h });
  for (const p of plays) if (known(p.artist)) add(p.artist, p);
  return singers;
}

/**
 * Whose song it is: the search may have found a cover. The library has a text for most versions people listen to, and Deezer
 * says which are played most. The singer with the most texts gets the credit when they are about as popular as anybody (with
 * nothing known about that, when half the texts are theirs), else the one played far more than the others. A song spread evenly over five singers or more is nobody's in particular: naming one of
 * them would be wrong (measured on 53 songs: docs/evals/song-lookup-2026-12-22.md).
 */
function whose(singers: readonly Singer[], texts: number, found?: string): Singer | undefined {
  const [first] = [...singers].sort((a, b) => b.texts.length - a.texts.length || b.plays - a.plays), [best, second] = [...singers].sort((a, b) => b.plays - a.plays);
  const share = (s: Singer) => s.texts.length / Math.max(1, texts);
  return !first || !best ? undefined
    : best.plays > 0 && share(first) >= 0.3 && first.plays >= best.plays * 0.7 ? first
    : best.plays > 0 && (second?.plays ?? 0) <= best.plays * 0.65 && (best.texts.length >= 3 || share(best) >= 0.25) ? best
    : share(first) >= 0.5 ? first
    : singers.length >= 5 ? undefined
    : best.plays > 0 ? best : singers.find((s) => found !== undefined && singerKey(s.artist) === singerKey(found)) ?? first;
}

/**
 * The singer somebody named, whose own text has the words: always when the person did ("africa by weezer"), and for a guess when
 * nobody else is played nearly as much. The library's first page may show others only (live, 2026-12-24: "Lose Yourself").
 */
function creditedOne(singers: readonly Singer[], c: Candidate): Singer | undefined {
  const theirs = c.credited && singers.find((s) => singerKey(s.artist) === singerKey(c.artist));
  return theirs && (c.credited === "asked" || (theirs.plays > 0 && singers.every((s) => s === theirs || s.plays <= theirs.plays * 0.65))) ? theirs : undefined;
}

/** The text to read on from: after the words most of the singers go on that way. What one of them says in between does not decide it. */
function agreed(song: readonly HeardText[], singer: Singer | undefined): HeardText {
  const ways = new Map<string, HeardText[]>();
  for (const h of song) ways.set(goesOn(h), [...(ways.get(goesOn(h)) ?? []), h]);
  const singers = (l: readonly HeardText[]) => new Set(l.map((h) => singerKey(h.text.artist))).size, own = (l: readonly HeardText[]) => l.filter((h) => singer?.texts.includes(h));
  const [way] = [...ways.values()].sort((a, b) => singers(b) - singers(a) || own(b).length - own(a).length || b.length - a.length);
  return own(way!)[0] ?? way![0]!;
}

const mostOften = (of: readonly string[]): string | undefined => { const n = (t: string) => of.filter((x) => x === t).length; return [...new Set(of)].sort((a, b) => n(b) - n(a))[0]; };
/**
 * What a song is called: as it was found, unless more of its texts have the shorter title, or another one; spelled as most have it.
 * What only some add after a dash is about their version ("I'm Blue - Gothic Metal"), and a singer is not told with a title that
 * only others gave the song.
 */
function calledMost(song: readonly HeardText[], found: string, singer?: Singer): string {
  const titles = song.map((h) => h.text.title), like = (t: string, of = titles) => of.filter((x) => letters(x) === letters(t));
  const most = (of: readonly string[]) => { const ways = [plainTitle(found), shortTitle(found), ...of].map((t) => like(t, [...of])), n = Math.max(...ways.map((w) => w.length)); return mostOften(ways.find((w) => w.length === n)!); };
  const all = most(titles) ?? plainTitle(found), own = singer?.texts.map((h) => h.text.title) ?? [];
  const called = !own.length || own.some((t) => sameTitle(t, all) || letters(t).includes(letters(all))) ? all : most(own)!, bare = called.split(/\s+[-–—]\s+/)[0]!;
  return bare === called ? called : mostOften(like(bare)) ?? called;
}

/**
 * The names a song goes by: as it was found, without what is in brackets, and those its versions have among what was found. A cover
 * can have one of its own ("I'm Blue (Da Ba Dee)"), and a short one can be so common that other songs come first ("Blue").
 */
function namesOf(m: Match, matches: readonly Match[]): string[] {
  const all = [m, ...matches.filter((o) => !sameTitle(o.title, m.title) && sameText(o.lines, m.lines))].flatMap((o) => [o.title, shortTitle(o.title)]);
  return all.filter((t, i) => all.findIndex((x) => letters(x) === letters(t)) === i).slice(0, NAMES);
}

/**
 * The same words in songs of different names: a sample, a quote, an old line in a new song. People know them from the one that
 * clearly more singers have sung; when that does not tell, it is the one put first (the older).
 */
async function foremost(matches: readonly Match[], words: string, everybodys: (m: Match) => Promise<Text[]>): Promise<Match> {
  const first = matches[0]!, rivals: Match[] = [];
  for (const m of matches) if (Math.round(m.score * 10) === Math.round(first.score * 10) && rivals.length < CHECKED && !rivals.some((r) => sameTitle(r.title, m.title) || sameText(r.lines, m.lines))) rivals.push(m);
  if (first.meant || rivals.length < 2) return first;
  const singers = await Promise.all(rivals.map(async (m) => new Set(heardIn(words, await everybodys(m), NAMESAKES).map((h) => singerKey(h.text.artist))).size));
  const most = Math.max(...singers);
  return most >= 3 && most >= singers[0]! * 2 ? rivals[singers.indexOf(most)]! : first;
}

/**
 * The song that is meant and after it the others that have the words. The search names one of a title; the library's texts say
 * which songs go by that title and have the line. The one with the most singers and texts, weighed by how much it is played, is the
 * one people mean: "take me out to the ballgame" is the old one, however popular a newer song of that name is just now.
 */
async function songs(matches: readonly Match[], words: string, ctx: ToolContext, o: { texts?: Library; not?: readonly Rejected[] } = {}): Promise<Match[]> {
  if (!matches.length) return [];
  const texts = o.texts ?? library(ctx), none = (): never[] => { ctx.signal.throwIfAborted(); return []; }, not = o.not ?? [];
  const everybodys = async (m: Match): Promise<Text[]> => [...new Set((await Promise.all(namesOf(m, matches).map((t) => texts(t, "").catch(none)))).flat())];
  const first = await foremost(matches, words, everybodys);
  const title = shortTitle(first.title);
  const [pool, plays] = await Promise.all([everybodys(first), Promise.all(namesOf(first, matches).map((t) => played(t, ctx).catch(none))).then((l) => l.flat())]);
  const named = matches.filter((m) => sameTitle(m.title, first.title) || sameText(m.lines, first.lines));
  // What the searches found by its singer may not be on the library's first page.
  const found = named.filter((m) => !pool.some((t) => print(t.lines).all === print(m.lines).all)).map((m): Text => ({ title: m.title, artist: m.artist, lines: m.lines }));
  const all = apart(heardIn(words, [...found, ...pool], NAMESAKES));
  const of = (m: Match) => all.find((s) => s.some((h) => print(h.text.lines).all === print(m.lines).all));
  const isOut = (s: readonly HeardText[]) => not.some((n) => s.some((h) => sameText(n.lines, h.text.lines)));
  const fit = (s: readonly HeardText[]) => Math.max(...s.map((h) => h.score)), most = Math.max(0, ...plays.map((p) => p.plays));
  const weight = (s: readonly HeardText[]) => { const singers = singersOf(s, plays); return (s.length + 3 * singers.length) * (0.2 + (most && Math.max(0, ...singers.map((x) => x.plays)) / most)); };
  const open = all.filter((s) => !isOut(s)).sort((a, b) => weight(b) - weight(a));
  const asFound = of(first), best = Math.max(0, ...open.map(fit));
  const song = [...(first.meant && asFound ? asFound : open.find((s) => fit(s) >= best - 0.05 && s.some((h) => sameTitle(h.text.title, first.title))) ?? asFound ?? [{ ...first, text: first }])];
  // The most played singers the library's first page did not show: is theirs this song, or another one of that name?
  const also = asFound && song[0] === asFound[0] ? first.artist : undefined, top = Math.max(0, ...singersOf(song, plays, also).map((s) => s.plays));
  const unread = plays.filter((p) => p.plays > top && !singersOf(song, [p], also).some((s) => s.plays === p.plays)).sort((a, b) => b.plays - a.plays).slice(0, 2);
  for (const texted of await Promise.all(unread.map(async (p) => texts(title, p.artist).catch(none)))) {
    const h = heardIn(words, texted)[0];
    if (h && apart([...song, h]).length === apart(song).length) song.push(h);
  }
  const asMatch = (s: readonly HeardText[], found?: string): Match => {
    const all = singersOf(s, plays, found), theirs = found === undefined ? undefined : creditedOne(all, first), singer = theirs ?? whose(all, s.length, found), h = agreed(s, singer);
    return { title: calledMost(s, first.title, singer), artist: singer?.artist ?? h.text.artist, released: first.released, lines: h.text.lines, score: h.score, line: h.line, rest: h.rest, ...(singer ? {} : { standard: true }), ...(theirs ? { credited: first.credited } : {}) };
  };
  const singers = singersOf(song, plays, also), theirs = plays.filter((p) => song.some((h) => singerKey(h.text.artist) === singerKey(p.artist)));
  const unsure = !first.meant && ![...singers, ...theirs].some((s) => s.plays >= PLAYED) && singers.filter((s) => s.texts.length).length < SUNG_BY;
  const answer: Match = { ...asMatch(song, also), ...(unsure ? { unsure } : {}) };
  const others = open.filter((s) => !s.some((h) => song.includes(h))).slice(0, OTHERS).map((s): Match => ({ ...asMatch(s), meant: true, ...(weight(s) * 3 >= weight(song) ? { rival: true } : {}) }));
  return [answer, ...others, ...matches.filter((m) => !named.includes(m) && !rejected(m, [first, answer, ...others, ...not]))];
}

/**
 * `matches`: best first; `line` is -1 when the words are the song's title. `unchecked`: the search named a song whose text could not be read.
 * `without`: the song that was guessed, when its text was read and the words are not in it; `theirs`: by the singer who was named.
 * `notBy`: that song has the words, but it is not this singer's.
 */
export interface Found { matches: Match[]; unchecked?: Candidate; without?: Song & { theirs: boolean }; notBy?: string }

/** Is this one of the songs it is not: that title, or the same text under another title? Of a song known to be another one of that name only the text counts. */
const rejected = (c: Song & { lines?: string[]; meant?: boolean }, not: readonly Rejected[]) => not.some((n) => !c.meant && (sameTitle(n.title, c.title) || letters(n.title).includes(letters(c.title)) && letters(c.title).length >= 6) || c.lines !== undefined && sameText(n.lines, c.lines));

/**
 * Looks for the song with these words. `guess`: a song somebody thinks it is; checked like every other candidate. `here`: only that song is looked at,
 * and the words are held against its text: the services are asked for its name and its singer, and never hear the words.
 */
export async function findSong(words: string, ctx: ToolContext, o: { want?: SongAsk["want"]; guess?: string; spelled?: string; not?: readonly Rejected[]; here?: boolean } = {}): Promise<Found> {
  const not = o.not ?? [];
  const matches: Match[] = [];
  let titled: Match | undefined;
  let unchecked: Candidate | undefined;
  let read = 0;
  let against: (Song & { theirs: boolean; near: boolean }) | undefined; // the guessed song, once its own texts were read
  let down: unknown;
  const seen: Song[] = [];
  const texts = library(ctx);
  const check = async (c: Candidate, byName = false): Promise<void> => {
    const byTitle = isTitle(words, c);
    // "No" to a song asked for by its title means another one of that name: only the text says whether it is the same song.
    const out = (m: Song & { lines?: string[] }) => (byTitle ? m.lines !== undefined && not.some((n) => sameText(n.lines, m.lines!)) : rejected(m, not));
    if (out(c) || seen.some((s) => same(s.title, c.title) && same(s.artist, c.artist))) return;
    seen.push(c);
    read += 1;
    let of: Text[], song = c;
    try {
      of = await texts(c.title, c.artist);
      const asked = saysSinger(words, c);
      if (of.length && (asked || byName)) song = { ...c, meant: true, ...(of.some((t) => singerKey(t.artist) === singerKey(c.artist)) ? { credited: asked ? "asked" : "guessed" } : {}) };
      if (!of.length) of = await texts(c.title, "");
      // "O Canada (National Anthem)": the library knows it without what stands in brackets.
      if (!of.length && letters(shortTitle(c.title)) !== letters(c.title)) of = await texts(shortTitle(c.title), "");
    } catch (e) { ctx.signal.throwIfAborted(); down = e; unchecked ??= c; return; }
    const m = inTexts(words, song, of);
    if (o.guess) {
      const own = of.filter((t) => sameTitle(t.title, c.title) && sameScript(words, t.lines)).slice(0, VERSIONS), before = against;
      // A line they misheard is in it, only not well enough to say so.
      const near = !m && own.some((t) => { const h = hear(words, t.lines); return h !== undefined && fits(words, h.score + 0.1); });
      if (own.length && (!before || sameTitle(before.title, c.title))) against = { title: c.title, artist: before?.artist ?? c.artist, theirs: before?.theirs === true || song.credited !== undefined, near: before?.near === true || near };
    }
    if (m && enough(words) && !out(m)) matches.push(m); // "hello" is in a hundred songs: only as a title does it name one
    const whole = byTitle && of.length ? { ...song, lines: (m ?? of[0]!).lines, score: 1, line: -1, rest: "" } : undefined;
    if (whole && (!titled || (song.credited === "asked" && titled.credited !== "asked")) && !out(whole)) titled = whole;
  };
  const several = (): boolean => matches.some((m) => !sameTitle(m.title, matches[0]!.title) && !sameText(m.lines, matches[0]!.lines));
  // Asked for by its title a song starts at its first line, also when the title is words of it; a line goes on from where it is.
  const best = async (): Promise<Match[]> => (!titled || matches.length && o.want !== "lyrics" ? songs(matches, words, ctx, { texts, not })
    : (await songs([{ ...titled, line: 0, meant: true }], titled.lines[0]!, ctx, { texts })).slice(0, 1).map((m) => ({ ...m, line: -1, rest: "" })));
  const typed = phrasings(words), ways = o.spelled && enough(o.spelled) ? [...new Set([...phrasings(o.spelled), ...typed.slice(0, 1)])] : typed;
  if (o.guess?.trim()) {
    let by = "";
    for (const g of readGuess(o.guess)) {
      // An answer waits for this: a library that does not answer is not asked again.
      if (matches.length || against && (against.theirs || !against.artist) || o.here && down) break;
      await check({ title: plainTitle(g.title), artist: by = g.artist, released: Infinity }, g.artist !== "");
    }
    // The singer has a song of that name with other words: then everybody's are looked at.
    if (o.here && !matches.length && !down && against?.theirs) await check({ title: against.title, artist: "", released: Infinity });
    if (matches.length) return { matches: await best(), ...(by && matches[0]!.credited === undefined ? { notBy: by } : {}) };
    if (o.here) return { matches: [], ...(unchecked ? { unchecked } : {}), ...(against && !against.near ? { without: { title: against.title, artist: against.artist, theirs: against.theirs } } : {}) };
    ways.unshift(`${ways[0] ?? words} ${o.guess.trim()}`.slice(0, 150)); // only the singer was named, or the title half right
  }
  for (let i = 0; i < ways.length; i++) {
    const { list: candidates, half } = await suggested(ways[i]!, ctx);
    // Apple refuses now and then (about 20 questions a minute): the best way of putting it is asked once more at the end.
    if (half && i === 0) ways.push(ways[0]!);
    read = Math.min(read, i === 0 ? 0 : CHECKED - 3); // a few more for each other way of putting it
    // A singer they named is looked at first.
    for (const c of [...candidates.filter((x) => saysSinger(words, x)), ...candidates.filter((x) => !saysSinger(words, x))]) {
      // The same words in a second song: a sample or a cover. A few are looked at, so the older song is not missed, and more once two songs
      // have them: "oh say can you see" is in five newer songs before the anthem comes.
      if (read >= (matches.length && !several() ? 3 : CHECKED)) break;
      await check(c);
    }
    if (titled || matches.length && o.want !== "lyrics") break;
  }
  const inOrder = () => matches.sort((a, b) => Number(b.credited === "asked") - Number(a.credited === "asked") || Math.round(b.score * 10) - Math.round(a.score * 10) || a.released - b.released);
  // "Hello by Adele": when no search answered with it, or only with other singers of it, the lyrics library is asked for exactly that.
  const by = singerSaid(words), found = inOrder()[0] ?? titled, itself = found && (found.line < 0 ? same(words, found.title) : found.score >= 0.97);
  if (by && !itself && letters(by.singer).length >= 3 && ![found, titled].some((m) => m?.credited === "asked")) {
    const title = found?.title ?? by.line, own = (await texts(title, by.singer).catch((): Text[] => { ctx.signal.throwIfAborted(); return []; })).find((t) => singerKey(t.artist) === singerKey(by.singer));
    if (own) await check({ title, artist: own.artist, released: Infinity });
  }
  // Asked for a title, and no song of that name among what was found ("Danny Boy" is a singer too).
  if (!titled && o.want === "lyrics") for (const c of await apple(words, ctx, true).catch((): Candidate[] => { ctx.signal.throwIfAborted(); return []; })) if (!titled && isTitle(words, { ...c, title: plainTitle(c.title) })) await check({ ...c, title: plainTitle(c.title) });
  inOrder();
  if (!matches.length && !titled && !unchecked && down) throw down instanceof Error ? down : new Error(String(down));
  return { matches: await best(), ...(unchecked && !matches.length && !titled ? { unchecked } : {}) };
}

/** Words in Latin letters cannot be held against a text in others, and the other way round: "tum hi ho" is in no text in Devanagari. */
const latin = (t: string): boolean => (t.match(/\p{Script=Latin}/gu)?.length ?? 0) * 2 >= (t.match(/\p{L}/gu)?.length ?? 0);
const sameScript = (words: string, lines: readonly string[]): boolean => latin(words) === latin(lines.join(" "));

/** "Artist - Title", also the wrong way round; a title alone, which may have a "by" of its own; "Title by Artist". */
function readGuess(guess: string): Song[] {
  const bare = (t: string) => t.trim().replace(/^["“'‘]+(?=.)|(?<=.)["”'’]+$/g, ""), [first, ...more] = guess.split(/\s+[-–—]\s+/).map(bare);
  if (first && more.length) return [{ artist: first, title: more.join(" - ") }, { artist: more.join(" - "), title: first }];
  const by = guess.trim().split(/\s+by\s+/i);
  return [{ title: bare(guess), artist: "" }, ...(by.length > 1 ? [{ title: bare(by.slice(0, -1).join(" by ")), artist: bare(by.at(-1)!) }] : [])].filter((g) => g.title);
}

/** The words are the title, alone or with the singer: "hello by adele", "bohemien rapsody". */
function isTitle(words: string, c: Song): boolean {
  const t = letters(c.title), a = letters(c.artist), ways = [letters(words), letters(words.replace(/\b(?:by|from|the song)\b/gi, " ")), letters(words.replace(/\bby\b(?!.*\bby\b)/is, " "))];
  const near = (x: string) => ways.some((w) => slips(w, x, 4) <= Math.min(4, Math.floor(x.length / 6)));
  return t.length >= 3 && (near(t) || near(t + a) || near(a + t));
}

/** They say who sings it: "africa by weezer", "hello adele", a line and "by dolly parton". */
function saysSinger(words: string, c: Song): boolean {
  const a = singerKey(c.artist), by = singerSaid(words);
  return a.length >= 3 && ((by !== undefined && singerKey(by.singer).startsWith(a)) || (isTitle(words, c) && letters(words).replace(letters(c.title), "").includes(a)));
}

/** Where all the words can be read. In a reply the link stands on a line of its own, last, so that a spoken reply can leave it out. */
const LINK = "\nAll the words: ";
export const withoutLink = (answer: string): string => answer.split(LINK)[0]!;
export const linkIn = (answer: string): string => { const at = answer.indexOf(LINK); return at < 0 ? "" : answer.slice(at + 1); };
const page = (s: Song & { standard?: boolean }) => `https://genius.com/search?q=${encodeURIComponent(s.standard ? s.title : `${s.title} ${s.artist}`)}`;
const named = (s: Song & { standard?: boolean }) => `“${s.title}”${s.standard || !s.artist ? "" : ` by ${s.artist}`}`;
/** Lines that belong together stand under each other in one pair of quotes, the way lyrics are written: “Can / Anybody find me” reads as one thought. */
const quote = (...lines: string[]) => `“${lines.map((l) => l.replace(/[,;:\-–—\s]+$/, "").slice(0, 140)).join("\n")}”`;

/** The words without the singer they named, when that singer it is. */
const sungWords = (words: string, c: Candidate): string => (c.credited === "asked" && singerSaid(words)?.line) || words;
/** Where a conversation is in a song that was found. Lines of it that were quoted before still count, also when it was about another song since. */
function place(m: Match, words: string, others: Match[], not: Rejected[], at: number, last?: SongPlace): SongPlace {
  const before = last ? [{ title: last.title, quoted: last.quoted }, ...(last.before ?? []).filter((s) => !same(s.title, last.title))].slice(0, COUNTED) : [];
  const quoted = Math.max(0, ...before.filter((s) => sameTitle(s.title, m.title)).map((s) => s.quoted));
  return { title: m.title, artist: m.artist, standard: m.standard, words, lines: m.lines, next: m.line + 1, quoted, before, others: others.slice(0, OTHERS), not, byTitle: m.line < 0, sure: m.line < 0 || !m.unsure && surely(sungWords(words, m), m.lines, m.line), at };
}
/** How a song starts: its first line, and the one after it when that is only a sound or the title again. */
const opening = (m: Match): string[] => m.lines.slice(0, letters(m.lines[0]!).length < 10 || sameTitle(m.lines[0]!, m.title) ? 2 : 1);
/** The line that comes back most in a song: mostly the one people know it by. */
function refrain(lines: readonly string[]): string | undefined {
  const times = new Map<string, number>();
  for (const l of lines) times.set(letters(l), (times.get(letters(l)) ?? 0) + 1);
  const [most] = [...times].filter(([l, n]) => n > 1 && l.length >= 14).sort((a, b) => b[1] - a[1]);
  return most && lines.find((l) => letters(l) === most[0]);
}
/** Sung without words: "Ooh-ooh, ooh, yeah", "La la la". */
const onlySounds = (line: string): boolean => (line.toLowerCase().match(/\p{L}+/gu) ?? []).every((w) => /^(?:o+h*|a+h*|u+h+|e+h*|l[ae]+h?|na+h?|da+h?|doo*|m+|hm+|ye+a+h*|he+y+|wh?oa+h*|ba+|sha+|bop)$/.test(w));
/** What is read out from a line on: the line, and with one of only sounds, or the words before it again, the next one too. Never more than may still be quoted. */
function onward(p: SongPlace, from: number, most = 2): string[] {
  const line = p.lines[from], bare = (l: string | undefined) => letters(l ?? "").replace(FILLER, "");
  if (!line) return [];
  return p.lines.slice(from, from + Math.min(most, Math.max(1, QUOTED - p.quoted), onlySounds(line) || bare(line) === bare(p.lines[from - 1]) ? 2 : 1));
}
const enoughQuoted = (p: SongPlace) => `That's as much of ${named(p)} as I can quote here.${LINK}${page(p)}`;

function told(p: SongPlace, m: Match, want: SongAsk["want"]): string {
  const said = m.lines[m.line];
  const start = `${p.sure ? "That's" : "I think that's"} ${named(p)}.`;
  if (want !== "which" && p.quoted >= QUOTED) return `${start} I can't quote more of it here.${LINK}${page(p)}`;
  if (m.line < 0) {
    if (want === "which") return start;
    const first = opening(m);
    p.gave = { from: 0, lines: first, quoted: p.quoted };
    p.quoted += first.length; p.next = first.length;
    return `${start} It opens with ${quote(...first)}.${LINK}${page(p)}`;
  }
  if (want === "which") {
    const other = p.others.find((o) => (o.rival || !same(o.title, p.title)) && o.score >= m.score - 0.02);
    // Some texts break a line in two or three: it is told as far as it was said.
    const n = ownWords(sungWords(p.words, m), m.lines)?.words.split(" / ").length ?? 1;
    return `${start} The line is ${quote(...m.lines.slice(Math.max(0, m.line + 1 - Math.min(n, 3)), m.line + 1))}.${other ? ` The same words are in ${named(other)}.` : ""}`;
  }
  // Two words or more left of the line they quoted: that is the first half of the answer.
  const rest = letters(m.rest).length >= 4 ? m.rest : "";
  const lines = onward(p, p.next, rest ? 1 : 2), next = [...(rest ? [rest] : []), ...lines];
  p.gave = { from: rest ? m.line : p.next, lines: next, quoted: p.quoted };
  p.quoted += next.length;
  p.next += lines.length;
  if (!next.length) return `${start} ${quote(said!)} is its last line.${LINK}${page(p)}`;
  return `${start} It goes on: ${quote(...next)}${LINK}${page(p)}`;
}

function further(p: SongPlace): string {
  p.gave = undefined;
  const line = p.lines[p.next];
  if (!line) return `That was the last line of ${named(p)}.`;
  if (p.quoted >= QUOTED) return enoughQuoted(p);
  const lines = onward(p, p.next);
  p.gave = { from: p.next, lines, quoted: p.quoted };
  p.quoted += lines.length; p.next += lines.length;
  return `Next: ${quote(...lines)}`;
}

const input = z.object({
  words: z.string().trim().max(500).optional().describe("The line, or the title, exactly as the person typed it, mistakes included. Never your own version of it."),
  want: z.enum(["next", "which", "lyrics"]).optional().describe("next: what comes after the line; which: what song it is; lyrics: a song named by its title."),
  spelled: z.string().trim().max(300).optional().describe("The same line with its typos put right, for the search only."),
  guess: z.string().trim().max(150).optional().describe("The song you or they think it is, as \"Artist - Title\", or only the singer; it is checked against the words."),
  then: z.enum(["next_line", "other_song"]).optional().describe("About the song found just before: its next line, or the person says it is another song."),
}).strict();
export type SongInput = z.infer<typeof input>;

/** What is said when no song was found, or the services did not answer: never a guess. */
export const NO_SONG = "I couldn't find that song for sure, and I won't make the words up. Who sings it, or what's another line from it?";

/**
 * The lookup a message asks for by itself (ADR-0378), worked out from the person's words: a line to go on with, a song to name,
 * or a short follow-up to the song just named. `said`: what they wrote before, oldest first; `answered`: the last reply.
 */
export function songCall(desk: SongDesk, conversation: string, m: { text: string; said: readonly string[]; answered: string }, now: number): { name: string; input: SongInput; otherwise: string } | undefined {
  desk.keep(conversation, now); // a new message
  const last = desk.get(conversation, now), then = songFollowUp(m.text);
  // Only while the song is what the conversation is about: "no" after another answer is about that answer.
  if (then && last && m.answered && (m.answered.trim() === last.answer || letters(m.answered).includes(letters(shortTitle(last.title))))) return { name: "find_song", input: { then }, otherwise: NO_SONG };
  let ask = songAsk(m.text);
  if (!ask) {
    ask = songAsk(m.text, m.said);
    // "Which song?" after "there's a song for exactly this feeling" is about that song: a model answers it, and what they told before
    // it goes nowhere, whatever that model makes of it (review finding 202-11).
    if (hasItsOwnSong(m.answered)) {
      const told = ask ?? (then && songAsk("next lyrics", m.said));
      if (told) desk.keep(conversation, now, told.words, "told");
      return undefined;
    }
  }
  if (ask) desk.keep(conversation, now, ask.words);
  return ask && { name: "find_song", input: ask, otherwise: NO_SONG };
}

/** Live, 2026-12-23: a model wrote "the song's corrected lines are ..." into the answer. */
const UNSEEN = "They never saw the first version: say nothing about a check or a correction.";

/**
 * What a check of an answer says. `look`: a call the runtime makes first, then the answer is checked once more. `nudge` goes back to
 * the model, once; `note` is what the person reads when words that are not the song's are still in it. `unfit`: the answer is wrong
 * as a whole, so any other one is better.
 */
export interface SongCheck { text: string; look?: { name: string; input: SongInput }; nudge?: string; note?: string; unfit?: true }

/**
 * An answer a model wrote, with the lines it quotes held against the song that was looked up since `since` (E-1539). A
 * half-remembered line gets the song's own words right here.
 *
 * When somebody only typed a line ("im blue da ba dee"), a model may say from memory which song that is and how it goes on, and a
 * weak one makes up both (E-1912). Then the song it names is looked up, by its name alone, and the line is held against its text
 * here: the text says whether it is that song, not the answer's wording. With an invented next line the song speaks for itself; when
 * the words are not in it and the answer says they are, the model is asked for another one. An answer that only speaks of a song that
 * fits stays as it is. The same for a "continue" after such an answer: `said` is what the person wrote before, oldest first,
 * `answered` the last reply. An empty answer: no model gave one, and a song that was found by then speaks for itself, when the
 * message is about nothing else.
 */
export function songCheck(desk: SongDesk, conversation: string, m: { asked: string; answer: string; since: number; said?: readonly string[]; answered?: string }, now: number): SongCheck {
  const c = checkAnswer(desk, conversation, m, now);
  if (c.text) desk.read(conversation, c.text, m.since);
  return c;
}

function checkAnswer(desk: SongDesk, conversation: string, m: Parameters<typeof songCheck>[2], now: number): SongCheck {
  const last = desk.get(conversation, now), found = last && last.at >= m.since ? last : undefined, answered = m.answered ?? "";
  // On the owner's line a "continue" stands under the message it goes on with.
  const rows = m.asked.trim().split("\n"), row = rows.at(-1)!, then = songFollowUp(row), mine = then === undefined ? m.asked : rows.slice(0, -1).join("\n");
  // A bare line, no question and no order: to that, a name in bold is a song (E-2909). `before`: the same of the message a "next line" goes on with.
  const bare = couldBeSung(mine, 3), before = couldBeSung(then !== undefined && mine ? mine : m.said?.at(-1) ?? "", 3);
  const goesOn = then !== undefined && takesForSong(answered, before), wasLine = goesOn && saysWhichSong(answered, before);
  if (!m.answer.trim()) return { text: found?.answer && (then || couldBeSung(m.asked, 3, true) || songAsk(row, m.said)) ? found.answer : "" };
  const names = songSaid(m.answer, bare), claims = saysWhichSong(m.answer, bare);
  const typed = enough(mine) && !(names && saidItThemselves(mine, names)) && (bare ? claims || names !== undefined : claims && couldBeSung(mine, 3, true));
  const line = goesOn ? (then === "next_line" ? songAsk("next lyrics", m.said, wasLine)?.words : undefined) : typed ? mine : undefined;
  const says = line === undefined ? undefined : names ?? (goesOn ? songSaid(answered, before) : undefined);
  if (line !== undefined && desk.kept(conversation, now)?.words !== line) desk.keep(conversation, now, line, "typed");
  const kept = line === undefined || found ? undefined : desk.kept(conversation, now)?.not, not = kept && says && sameTitle(kept.title, says.title) ? kept : undefined;
  // "“1984” by George Orwell" is no song of that name: only a singer who has it, or an answer that speaks of a song, was wrong about one.
  const wrong = not !== undefined && (claims || wasLine) && (not.theirs || speaksOfSong(m.answer) || speaksOfSong(answered));
  const theSame = (s: Song) => (says ? sameTitle(says.title, s.title) : goesOn || letters(m.answer.replaceAll(line ?? "", " ")).includes(letters(shortTitle(s.title))));
  const song = found && line !== undefined && !theSame(found) ? undefined : found;
  const c = checkLines({ asked: m.asked, answer: m.answer, lines: song?.lines ?? [], known: [m.asked, ...(last?.told ?? []), ...(last?.lines ?? [])], sung: goesOn || line !== undefined && claims, ...(line !== undefined && song && !goesOn ? { follows: (l: string) => comesNext(l, line, song.lines) } : {}) });
  // Asked to go on, an answer without a line of the song ("Go on with what?") is none.
  if (line !== undefined && found?.answer && (song ? c.wrong.length > 0 || (goesOn && !c.real) || (claims && found.notBy !== undefined && says?.artist === found.notBy) : found.sure)) return { text: found.answer };
  if (wrong) return {
    text: c.text, unfit: true,
    nudge: `[IMPEX check] The words they typed are not in “${not.title}”. If you know which song has them, call find_song with only \`guess\`, as "Artist - Title": they are held against its text. Otherwise write the whole answer again without a song for these words and without a line of one. ${UNSEEN}`,
    note: `Those words are not in “${not.title}”, so it is probably another song.`,
  };
  const look = !found && !not && says && (!goesOn || c.wrong.length > 0 || wasLine)
    ? { look: { name: "find_song", input: { guess: (says.artist ? `${says.artist} - ${says.title}` : says.title).slice(0, 150), want: "next" as const } } } : {};
  if (!c.wrong.length && !c.missing) return { text: c.text, ...look };
  const said = c.wrong.map((w) => quote(w)).join(" and "), [is, one, it] = c.wrong.length > 1 ? ["are", "lines", "them"] : ["is", "line", "it"];
  if (!song) return {
    text: c.text, ...look,
    nudge: `[IMPEX check] ${said} ${is === "is" ? "was" : "were"} not checked against the song. Call find_song with ${line === undefined ? it : "only `guess`, the song you take the words they typed for, as \"Artist - Title\""}, then write the whole answer again with the words it gives you, or without the ${one}. ${UNSEEN}`,
    note: `I could not check ${said} against the song, so the words may not be exact.`,
  };
  const own = (c.wrong[0] && ownWords(c.wrong[0], song.lines)?.words) || refrain(song.lines) || song.lines[0]!;
  return {
    text: c.text,
    nudge: `[IMPEX check] ${said ? `${said} ${is} not in the words of ${named(song)}.` : `A line of ${named(song)} was asked for, and there is none in your answer.`} Write the whole answer again with a line of the song, word for word: one that find_song gave you, or ${quote(own)}. Put no words of your own in quotation marks. ${UNSEEN}`,
    note: said ? `${said} ${is} my own wording, not ${is === "is" ? "a line" : "lines"} of “${song.title}”.` : `There is no line of “${song.title}” in this.`,
  };
}

/** The same words, a part of them, or the same spelled another way. */
const alike = (a: string, b: string): boolean => [[a, b], [b, a]].some(([x, y]) => { const h = hear(x!, [y!]); return h !== undefined && fits(x!, h.score); });

/** What a model is told about a song few people know: the words are most likely known to the person from another one. */
const LIKELY = "This was checked against the song's text, but hardly anybody plays this song. Which well-known song has these words? Call find_song once more with the same `words` and that song as `guess`: it is checked against the words too. Only when you know of none, give the answer above in your own voice, with these exact lines, and quote no other line of the song.";
/** What a model is told when the words were not found: what it may still do, and what it may not. */
const nothing = (spelled: boolean) => `No song with those words was found. ${spelled ? "If you recognise it, call find_song again with `guess`" : "Call find_song again with `spelled`, the same line with its typos put right, and with `guess` if you recognise the song"}: it is checked against the words. `
  + "Otherwise say plainly that you could not find it and ask who sings it or for another line. Never write a line of a song yourself.";

/**
 * `conversation`: which conversation a call belongs to; the owner's line has the task's own, the public line one per account and
 * chat. `outside`: how that line marks words that came from the internet. `keepsHere`: these words may be out of his private data
 * (E-93): like a line somebody only typed they are held against a song here, and no service gets them.
 */
export function songTool(desk: SongDesk, o: { conversation?: (ctx: ToolContext) => string; outside?: (text: string) => string; keepsHere?: (words: string) => boolean } = {}): Tool<SongInput> {
  const conversation = o.conversation ?? ((ctx: ToolContext) => ctx.talk ?? ctx.sessionId ?? ""), outside = o.outside ?? ((t: string) => t);
  return {
    name: "find_song",
    description: "Find the real song from words in it (misspelled or half remembered is fine) or from its title, and the line that comes next. Use it for anything about lyrics; never write lyrics from memory.",
    group: SONG_GROUP, risk: "read_only", untrustedOutput: true, vouchesForUrls: true, input,
    async run({ words, want = "next", spelled, guess, then }, ctx): Promise<ToolOutput> {
      const key = conversation(ctx), now = ctx.now(), last = desk.get(key, now);
      const reply = (answer: string, s: Song, more = "", unsure = false): ToolOutput => ({ text: `${outside(answer + more)}\n${unsure ? LIKELY : "This was checked against the song's text. Give this answer in your own voice, with these exact lines, and quote no other line of the song."}`, answer, ...(unsure ? { unsure } : {}), urls: [page(s)] });
      if (then === "next_line" && last) {
        const answer = further(last);
        desk.put(key, { ...last, answer, at: now });
        return reply(answer, last);
      }
      const kept = then ? undefined : desk.kept(key, now), own = words && letters(words).length >= 3 ? words : undefined, theirs = kept !== undefined && own !== undefined && alike(own, kept.words);
      if (theirs && kept.as === "told") return { text: "Not looked up: with these words they told you something. They are no words of a song, and no music service gets them. They ask about the song in your last answer: say which one you meant, or give its title as `words`.", failed: true };
      const here = kept?.as === "typed" && (theirs || own === undefined) ? kept.words : own !== undefined && !theirs && o.keepsHere?.(own) ? own : undefined;
      if (here !== undefined && !guess) {
        desk.keep(key, now, here, "typed");
        return { text: "Not looked up: these words may be private, so no music service gets them. If you know the song, call find_song with only `guess`, as \"Artist - Title\": they are held against its text here. Otherwise say that you do not know which song it is, and write no line of one.", failed: true };
      }
      // Only a song, and no words to find in it: it is asked for by its title. The words they asked about are held against it.
      const theirWords = kept?.as === "asked" ? kept.words : undefined;
      const title = !then && own === undefined && here === undefined && (kept?.as === "told" || !theirWords && !last) ? guess : undefined;
      const asked = here ?? own ?? title ?? theirWords ?? last?.words;
      if (!asked) throw new Error("Give `words`: the line or title as the person typed it.");
      const not = then === "other_song" && last ? [...last.not, { title: last.title, lines: last.lines }] : last && same(last.words, asked) ? last.not : [];
      const known = then === "other_song" && last ? last.others.filter((m) => !rejected(m, not)) : [];
      const found: Found = known.length && !guess ? { matches: await songs(known, asked, ctx, { not }) } : await findSong(asked, ctx, { ...(guess && !title ? { guess } : {}), ...(spelled ? { spelled } : {}), not, want: title || then === "other_song" && last?.byTitle ? "lyrics" : want, here: here !== undefined });
      const m = found.matches[0];
      if (m) {
        const p = place(m, asked, found.matches.filter((x) => x !== m), not, now, last);
        const answer = then === "other_song" ? told(p, m, want).replace(/^(I think )?that's/i, (_, think?: string) => (think ? "Then I think it's" : "Then it's")) : told(p, m, want);
        // For a card or a caption the line everybody knows is wanted, and it is seldom the first one.
        const hook = m.line < 0 && want === "lyrics" && p.quoted < QUOTED ? refrain(m.lines) : undefined;
        if (hook) { p.quoted += 1; if (p.gave) p.gave = { ...p.gave, hook }; }
        desk.put(key, { ...p, answer, ...(found.notBy && !m.standard ? { notBy: found.notBy } : {}) });
        return reply(answer, p, hook ? `\nThe line that comes back most: ${quote(hook)}` : "", m.unsure === true && !guess);
      }
      if (then === "other_song" && last) {
        const answer = last.byTitle ? `I found no other song called “${last.title}”. If you mean another one, tell me who sings it or a line from it.`
          : `I found no other song with those words: they are in ${named(last)}. If you mean another one, tell me who sings it or one more line.`;
        desk.put(key, { ...last, not, others: [], answer, gave: undefined, at: now });
        return reply(answer, last);
      }
      if (here !== undefined) {
        const k = desk.kept(key, now);
        if (k && found.without) k.not = found.without;
        return { text: `${found.without ? `The words they typed are not in “${found.without.title}”.` : `Their words could not be held against the text of “${guess}”, so nothing is checked.`} An answer that says they are out of it needs another song, one that find_song confirms, or none, and no line of one.`, failed: true };
      }
      if (found.unchecked) return { text: `${outside(`The music search suggests ${named(found.unchecked)}.`)}\nIts words could not be read just now, so this is not checked. Say that it is only likely, and quote no line.`, answer: `It might be ${named(found.unchecked)}, but I couldn't read its words just now to check.${LINK}${page(found.unchecked)}`, urls: [page(found.unchecked)] };
      return { text: nothing(spelled !== undefined), failed: true };
    },
  };
}
