// find_song (ADR-0378): names a song from words in it, misspelled or half remembered, and reads the line that comes next
// out of its lyrics. Asked for lyrics, a model writes something that rhymes and names a song that fits the mood (E-1520), so
// the words always come from a source here. Three free public services, no key: Apple's music search and Deezer's find a song
// by its words; LRCLIB has the text, and a song is only named once the person's words are found in it.
// Lyrics are somebody's property: a reply quotes a line or two and links to the rest, and a conversation never gets more than
// QUOTED lines of the song it is about.
import { z } from "zod";
import type { Tool, ToolContext, ToolOutput } from "../registry.ts";
import { checkLines } from "../../shared/song-quotes.ts";
import { enough, fits, hear, letters, ownWords, songAsk, songFollowUp, songLines, surely, type Heard, type SongAsk } from "../../shared/song-words.ts";
import { mended, slips } from "../../shared/typos.ts";
import { readCapped } from "./fetch-url.ts";

export const SONG_GROUP = "songs";
export const SONG_DESCRIPTION = "a song from its words, the next line of its lyrics";

const UA = { "user-agent": "IMPEX/1.0 (personal assistant)", accept: "application/json" };
const TIMEOUT_MS = 8_000;
const MAX_BYTES = 3 * 1024 * 1024;
/** Candidates whose text is read for one question, different texts of one song compared, and lines of a song quoted in a conversation. */
const CHECKED = 6;
const VERSIONS = 8;
const QUOTED = 6;
/** Replies about songs that are remembered in a conversation: what they quoted may be quoted again. */
const TOLD = 12;
/** Conversations whose song is remembered. Each holds a few lyrics texts, and the public line has 180 MB for everything. */
const REMEMBERED = 100;

export interface Song { title: string; artist: string }
interface Candidate extends Song {
  released: number;
  /** Sung by many and nobody's in particular (a standard, a nursery rhyme): naming one of its singers would be wrong. */
  standard?: boolean;
}
/** A song a conversation is about, and how far it was quoted. */
export interface SongPlace extends Song {
  standard?: boolean;
  words: string;
  lines: string[];
  /** The line to quote next, how many were quoted, and the other songs the words fit too. */
  next: number;
  quoted: number;
  others: Match[];
  /** Songs the person said it is not. */
  not: Rejected[];
  /** It was asked for by its title. */
  byTitle?: boolean;
  /** The last reply about it, and those before it, about other songs too. */
  answer?: string;
  told?: string[];
  at: number;
}
interface Match extends Candidate { lines: string[]; score: number; line: number; rest: string }
type Rejected = Pick<Match, "title" | "lines">;

