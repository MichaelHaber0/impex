// Learning from a video (ADR-0510). A video on the web is taken in as one of three things, and IMPEX always says which:
//   transcript only  its captions were read, with their times: what is SAID is known, nothing of what is shown;
//   metadata only    title, creator and description were read: it was NOT watched and nothing may be said of what it teaches;
//   unavailable      nothing could be read.
// A video FILE is looked at in single moments and heard by watch_video (src/tools/builtin/own-files.ts); that counts as "watched",
// with the limit it states itself. Nothing is downloaded from a video site here: only its page and its captions are read, through
// the same guarded fetch as any page. YouTube refuses data centres, so on a server this is often metadata only; on a home
// computer the page comes, but not the caption text (E-2840). A video page of ANOTHER site is read for what the web's own
// standards offer openly: a <track> of captions beside the video (MIT OpenCourseWare, Wikimedia Commons) or the transcript its
// publisher wrote into the page's data (TED). What a video says is third-party text: untrusted output, like a page.
import { z } from "zod";
import type { Tool, ToolContext, ToolOutput } from "../tools/registry.ts";
import { fetchPublicFollowing, inRoom, readCapped } from "../tools/builtin/fetch-url.ts";
import { KNOWLEDGE_GROUP, type OtherSource } from "./tools.ts";

export interface Line { at: number; text: string }
export interface VideoPage {
  title?: string; creator?: string; published?: string; seconds?: number; description?: string;
  tracks: Array<{ url: string; language: string; automatic: boolean }>;
  /** The page did not hand out the video (a sign-in wall, removed, private). */
  refused?: string;
}

/** The id of a YouTube video in any of its usual addresses. */
export function youtubeId(url: string): string | undefined {
  let u: URL;
  try { u = new URL(url); } catch { return undefined; }
  const host = u.hostname.replace(/^(?:www|m|music)\./, "");
  const id = host === "youtu.be" ? u.pathname.slice(1).split("/")[0] : host === "youtube.com" || host === "youtube-nocookie.com" ? (u.searchParams.get("v") ?? /^\/(?:shorts|embed|live|v)\/([^/?]+)/.exec(u.pathname)?.[1]) : undefined;
  return id && /^[\w-]{11}$/.test(id) ? id : undefined;
}

/** The JSON object that follows `name =` in a page, found by counting brackets (a regular expression cannot: it nests and holds strings). */
export function objectAfter(html: string, name: string): unknown {
  const at = html.indexOf(name);
  const start = at < 0 ? -1 : html.indexOf("{", at);
  if (start < 0) return undefined;
  let depth = 0, inString = false;
  for (let i = start; i < html.length && i < start + 3_000_000; i++) {
    const c = html[i]!;
    if (inString) { if (c === "\\") i++; else if (c === '"') inString = false; continue; }
    if (c === '"') inString = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) { try { return JSON.parse(html.slice(start, i + 1)); } catch { return undefined; } }
  }
  return undefined;
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? v as Record<string, unknown> : {});

/** What a YouTube watch page says of its video. */
export function parseWatchPage(html: string): VideoPage {
  const player = obj(objectAfter(html, "ytInitialPlayerResponse")), details = obj(player.videoDetails);
  const micro = obj(obj(player.microformat).playerMicroformatRenderer), status = obj(player.playabilityStatus);
  const list = obj(obj(player.captions).playerCaptionsTracklistRenderer).captionTracks;
  const tracks = (Array.isArray(list) ? list : []).map(obj).flatMap((t) => {
    const url = str(t.baseUrl);
    return url && /^https:\/\/www\.youtube\.com\/api\/timedtext\?/.test(url) ? [{ url, language: str(t.languageCode) ?? "", automatic: t.kind === "asr" }] : [];
  });
  const seconds = Number(details.lengthSeconds);
  const refused = str(status.status) && status.status !== "OK" ? `${String(status.status)}${str(status.reason) ? `: ${str(status.reason)}` : ""}`.slice(0, 160) : undefined;
  return {
    ...(str(details.title) ? { title: str(details.title)! } : {}), ...(str(details.author) ? { creator: str(details.author)! } : {}),
    ...(str(micro.publishDate) ? { published: str(micro.publishDate)!.slice(0, 10) } : {}), ...(Number.isFinite(seconds) && seconds > 0 ? { seconds } : {}),
    ...(str(details.shortDescription) ? { description: str(details.shortDescription)! } : {}), tracks, ...(refused ? { refused } : {}),
  };
}

