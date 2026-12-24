// The news without a search engine (E-1854, ADR-0400): "what's in the news today", "any news about Nvidia". The search engines refuse
// the server, and the feeds of Google, Bing and most newspapers may not be used in a service for others (ADR-0368). Two sources may:
//   Wikipedia's pages of current events: written by volunteers, a newspaper linked behind every event, free with a credit (CC BY-SA 4.0)
//   Hacker News' open search, for a topic: which articles people in tech read, with their address (no key; 10,000 questions an hour)
// Each page is asked for at most once in half an hour, for everybody together. Everybody can write there: the text is untrusted.
import { htmlToText } from "../../shared/html.ts";
import { readCapped } from "./fetch-url.ts";

const WIKI = "https://en.wikipedia.org/wiki/", WEEK = `${WIKI}Portal:Current_events`, TOP = `${WIKI}Template:In_the_news`;
const TECH = "https://hn.algolia.com/api/v1/search";
export const NEWS_CREDIT = `News from Wikipedia's current events (CC BY-SA 4.0): ${WEEK}`;
const KEEP_MS = 30 * 60_000, OLD_MS = 24 * 3_600_000, REST_MS = 10 * 60_000, ANSWER_MS = 12_000, KEPT = 100;
const EVENTS = 14, STORIES = 6, POSTS = 6, TEXT = 260;

/** `day`: "2026-12-24" from the week's page, "Dec 22" from the top stories. */
export interface NewsEvent { day: string; field: string; text: string; url: string }

