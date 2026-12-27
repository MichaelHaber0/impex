// More connections (ADR-0041): Spotify on this PC, Google Drive through the same Google sign-in as Gmail, and
// asking ChatGPT directly for a second opinion.
import { z } from "zod";
import fs from "node:fs";
import { asVaultFile } from "../../secrets/vault.ts";
import type { Tool } from "../registry.ts";
import { localZone, parseLocal } from "../../scheduler/time.ts";
import { NotAttempted } from "../outcome.ts";
import { calendarApi, calendarUpdateTool, clashAt, googleEvents, googleSource, joinLink, others, plainText, type GoogleEvent } from "./google-calendar.ts";
import { readCapped } from "./fetch-url.ts";
import { psQuote, type PcExec } from "./pc.ts";

// ---- Spotify: the Windows media keys reach the Spotify app (and any player); search opens Spotify's own results.
const KEYS = { play_pause: 0xb3, next: 0xb0, previous: 0xb1, volume_up: 0xaf, volume_down: 0xae, mute: 0xad } as const;

export function spotifyTools(exec: PcExec): Tool<any>[] {
  const input = z.object({
    action: z.enum(["play_pause", "next", "previous", "volume_up", "volume_down", "mute", "search", "open"]),
    query: z.string().max(200).optional().describe("For search: a song, artist, album or playlist."),
  }).strict();
  const spotify: Tool<z.infer<typeof input>> = {
    name: "spotify",
    description: "Control Spotify on this PC: play or pause, next, previous, volume, or search for a song, artist or playlist (opens Spotify on the results; then press play_pause or click the first result).",
    risk: "reversible",
    group: "pc",
    input,
    async run(i, ctx) {
      let script: string;
      if (i.action === "search" || i.action === "open") {
        const uri = i.action === "search" && i.query ? `spotify:search:${encodeURIComponent(i.query)}` : "spotify:";
        script = `Start-Process ${psQuote(uri)}`;
      } else {
        const k = KEYS[i.action];
        script = `Add-Type -Name MK -Namespace ImpexMedia -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);'; [ImpexMedia.MK]::keybd_event(${k},0,0,[UIntPtr]::Zero); [ImpexMedia.MK]::keybd_event(${k},0,2,[UIntPtr]::Zero)`;
      }
      const r = await exec(script, { signal: ctx.signal, timeoutMs: 20_000 });
      if (r.code !== 0) throw new Error((r.stderr || "Spotify did not respond").trim().slice(0, 300));
      return i.action === "search" ? `Opened Spotify searching for "${i.query}".` : `Done: ${i.action.replace("_", " ")}.`;
    },
  };
  return [spotify];
}