/** Captions as YouTube gives them with fmt=json3: lines with their start in seconds. Lines that only repeat the one before are dropped. */
export function parseCaptions(json: string): Line[] {
  let data: unknown;
  try { data = JSON.parse(json); } catch { return []; }
  const events = obj(data).events;
  const out: Line[] = [];
  for (const e of Array.isArray(events) ? events.map(obj) : []) {
    const text = (Array.isArray(e.segs) ? e.segs.map(obj) : []).map((s) => (typeof s.utf8 === "string" ? s.utf8 : "")).join("").replace(/\s+/g, " ").trim();
    const at = Number(e.tStartMs) / 1000;
    if (text && Number.isFinite(at) && out.at(-1)?.text !== text) out.push({ at, text });
  }
  return out;
}

/** Captions as the web's standard files give them (WebVTT, SubRip): lines with their start in seconds, tags and repeats dropped. */
export function parseVtt(text: string): Line[] {
  const out: Line[] = [];
  for (const block of text.replace(/\r/g, "").split(/\n{2,}/)) {
    const rows = block.split("\n"), i = rows.findIndex((r) => r.includes("-->"));
    const m = i < 0 ? null : /^\s*(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s*-->/.exec(rows[i]!);
    if (!m) continue;
    const said = decode(rows.slice(i + 1).join(" ").replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
    if (said && out.at(-1)?.text !== said) out.push({ at: Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]), text: said });
  }
  return out;
}
const decode = (t: string): string => t.replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, e: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " })[e]!).replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)));
const attr = (tag: string, name: string): string | undefined => { const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag); return m ? decode(m[1] ?? m[2] ?? m[3] ?? "") : undefined; };

