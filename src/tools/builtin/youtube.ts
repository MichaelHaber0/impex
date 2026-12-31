// His own YouTube account through Google's YouTube Data API (ADR-0514), with the permission he gave for it on Google's page.
// Three things are easy to mix up and are kept apart here:
//   1. public search (`youtube_search`): what anyone finds, not his personal page;
//   2. his account by the API (`youtube_mine`, the two change tools): subscriptions, playlists, liked videos, uploads;
//   3. his signed-in browser: Watch later, history and the home page, which Google gives to no app since 2016. For those the
//      tools say so and name the page to open; they never answer as if the list were empty.
import { z } from "zod";
import { NotAttempted } from "../outcome.ts";
import type { Tool } from "../registry.ts";

const API = "https://www.googleapis.com/youtube/v3";
export const YOUTUBE_GROUP = "youtube";
/** Pages of the signed-in website for what the API does not give. */
const SITE_ONLY = { watch_later: "https://www.youtube.com/playlist?list=WL", history: "https://www.youtube.com/feed/history" } as const;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export interface YouTubeDeps {
  /** The key for the next request. `refused`: the one YouTube has just turned away. */
  token: (signal?: AbortSignal, refused?: string) => Promise<string>;
  /** Whether his sign-in includes changing playlists and subscriptions. */
  manage: boolean;
  fetch?: typeof globalThis.fetch;
}

/** Google's own reason for a refusal, turned into what has to happen. Never the token. */
function refusal(status: number, body: Json): string {
  const reason = String(body?.error?.errors?.[0]?.reason ?? body?.error?.status ?? "").slice(0, 60).replace(/[^\w.-]/g, "");
  if (status === 401) return "YouTube no longer accepts the Google sign-in (expired or taken back). Reconnect it: connect_service {\"name\":\"youtube\"}.";
  if (reason === "quotaExceeded" || reason === "dailyLimitExceeded") return "YouTube's free daily allowance for this Google project is used up; it starts again at midnight Pacific time.";
  if (reason === "accessNotConfigured" || reason === "SERVICE_DISABLED") return "The YouTube Data API is not switched on in the Google Cloud project of IMPEX's sign-in. Michael enables \"YouTube Data API v3\" there once.";
  if (reason === "youtubeSignupRequired") return "This Google account has no YouTube channel yet, so YouTube keeps no lists for it.";
  if (reason === "insufficientPermissions" || reason === "ACCESS_TOKEN_SCOPE_INSUFFICIENT" || reason === "PERMISSION_DENIED") return "The Google sign-in does not include this YouTube permission. Ask for it: connect_service {\"name\":\"youtube\"}.";
  if (reason === "subscriptionDuplicate") return "He is already subscribed to that channel.";
  if (status === 404) return `YouTube found nothing by that id (${reason || "not found"}).`;
  return `YouTube answered HTTP ${status}${reason ? ` (${reason})` : ""}.`;
}

const words = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const videoIdOf = (s: string): string | undefined =>
  /^[\w-]{11}$/.test(s.trim()) ? s.trim() : /(?:[?&]v=|youtu\.be\/|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})(?![\w-])/.exec(s)?.[1];

