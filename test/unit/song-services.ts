// Stand-ins for the services find_song asks (Apple's and Deezer's music search, the LRCLIB lyrics library), for tests of both
// lines. The songs are in the public domain; the singers are made up.
export const BALL_GAME = `Take me out to the ball game
Take me out with the crowd
Buy me some peanuts and Cracker Jack
I don't care if I never get back
Let me root, root, root for the home team
If they don't win it's a shame
For it's one, two, three strikes you're out
At the old ball game`;
export const DAISY = `Daisy, Daisy, give me your answer, do
I'm half crazy all for the love of you
It won't be a stylish marriage
I can't afford a carriage
But you'll look sweet upon the seat
Of a bicycle built for two`;
export const VALLEY = `Down in the valley, the valley so low
Hang your head over, hear the wind blow
Hear the wind blow, dear, hear the wind blow
Hang your head over, hear the wind blow`;

export interface FakeSong {
  title: string; artist: string; year: number; words: string;
  /** How many texts the library has for it. */
  texts: number;
  /** False: the music searches do not find it, only the library knows it. */
  searchable?: boolean;
  /** How much it is played, as Deezer counts it: when nothing is said, a song many people know. */
  plays?: number;
  /** The library's first page for the title is full of others: only asked for with its singer it shows this one. */
  further?: boolean;
}
export interface Services { fetch: typeof fetch; asked: string[]; songs: FakeSong[] }

const letters = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
/** Like the real searches: any words, in any order, are answered with something. */
export function musicServices(o: { songs: FakeSong[]; down?: string[]; /** The searches answer only words like these, as they do when a line has too many typos. */ only?: RegExp }): Services {
  const asked: string[] = [];
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
  const fetchStub = (async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    asked.push(url.href);
    if (o.down?.includes(url.hostname)) return json({ error: "refused" }, 403);
    const q = url.searchParams.get("term") ?? url.searchParams.get("q") ?? "";
    const found = o.only && !o.only.test(q) && !o.songs.some((s) => letters(s.title) === letters(q)) ? [] : o.songs.filter((s) => s.searchable !== false);
    // Asked for titles only, Apple looks at nothing else, and finds what the search by any words did not.
    const titled = url.searchParams.get("attribute") === "songTerm" ? o.songs.filter((s) => letters(s.title).includes(letters(url.searchParams.get("term") ?? ""))) : undefined;
    if (url.hostname === "itunes.apple.com") return json({ results: (titled ?? found).map((s) => ({ trackName: s.title, artistName: s.artist, releaseDate: `${s.year}-01-01T00:00:00Z` })) });
    if (url.hostname === "api.deezer.com") return json({ data: found.map((s) => ({ title: s.title, artist: { name: s.artist }, rank: s.plays ?? 500_000 })) });
    if (url.hostname === "lrclib.net") {
      const title = letters(url.searchParams.get("track_name") ?? ""), artist = letters(url.searchParams.get("artist_name") ?? "");
      return json(o.songs.filter((s) => letters(s.title).includes(title) && (artist || !s.further) && (!artist || letters(s.artist).includes(artist))).flatMap((s) => Array.from({ length: s.texts }, () => ({ trackName: s.title, artistName: s.artist, plainLyrics: s.words }))));
    }
    throw new Error(`no such service in this test: ${url.hostname}`);
  }) as typeof fetch;
  return { fetch: fetchStub, asked, songs: o.songs };
}