// ---- Google Drive search/read and encrypted-vault backup, with the Gmail sign-in.
export function driveTools(token: (signal?: AbortSignal) => Promise<string>, o: { backupFile?: string; fetch?: typeof globalThis.fetch } = {}): Tool<any>[] {
  const fetchFn = o.fetch ?? globalThis.fetch;
  const api = async (url: string, signal: AbortSignal) => {
    const res = await fetchFn(url, { headers: { authorization: `Bearer ${await token(signal)}` }, signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) });
    if (res.status === 403) throw new Error("Google Drive refused: reconnect Google in Settings, Connectors (Google Account, Connect) so the sign-in includes Drive access.");
    if (!res.ok) throw new Error(`Google Drive answered HTTP ${res.status}.`);
    return res;
  };
  const searchInput = z.object({ query: z.string().min(1).max(200), max_results: z.number().int().min(1).max(25).optional() }).strict();
  const search: Tool<z.infer<typeof searchInput>> = {
    name: "drive_search",
    description: "Search Michael's Google Drive by file name and content. Returns names, types, dates, ids and links.",
    risk: "read_only",
    group: "email",
    untrustedOutput: true,
    privateOutput: true, // his files and calendar (S-02)
    input: searchInput,
    async run(i, ctx) {
      const q = i.query.replace(/['\\]/g, " ");
      const url = `https://www.googleapis.com/drive/v3/files?pageSize=${i.max_results ?? 10}&fields=files(id,name,mimeType,modifiedTime,webViewLink)&q=${encodeURIComponent(`(name contains '${q}' or fullText contains '${q}') and trashed = false`)}`;
      const data = (await (await api(url, ctx.signal)).json()) as { files?: Array<{ id: string; name: string; mimeType: string; modifiedTime: string; webViewLink?: string }> };
      const files = data.files ?? [];
      return files.length ? files.map((f) => `- ${f.name} (${f.mimeType.split(".").pop()}, ${f.modifiedTime.slice(0, 10)}) id ${f.id}${f.webViewLink ? ` ${f.webViewLink}` : ""}`).join("\n") : `Nothing in Drive matches "${i.query}".`;
    },
  };
  const readInput = z.object({ id: z.string().min(5).max(200).regex(/^[\w-]+$/) }).strict();
  const read: Tool<z.infer<typeof readInput>> = {
    name: "drive_read",
    description: "Read a Google Drive file by id: Docs as text, Sheets as CSV, Slides as text, plain text files as they are.",
    risk: "read_only",
    group: "email",
    untrustedOutput: true,
    privateOutput: true, // his files and calendar (S-02)
    input: readInput,
    async run(i, ctx) {
      const meta = (await (await api(`https://www.googleapis.com/drive/v3/files/${i.id}?fields=name,mimeType`, ctx.signal)).json()) as { name: string; mimeType: string };
      const exportAs: Record<string, string> = { "application/vnd.google-apps.document": "text/plain", "application/vnd.google-apps.spreadsheet": "text/csv", "application/vnd.google-apps.presentation": "text/plain" };
      const url = exportAs[meta.mimeType]
        ? `https://www.googleapis.com/drive/v3/files/${i.id}/export?mimeType=${encodeURIComponent(exportAs[meta.mimeType]!)}`
        : /^text\/|json|xml|csv/.test(meta.mimeType) ? `https://www.googleapis.com/drive/v3/files/${i.id}?alt=media` : undefined;
      if (!url) return `${meta.name} is a ${meta.mimeType} file; it cannot be read as text here.`;
      const { text } = await readCapped(await api(url, ctx.signal));
      return `${meta.name}\n${text.length > 18_000 ? `${text.slice(0, 18_000)}\n[truncated]` : text}`;
    },
  };
  const backup: Tool<Record<string, never>> = {
    name: "drive_vault_backup",
    description: "Back up IMPEX's encrypted secret vault to one private Google Drive file. Uploads only the authenticated ciphertext file; never decrypts or sends credentials as plaintext. Requires Google Drive file access from the Gmail sign-in.",
    risk: "consequential",
    group: "email",
    input: z.object({}).strict(),
    async run(_i, ctx) {
      if (!o.backupFile || !fs.existsSync(o.backupFile)) throw new Error("IMPEX has no encrypted vault file to back up. Create the vault first.");
      const content = fs.readFileSync(o.backupFile);
      if (content.length > 2 * 1024 * 1024) throw new Error("The encrypted vault backup exceeds the 2 MB safety limit.");
      let vault: unknown;
      try { vault = JSON.parse(content.toString("utf8")); } catch { throw new Error("The vault file is not valid encrypted-vault JSON; nothing was uploaded."); }
      if (!asVaultFile(vault)) throw new Error("The vault file does not match IMPEX's encrypted format; nothing was uploaded.");
      const headers = { authorization: `Bearer ${await token(ctx.signal)}` };
      const name = "IMPEX encrypted vault backup.json";
      const q = `name = '${name}' and trashed = false`;
      const found = await fetchFn(`https://www.googleapis.com/drive/v3/files?pageSize=10&fields=files(id,name)&q=${encodeURIComponent(q)}`, {
        headers, signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(30_000)]),
      });
      if (found.status === 403) throw new Error("Google Drive backup needs the drive.file permission. Reconnect Google in Settings, Connectors (Google Account, Connect) and allow Drive.");
      if (!found.ok) throw new Error(`Google Drive could not check for the existing backup (HTTP ${found.status}).`);
      const existing = ((await found.json()) as { files?: Array<{ id: string }> }).files?.[0];
      let saved: Response;
      if (existing?.id) {
        saved = await fetchFn(`https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existing.id)}?uploadType=media`, {
          method: "PATCH", headers: { ...headers, "content-type": "application/json" }, body: content,
          signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(30_000)]),
        });
      } else {
        const boundary = `impex_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
        const metadata = JSON.stringify({ name, mimeType: "application/json", description: "Encrypted IMPEX vault backup. The passphrase is not stored here." });
        const body = Buffer.concat([
          Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n`),
          content,
          Buffer.from(`\r\n--${boundary}--`),
        ]);
        saved = await fetchFn("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name", {
          method: "POST", headers: { ...headers, "content-type": `multipart/related; boundary=${boundary}` }, body,
          signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(30_000)]),
        });
      }
      if (saved.status === 403) throw new Error("Google Drive refused the encrypted backup. Reconnect Google in Settings, Connectors (Google Account, Connect) and allow Drive file access.");
      if (!saved.ok) throw new Error(`Google Drive could not save the encrypted vault (HTTP ${saved.status}).`);
      return `The encrypted IMPEX vault is backed up in your private Google Drive file “${name}”. The passphrase is not backed up; keep it safe.`;
    },
  };
  return [search, read, backup];
}