const hrefOf = (tag: string) => htmlToText(/\bhref="([^"<>]{1,600})"/.exec(tag)?.[1] ?? "");
/** What stands in a list item itself, the links in it, and `lists`: which lists begin (true) and end after it. One pass over the page, whatever it holds. */
function* items(html: string): Generator<{ own: string; lists: boolean[]; links: { url: string; outside: boolean; bold: boolean }[] }> {
  for (const piece of html.split(/<li\b/).slice(1)) {
    const end = piece.search(/<ul\b|<\/li>/), own = `<li${end < 0 ? piece.slice(0, 5_000) : piece.slice(0, Math.min(end, 5_000))}`;
    yield { own: own.slice(own.indexOf(">") + 1), lists: end < 0 ? [] : [...piece.slice(end).matchAll(/<(\/?)ul\b/g)].map((m) => !m[1]), links: [...own.matchAll(/(<b\b[^<>]{0,200}>)?(<a\b[^<>]{0,2000}>)/g)].map((m) => ({ url: hrefOf(m[2]!), outside: /class="external/.test(m[2]!), bold: m[1] !== undefined })).filter((l) => /^https:\/\//.test(l.url)) };
  }
}

/** The events of Wikipedia's week, newest day first. */
export function eventsOf(html: string): NewsEvent[] {
  const out: NewsEvent[] = [];
  for (const part of html.split('class="current-events-main').slice(1, 9)) {
    const day = /\bdtstart\b[^<>]{0,100}>(\d{4}-\d\d-\d\d)</.exec(part.slice(0, 5_000))?.[1], body = part.split('class="current-events-content')[1];
    if (!day || !body) continue;
    // A field's name stands before its list: "<p><b>Law and crime</b></p>".
    for (const [i, block] of body.split("<p><b>").entries()) {
      const field = i && block.indexOf("</b>") < 60 ? htmlToText(block.slice(0, Math.max(0, block.indexOf("</b>")))) : "";
      const above: string[] = []; // "2026 Iran war": what the events in the list below it belong to
      for (const { own, lists, links } of items(block)) {
        const url = links.find((l) => l.outside)?.url, text = htmlToText(own).replace(/ ([.,;:])/g, "$1"), topic = above.at(-1);
        if (url && text) out.push({ day, field, text: `${topic ? `${topic}: ` : ""}${text}`, url });
        for (const begins of lists) if (!begins) above.pop(); else above.push(url ? "" : text.slice(0, 80));
      }
    }
  }
  return out;
}

/** The stories on Wikipedia's front page: few, chosen, some days old. */
export function topStories(html: string): NewsEvent[] {
  const list = html.slice(Math.max(0, html.lastIndexOf('class="itn-img"'))).split('class="itn-footer"')[0]!, out: NewsEvent[] = [];
  for (const { own, links } of items(list)) {
    const day = /<!--\s*([A-Z][a-z]{2} \d{1,2})\s*-->/.exec(own)?.[1], url = (links.find((l) => l.bold) ?? links[0])?.url;
    if (day && url) out.push({ day, field: "", text: htmlToText(own.replace(/<i\b[^<>]*>\([^<>]{0,60}\)<\/i>/g, "")).replace(/ ([.,;:])/g, "$1"), url });
  }
  return out;
}

export interface NewsDeskOptions { fetch: typeof fetch; now?: () => number; site?: () => string | undefined }

/** Keeps what was read. One for each running IMPEX. */
export class NewsDesk {
  private readonly o: NewsDeskOptions;
  readonly now: () => number;
  private readonly kept = new Map<string, { at: number; read: unknown }>();
  private readonly asking = new Map<string, Promise<unknown>>();
  private readonly rest = new Map<string, number>();

  constructor(o: NewsDeskOptions) { this.o = o; this.now = o.now ?? Date.now; }

  /** `key`: what is kept under it. After a refusal the last copy serves, up to a day old. */
  async read<T>(key: string, url: string, parse: (body: string) => T, signal: AbortSignal, via = this.o.fetch): Promise<T> {
    const had = this.kept.get(key), now = this.now();
    if (had && now - had.at < KEEP_MS) return had.read as T;
    const old = had && now - had.at < OLD_MS ? had.read as T : undefined, host = new URL(url).hostname;
    if (now < (this.rest.get(host) ?? 0)) { if (old) return old; throw new Error(`The free news source ${host} takes no questions for some minutes.`); }
    const running = this.asking.get(key) ?? (async () => {
      const site = this.o.site?.();
      const res = await via(url, { headers: { "user-agent": `IMPEX/1.0 (${site ? `+${site}; ` : ""}personal assistant)` }, redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER_MS)]) });
      if (!res.ok) { this.rest.set(host, this.now() + REST_MS); throw new Error(`The free news source ${host} refused (HTTP ${res.status}).`); }
      const read = parse((await readCapped(res, 2_000_000)).text);
      if (this.kept.size >= KEPT) this.kept.delete(this.kept.keys().next().value!);
      this.kept.set(key, { at: this.now(), read });
      return read;
    })().finally(() => this.asking.delete(key));
    this.asking.set(key, running);
    try { return await running as T; } catch (e) { if (old && !signal.aborted) return old; throw e; }
  }
}

const EMPTY = new Set("a an and any about for from in is of on or our the to what whats with news headline headlines latest today todays week this happening going new update updates story stories".split(" "));
const wordsOf = (text: string) => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
/** A word counts when it begins one there: "Israel" is in "Israeli"; "Acme" is not in "Acmeology", which goes on with a word of its own. */
const holds = (text: string, topic: readonly string[]) => { const there = wordsOf(text); return topic.every((t) => there.some((w) => w === t || (w.startsWith(t) && w.length - t.length <= 3) || (t.startsWith(w) && w.length > 3 && t.length - w.length <= 2))); };

/** Every field in turn, so that a day of many attacks does not hide the rest. */
function mixed(events: readonly NewsEvent[], most: number): NewsEvent[] {
  const fields = new Map<string, NewsEvent[]>(), out = new Set<NewsEvent>();
  for (const e of events) { const f = fields.get(e.field); if (f) f.push(e); else fields.set(e.field, [e]); }
  for (let i = 0; out.size < Math.min(most, events.length); i++) for (const f of fields.values()) if (f[i] && out.size < most) out.add(f[i]!);
  return events.filter((e) => out.has(e));
}

/** The news as text for a model, and the addresses in it. Throws when no source answered. */
export async function newsText(desk: NewsDesk, o: { topic?: string }, signal: AbortSignal, via?: typeof fetch): Promise<{ text: string; urls: string[]; wiki: boolean }> {
  const topic = [...new Set(wordsOf(o.topic ?? ""))].filter((w) => !EMPTY.has(w)).slice(0, 6), said = o.topic?.trim().slice(0, 100) ?? "";
  const since = Math.floor((desk.now() - 7 * 86_400_000) / 1000);
  const tech = `${TECH}?${new URLSearchParams({ query: topic.join(" "), tags: "story", hitsPerPage: "20", restrictSearchableAttributes: "title", numericFilters: `created_at_i>${since},points>5` })}`;
  const [week, top, posts] = await Promise.allSettled([
    desk.read("week", WEEK, eventsOf, signal, via),
    desk.read("top", TOP, topStories, signal, via),
    topic.length ? desk.read(`tech ${topic.join(" ")}`, tech, (body) => ((JSON.parse(body) as { hits?: { title?: unknown; url?: unknown; objectID?: unknown; created_at?: unknown }[] }).hits ?? []).flatMap((h): NewsEvent[] => typeof h.title === "string" && typeof h.created_at === "string"
      ? [{ day: h.created_at.slice(0, 10), field: "", text: h.title, url: typeof h.url === "string" && /^https?:\/\//.test(h.url) ? h.url : `https://news.ycombinator.com/item?id=${Number(h.objectID)}` }] : []), signal, via) : Promise.resolve([]),
  ]);
  signal.throwIfAborted();
  const got = <T>(r: PromiseSettledResult<T[]>) => (r.status === "fulfilled" ? r.value : []);
  const days = [...new Set(got(week).map((e) => e.day))].sort().reverse(), wiki = got(week).length + got(top).length > 0;
  if (!wiki && !got(posts).length) throw new Error(`${week.status === "rejected" && week.reason instanceof Error ? week.reason.message : "The free news sources gave nothing."} Try web_search with freshness "day" or "week".`);
  const events = topic.length ? got(week).filter((e) => holds(`${e.field} ${e.text}`, topic)).slice(0, EVENTS) : mixed(got(week).filter((e) => days.slice(0, 2).includes(e.day)), EVENTS);
  const stories = got(top).filter((e) => !topic.length || holds(e.text, topic)).slice(0, STORIES), read = got(posts).filter((e) => holds(e.text, topic)).slice(0, POSTS);
  const urls: string[] = [];
  const line = (e: NewsEvent, before = "") => { urls.push(e.url); return `- ${before}${e.text.length > TEXT ? `${e.text.slice(0, TEXT)}…` : e.text} ${e.url}`; };
  const parts: string[] = [];
  if (stories.length) parts.push(`Top stories on Wikipedia's front page:\n${stories.map((e) => line(e, `${e.day}: `)).join("\n")}`);
  for (const d of days) { const of = events.filter((e) => e.day === d); if (of.length) parts.push(`${d}:\n${of.map((e) => line(e, e.field ? `${e.field}: ` : "")).join("\n")}`); }
  if (read.length) parts.push(`Articles people in tech read this week (Hacker News; only the headline is known, open one with read_page or fetch_url before you say more):\n${read.map((e) => line(e, `${e.day}: `)).join("\n")}`);
  if (!parts.length) return { text: `Nothing about “${said}” in the last week's list of world events, nor among the articles tech readers share. That says little about local news, sports or a small company: try web_search with freshness "week".`, urls, wiki: false };
  const credit = stories.length + events.length > 0;
  return { text: `${parts.join("\n\n")}\n\n${topic.length ? "" : "World news only: hardly any sports, stars or local news. Give the user the five or six that matter most, in a line each with its source.\n"}${credit ? NEWS_CREDIT : ""}`.trimEnd(), urls, wiki: credit };
}