export interface OpenVideoPage extends Omit<VideoPage, "tracks"> {
  /** Caption files the page names beside its video, as written (may be relative). */
  tracks: Array<{ src: string; language: string }>;
  /** The transcript its publisher wrote into the page's data, without times. */
  transcript?: string;
  /** The page shows a video at all. */
  video: boolean;
}
/** What any page says of the video it shows, read from the web's own open formats: schema.org VideoObject data and <track> elements. */
export function parseOpenVideoPage(html: string): OpenVideoPage {
  let v: Record<string, unknown> = {};
  const walk = (x: unknown, depth = 0): void => {
    if (!x || typeof x !== "object" || depth > 6 || v["@type"]) return;
    if (Array.isArray(x)) { for (const y of x) walk(y, depth + 1); return; }
    const o = x as Record<string, unknown>, type = o["@type"];
    if (type === "VideoObject" || (Array.isArray(type) && type.includes("VideoObject"))) { v = o; return; }
    for (const y of Object.values(o)) walk(y, depth + 1);
  };
  for (const m of html.matchAll(/<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) { try { walk(JSON.parse(m[1]!)); } catch { /* not data */ } }
  const meta = (name: string) => { const t = new RegExp(`<meta[^>]*(?:property|name)\\s*=\\s*["']${name}["'][^>]*>`, "i").exec(html)?.[0]; return t ? str(attr(t, "content")) : undefined; };
  const who = [v.author, v.creator, v.publisher].flatMap((p) => (Array.isArray(p) ? p : [p])).map((p) => (typeof p === "string" ? p : str(obj(p).name))).find(Boolean);
  const d = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(str(v.duration) ?? "");
  const seconds = d ? Number(d[1] ?? 0) * 86_400 + Number(d[2] ?? 0) * 3600 + Number(d[3] ?? 0) * 60 + Math.floor(Number(d[4] ?? 0)) : 0;
  const tracks = [...html.matchAll(/<track\b[^>]*>/gi)].flatMap((m) => {
    const src = attr(m[0], "src"), kind = (attr(m[0], "kind") ?? "subtitles").toLowerCase();
    return src && (kind === "captions" || kind === "subtitles") ? [{ src, language: (attr(m[0], "srclang") ?? "").toLowerCase() }] : [];
  });
  const title = str(v.name) ?? meta("og:title") ?? str(decode(/<title[^>]*>([^<]{1,300})<\/title>/i.exec(html)?.[1] ?? ""));
  const published = str(v.uploadDate) ?? str(v.datePublished), description = str(v.description) ?? meta("og:description"), transcript = str(v.transcript);
  return {
    ...(title ? { title: decode(title) } : {}), ...(who ? { creator: who } : {}), ...(published && /^\d{4}-\d\d-\d\d/.test(published) ? { published: published.slice(0, 10) } : {}),
    ...(seconds > 0 ? { seconds } : {}), ...(description ? { description: decode(description) } : {}), ...(transcript && transcript.length > 200 ? { transcript: decode(transcript) } : {}),
    tracks, video: Boolean(v["@type"]) || tracks.length > 0 || /<video\b/i.test(html) || Boolean(meta("og:video") ?? meta("og:video:url")),
  };
}

export const clock = (s: number): string => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(Math.floor(s % 60)).padStart(2, "0"); return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`; };
/** The sections its maker listed in the description ("2:15 Installing"), in order. */
export function chapters(description: string | undefined): Line[] {
  const out: Line[] = [];
  for (const m of (description ?? "").matchAll(/^[\s\-•*]*\(?((?:\d{1,2}:)?\d{1,2}:\d{2})\)?[\s\-–—:|]+(\S.{1,80})$/gm)) {
    const at = m[1]!.split(":").map(Number).reduce((a, b) => a * 60 + b, 0);
    if (!out.length || at > out.at(-1)!.at) out.push({ at, text: m[2]!.trim() });
  }
  return out.length >= 2 ? out : [];
}
/** Lines joined into passages of about half a minute, each with the time it starts: readable, and still findable by time. */
export function passages(lines: readonly Line[], every = 30): string {
  const out: string[] = [];
  let from = -Infinity, words: string[] = [];
  const flush = () => { if (words.length) out.push(`[${clock(Math.max(0, from))}] ${words.join(" ")}`); words = []; };
  for (const l of lines) { if (l.at - from >= every) { flush(); from = l.at; } words.push(l.text); }
  flush();
  return out.join("\n");
}

const BROWSER = { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36", "accept-language": "en-US,en;q=0.8", cookie: "SOCS=CAI" };
const MOST_VIDEOS = 12;

export interface VideoLearning {
  tool: Tool<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  /** Videos this conversation took in, by their number ("v1"), for knowledge_keep. */
  sourcesFor(sessionId: string | undefined): Map<string, OtherSource>;
  /** A video file that was looked at and heard (watch_video): filed as a source, its number comes back. */
  watched(sessionId: string | undefined, name: string, text: string): string;
}

export function videoLearning(o: { now?: () => number } = {}): VideoLearning {
  const now = o.now ?? Date.now;
  const bySession = new Map<string, Map<string, OtherSource>>();
  const sourcesFor = (sessionId: string | undefined) => {
    const key = sessionId ?? "default";
    let m = bySession.get(key);
    if (!m) { bySession.set(key, m = new Map()); if (bySession.size > 20) bySession.delete(bySession.keys().next().value as string); }
    return m;
  };
  const file = (sessionId: string | undefined, s: OtherSource): string => {
    const m = sourcesFor(sessionId), same = [...m].find(([, x]) => x.url !== undefined && x.url === s.url && x.how === s.how)?.[0];
    const n = same ?? `v${m.size + 1}`;
    if (!same && m.size >= MOST_VIDEOS) m.delete(m.keys().next().value as string);
    m.set(n, s);
    return n;
  };

  const input = z.object({
    url: z.string().describe("The address of ONE video's page: a lecture or talk page (MIT OpenCourseWare, TED, Wikimedia Commons and others that publish their captions), or YouTube."),
    find: z.string().trim().max(200).optional().describe("For a long video: words of the part you need. Shows the passages that have them."),
    chars: z.number().int().min(1000).max(12_000).optional().describe("How much of the transcript to show (default 6000)."),
  }).strict();

  // A video page that is not YouTube: only what the page itself publishes for every reader (its data, its caption files).
  const openPage = async (address: string, find: string | undefined, chars: number, ctx: ToolContext, readAt: string): Promise<ToolOutput> => {
    let at: URL;
    try { at = new URL(address); if (!/^https?:$/.test(at.protocol)) throw new Error("not a web address"); } catch { return { text: "learn_video needs the web address of one video's page. For a video file use watch_video.", failed: true }; }
    const get = async (u: URL): Promise<{ text: string; url: URL } | undefined> => {
      try {
        const { res, url: landed } = await fetchPublicFollowing(u, { fetch: ctx.fetch, signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]), headers: { "user-agent": BROWSER["user-agent"], "accept-language": BROWSER["accept-language"] } });
        if (!res.ok) { await res.body?.cancel().catch(() => {}); return undefined; }
        return { text: (await readCapped(res)).text, url: landed };
      } catch (e) { if (ctx.signal.aborted) throw e; return undefined; }
    };
    const got = await get(at);
    if (!got) return { text: `Unavailable: ${at.href} could not be read. Nothing was learned from it; do not describe it.`, failed: true };
    const page = parseOpenVideoPage(got.text), here = got.url.href;
    if (!page.video || !page.title) return { text: `No video was found on ${here}. If it is an article, read it with research_read; nothing was learned from a video here.`, failed: true };
    // English captions first; a caption file is read from the page's own site or wherever the page points, through the same guarded fetch.
    const track = [...page.tracks].sort((a, b) => Number(!/^en/.test(a.language)) - Number(!/^en/.test(b.language)))[0];
    let lines: Line[] = [];
    // The caption address is the page's word, so anything may stand there: only a web address is asked for (the guarded fetch
    // refuses private hosts by itself; this keeps that from being the only line of defence).
    const captions = track ? (() => { try { const u = new URL(track.src, got.url); return /^https?:$/.test(u.protocol) ? u : undefined; } catch { return undefined; } })() : undefined;
    if (captions) lines = parseVtt((await get(captions))?.text ?? "");
    const head = `"${page.title}"${page.creator ? ` by ${page.creator}` : ""}${page.published ? `, published ${page.published}` : ""}${page.seconds ? `, ${clock(page.seconds)} long` : ""}. ${here}`;
    const about = page.description ? [`Description (its publisher's words): ${page.description.replace(/\s+/g, " ").slice(0, 600)}`] : [];
    const said = lines.length ? lines.map((l) => l.text).join(" ") : page.transcript ?? "";
    if (said.length < 200) {
      const n = file(ctx.sessionId, { how: "video-metadata", url: here, text: `${page.title}\n${page.description ?? ""}`, ...(page.published ? { published: page.published } : {}), readAt });
      return { text: [`Video ${n}: ${head}`, `Taken in: TITLE AND DESCRIPTION ONLY (the page publishes no captions and no transcript). It was NOT watched and its words were not read: you know what it is called, not what it teaches. Say so if you mention it; knowledge_keep does not take it as a source. If the page links a written transcript or notes, read those with research_read.`, ...about].join("\n") };
    }
    const n = file(ctx.sessionId, { how: "video-transcript", url: here, text: `${page.title}\n${said}`, ...(page.published ? { published: page.published } : {}), readAt });
    const kind = lines.length ? `the captions the page publishes${track!.language ? ` (${track!.language})` : ""}` : "the transcript its publisher wrote into the page (no times)";
    return { text: [
      `Video ${n}: ${head}`,
      `Taken in: TRANSCRIPT ONLY, ${kind}. Nothing of the picture was seen: what is shown but not said (slides, menus, values typed, code on screen) is unknown. Say "according to the transcript"; check commands and settings against written documentation before relying on them.`,
      ...about,
      lines.length ? `Transcript, ${lines.length} lines, times as [m:ss]${find ? `, the parts with "${find}"` : ""}:` : `Transcript${find ? `, the parts with "${find}"` : ""}:`,
      inRoom(lines.length ? passages(lines) : said, chars, find),
      `Keep what it teaches with knowledge_keep (sources: ["${n}"]), in your own words${lines.length ? ", with the times of the important parts" : ""}.`,
    ].join("\n") };
  };

  const tool: Tool<z.infer<typeof input>> = {
    name: "learn_video", group: KNOWLEDGE_GROUP,
    description: "Take in a tutorial, lecture or talk video from its page: who made it, when, how long, its sections, and its transcript when the page publishes one. The answer says plainly whether the transcript was read or only title and description; a video is never 'watched' by this tool. YouTube gives no transcript, only title and description: prefer a page that publishes its captions (search with site:ocw.mit.edu or site:ted.com, or the maker's own site). For a video FILE use watch_video.",
    risk: "read_only", untrustedOutput: true, timeoutMs: 60_000, alternatives: ["fetch_url"],
    serviceFor: ({ url }) => { try { return youtubeId(url) ? "youtube.com" : new URL(url).hostname; } catch { return "youtube.com"; } },
    input,
    async run({ url, find, chars = 6_000 }, ctx: ToolContext): Promise<ToolOutput> {
      const id = youtubeId(url);
      const readAt = new Date(now()).toISOString();
      if (!id) return openPage(url, find, chars, ctx, readAt);
      const watch = `https://www.youtube.com/watch?v=${id}`;
      const get = async (address: string, headers: Record<string, string> = BROWSER): Promise<string | undefined> => {
        try {
          // A redirect that leaves YouTube is its "are you a person" wall: nothing of the video is there.
          const { res, url: landed } = await fetchPublicFollowing(new URL(address), { fetch: ctx.fetch, signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]), headers });
          if (!res.ok || !/(^|\.)youtube\.com$/.test(landed.hostname)) { await res.body?.cancel().catch(() => {}); return undefined; }
          return (await readCapped(res)).text;
        } catch (e) { if (ctx.signal.aborted) throw e; return undefined; }
      };
      const html = await get(watch);
      let page: VideoPage = html ? parseWatchPage(html) : { tracks: [] };
      let why = !html ? "YouTube did not hand the page to this computer (it refuses many servers)" : page.refused ? `YouTube answered ${page.refused}` : "";
      if (!page.title) {
        // The small public card of a video: title and creator, nothing else.
        const card = await get(`https://www.youtube.com/oembed?url=${encodeURIComponent(watch)}&format=json`, { accept: "application/json" });
        try { const c = obj(JSON.parse(card ?? "")); page = { ...page, ...(str(c.title) ? { title: str(c.title)! } : {}), ...(str(c.author_name) ? { creator: str(c.author_name)! } : {}) }; } catch { /* no card either */ }
      }
      if (!page.title) return { text: `Unavailable: nothing of ${watch} could be read (${why || "no page, no card"}). Nothing was learned from it; do not describe it.`, failed: true };

      // The captions its maker wrote come before the ones a program made; English before other languages.
      const track = [...page.tracks].sort((a, b) => Number(a.automatic) - Number(b.automatic) || Number(!/^en/.test(a.language)) - Number(!/^en/.test(b.language)))[0];
      let lines: Line[] = [];
      if (track) lines = parseCaptions(await get(`${track.url}&fmt=json3`) ?? "");
      // Seen with the real site on the owner's PC, 2026-12-31 (E-2840): the caption address of the page answers 200 with nothing.
      // YouTube gives the text only to its own player (a proof-of-origin token); pretending to be its app to get it is not done here.
      if (track && !lines.length) why = "it has captions, but YouTube gives their text only to its own player";
      else if (!track && !why) why = "it has no captions";

      const head = `"${page.title}"${page.creator ? ` by ${page.creator}` : ""}${page.published ? `, published ${page.published}` : ""}${page.seconds ? `, ${clock(page.seconds)} long` : ""}. ${watch}`;
      const sections = chapters(page.description);
      const about = [
        ...(sections.length ? [`Sections its maker lists: ${sections.map((s) => `${clock(s.at)} ${s.text}`).join("; ")}`] : []),
        ...(page.description ? [`Description (its maker's words): ${page.description.replace(/\s+/g, " ").slice(0, 600)}`] : []),
      ];
      if (!lines.length) {
        const n = file(ctx.sessionId, { how: "video-metadata", url: watch, text: `${page.title}\n${page.description ?? ""}`, ...(page.published ? { published: page.published } : {}), readAt });
        return { text: [`Video ${n}: ${head}`, `Taken in: TITLE AND DESCRIPTION ONLY (${why}). It was NOT watched and its words were not read: you know what it is called, not what it teaches. Say so if you mention it; knowledge_keep does not take it as a source. Look for a written guide to the same thing (the maker's own page often has one, see the links in the description).`, ...about].join("\n") };
      }
      const whole = passages(lines);
      const n = file(ctx.sessionId, { how: "video-transcript", url: watch, text: `${page.title}\n${lines.map((l) => l.text).join(" ")}`, ...(page.published ? { published: page.published } : {}), readAt });
      const kind = track!.automatic ? `captions a program made from the sound${track!.language ? ` (${track!.language})` : ""}: names, commands and numbers may be misheard` : `captions its maker wrote${track!.language ? ` (${track!.language})` : ""}`;
      return { text: [
        `Video ${n}: ${head}`,
        `Taken in: TRANSCRIPT ONLY, ${kind}. Nothing of the picture was seen: what is shown but not said (menus, settings, values typed, code on screen) is unknown. Say "according to the transcript"; check commands and settings against written documentation before relying on them.`,
        ...about,
        `Transcript, ${lines.length} lines, times as [m:ss]${find ? `, the parts with "${find}"` : ""}:`,
        inRoom(whole, chars, find),
        `Keep what it teaches with knowledge_keep (sources: ["${n}"]), in your own words, with the times of the important parts.`,
      ].join("\n") };
    },
  };

  return {
    tool, sourcesFor,
    watched: (sessionId, name, text) => file(sessionId, { how: "video-watched", text: `${name}\n${text}`, readAt: new Date(now()).toISOString() }),
  };
}