// ---- Ask ChatGPT (OpenAI API key) for a second opinion. The API bills every call, so the tool declares it (`paid`) and
// the registry refuses it unless Michael named openai in IMPEX_PAID_SERVICES, whatever the budget (E-85, E-89); app.ts
// does not offer it then. A ChatGPT subscription is not this path (it has no API key).
export function assistantTools(o: { openaiApiKey?: string }): Tool<any>[] {
  const input = z.object({ question: z.string().min(2).max(8000).describe("The full question, with the context it needs.") }).strict();
  const tools: Tool<any>[] = [];
  const key = o.openaiApiKey;
  if (key) {
    let model: string | undefined;
    // OpenAI's refusals can quote the key they were given.
    const scrub = (text: string) => text.split(key).join("[key]");
    const chatgpt: Tool<z.infer<typeof input>> = {
      name: "ask_chatgpt",
      description: "Ask ChatGPT (OpenAI) a question for a second opinion or a different take. Uses Michael's OpenAI API key: OpenAI bills each call.",
      risk: "reversible",
      paid: "openai",
      group: "world",
      modelWrittenOutput: true,
      input,
      async run(i, ctx) {
        const headers = { authorization: `Bearer ${key}`, "content-type": "application/json" };
        if (!model) {
          try {
            const ids = (((await (await ctx.fetch("https://api.openai.com/v1/models", { headers, signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(30_000)]) })).json()) as { data?: Array<{ id: string }> }).data ?? []).map((m) => m.id);
            model = ids.filter((id) => /^gpt-[\d.]+(-mini)?$/.test(id)).sort().reverse().find((id) => id.endsWith("-mini")) ?? ids.find((id) => /^gpt-/.test(id)) ?? "gpt-4o-mini";
          } catch {
            model = "gpt-4o-mini";
          }
        }
        const res = await ctx.fetch("https://api.openai.com/v1/chat/completions", { method: "POST", headers, body: JSON.stringify({ model, messages: [{ role: "user", content: i.question }] }), signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(120_000)]) });
        const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }>; error?: { message?: string } };
        if (!res.ok) throw new Error(scrub(`OpenAI: ${data.error?.message ?? `HTTP ${res.status}`}`).slice(0, 300));
        return `ChatGPT (${model}) says:\n${data.choices?.[0]?.message?.content ?? "(no answer)"}`;
      },
    };
    tools.push(chatgpt);
  }
  return tools;
}