export function youtubeTools(deps: YouTubeDeps): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const fetchFn = deps.fetch ?? globalThis.fetch;
  async function call(path: string, query: Record<string, string>, signal: AbortSignal, init: { method?: string; body?: unknown } = {}): Promise<Json> {
    const ask = (token: string) => fetchFn(`${API}/${path}?${new URLSearchParams(query).toString()}`, {
      method: init.method ?? "GET", redirect: "error",
      headers: { authorization: `Bearer ${token}`, ...(init.body !== undefined ? { "content-type": "application/json" } : {}) },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    });
    const token = await deps.token(signal);
    let res = await ask(token);
    // Turned away before its hour was over: one new key, as the Gmail client does. A sign-in that really ended says so when the key is asked for (E-2861).
    if (res.status === 401) res = await ask(await deps.token(signal, token));
    if (res.status === 204) return {};
    const body = (await res.json().catch(() => ({}))) as Json;
    if (!res.ok) throw new Error(refusal(res.status, body));
    return body;
  }
  /** Every entry of a list, page after page, up to `max`. */
  async function all(path: string, query: Record<string, string>, max: number, signal: AbortSignal): Promise<Json[]> {
    const out: Json[] = [];
    let pageToken: string | undefined;
    do {
      const page = await call(path, { ...query, maxResults: String(Math.min(50, max - out.length)), ...(pageToken ? { pageToken } : {}) }, signal);
      out.push(...((page.items as Json[] | undefined) ?? []));
      pageToken = typeof page.nextPageToken === "string" ? page.nextPageToken : undefined;
    } while (pageToken && out.length < max);
    return out;
  }
  const myChannel = async (signal: AbortSignal): Promise<Json> => {
    const c = ((await call("channels", { part: "snippet,statistics,contentDetails", mine: "true" }, signal)).items as Json[] | undefined)?.[0];
    if (!c) throw new Error("This Google account has no YouTube channel yet, so YouTube keeps no lists for it.");
    return c;
  };
  /** One of his playlists by its id or its name. Several with a fitting name: the tool says which, it does not pick. */
  async function playlistOf(named: string, signal: AbortSignal): Promise<{ id: string; title: string }> {
    const lists = await all("playlists", { part: "snippet", mine: "true" }, 200, signal);
    const want = named.trim().toLowerCase();
    const byId = lists.find((p) => p.id === named.trim());
    if (byId) return { id: byId.id, title: words(byId.snippet?.title, 100) };
    const exact = lists.filter((p) => words(p.snippet?.title, 200).toLowerCase() === want);
    const near = exact.length ? exact : lists.filter((p) => words(p.snippet?.title, 200).toLowerCase().includes(want));
    if (near.length === 1) return { id: near[0]!.id, title: words(near[0]!.snippet?.title, 100) };
    if (!near.length) throw new NotAttempted(`He has no playlist named "${words(named, 60)}". His playlists: ${lists.map((p) => words(p.snippet?.title, 60)).join("; ") || "none"}.`);
    throw new NotAttempted(`Several playlists fit "${words(named, 60)}": ${near.map((p) => `${words(p.snippet?.title, 60)} (id ${p.id})`).join("; ")}. Name one by its id.`);
  }
  const videoLine = (id: string, s: Json | undefined) => `- ${words(s?.title, 120)} | ${words(s?.videoOwnerChannelTitle ?? s?.channelTitle, 60)} | https://www.youtube.com/watch?v=${id}`;
  const about = (lines: string[], total: number, query: string | undefined, what: string) =>
    lines.length ? `${what}${query ? ` matching "${query}"` : ""}: ${lines.length}${total > lines.length && !query ? ` of ${total}` : ""}\n${lines.join("\n")}` : `${what}: nothing${query ? ` matches "${query}" among ${total}` : ""}.`;
  const matches = (query: string | undefined, ...texts: unknown[]) => {
    if (!query) return true;
    const hay = texts.map((t) => String(t ?? "")).join(" ").toLowerCase();
    return query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
  };

  const mineInput = z.object({
    what: z.enum(["channel", "subscriptions", "playlists", "playlist", "liked", "uploads", "watch_later", "history"]),
    playlist: z.string().min(1).max(120).optional().describe("For what=playlist: its name or id."),
    query: z.string().min(1).max(100).optional().describe("Keep only entries with these words in title, channel or description."),
    max: z.number().int().min(1).max(500).optional(),
  }).strict();
  const mine: Tool<z.infer<typeof mineInput>> = {
    name: "youtube_mine",
    description: "Michael's own YouTube account: his channel, subscriptions, playlists, the videos in one playlist, liked videos, uploads. Watch later and history exist only on the signed-in website: asked for them, it names the page to open in the browser.",
    risk: "read_only",
    group: YOUTUBE_GROUP,
    untrustedOutput: true, // titles and descriptions are written by strangers
    privateOutput: true, // what he watches and follows
    input: mineInput,
    async run(i, ctx) {
      const max = i.max ?? 100;
      if (i.what === "watch_later" || i.what === "history") {
        throw new NotAttempted(`YouTube gives ${i.what === "history" ? "the watch history" : "Watch later"} to no app, only to the signed-in website. Open ${SITE_ONLY[i.what]} in the browser where he is signed in to YouTube and read it there.`);
      }
      if (i.what === "channel") {
        const c = await myChannel(ctx.signal);
        return `Channel: ${words(c.snippet?.title, 100)}${c.snippet?.customUrl ? ` (${words(c.snippet.customUrl, 60)})` : ""}, id ${c.id}. Subscribers: ${c.statistics?.hiddenSubscriberCount ? "hidden" : c.statistics?.subscriberCount ?? "?"}, videos: ${c.statistics?.videoCount ?? "?"}.`;
      }
      if (i.what === "subscriptions") {
        const items = await all("subscriptions", { part: "snippet", mine: "true", order: "alphabetical" }, i.query ? 500 : max, ctx.signal);
        const lines = items.filter((s) => matches(i.query, s.snippet?.title, s.snippet?.description)).slice(0, max)
          .map((s) => `- ${words(s.snippet?.title, 80)} | https://www.youtube.com/channel/${s.snippet?.resourceId?.channelId} | subscription ${s.id}`);
        return about(lines, items.length, i.query, "Subscriptions");
      }
      if (i.what === "playlists") {
        const items = await all("playlists", { part: "snippet,contentDetails,status", mine: "true" }, 200, ctx.signal);
        const lines = items.filter((p) => matches(i.query, p.snippet?.title, p.snippet?.description)).slice(0, max)
          .map((p) => `- ${words(p.snippet?.title, 80)} | ${p.contentDetails?.itemCount ?? "?"} videos | ${words(p.status?.privacyStatus, 12)} | id ${p.id}`);
        return about(lines, items.length, i.query, "Playlists");
      }
      if (i.what === "liked") {
        const items = await all("videos", { part: "snippet", myRating: "like" }, i.query ? 500 : max, ctx.signal);
        return about(items.filter((v) => matches(i.query, v.snippet?.title, v.snippet?.channelTitle, v.snippet?.description)).slice(0, max).map((v) => videoLine(v.id, v.snippet)), items.length, i.query, "Liked videos");
      }
      let list: { id: string; title: string };
      if (i.what === "uploads") {
        const uploads = (await myChannel(ctx.signal)).contentDetails?.relatedPlaylists?.uploads;
        if (typeof uploads !== "string") return "He has uploaded no videos.";
        list = { id: uploads, title: "Uploads" };
      } else {
        if (!i.playlist) throw new NotAttempted("Say which playlist (its name or id); what=playlists lists them.");
        list = await playlistOf(i.playlist, ctx.signal);
      }
      const items = await all("playlistItems", { part: "snippet", playlistId: list.id }, i.query ? 500 : max, ctx.signal);
      const lines = items.filter((v) => matches(i.query, v.snippet?.title, v.snippet?.videoOwnerChannelTitle, v.snippet?.description)).slice(0, max)
        .map((v) => `${videoLine(v.snippet?.resourceId?.videoId, v.snippet)} | entry ${v.id}`);
      return about(lines, items.length, i.query, `Playlist "${list.title}"`);
    },
  };

  const searchInput = z.object({
    query: z.string().min(1).max(200),
    kind: z.enum(["video", "channel", "playlist"]).optional(),
    max: z.number().int().min(1).max(25).optional(),
  }).strict();
  const search: Tool<z.infer<typeof searchInput>> = {
    name: "youtube_search",
    description: "Search all of YouTube (public results, the same for everyone; his own lists are youtube_mine). Returns titles, channels, dates, first words of the description and links.",
    risk: "read_only",
    group: YOUTUBE_GROUP,
    untrustedOutput: true,
    input: searchInput,
    async run(i, ctx) {
      const kind = i.kind ?? "video";
      const items = ((await call("search", { part: "snippet", q: i.query, type: kind, maxResults: String(i.max ?? 10), safeSearch: "none" }, ctx.signal)).items as Json[] | undefined) ?? [];
      if (!items.length) return `YouTube finds nothing for "${i.query}".`;
      return items.map((r) => {
        const id = r.id?.videoId ?? r.id?.channelId ?? r.id?.playlistId;
        const link = kind === "video" ? `https://www.youtube.com/watch?v=${id}` : kind === "channel" ? `https://www.youtube.com/channel/${id}` : `https://www.youtube.com/playlist?list=${id}`;
        return `- ${words(r.snippet?.title, 120)} | ${words(r.snippet?.channelTitle, 60)} | ${words(r.snippet?.publishedAt, 10)} | ${link}\n  ${words(r.snippet?.description, 160)}`;
      }).join("\n");
    },
  };
  if (!deps.manage) return [mine, search];

  const playlistInput = z.object({
    action: z.enum(["add", "remove", "create"]),
    playlist: z.string().min(1).max(120).describe("Its name or id; for create: the new name."),
    video: z.string().min(11).max(200).optional().describe("For add and remove: the video's link or id."),
    privacy: z.enum(["private", "unlisted", "public"]).optional().describe("For create. Default private."),
  }).strict();
  const playlistChange: Tool<z.infer<typeof playlistInput>> = {
    name: "youtube_playlist_change",
    description: "Change Michael's YouTube playlists: add a video to one, remove a video from one, or create a new playlist.",
    risk: "consequential",
    group: YOUTUBE_GROUP,
    untrustedOutput: true,
    input: playlistInput,
    async run(i, ctx) {
      if (i.action === "create") {
        const have = (await all("playlists", { part: "snippet", mine: "true" }, 200, ctx.signal)).find((p) => words(p.snippet?.title, 200).toLowerCase() === i.playlist.trim().toLowerCase());
        if (have) return `A playlist named "${words(have.snippet?.title, 100)}" already exists (id ${have.id}); nothing was created.`;
        const made = await call("playlists", { part: "snippet,status" }, ctx.signal, { method: "POST", body: { snippet: { title: i.playlist.trim() }, status: { privacyStatus: i.privacy ?? "private" } } });
        return `Created the ${i.privacy ?? "private"} playlist "${words(made.snippet?.title, 100)}" (id ${made.id}).`;
      }
      const videoId = i.video ? videoIdOf(i.video) : undefined;
      if (!videoId) throw new NotAttempted("Give the video's link or its 11-character id.");
      const list = await playlistOf(i.playlist, ctx.signal);
      const there = ((await call("playlistItems", { part: "snippet", playlistId: list.id, videoId, maxResults: "50" }, ctx.signal)).items as Json[] | undefined) ?? [];
      if (i.action === "add") {
        if (there.length) return `That video is already in "${list.title}"; nothing was added.`;
        const made = await call("playlistItems", { part: "snippet" }, ctx.signal, { method: "POST", body: { snippet: { playlistId: list.id, resourceId: { kind: "youtube#video", videoId } } } });
        return `Added "${words(made.snippet?.title, 120)}" to the playlist "${list.title}".`;
      }
      if (!there.length) return `That video is not in "${list.title}"; nothing was removed.`;
      for (const entry of there) await call("playlistItems", { id: String(entry.id) }, ctx.signal, { method: "DELETE" });
      return `Removed "${words(there[0]!.snippet?.title, 120)}" from the playlist "${list.title}".`;
    },
  };

  const subInput = z.object({
    action: z.enum(["subscribe", "unsubscribe"]),
    channel: z.string().min(2).max(200).describe("The channel's link, @handle or id (UC...)."),
  }).strict();
  const subscriptionChange: Tool<z.infer<typeof subInput>> = {
    name: "youtube_subscription_change",
    description: "Subscribe Michael's YouTube account to a channel, or unsubscribe it.",
    risk: "consequential",
    group: YOUTUBE_GROUP,
    untrustedOutput: true,
    input: subInput,
    async run(i, ctx) {
      const said = i.channel.trim();
      let channelId = /(?:^|\/channel\/)(UC[\w-]{22})(?![\w-])/.exec(said)?.[1];
      let title = "";
      if (!channelId) {
        const handle = /(?:^|youtube\.com\/)(@[\w.-]{3,30})(?![\w.-])/.exec(said)?.[1];
        if (!handle) throw new NotAttempted("Give the channel's link, its @handle or its id (UC...). youtube_search with kind channel finds it by name.");
        const found = ((await call("channels", { part: "snippet", forHandle: handle }, ctx.signal)).items as Json[] | undefined)?.[0];
        if (!found) throw new NotAttempted(`YouTube knows no channel ${handle}.`);
        channelId = String(found.id);
        title = words(found.snippet?.title, 80);
      }
      const mineNow = ((await call("subscriptions", { part: "snippet", mine: "true", forChannelId: channelId }, ctx.signal)).items as Json[] | undefined) ?? [];
      title ||= words(mineNow[0]?.snippet?.title, 80) || channelId;
      if (i.action === "subscribe") {
        if (mineNow.length) return `He is already subscribed to ${title}; nothing changed.`;
        const made = await call("subscriptions", { part: "snippet" }, ctx.signal, { method: "POST", body: { snippet: { resourceId: { kind: "youtube#channel", channelId } } } });
        return `Subscribed to ${words(made.snippet?.title, 80) || title}.`;
      }
      if (!mineNow.length) return `He is not subscribed to ${title}; nothing changed.`;
      await call("subscriptions", { id: String(mineNow[0]!.id) }, ctx.signal, { method: "DELETE" });
      return `Unsubscribed from ${title}.`;
    },
  };
  return [mine, search, playlistChange, subscriptionChange];
}