const HOUR = 3_600_000;
/** What each conversation's song is, for "next line" and "no, another one". Lives as long as the process; an hour each. */
export class SongDesk {
  private readonly places = new Map<string, SongPlace>();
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
/** "In a Broken Dream (feat. Rod Stewart) - 2024 Remaster" is the song "In a Broken Dream". */
export const plainTitle = (t: string): string => t.replace(IN_BRACKETS, (part, inside: string) => (A_VERSION.test(inside.trim()) ? "" : part))
  .replace(/\s+-\s+(?:.*\b(?:remaster(?:ed)?|remix|version|live|edit|mix|mono|stereo|single|acoustic|instrumental|karaoke)\b.*)$/i, "").replace(/\s+(?:feat|ft)\.?\s.*$/i, "").trim() || t;
const IMITATION = /\b(?:karaoke|tribute|made famous|in the style of|originally performed|lullaby|8-?bit|piano version|instrumental|cover(?:s|ed)?|sing-?along|backing track|workout)\b/i;
const same = (a: string, b: string) => { const x = letters(a), y = letters(b); return x === y || slips(x, y, 2) <= (Math.min(x.length, y.length) >= 8 ? 1 : 0); };
/** The title without anything in brackets: "Sweet Caroline (Good Times Never Seemed So Good)" is told as "Sweet Caroline" by most. */
const shortTitle = (t: string): string => { const p = plainTitle(t); return p.replace(IN_BRACKETS, "").trim() || p; };
const sameTitle = (a: string, b: string) => same(a, b) || same(shortTitle(a), shortTitle(b));
/** Two texts of one song, whatever each is called: most lines of the shorter one are in the other. */
function sameText(a: readonly string[], b: readonly string[]): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  const own = [...new Set(short.map(letters))].filter((l) => l.length >= 8), all = letters(long.join(" "));
  return own.length > 0 && own.filter((l) => all.includes(l)).length >= own.length * 0.6;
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

/** What the two music searches suggest for a phrase, best first. Throws only when neither answered; `half`: one did not. */
async function suggested(phrase: string, ctx: ToolContext): Promise<{ list: Candidate[]; half: boolean }> {
  const q = encodeURIComponent(phrase);
  const [apple, deezer] = await Promise.allSettled([getJson(ctx, `https://itunes.apple.com/search?term=${q}&entity=song&limit=8`), getJson(ctx, `https://api.deezer.com/search?q=${q}&limit=8`)]);
  if (apple.status === "rejected" && deezer.status === "rejected") throw apple.reason instanceof Error ? apple.reason : new Error(String(apple.reason));
  const a = apple.status === "fulfilled" ? list(apple.value, "results").map((r) => ({ title: str(r.trackName), artist: str(r.artistName), released: Date.parse(str(r.releaseDate)) || Infinity })) : [];
  const d = deezer.status === "fulfilled" ? list(deezer.value, "data").map((r) => ({ title: str(r.title), artist: str((r.artist as { name?: unknown } | undefined)?.name), released: Infinity })) : [];
  const all = Array.from({ length: Math.max(a.length, d.length) }, (_, i) => [a[i], d[i]]).flat().filter((x) => x !== undefined && x.title && x.artist).map((x) => ({ ...x!, title: plainTitle(x!.title) }));
  const out: Candidate[] = [];
  for (const c of all) {
    const known = out.find((o) => same(o.title, c.title) && same(o.artist, c.artist));
    if (known) known.released = Math.min(known.released, c.released);
    else out.push(c);
  }
  const imitation = (c: Song) => IMITATION.test(`${c.title} ${c.artist}`);
  return { list: [...out.filter((c) => !imitation(c)), ...out.filter(imitation)], half: apple.status === "rejected" || deezer.status === "rejected" };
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

/** Where the words are in each of these texts; the same text under another entry is not compared again. */
function heardIn(words: string, of: readonly Text[]): (Heard & { text: Text })[] {
  const seen = new Map<string, Heard | undefined>();
  const out: (Heard & { text: Text })[] = [];
  for (const t of of) {
    const key = letters(t.lines.join(" "));
    if (!seen.has(key) && seen.size < VERSIONS) seen.set(key, hear(words, t.lines));
    const h = seen.get(key);
    if (h && fits(words, h.score)) out.push({ text: t, ...h });
  }
  return out;
}

/** The person's words in one of the texts of this song, when they are there. */
function inTexts(words: string, c: Candidate, of: readonly Text[]): Match | undefined {
  const best = heardIn(words, of).reduce<(Heard & { text: Text }) | undefined>((b, h) => (!b || h.score > b.score ? h : b), undefined);
  return best && { ...c, lines: best.text.lines, score: best.score, line: best.line, rest: best.rest };
}

interface Singer { artist: string; texts: Text[]; plays: number }
/** The first singer named, without "The": how one singer is known again under "X", "The X" and "X feat. Y". */
const singerKey = (a: string) => letters(a.replace(/\s+(?:feat|ft|featuring|with)\b.*$|\s*[,&、/•].*$/i, "").replace(/^the\s+/i, ""));
const NOBODY = /^(?:various(?: artists?)?|v\.?\s?a\.?|unknown(?: artist)?|traditional|anonymous)$/i;

/** How much each singer's recording of a title is played, by Deezer's own count. */
async function played(title: string, ctx: ToolContext): Promise<{ artist: string; plays: number }[]> {
  const found = list(await getJson(ctx, `https://api.deezer.com/search?q=${encodeURIComponent(title)}&limit=15`), "data");
  return found.filter((r) => sameTitle(str(r.title), title)).map((r) => ({ artist: str((r.artist as { name?: unknown } | undefined)?.name), plays: typeof r.rank === "number" ? r.rank : 0 }));
}

/**
 * Whose song it is: the search may have found a cover. The library has a text for most versions people listen to, and Deezer
 * says which are played most. The singer with the most texts gets the credit when they are about as popular as anybody, else the
 * one played far more than the others. A song spread evenly over five singers or more is nobody's in particular: naming one of
 * them would be wrong (measured on 53 songs: docs/evals/song-lookup-2026-12-22.md).
 */
async function credited(m: Match, words: string, texts: Library, ctx: ToolContext): Promise<Match> {
  const none = (): never[] => { ctx.signal.throwIfAborted(); return []; };
  const title = shortTitle(m.title);
  const [own, wide, plays] = await Promise.all([texts(m.title, "").catch(none), texts(title, "").catch(none), played(title, ctx).catch(none)]);
  const singers: Singer[] = [];
  // "Jimi Hendrix" and "The Jimi Hendrix Experience" are one singer.
  const known = (artist: string) => { const k = singerKey(artist); return singers.find((s) => { const o = singerKey(s.artist); return o === k || Math.min(o.length, k.length) >= 8 && (o.startsWith(k) || k.startsWith(o)); }); };
  const add = (artist: string, more: { text?: Text; plays?: number }) => {
    if (NOBODY.test(artist) || !singerKey(artist)) return;
    let s = known(artist);
    if (!s) singers.push(s = { artist, texts: [], plays: 0 });
    if (more.text) s.texts.push(more.text);
    s.plays = Math.max(s.plays, more.plays ?? 0);
  };
  const having = withLine(m, words, [...new Set([...own, ...wide])]);
  add(m.artist, {});
  for (const t of having) add(t.artist, { text: t });
  for (const p of plays) if (known(p.artist)) add(p.artist, p);
  // The most played ones the library's first page did not show: is theirs this song, or another one of that name?
  const top = Math.max(0, ...singers.map((s) => s.plays));
  const unread = plays.filter((p) => !known(p.artist) && p.plays > top).sort((a, b) => b.plays - a.plays).slice(0, 2);
  for (const [p, of] of await Promise.all(unread.map(async (p) => [p, await texts(title, p.artist).catch(none)] as const))) {
    const text = withLine(m, words, of)[0];
    if (text) { having.push(text); add(p.artist, { text, plays: p.plays }); }
  }
  const [first] = [...singers].sort((a, b) => b.texts.length - a.texts.length || b.plays - a.plays), [best, second] = [...singers].sort((a, b) => b.plays - a.plays);
  const share = (s: Singer) => s.texts.length / Math.max(1, having.length);
  const whose = !first || !best ? undefined
    : share(first) >= 0.3 && first.plays >= best.plays * 0.7 ? first
    : best.plays > 0 && (second?.plays ?? 0) <= best.plays * 0.6 && (best.texts.length >= 3 || share(best) >= 0.25) ? best
    : share(first) >= 0.5 ? first
    : singers.length >= 5 ? undefined
    : best.plays > 0 ? best : known(m.artist) ?? first;
  // The text most of them agree on after that line: a version with words of its own does not decide how the song goes on.
  const text = agreed(m, whose ? whose.texts : having), h = text && hear(words, text.lines);
  const called = (t: string) => having.filter((x) => letters(x.title) === letters(t)).length;
  return {
    ...m, title: called(title) > called(plainTitle(m.title)) ? title : plainTitle(m.title), ...(whose ? { artist: whose.artist } : { standard: true }),
    ...(text && h && fits(words, h.score) ? { lines: text.lines, score: h.score, line: h.line, rest: h.rest } : {}),
  };
}

/** The texts that have the line which was found, or at least the words that were asked for. */
function withLine(m: Match, words: string, of: readonly Text[]): Text[] {
  const at = (i: number) => letters(m.lines[i] ?? ""), line = at(m.line);
  const has = (t: Text) => { const all = letters(t.lines.join(" ")); return line.length >= 14 ? all.includes(line) : [at(m.line - 1) + line, line + at(m.line + 1)].some((l) => l.length > line.length && all.includes(l)); };
  const sure = new Set(of.filter(has));
  for (const h of heardIn(words, of.filter((t) => !sure.has(t)))) sure.add(h.text);
  return of.filter((t) => sure.has(t));
}
/** One of the texts that go on after the line the way most of them do. */
function agreed(m: Match, of: readonly Text[]): Text | undefined {
  const line = letters(m.lines[m.line] ?? ""), groups = new Map<string, Text[]>();
  for (const t of of) {
    const i = t.lines.findIndex((l) => letters(l) === line), next = i < 0 ? "" : letters(t.lines[i + 1] ?? "-");
    if (next) groups.set(next, [...(groups.get(next) ?? []), t]);
  }
  return [...groups.values()].sort((a, b) => b.length - a.length)[0]?.[0];
}

/** `matches`: best first; `line` is -1 when the words are the song's title. `unchecked`: the search named a song whose text could not be read. */
export interface Found { matches: Match[]; unchecked?: Candidate }

/** Is this one of the songs it is not: that title, or the same text under another title? */
const rejected = (c: Song & { lines?: string[] }, not: readonly Rejected[]) => not.some((n) => sameTitle(n.title, c.title) || letters(n.title).includes(letters(c.title)) && letters(c.title).length >= 6 || c.lines !== undefined && sameText(n.lines, c.lines));

/** Looks for the song with these words. `guess`: a song somebody thinks it is; checked like every other candidate. */
export async function findSong(words: string, ctx: ToolContext, o: { want?: SongAsk["want"]; guess?: string; spelled?: string; not?: readonly Rejected[] } = {}): Promise<Found> {
  const not = o.not ?? [];
  const matches: Match[] = [];
  let titled: Match | undefined;
  let unchecked: Candidate | undefined;
  let read = 0;
  let down: unknown;
  const seen: Song[] = [];
  const texts = library(ctx);
  const check = async (c: Candidate): Promise<void> => {
    const byTitle = isTitle(words, c);
    // "No" to a song asked for by its title means another one of that name: only the text says whether it is the same song.
    const out = (m: Song & { lines?: string[] }) => (byTitle ? m.lines !== undefined && not.some((n) => sameText(n.lines, m.lines!)) : rejected(m, not));
    if (out(c) || seen.some((s) => same(s.title, c.title) && same(s.artist, c.artist))) return;
    seen.push(c);
    read += 1;
    let of: Text[];
    try {
      of = await texts(c.title, c.artist);
      if (!of.length) of = await texts(c.title, "");
    } catch (e) { ctx.signal.throwIfAborted(); down = e; unchecked ??= c; return; }
    const m = inTexts(words, c, of);
    if (m && enough(words) && !out(m)) matches.push(m); // "hello" is in a hundred songs: only as a title does it name one
    const whole = byTitle && of.length ? { ...c, lines: (m ?? of[0]!).lines, score: 1, line: -1, rest: "" } : undefined;
    if (whole && !titled && !out(whole)) titled = whole;
  };
  // Asked for by its title a song starts at its first line, also when the title is words of it; a line goes on from where it is.
  const best = async (): Promise<Match[]> => (!titled || matches.length && o.want !== "lyrics" ? songs(matches, words, ctx, texts)
    : [{ ...await credited({ ...titled, line: 0 }, titled.lines[0]!, texts, ctx), line: -1, rest: "" }]);
  const typed = phrasings(words), ways = o.spelled && enough(o.spelled) ? [...new Set([...phrasings(o.spelled), ...typed.slice(0, 1)])] : typed;
  if (o.guess?.trim()) {
    const [artist, title] = splitGuess(o.guess);
    await check({ title: plainTitle(title), artist, released: Infinity });
    if (matches.length) return { matches: await best() };
    ways.unshift(`${ways[0] ?? words} ${o.guess.trim()}`.slice(0, 150)); // only the singer was named, or the title half right
  }
  for (let i = 0; i < ways.length; i++) {
    const { list: candidates, half } = await suggested(ways[i]!, ctx);
    // Apple refuses now and then (about 20 questions a minute): the best way of putting it is asked once more at the end.
    if (half && i === 0) ways.push(ways[0]!);
    read = Math.min(read, i === 0 ? 0 : CHECKED - 3); // a few more for each other way of putting it
    for (const c of candidates) {
      // The same words in a second song: a sample or a cover. A few are looked at, so the older song is not missed.
      if (read >= (matches.length ? 3 : CHECKED)) break;
      await check(c);
    }
    if (matches.length || titled) break;
  }
  // "Hello by Adele": when no search answered with it, the lyrics library is asked for exactly that.
  const by = matches.length || titled ? undefined : BY.exec(words.trim());
  if (by) await check({ title: by[1]!, artist: by[2]!, released: Infinity });
  matches.sort((a, b) => Math.round(b.score * 10) - Math.round(a.score * 10) || a.released - b.released);
  if (!matches.length && !titled && !unchecked && down) throw down instanceof Error ? down : new Error(String(down));
  return { matches: await best(), ...(unchecked && !matches.length && !titled ? { unchecked } : {}) };
}

/** The best match with its singer, and after it only other songs: a version of the same song is no second answer. */
async function songs(matches: readonly Match[], words: string, ctx: ToolContext, texts = library(ctx)): Promise<Match[]> {
  const best = matches[0] && await credited(matches[0], words, texts, ctx);
  return best ? [best, ...matches.slice(1).filter((m) => !rejected(m, [matches[0]!, best]))] : [];
}

const BY = /^(.{2,60}?)\s+by\s+(.{2,60})$/i;
function splitGuess(guess: string): [string, string] {
  const by = BY.exec(guess.trim());
  if (by) return [by[2]!, by[1]!.replace(/^["“']|["”']$/g, "")];
  const dash = guess.split(/\s+[-–—]\s+/);
  return dash.length > 1 ? [dash[0]!.trim(), dash.slice(1).join(" - ").trim()] : ["", guess.trim()];
}

/** The words are the title, alone or with the singer: "hello by adele", "bohemien rapsody". */
function isTitle(words: string, c: Song): boolean {
  const w = letters(words.replace(/\b(?:by|from|the song)\b/gi, " ")), t = letters(c.title), a = letters(c.artist);
  const near = (x: string) => slips(w, x, 4) <= Math.min(4, Math.floor(x.length / 6));
  return t.length >= 3 && (near(t) || near(t + a) || near(a + t));
}

/** Where all the words can be read. In a reply the link stands on a line of its own, last, so that a spoken reply can leave it out. */
const LINK = "\nAll the words: ";
export const withoutLink = (answer: string): string => answer.split(LINK)[0]!;
export const linkIn = (answer: string): string => { const at = answer.indexOf(LINK); return at < 0 ? "" : answer.slice(at + 1); };
const page = (s: Song & { standard?: boolean }) => `https://genius.com/search?q=${encodeURIComponent(s.standard ? s.title : `${s.title} ${s.artist}`)}`;
const named = (s: Song & { standard?: boolean }) => `“${s.title}”${s.standard || !s.artist ? "" : ` by ${s.artist}`}`;
const quote = (l: string) => `“${l.replace(/[,;:\-–—\s]+$/, "").slice(0, 140)}”`;

/** Where a conversation is in a song that was found. Lines of the same song that were quoted before still count. */
function place(m: Match, words: string, others: Match[], not: Rejected[], at: number, last?: SongPlace): SongPlace {
  return { title: m.title, artist: m.artist, standard: m.standard, words, lines: m.lines, next: m.line + 1, quoted: last && same(last.title, m.title) ? last.quoted : 0, others: others.slice(0, 2), not, byTitle: m.line < 0, at };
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
const enoughQuoted = (p: SongPlace) => `That's as much of ${named(p)} as I can quote here.${LINK}${page(p)}`;

function told(p: SongPlace, m: Match, want: SongAsk["want"]): string {
  const said = m.lines[m.line];
  const follow = m.lines[p.next];
  const start = `${m.line < 0 || surely(p.words, m.lines, m.line) ? "That's" : "I think that's"} ${named(p)}.`;
  if (want !== "which" && p.quoted >= QUOTED) return `${start} I can't quote more of it here.${LINK}${page(p)}`;
  if (m.line < 0) {
    if (want === "which") return start;
    const first = opening(m);
    p.quoted += first.length; p.next = first.length;
    return `${start} It opens with ${first.map(quote).join(" ")}.${LINK}${page(p)}`;
  }
  if (want === "which") {
    const other = p.others.find((o) => !same(o.title, p.title) && o.score >= m.score - 0.02);
    return `${start} The line is ${quote(said!)}.${other ? ` The same words are in ${named(other)}.` : ""}`;
  }
  // Two words or more left of the line they quoted: that is the first half of the answer.
  const rest = letters(m.rest).length >= 4 ? m.rest : "";
  const next = [rest, ...(follow ? [follow] : [])].filter(Boolean).slice(0, 2);
  p.quoted += next.length;
  if (follow) p.next += 1;
  if (!next.length) return `${start} ${quote(said!)} is its last line.${LINK}${page(p)}`;
  return `${start} It goes on: ${next.map(quote).join(" ")}${LINK}${page(p)}`;
}

function further(p: SongPlace): string {
  const line = p.lines[p.next];
  if (!line) return `That was the last line of ${named(p)}.`;
  if (p.quoted >= QUOTED) return enoughQuoted(p);
  p.quoted += 1; p.next += 1;
  return `Next: ${quote(line)}`;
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
  const last = desk.get(conversation, now);
  // Only while the song is what the conversation is about: "no" after another answer is about that answer.
  if (last && m.answered && (m.answered.trim() === last.answer || m.answered.includes(last.title))) {
    const then = songFollowUp(m.text);
    if (then) return { name: "find_song", input: { then }, otherwise: NO_SONG };
  }
  const ask = songAsk(m.text, m.said);
  return ask && { name: "find_song", input: ask, otherwise: NO_SONG };
}

/**
 * An answer a model wrote, with the lines it quotes held against the song that was looked up since `since` (E-1539). A
 * half-remembered line gets the song's own words right here. `nudge` goes back to the model, once; `note` is what the person reads
 * when words that are not the song's are still in it.
 */
export function songCheck(desk: SongDesk, conversation: string, m: { asked: string; answer: string; since: number }, now: number): { text: string; nudge?: string; note?: string } {
  const last = desk.get(conversation, now), song = last && last.at >= m.since ? last : undefined;
  const c = checkLines({ asked: m.asked, answer: m.answer, lines: song?.lines ?? [], known: [m.asked, ...(last?.told ?? []), ...(last?.lines ?? [])] });
  if (!c.wrong.length && !c.missing) return { text: c.text };
  const said = c.wrong.map(quote).join(" and "), [is, line, it] = c.wrong.length > 1 ? ["are", "lines", "them"] : ["is", "line", "it"];
  if (!song) return {
    text: c.text,
    nudge: `[IMPEX check] ${said} ${is === "is" ? "was" : "were"} not checked against the song. Call find_song with ${it}, then write the whole answer again with the words it gives you, or without the ${line}.`,
    note: `I could not check ${said} against the song, so the words may not be exact.`,
  };
  const own = (c.wrong[0] && ownWords(c.wrong[0], song.lines)?.words) || refrain(song.lines) || song.lines[0]!;
  return {
    text: c.text,
    nudge: `[IMPEX check] ${said ? `${said} ${is} not in the words of ${named(song)}.` : `A line of ${named(song)} was asked for, and there is none in your answer.`} Write the whole answer again with a line of the song, word for word: one that find_song gave you, or ${quote(own)}. Put no words of your own in quotation marks.`,
    note: said ? `${said} ${is} my own wording, not ${is === "is" ? "a line" : "lines"} of “${song.title}”.` : `There is no line of “${song.title}” in this.`,
  };
}

/** What a model is told when the words were not found: what it may still do, and what it may not. */
const nothing = (spelled: boolean) => `No song with those words was found. ${spelled ? "If you recognise it, call find_song again with `guess`" : "Call find_song again with `spelled`, the same line with its typos put right, and with `guess` if you recognise the song"}: it is checked against the words. `
  + "Otherwise say plainly that you could not find it and ask who sings it or for another line. Never write a line of a song yourself.";

/**
 * `conversation`: which conversation a call belongs to; the owner's line has the task's own, the public line one per account and
 * chat. `outside`: how that line marks words that came from the internet.
 */
export function songTool(desk: SongDesk, o: { conversation?: (ctx: ToolContext) => string; outside?: (text: string) => string } = {}): Tool<SongInput> {
  const conversation = o.conversation ?? ((ctx: ToolContext) => ctx.talk ?? ctx.sessionId ?? ""), outside = o.outside ?? ((t: string) => t);
  return {
    name: "find_song",
    description: "Find the real song from words in it (misspelled or half remembered is fine) or from its title, and the line that comes next. Use it for anything about lyrics; never write lyrics from memory.",
    group: SONG_GROUP, risk: "read_only", untrustedOutput: true, vouchesForUrls: true, input,
    async run({ words, want = "next", spelled, guess, then }, ctx): Promise<ToolOutput> {
      const key = conversation(ctx), now = ctx.now(), last = desk.get(key, now);
      const reply = (answer: string, s: Song, more = ""): ToolOutput => ({ text: `${outside(answer + more)}\nThis was checked against the song's text. Give this answer in your own voice, with these exact lines, and quote no other line of the song.`, answer, urls: [page(s)] });
      if (then === "next_line" && last) {
        const answer = further(last);
        desk.put(key, { ...last, answer, at: now });
        return reply(answer, last);
      }
      const asked = words && letters(words).length >= 3 ? words : last?.words;
      if (!asked) throw new Error("Give `words`: the line or title as the person typed it.");
      const not = then === "other_song" && last ? [...last.not, { title: last.title, lines: last.lines }] : last && same(last.words, asked) ? last.not : [];
      const known = then === "other_song" && last ? last.others.filter((m) => !rejected(m, not)) : [];
      const found: Found = known.length && !guess ? { matches: await songs(known, asked, ctx) } : await findSong(asked, ctx, { ...(guess ? { guess } : {}), ...(spelled ? { spelled } : {}), not, want: then === "other_song" && last?.byTitle ? "lyrics" : want });
      const m = found.matches[0];
      if (m) {
        const p = place(m, asked, found.matches.filter((x) => x !== m), not, now, last);
        const answer = then === "other_song" ? told(p, m, want).replace(/^(I think )?that's/i, (_, think?: string) => (think ? "Then I think it's" : "Then it's")) : told(p, m, want);
        // For a card or a caption the line everybody knows is wanted, and it is seldom the first one.
        const hook = m.line < 0 && want === "lyrics" && p.quoted < QUOTED ? refrain(m.lines) : undefined;
        if (hook) p.quoted += 1;
        desk.put(key, { ...p, answer });
        return reply(answer, p, hook ? `\nThe line that comes back most: ${quote(hook)}` : "");
      }
      if (then === "other_song" && last) {
        const answer = last.byTitle ? `I found no other song called “${last.title}”. If you mean another one, tell me who sings it or a line from it.`
          : `I found no other song with those words: they are in ${named(last)}. If you mean another one, tell me who sings it or one more line.`;
        desk.put(key, { ...last, not, others: [], answer, at: now });
        return reply(answer, last);
      }
      if (found.unchecked) return { text: `${outside(`The music search suggests ${named(found.unchecked)}.`)}\nIts words could not be read just now, so this is not checked. Say that it is only likely, and quote no line.`, answer: `It might be ${named(found.unchecked)}, but I couldn't read its words just now to check.${LINK}${page(found.unchecked)}`, urls: [page(found.unchecked)] };
      return { text: nothing(spelled !== undefined), failed: true };
    },
  };
}