// ---- Google Calendar (the same Google sign-in): read the next days, and add events.
export function googleCalendarTools(token: (signal?: AbortSignal) => Promise<string>, fetchFn = globalThis.fetch): Tool<any>[] {
  const api = calendarApi(token, fetchFn);
  const listInput = z.object({ days: z.number().int().min(1).max(60).optional() }).strict();
  const list: Tool<z.infer<typeof listInput>> = {
    name: "google_calendar_events",
    description: "Michael's Google Calendar: his events from now for the next days (default 7), with start, end, place, who comes, the link to join and id.",
    risk: "read_only",
    group: "schedule",
    untrustedOutput: true,
    privateOutput: true, // his files and calendar (S-02)
    input: listInput,
    async run(i, ctx) {
      const items = await googleEvents(api, ctx.now(), ctx.now() + (i.days ?? 7) * 86_400_000, ctx.signal);
      // Who comes, how to join and the first words of what it is about (E-2323): without them nobody could tell with whom a meeting is.
      const more = (e: GoogleEvent) => {
        const guests = others(e), names = guests.slice(0, 6).map((a) => plainText(a.displayName ?? a.email, 60)).join(", "), link = joinLink(e), about = plainText(e.description, 160);
        return `${guests.length ? `; with ${names}${guests.length > 6 ? ` and ${guests.length - 6} more` : ""}` : ""}${link && link !== e.location ? `; join ${link.slice(0, 300)}` : ""}${about ? `; about: ${about}` : ""}`;
      };
      // With its end: a model that saw only the start guessed how long he is busy (#251). The id is this one turn's; a series has its own.
      const row = (e: GoogleEvent) => `- ${e.start?.dateTime ? `${e.start.dateTime}${e.end?.dateTime ? ` to ${e.end.dateTime.slice(0, 10) === e.start.dateTime.slice(0, 10) ? e.end.dateTime.slice(11, 16) : e.end.dateTime}` : ""}` : `${e.start?.date} (all day)`}: ${e.summary ?? "(no title)"}${e.location ? ` @ ${e.location}` : ""} [id ${e.id}${e.recurringEventId ? `, repeating: series ${e.recurringEventId}` : ""}]${more(e)}`;
      return items.length ? `${items.slice(0, 80).map(row).join("\n")}${items.length > 80 ? `\n(${items.length - 80} more: ask for fewer days.)` : ""}` : `No events in the next ${i.days ?? 7} days.`;
    },
  };
  const addInput = z.object({
    title: z.string().min(1).max(200),
    start: z.string().describe("ISO date-time with time zone, e.g. 2026-11-20T15:00:00-05:00, or a date 2026-11-20 for all day."),
    end: z.string().optional().describe("Same format. Leave out and give minutes instead for a usual length."),
    minutes: z.number().int().min(5).max(1440).optional().describe("How long it takes, when end is not given. Fit the activity: shave 15, gym 60, call 30."),
    repeat_weekly_on: z.array(z.enum(["MO", "TU", "WE", "TH", "FR", "SA", "SU"])).max(7).optional().describe('For "every Tuesday and Friday": one repeating event, ["TU","FR"]. start is the first occurrence.'),
    repeat_until: z.string().optional().describe("Last date of a repeating event, YYYY-MM-DD; leave out to repeat with no end."),
    location: z.string().max(300).optional(),
    description: z.string().max(4000).optional(),
    attendees: z.array(z.string().email()).max(30).optional().describe("Guests to invite: Google emails them an invitation."),
    allow_overlap: z.boolean().optional().describe("true only after he was told of a clash and wants it anyway."),
  }).strict();
  const add: Tool<z.infer<typeof addInput>> = {
    name: "google_calendar_add",
    description: "Add an event to Michael's Google Calendar; for something that repeats on weekdays, one repeating event (repeat_weekly_on). With attendees, Google sends them invitations. " +
      "When Michael gives no time, choose one that fits the activity and his day: ask calendar_free_slots, keep personal care and errands outside work hours (e.g. shave 7:30 AM, gym 6 PM), and never default to 9-10 AM. Say the time you chose.",
    risk: "reversible",
    riskFor: (i) => (i.attendees?.length ? "consequential" : "reversible"),
    group: "schedule",
    input: addInput,
    async run(i, ctx) {
      const local = (v: string) => {
        const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(v);
        if (!m) return v;
        if (m[2] === "24") { const d = new Date(`${m[1]}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return `${d.toISOString().slice(0, 10)}T00:00:00`; }
        return `${m[1]}T${m[2]}:${m[3]}:${m[4] ?? "00"}`;
      };
      i = { ...i, start: local(i.start), ...(i.end ? { end: local(i.end) } : {}) };
      const allDay = /^\d{4}-\d{2}-\d{2}$/.test(i.start);
      const addMin = (v: string, min: number) => { const [d, t] = v.split("T"); const [h, mi] = t!.split(":").map(Number); const total = h! * 60 + mi! + min; const day = new Date(`${d}T12:00:00Z`); day.setUTCDate(day.getUTCDate() + Math.floor(total / 1440)); const r = ((total % 1440) + 1440) % 1440; return `${day.toISOString().slice(0, 10)}T${String(Math.floor(r / 60)).padStart(2, "0")}:${String(r % 60).padStart(2, "0")}:00`; };
      const end = i.end ?? (allDay ? i.start : addMin(i.start, i.minutes ?? 60));
      const zone = localZone(); // the machine's is UTC on the server: dinner at seven went in as seven UTC (E-1737)
      // A time without an offset is Michael's local time; Google needs the zone for that (and for a repeating event).
      const when = (v: string) => (allDay ? { date: v } : { dateTime: v, timeZone: zone });
      const rrule = i.repeat_weekly_on?.length ? [`RRULE:FREQ=WEEKLY;BYDAY=${i.repeat_weekly_on.join(",")}${i.repeat_until ? `;UNTIL=${i.repeat_until.replace(/-/g, "")}T235959Z` : ""}`] : undefined;
      const body = { summary: i.title, start: when(i.start), end: when(end), ...(i.location ? { location: i.location } : {}), ...(i.description ? { description: i.description } : {}), ...(i.attendees?.length ? { attendees: i.attendees.map((email) => ({ email })) } : {}), ...(rrule ? { recurrence: rrule } : {}) };
      // Something else at that time: an entry of his own is made and he is told (it can be moved); invitations to others wait for his word.
      const begins = allDay ? NaN : parseLocal(i.start, zone), ends = allDay ? NaN : parseLocal(end, zone);
      let unchecked = "";
      const clash = i.allow_overlap || !(begins < ends) ? "" : await clashAt(googleSource(api), { start: begins, end: ends }, ctx.now(), ctx.signal).catch(() => { unchecked = "\nWhether something else is at that time could not be checked."; return ""; });
      if (clash && i.attendees?.length) throw new NotAttempted(`Not added yet, and nobody was invited. ${clash} Tell Michael; allow_overlap true if he wants it anyway.`);
      const e = await api(i.attendees?.length ? "?sendUpdates=all" : "", ctx.signal, { method: "POST", body: JSON.stringify(body) });
      return `Added "${i.title}"${rrule ? ` every ${i.repeat_weekly_on!.join(", ")}` : ""} from ${i.start}${i.minutes ? ` (${i.minutes} min)` : ""} [id ${e.id}]: ${e.htmlLink ?? ""}${clash && `\n${clash} Tell him.`}${unchecked}`;
    },
  };
  const delInput = z.object({ id: z.string().min(5).max(200).regex(/^[\w-]+$/).describe("The event id from google_calendar_events. Of a repeating event the id deletes that one day, the series id every one.") }).strict();
  const del: Tool<z.infer<typeof delInput>> = {
    name: "google_calendar_delete",
    description: "Delete an event from Michael's Google Calendar by id (from google_calendar_events). Use it to fix a mistake or when he cancels something.",
    // A delete changes external state (and for a repeating event removes every occurrence), so it is consequential
    // like every other delete: it asks on "ask" autonomy and is never covered by a grant (audit E-29).
    risk: "consequential",
    group: "schedule",
    input: delInput,
    async run(i, ctx) {
      const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${i.id}`, { method: "DELETE", headers: { authorization: `Bearer ${await token(ctx.signal)}` }, signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(30_000)]) });
      if (res.status === 404 || res.status === 410) return "That event is already gone.";
      if (!res.ok) throw new Error(`Google Calendar answered HTTP ${res.status}.`);
      return "Deleted.";
    },
  };
  return [list, add, calendarUpdateTool(api), del];
}
