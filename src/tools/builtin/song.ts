// find_song (ADR-0378): names a song from words in it, misspelled or half remembered, and reads the line that comes next
// out of its lyrics. Asked for lyrics, a model writes something that rhymes and names a song that fits the mood (E-1520), so
// the words always come from a source here. Three free public services, no key: Apple's music search and Deezer's find a song
// by its words; LRCLIB has the text, and a song is only named once the person's words are found in it.
// Lyrics are somebody's property: a reply quotes a line or two and links to the rest, and a conversation never gets more than
// QUOTED lines of the song it is about.
import { z } from "zod";
import type { Tool, ToolContext, ToolOutput } from "../registry.ts";
import { enough, fits, hear, letters, songAsk, songFollowUp, songLines, type Heard, type SongAsk } from "../../shared/song-words.ts";
import { slips } from "../../shared/typos.ts";
import { readCapped } from "./fetch-url.ts";

export const SONG_GROUP = "songs";
export const SONG_DESCRIPTION = "name a song from words in it, the next line of a lyric, whose song it is";

const UA = { "user-agent": "IMPEX/1.0 (personal assistant)", accept: "application/json" };
const TIMEOUT_MS = 8_000;
const MAX_BYTES = 3 * 1024 * 1024;
/** Candidates whose text is read for one question, different texts of one song compared, and lines of a song quoted in a conversation. */
const CHECKED = 6;
const VERSIONS = 8;
const QUOTED = 6;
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
  not: string[];
  /** The last reply about it. */
  answer?: string;
  at: number;
}
interface Match extends Candidate { lines: string[]; score: number; line: number; rest: string }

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
    this.places.delete(conversation);
    this.places.set(conversation, place);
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
/** "In a Broken Dream (feat. Rod Stewart) - 2024 Remaster" is the song "In a Broken Dream". */
export const plainTitle = (t: string): string => t.replace(/\s*[([](?:feat|ft|with|live|\d{4}|re-?master|remix|single|album|mono|stereo|deluxe|bonus|acoustic|radio|original|official|explicit|clean|version|from|karaoke|instrumental)\b[^)\]]*[)\]]/gi, "")
  .replace(/\s+-\s+(?:.*\b(?:remaster(?:ed)?|remix|version|live|edit|mix|mono|stereo|single|acoustic|instrumental|karaoke)\b.*)$/i, "").replace(/\s+(?:feat|ft)\.?\s.*$/i, "").trim() || t;
const IMITATION = /\b(?:karaoke|tribute|made famous|in the style of|originally performed|lullaby|8-?bit|piano version|instrumental|cover(?:s|ed)?|sing-?along|backing track|workout)\b/i;
const same = (a: string, b: string) => { const x = letters(a), y = letters(b); return x === y || slips(x, y, 2) <= (Math.min(x.length, y.length) >= 8 ? 1 : 0); };

/** The line as a music search understands it: whole words instead of texted ones, the first dozen or so. */
function phrasings(words: string): string[] {
  const plain = words.toLowerCase().replace(/['’`´]/g, "").replace(/\bevery ?day\b/g, "every day").replace(/\bu\b/g, "you").replace(/\bur\b/g, "your").replace(/\br\b/g, "are")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ");
  const solid = plain.filter((w, i) => !(i < 2 && /^(?:cuz|cause|coz|cos|because|and|oh|ooh|yeah|so|but|like|well|hey)$/.test(w)));
  const typed = words.replace(/\s+/g, " ").trim().slice(0, 120);
  const out = [solid.slice(0, 14).join(" "), typed, ...(solid.length > 8 ? [solid.slice(-8).join(" "), solid.slice(0, 7).join(" ")] : solid.includes("by") ? [solid.filter((w) => w !== "by").join(" ")] : [])];
  return [...new Set(out.map((s) => s.trim()).filter(enough))];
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

interface Text { artist: string; lines: string[] }
/** The lyrics texts there are for a song; with an empty `artist`, everybody's. */
type Library = (title: string, artist: string) => Promise<Text[]>;
/** One question's view of the lyrics library: the same song is asked for once. */
function library(ctx: ToolContext): Library {
  const asked = new Map<string, Promise<Text[]>>();
  const read = async (title: string, artist: string): Promise<Text[]> => {
    const rows = await getJson(ctx, `https://lrclib.net/api/search?track_name=${encodeURIComponent(title)}${artist ? `&artist_name=${encodeURIComponent(artist)}` : ""}`);
    return list({ rows }, "rows").map((r) => ({ artist: str(r.artistName), lines: songLines(typeof r.plainLyrics === "string" ? r.plainLyrics : "") })).filter((t) => t.lines.length > 0).slice(0, 20);
  };
  return (title, artist) => {
    const key = `${letters(title)}|${letters(artist)}`;
    let answer = asked.get(key);
    if (!answer) { answer = read(title, artist); asked.set(key, answer); answer.catch(() => asked.delete(key)); }
    return answer;
  };
}

/** Where the words are in each of these texts; the same text under another entry is not compared again. */
function heardIn(words: string, of: readonly Text[]): (Text & Heard)[] {
  const seen = new Map<string, Heard | undefined>();
  const out: (Text & Heard)[] = [];
  for (const t of of) {
    const key = letters(t.lines.join(" "));
    if (!seen.has(key) && seen.size < VERSIONS) seen.set(key, hear(words, t.lines));
    const h = seen.get(key);
    if (h && fits(words, h.score)) out.push({ ...t, ...h });
  }
  return out;
}

/** The person's words in one of the texts of this song, when they are there. */
function inTexts(words: string, c: Candidate, of: readonly Text[]): Match | undefined {
  const best = heardIn(words, of).reduce<(Text & Heard) | undefined>((b, h) => (!b || h.score > b.score ? h : b), undefined);
  return best && { ...c, lines: best.lines, score: best.score, line: best.line, rest: best.rest };
}

/**
 * Whose song it is: the search may have found a cover. The library holds a text for every version people listen to, so the
 * artist with the most of them is the one it is known by; a song that is spread evenly over many singers has no one artist.
 */
async function credited(m: Match, words: string, texts: Library, ctx: ToolContext): Promise<Match> {
  let all: Text[];
  try { all = await texts(m.title, ""); } catch { ctx.signal.throwIfAborted(); return m; }
  const fitting = m.line < 0 ? all.map((t) => ({ ...t, score: 1, line: -1, rest: "" })) : heardIn(words, all);
  const main = (a: string) => letters(a.replace(/\s+(?:feat|ft|featuring|with)\b.*$|\s*[,&、/•].*$/i, "").replace(/^the\s+/i, ""));
  const by = new Map<string, typeof fitting>();
  for (const t of fitting) by.set(main(t.artist), [...(by.get(main(t.artist)) ?? []), t]);
  const ranked = [...by.values()].sort((a, b) => b.length - a.length);
  const top = ranked[0];
  if (!top || fitting.length < 4) return m;
  if (top.length / fitting.length < 0.25) return ranked.length >= 5 ? { ...m, standard: true } : m;
  if ((by.get(main(m.artist))?.length ?? 0) >= top.length * 0.6) return m;
  const best = [...top].sort((a, b) => b.score - a.score || a.artist.length - b.artist.length)[0]!;
  return { ...m, artist: best.artist, lines: best.lines, score: best.score, line: best.line, rest: best.rest };
}

export interface Found { matches: Match[]; /** The search named a song whose text could not be read or has other words. */ unchecked?: Candidate; /** The words are this song's title. */ titled?: Match }

/** Looks for the song with these words. `guess`: a song somebody thinks it is; checked like every other candidate. */
export async function findSong(words: string, ctx: ToolContext, o: { guess?: string; not?: readonly string[] } = {}): Promise<Found> {
  const out = (c: Song) => (o.not ?? []).some((n) => same(n, c.title) || letters(n).includes(letters(c.title)) && letters(c.title).length >= 6);
  const matches: Match[] = [];
  let titled: Match | undefined;
  let unchecked: Candidate | undefined;
  let read = 0;
  let down: unknown;
  const seen: Song[] = [];
  const texts = library(ctx);
  const check = async (c: Candidate): Promise<void> => {
    if (out(c) || seen.some((s) => same(s.title, c.title) && same(s.artist, c.artist))) return;
    seen.push(c);
    read += 1;
    let of: Text[];
    try {
      of = await texts(c.title, c.artist);
      if (!of.length) of = await texts(c.title, "");
    } catch (e) { ctx.signal.throwIfAborted(); down = e; unchecked ??= c; return; }
    const m = inTexts(words, c, of);
    if (m) matches.push(m);
    else if (!titled && of.length && isTitle(words, c)) titled = { ...c, lines: of[0]!.lines, score: 1, line: -1, rest: "" };
  };
  const ways = phrasings(words);
  if (o.guess?.trim()) {
    const [artist, title] = splitGuess(o.guess);
    await check({ title: plainTitle(title), artist, released: Infinity });
    if (matches.length) return { matches };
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
  if (matches[0]) matches[0] = await credited(matches[0], words, texts, ctx);
  if (!matches.length && !titled && !unchecked && down) throw down instanceof Error ? down : new Error(String(down));
  return { matches, ...(titled ? { titled } : {}), ...(unchecked && !matches.length && !titled ? { unchecked } : {}) };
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
function place(m: Match, words: string, others: Match[], not: string[], at: number, last?: SongPlace): SongPlace {
  return { title: m.title, artist: m.artist, standard: m.standard, words, lines: m.lines, next: m.line + 1, quoted: last && same(last.title, m.title) ? last.quoted : 0, others: others.slice(0, 2), not, at };
}
const enoughQuoted = (p: SongPlace) => `That's as much of ${named(p)} as I can quote here.${LINK}${page(p)}`;

function told(p: SongPlace, m: Match, want: SongAsk["want"]): string {
  const said = m.lines[m.line];
  const follow = m.lines[p.next];
  const start = `That's ${named(p)}.`;
  if (want !== "which" && p.quoted >= QUOTED) return `${start} I can't quote more of it here.${LINK}${page(p)}`;
  if (m.line < 0) {
    if (want === "which") return start;
    p.quoted += 1; p.next = 1;
    return `${start} It opens with ${quote(m.lines[0]!)}.${LINK}${page(p)}`;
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

/** What a model is told when the words were not found: what it may still do, and what it may not. */
const NOTHING = "No song with those words was found. If you recognise it, call find_song again with `guess`: it is checked against the words. Otherwise say plainly that you could not find it and ask who sings it or for another line. Never write a line of a song yourself.";

/**
 * `conversation`: which conversation a call belongs to; the owner's line has the task's own, the public line one per account and
 * chat. `outside`: how that line marks words that came from the internet.
 */
export function songTool(desk: SongDesk, o: { conversation?: (ctx: ToolContext) => string; outside?: (text: string) => string } = {}): Tool<SongInput> {
  const conversation = o.conversation ?? ((ctx: ToolContext) => ctx.sessionId ?? ""), outside = o.outside ?? ((t: string) => t);
  return {
    name: "find_song",
    description: "Find the real song from words in it (misspelled or half remembered is fine) or from its title, and the line that comes next. Use it for anything about lyrics; never write lyrics from memory.",
    group: SONG_GROUP, risk: "read_only", untrustedOutput: true, vouchesForUrls: true, input,
    async run({ words, want = "next", guess, then }, ctx): Promise<ToolOutput> {
      const key = conversation(ctx), now = ctx.now(), last = desk.get(key, now);
      const reply = (answer: string, s: Song): ToolOutput => ({ text: `${outside(answer)}\nThis was checked against the song's text. Give this answer in your own voice, with these exact lines, and quote no other line of the song.`, answer, urls: [page(s)] });
      if (then === "next_line" && last) {
        const answer = further(last);
        desk.put(key, { ...last, answer, at: now });
        return reply(answer, last);
      }
      const asked = words && enough(words) ? words : last?.words;
      if (!asked) throw new Error("Give `words`: the line or title as the person typed it.");
      const not = then === "other_song" && last ? [...last.not, last.title] : last && same(last.words, asked) ? last.not : [];
      const known = then === "other_song" && last ? last.others.filter((m) => !not.some((n) => same(n, m.title))) : [];
      const found: Found = known.length && !guess ? { matches: known } : await findSong(asked, ctx, { ...(guess ? { guess } : {}), not });
      const m = want === "lyrics" && found.titled ? found.titled : found.matches[0] ?? found.titled;
      if (m) {
        const p = place(m, asked, found.matches.filter((x) => x !== m), not, now, last);
        const answer = then === "other_song" ? told(p, m, want).replace(/^That's/, "Then it's") : told(p, m, want);
        desk.put(key, { ...p, answer });
        return reply(answer, p);
      }
      if (then === "other_song" && last) {
        const answer = `I found no other song with those words: they are in ${named(last)}. If you mean another one, tell me who sings it or one more line.`;
        desk.put(key, { ...last, not, others: [], answer, at: now });
        return reply(answer, last);
      }
      if (found.unchecked) return { text: `${outside(`The music search suggests ${named(found.unchecked)}.`)}\nIts words could not be read just now, so this is not checked. Say that it is only likely, and quote no line.`, answer: `It might be ${named(found.unchecked)}, but I couldn't read its words just now to check.${LINK}${page(found.unchecked)}`, urls: [page(found.unchecked)] };
      return { text: NOTHING, failed: true };
    },
  };
}
