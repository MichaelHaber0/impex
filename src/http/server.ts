// Local HTTP API onto the same engine as the CLI, and the chat website it serves (READ.md §8, ADR-0018, ADR-0026).
// Open routes (they carry no secret):
//   GET  /  /app.css  /app.js  /icon.svg   the chat website (src/http/web)
//   GET  /health                           { ok, providers }
//   GET  /oauth/callback?state&code        a connection's sign-in coming back (the state is the secret)
// Everything under /v1 needs  Authorization: Bearer <IMPEX_API_TOKEN>:
//   POST /v1/pc/file {path}   a file a phone job's report named (the server's pc_do fetches it, ADR-0181); nothing else
//   GET  /v1/ops                  missions, queue, dead letters, cost, emergency stop in one view (ADR-0200)
//   GET  /v1/halt                 the emergency stop; POST {on, reason?} switches it (ADR-0200)
//   POST /v1/messages {text, session?, interactive?, stream?, images?, spoken?, via?}  -> { session, reply }, or a line-per-event stream
//   POST /v1/ask?wait=<s>&new=1   plain text in, plain text to speak out: the "Hey Siri, IMPEX" Shortcut (ADR-0065)
//   GET  /v1/approvals            POST /v1/approvals {id, approve, remember?, all?}
//   GET  /v1/proposals            POST /v1/proposals {id, accept}
//   GET  /v1/state                models, budget, autonomy, voice, channels, counts
//   GET  /v1/inbox?after=<id>     what IMPEX said on its own initiative
//   GET  /v1/sessions             GET /v1/sessions/<id>
//   GET  /v1/overview             goals, schedules, memory, skills, lessons, connections, recent tasks
//   POST /v1/manage {kind, action, ...}   Michael's own changes from the window (cancel, delete, connect...)
//   GET  /v1/status               what works, what is missing, verified or assumed; POST also runs the live checks
//   POST /v1/status/fix {id, apply}   a setup chore IMPEX does itself (S-06); without apply only what it would do
//   GET  /v1/models                the rotation and providers; POST /v1/models/key {provider, key}; POST /v1/models/refresh
//   GET  /v1/models/claude         the paid Claude help (ADR-0401), never its key; POST {action: "enter", key, organization} | {action: "on" | "off" | "remove"}
//   GET  /v1/machine (this machine's specs)   GET /v1/execution[?recheck=1] (both machines, advice, setting)
//   GET  /v1/settings             POST /v1/settings {autonomy?, speakReplies?, ...}
//   /v1/dive, /v1/dive/*           IMPEX Dive, only for the window on this computer (src/dive/dive.ts, ADR-0393)
//   POST /v1/voice/transcribe     (audio body) -> { text }      POST /v1/voice/speak {text} -> audio
// Binds to 127.0.0.1. Without `interactive: true` there is no approval channel: consequential actions are denied.
import { opsSnapshot } from "../ops/snapshot.ts";
import { createPhoneFiles, ownDirSpellings } from "../pc-files.ts";
import { startPhotonChannel } from "../photon/channel.ts";
import { startAppChat } from "../photon/app-chat.ts";
import { acceptRemoteReview } from "../sessionlog/index.ts";
import { photonReceipts } from "../photon/receipts.ts";
import { createPhotonConnector, photonSetup } from "../photon/connector.ts";
import { AccountProblem } from "../account/index.ts";
import { businessApi } from "../business-os/api.ts";
import { businessRuntime } from "../automations/index.ts";
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { timingSafeEqual } from "node:crypto";
import type { AddressInfo } from "node:net";
import { z } from "zod";
import { clientKey, createLoginGuard, trustedProxy, type LoginGuardOptions, type TrustedProxy } from "./login-guard.ts";
import { allowedHosts, hostAllowed, hostName } from "./host-guard.ts";
import { guardrailsCommand, WHERE } from "../override/guardrails.ts";
import { createWho, PROOF_NOTE, type Who } from "./who.ts";
import os from "node:os";
import type { App } from "../app.ts";
import { hasInk } from "../shared/ink.ts";
import { type Kind, KINDS } from "../memory/activity.ts";
import { shownMessages } from "../memory/sessions.ts";
import { pageFor } from "../shared/owner-name.ts";
import { statusReport } from "../cli/commands.ts";
import { CATALOG } from "../connections/catalog.ts";
import { fixFromApp, runChecks, setupStatus } from "../setup/from-app.ts";
import { CHORE_IDS } from "../setup/chores.ts";
import { GOOGLE_CALLBACK, GOOGLE_CONNECTOR, setupInput } from "../connections/setup.ts";
import { submitInput as observeSubmit } from "../observer/observer.ts";
import { isUnfinished } from "../memory/tasks.ts";
import { exportMemory } from "../memory/export.ts";
import { BRING_PROMPT, HOW_TO_BRING_HERE, MOST_TEXT } from "../shared/memory-import.ts";
import { backupFile, createBackup, listBackups, prepareRestore, restoreWaiting } from "../recovery/backup.ts";
import { costReport, readUsage } from "../models/cost-report.ts";
import { ModelError, PROVIDER_NAMES, STEER_PREFIX, type ProviderId, type Reply } from "../orchestrator.ts";
import { describeRepeat, REPEATS } from "../scheduler/store.ts";
import { reminderText } from "../scheduler/runner.ts";
import { describeTrigger } from "../scheduler/triggers.ts";
import { localWhen, localZone } from "../scheduler/time.ts";
import { nextCron } from "../scheduler/cron.ts";
import { MAX_SPEAK_CHARS, VoiceError } from "../voice/voice.ts";
import { createCallRoutes } from "../call/routes.ts";
import { diveRoutes } from "../dive/dive.ts";
import { AUTONOMY_LEVELS } from "../governor.ts";
import { BY_VOICE } from "../override/says.ts";
import { redactValue } from "../shared/logger.ts";
import { OPENED } from "../shared/approval.ts";
import { serveSite } from "./sites.ts";
import { createRemindersWidget } from "./reminders-widget.ts";
import { ARTIFACT_PATH, downloadHeader, readArtifact } from "../tools/builtin/artifacts.ts";
import { onlyStops } from "../chat/plain-ops.ts";
import { TYPED_MYSELF } from "../tools/builtin/hands.ts";
import { knowOwnDoor } from "../tools/builtin/own-door.ts";
import { executionReport } from "../execution/tools.ts";
import { manage, manageAction, nextAt } from "../manage.ts";
import { SCOPES } from "../pc-scopes.ts";
import { marksOf } from "../execution/handover.ts";
import { inTaskScope } from "../models/private-data.ts";
import { RESTARTING, stoppedByRestart } from "../shared/stopping.ts";
import type { Quoted } from "../shared/quoted.ts";
export { nextAt };

const LOOPBACK_PEER = /^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/;

export interface HttpServer {
  port: number;
  who: Who;
  close(): Promise<void>;
}

const MAX_BODY = 64 * 1024;
/** A pasted list of the most notes there may be, as JSON; more of it is not read anyway. */
const MAX_IMPORT_BODY = 4 * MOST_TEXT;
const memoryImport = z.union([z.object({ text: z.string().trim().min(1, "Paste the other assistant's answer first.").max(MOST_TEXT, "That is more than IMPEX reads at once. Paste it in two parts, one after the other.") }).strict(), z.object({ undo: z.literal(true) }).strict()]);
const MAX_IMAGE_BODY = 12 * 1024 * 1024;
const MAX_AUDIO_BODY = 24 * 1024 * 1024;
const HIS_YES = "Your yes to this counts only from IMPEX's own window or your phone. Open IMPEX from its desktop icon, or answer on your phone.";
const image = z.object({ mediaType: z.enum(["image/png", "image/jpeg", "image/webp", "image/gif"]), data: z.string().min(16).max(8_000_000).regex(/^[A-Za-z0-9+/=]+$/) }).strict();
const aSession = z.string().min(1).max(200);
const sessionChange = z.object({ action: z.enum(["rename", "fork", "archive", "unarchive", "delete"], { error: "action is one of rename, fork, archive, unarchive, delete." }), title: z.string().optional() });
const promptAnswer = z.object({ id: z.string().min(1), answer: z.string().optional() });
const reactionTo = z.object({ session: aSession, emoji: z.string().min(1), snippet: z.string().optional() });
const stopWhat = z.object({ session: aSession });
const steerWith = z.object({ session: aSession, text: z.string() });
const askText = z.object({ text: z.string().default("") });
/** The text of a JSON request that did not say it is JSON; undefined for spoken words, also ones in braces. */
function askedInJson(raw: string): string | undefined {
  if (!raw.trimStart().startsWith("{")) return undefined;
  try { return askText.parse(JSON.parse(raw)).text; } catch { return undefined; }
}
const body = z
  .object({
    text: z.string().min(1).max(20_000),
    session: z.string().regex(/^[\w-]+$/).optional(),
    interactive: z.boolean().optional(),
    stream: z.boolean().optional(),
    spoken: z.boolean().optional(),
    images: z.array(image).max(4).optional(),
    ultracode: z.boolean().optional(),
    rehearse: z.boolean().optional(), // only show what would be done (ADR-0438)
    deepcode: z.boolean().optional(),
    /** A job handed over by the other IMPEX (cloud_do, ADR-0097): run as unattended, never as Michael's own message. */
    relayed: z.literal("computer").optional(),
    /** A job from Michael's phone through the server's bridge (ADR-0181): its report may name files to send back. */
    via: z.literal("phone").optional(),
    /** What the job may touch on this computer (ADR-0254): the scopes Michael left on. Only ever narrows; absent: as before. */
    scopes: z.array(z.enum(SCOPES)).max(SCOPES.length).optional(),
    /** The task that sent this job had read private data (S-02): this one holds it too, so its models and tools treat it so (E-1370). */
    private: z.literal(true).optional(),
    /** With `via`: he said his safeword on his phone (ADR-0404). A proof for this one job, checked against this PC's fingerprint. */
    fullAccess: z.string().max(200).optional(),
    /** A job from the server's scheduled or background work: nobody is waiting on it, and its text is not Michael's message (E-1690). */
    unattended: z.literal(true).optional(),
    /** With `unattended`: that work is a scheduled job that repeats often, so it leaves a share of each free model's day to him (E-2162). */
    often: z.enum(["soon", "today"]).optional(),
    /** The task that wrote this job had read outside text: only `said`, what he wrote himself there, counts as his words, and this task starts marked (E-1691, ADR-0377). */
    outside: z.literal(true).optional(),
    said: z.string().max(20_000).optional(),
    /** Never the paid Claude help, whatever the text asks for: a test run (npm run live:verify), or a job he wants free (ADR-0401). */
    freeOnly: z.literal(true).optional(),
    /** With `via`: the paid model he named in the task that sent this job. The job's own words are a model's, not his (ADR-0402). */
    helper: z.enum(["opus", "sonnet"]).optional(),
  })
  .strict();
// His key of the Claude Console and its switch (ADR-0401). No limit can be sent along: the limits are code.
const ACCOUNT_WINDOW = "Your IMPEX account works in the desktop app only. Open IMPEX from its desktop icon.";
const accountName = z.string().max(200), accountPassword = z.string().max(500), mix = z.boolean().default(false);
const accountAct = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), name: accountName, password: accountPassword, mix }).strict(),
  z.object({ action: z.literal("login"), name: accountName, password: accountPassword, mix }).strict(),
  z.object({ action: z.literal("recover"), name: accountName, code: z.string().max(100), password: accountPassword, mix }).strict(),
  z.object({ action: z.literal("password"), password: accountPassword, next: accountPassword }).strict(),
  z.object({ action: z.enum(["code", "delete"]), password: accountPassword }).strict(),
  z.object({ action: z.enum(["logout", "save", "later"]) }).strict(),
  z.object({ action: z.literal("look"), look: z.record(z.string().regex(/^impex\.[\w.]{1,40}$/), z.string().max(4_000)).refine((l) => Object.keys(l).length <= 20) }).strict(),
]);
const claudeAct = z.discriminatedUnion("action", [
  z.object({ action: z.literal("enter"), key: z.string().min(1).max(600), organization: z.string().max(100) }).strict(),
  z.object({ action: z.enum(["on", "off", "remove"]) }).strict(),
]);
// The Scheduled panel's forms: the schedule_task tool's own inputs (it checks them), without triggers.
const fullAccessNews = z.union([z.object({ open: z.literal(false), ago: z.number().min(0).max(7 * 24 * 3_600_000).optional() }).strict(), z.object({ changed: z.literal(true) }).strict()]);
const scheduleAdd = z.object({
  message: z.string().trim().min(1).max(1000).optional(),
  objective: z.string().trim().min(3).max(1000).optional(),
  in_seconds: z.number().int().min(10).max(31_536_000).optional(),
  at: z.string().max(40).optional(),
  cron: z.string().max(100).optional(),
  repeat: z.enum(REPEATS).optional(),
  every_minutes: z.number().int().min(5).max(43_200).optional(),
  quiet: z.boolean().optional(),
}).strict();
const scheduleCancel = z.object({ id: z.string().regex(/^j_[\w-]{1,40}$/) }).strict();
const reminderDone = z.object({ id: z.number().int().positive() }).strict();
const answer = z.object({ id: z.string().min(1).max(100), approve: z.boolean(), remember: z.boolean().optional(), all: z.boolean().optional() }).strict();
const decision = z.object({ id: z.string().min(1).max(100), accept: z.boolean() }).strict();
const speak = z.object({ text: z.string().min(1).max(2500) }).strict();
// What Michael does in the Browser panel (ADR-0063): x and y are fractions of the page shown.
const browserAct = z.discriminatedUnion("do", [
  z.object({ do: z.literal("go"), to: z.string().min(1).max(2000) }).strict(),
  z.object({ do: z.literal("click"), x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).strict(),
  z.object({ do: z.literal("type"), text: z.string().min(1).max(5000) }).strict(),
  z.object({ do: z.literal("key"), key: z.enum(["Enter", "Backspace", "Tab", "Escape", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"]) }).strict(),
  z.object({ do: z.literal("scroll"), dy: z.number().min(-5000).max(5000) }).strict(),
  z.object({ do: z.enum(["back", "forward", "reload"]) }).strict(),
  // The panel's size, so Chrome lays the page out for it; 0 x 0 gives Chrome back its own size.
  z.object({ do: z.literal("size"), width: z.number().int().min(0).max(4000), height: z.number().int().min(0).max(4000), dpr: z.number().min(1).max(3).optional() }).strict(),
]);

function sameToken(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(data));
}

function readBody(req: http.IncomingMessage, max = MAX_BODY): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > max) {
        reject(new Error("too large"));
        // The rest is read and thrown away: left unread, it held up the next request on this connection for 5 s and then cut it off.
        chunks.length = 0;
        if (size > max + 16 * 1024 * 1024) req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/** The body as JSON. Bytes that are no UTF-8 are refused, not turned into "\uFFFD" and answered by a model (GitHub 257). */
const parseBody = (raw: Buffer): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));

export const STATIC_PAGES: Record<string, { file: string; type: string }> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/app.css": { file: "app.css", type: "text/css; charset=utf-8" },
  "/aurora.css": { file: "aurora.css", type: "text/css; charset=utf-8" }, // the aurora glass look (2026-11-26)
  "/mono.css": { file: "mono.css", type: "text/css; charset=utf-8" }, // the plain black and amber look (2026-11-27)
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
  "/icon.svg": { file: "icon.svg", type: "image/svg+xml" },
  "/console": { file: "console.html", type: "text/html; charset=utf-8" },
  "/console.js": { file: "console.js", type: "text/javascript; charset=utf-8" },
  "/sw.js": { file: "sw.js", type: "text/javascript; charset=utf-8" },
  "/icon-180.png": { file: "icon-180.png", type: "image/png" },
  "/apple-touch-icon.png": { file: "icon-180.png", type: "image/png" }, // where iOS looks by default
  "/apple-touch-icon-precomposed.png": { file: "icon-180.png", type: "image/png" },
  "/icon-512.png": { file: "icon-512.png", type: "image/png" },
  "/font.woff2": { file: "font.woff2", type: "font/woff2" }, // Space Grotesk (SIL Open Font License), served locally
  "/manifest.webmanifest": { file: "manifest.webmanifest", type: "application/manifest+json" },
  "/status": { file: "status.html", type: "text/html; charset=utf-8" }, // what works and what is missing (ADR-0103); holds no key
  "/status.js": { file: "status.js", type: "text/javascript; charset=utf-8" },
  "/business": { file: "business.html", type: "text/html; charset=utf-8" }, // the Business OS controls (ADR-0091)
  "/business.js": { file: "business.js", type: "text/javascript; charset=utf-8" },
  "/connect/setup": { file: "connect.html", type: "text/html; charset=utf-8" },
  "/connect/setup.js": { file: "connect.js", type: "text/javascript; charset=utf-8" },
  "/connect/observe": { file: "observe.html", type: "text/html; charset=utf-8" }, // watch-only connections (ADR-0186); holds no key
  "/connect/observe.js": { file: "observe.js", type: "text/javascript; charset=utf-8" },
  "/siri": { file: "siri.html", type: "text/html; charset=utf-8" }, // how to set up "Hey Siri, IMPEX" (ADR-0065); holds no key
  "/iphone-widget": { file: "iphone-widget.html", type: "text/html; charset=utf-8" },
  "/iphone-widget.css": { file: "iphone-widget.css", type: "text/css; charset=utf-8" },
  "/iphone-widget.js": { file: "iphone-widget.js", type: "text/javascript; charset=utf-8" },
  "/iphone-widget.script.js": { file: "iphone-widget.script.js", type: "text/plain; charset=utf-8" },
};
// The page loads nothing from anywhere else, and nothing but its own files may run in it.
const CSP = "default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; manifest-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'";

const page = (title: string, text: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>IMPEX</title>` +
  `<body style="margin:0;display:grid;place-items:center;height:100vh;background:#f5f4ef;color:#1f1e1c;font:16px/1.5 system-ui,sans-serif">` +
  `<div style="text-align:center;max-width:420px;padding:24px"><h1 style="font-weight:600;font-size:22px">${title}</h1><p>${text}</p><p style="color:#77746c">You can close this tab and go back to IMPEX.</p></div>`;
const esc = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A reply as Siri should say it (ADR-0065): no markdown, code or web addresses, and short enough to listen to. */
/** The notification title says how the task ended, never "done" for one that was cut off or stopped (E-411). */
export function finishTitle(status: string): string {
  return status === "done" ? "IMPEX: done" : status === "cancelled" ? "IMPEX: stopped" : status === "failed" ? "IMPEX: failed"
    : status === "interrupted" ? "IMPEX: interrupted" : "IMPEX: part way";
}

export function spokenText(s: string): string {
  const lines = s
    .replace(/```[\s\S]*?```/g, " ").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/https?:\/\/\S+/g, "").replace(/\*\*|__|`/g, "")
    .split("\n").map((l) => l.replace(/^\s*(#+|[-*•]|\d+[.)])\s+/, "").replace(/\s+/g, " ").trim()).filter(Boolean)
    .map((l) => (/[.!?:;,…]$/.test(l) ? l : `${l}.`));
  let out = lines.join(" ");
  if (out.length > 1200) {
    const cut = out.slice(0, 1150);
    const end = cut.lastIndexOf(". ");
    out = `${end > 400 ? cut.slice(0, end + 1) : `${cut.trimEnd()}…`} The rest is in the IMPEX app.`;
  }
  return out || "Done.";
}

/**
 * Email and password against IMPEX_LOGIN_EMAIL and IMPEX_LOGIN_HASH ("scrypt$salt$hash", base64url). Async (E-449): scrypt
 * runs on the thread pool, so a burst of sign-in tries no longer stops every other request while each hash is worked out.
 */
export async function checkLogin(email: string, password: string, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  const want = (env.IMPEX_LOGIN_EMAIL ?? "").trim().toLowerCase();
  const [kind, salt, hash] = (env.IMPEX_LOGIN_HASH ?? "").trim().split("$");
  if (!want || kind !== "scrypt" || !salt || !hash || !password) return false;
  const got = await new Promise<Buffer>((resolve, reject) => crypto.scrypt(password, Buffer.from(salt, "base64url"), 32, (e, key) => (e ? reject(e) : resolve(key))));
  const expected = Buffer.from(hash, "base64url");
  const emailOk = email.trim().toLowerCase() === want;
  return got.length === expected.length && crypto.timingSafeEqual(got, expected) && emailOk;
}

export async function startHttpServer(app: App, opts: { token: string; port: number; host?: string; approvalTimeoutMs?: number; wallpaper?: string; trustProxy?: TrustedProxy | "none"; loginGuard?: LoginGuardOptions; who?: Who; introduce?: () => boolean }): Promise<HttpServer> {
  // Wrong sign-in tries (B-22, review F-1): per client, a slow-down across all clients, and forwarded headers only from a named proxy.
  const trust = opts.trustProxy === "none" ? undefined : opts.trustProxy ?? trustedProxy();
  const loginGuard = createLoginGuard(opts.loginGuard);
  const who = opts.who ?? createWho({
    check: app.config.web.windowCheck,
    introduce: () => { const given = opts.introduce?.() ?? false; if (given) app.logger.info("window_introduced", {}); return given; },
  });
  const hosts = allowedHosts({ configured: app.config.web.hosts, tunnel: app.config.web.tunnel, machine: os.hostname() });
  let warnedProxy = false;
  if (opts.token.length < 24) throw new Error("IMPEX_API_TOKEN must be at least 24 characters.");
  const locks = new Map<string, Promise<unknown>>(); // one request at a time per session
  const phoneFiles = createPhoneFiles({ ownDirs: ownDirSpellings(path.resolve(app.config.dataDir)) });
  const running = new Map<string, Set<AbortController>>(); // session -> the request working on it, and those that wait behind it (GitHub 236)
  const begins = (sid: string, ac: AbortController): void => void running.set(sid, (running.get(sid) ?? new Set()).add(ac));
  const ends = (sid: string, ac: AbortController): void => {
    const all = running.get(sid);
    if (all?.delete(ac) && !all.size) running.delete(sid);
  };
  const reactions = new Map<string, Quoted[]>(); // session -> reactions not yet shown to IMPEX
  const steering = new Map<string, string[]>(); // session -> Michael's messages sent while it works (ADR-0095)
  const steerable = new Set<string>(); // sessions whose running task takes such messages (a Siri request does not)
  const endSteering = (sid: string): string[] => {
    steerable.delete(sid);
    const late = steering.get(sid) ?? [];
    steering.delete(sid);
    return late;
  };
  const remindersWidget = createRemindersWidget(app.config.dataDir, app.schedules, app.inbox);
  const web = new URL("./web/", import.meta.url);
  // Size and change time of every file the app loads: cheap, and different after any edit or deploy.
  const webVersion = (): string => {
    const h = crypto.createHash("sha1");
    for (const f of new Set(Object.values(STATIC_PAGES).map((s) => s.file))) {
      try { const st = fs.statSync(new URL(f, web)); h.update(`${f}:${st.size}:${st.mtimeMs};`); } catch { h.update(`${f}:-;`); }
    }
    return h.digest("hex").slice(0, 12);
  };
  // Read on each request: the files are tiny and local, and an edit shows up on the next reload.
  for (const f of Object.values(STATIC_PAGES)) fs.accessSync(new URL(f.file, web));
  const files = { get:(route: string) => {
    const known = STATIC_PAGES[route];
    if (!known) return undefined;
    const data = fs.readFileSync(new URL(known.file, web));
    const named = app.config.ownerName && /^text\/(?:html|javascript)/.test(known.type);
    return { type: known.type, data: named ? Buffer.from(pageFor(data.toString("utf8"), app.config.ownerName)) : data }; // bytes: their number is the length the browser is told
  } };
  const now = () => Date.now();
  // A wrong token is answered slowly once there have been many: guessing over a tunnel gets nowhere.
  let failures: number[] = [];
  let siri: { id: string; at: number } | undefined; // the conversation "Hey Siri, IMPEX" talks in

  /** Asks in the chat window, with this server's own time limit when the caller set one. */
  const approver = (session: string, signal: AbortSignal) => {
    const base = app.approvals.approver(session, signal);
    if (!opts.approvalTimeoutMs) return base;
    return (req: Parameters<typeof base>[0]) => {
      const asked = base(req);
      const timer = setTimeout(() => {
        for (const p of app.approvals.list()) if (p.session === session && p.tool === req.tool) app.approvals.answer(p.id, false);
      }, opts.approvalTimeoutMs);
      return asked.finally(() => clearTimeout(timer));
    };
  };

  /**
   * What he typed in the window, heard for his safeword (ADR-0404) before anything keeps it. `left`: what is still to do, undefined
   * when it is dealt with; `note`: what to tell him; `shown`: what his own message shows from now on, when the word was in it.
   */
  const hear = (text: string, session?: string, no?: unknown): { left?: string; note?: string; shown?: string } => {
    // The words that turn the guardrails off are no secret, so they count only from his window or phone (`no`: why this is neither, ADR-0478).
    const heard = app.safeword.hear(text, no && guardrailsCommand(text) ? "elsewhere" : "window", session);
    const said = heard.act?.();
    // The word alone also answers what this conversation asks him; with more words he may want something else instead.
    const asked = heard.alone && session && app.safeword.access.until() ? app.approvals.opened(session) : undefined;
    const note = [said, asked ? OPENED[asked] : ""].filter(Boolean).join(" ");
    return { ...(heard.act && !heard.text ? {} : { left: heard.text }), ...(note ? { note } : {}), ...(heard.secret ? { shown: heard.text || "••••••••" } : {}) };
  };
  /** Speech, and what another computer hands over: the word is only taken out. */
  const strip = (text: string): { left?: string; note?: string; shown?: string } => {
    const left = app.safeword.clean(text);
    return left === text ? { left } : { ...(left ? { left } : {}), note: BY_VOICE, shown: left || "••••••••" };
  };
  /** The same for the other boxes of the window that are kept: a title, a reminder, a reason. */
  const unsaid = <T,>(v: T): T => (typeof v === "string" ? app.safeword.clean(v) : Array.isArray(v) ? v.map(unsaid)
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unsaid(x)])) : v) as T;

  /** No answer of the window repeats his safeword, wherever it stood (ADR-0404). */
  const send = (res: http.ServerResponse, status: number, data: unknown) => sendJson(res, status, redactValue(data, app.safeword.hide));

  function state(): unknown {
    const plan = app.modelPlan();
    const health = app.router.providerStatus();
    const spent = app.usage.todaySpentUsd();
    const s = app.settings.get();
    const next = app.models().find((model) => model.next);
    return {
      providers: app.providers.map((p) => ({ id: p, name: PROVIDER_NAMES[p], health: health[p] ?? "ok" })),
      model: next?.model ?? null,
      // The model that answers the next request as things stand (ADR-0031).
      current: next ? { provider: next.provider, name: next.providerName, model: next.model } : null,
      autonomy: app.autonomy(),
      autonomyFromEnv: app.config.autonomy,
      /** "off": his no-guardrails setting (ADR-0478). */
      guardrails: app.guardrails.off() ? "off" : "on",
      /** Until when his safeword keeps full access open (ms), or null (ADR-0404). */
      fullAccess: app.safeword.access.until() ?? null,
      budget: { spentUsd: spent, dailyUsd: app.config.dailyBudgetUsd, left: plan.budgetLeft },
      voice: { transcribe: app.voice.canTranscribe(), speech: app.voice.speechEngine() ?? null, problem: app.voice.speechProblem() ?? null, chunk: MAX_SPEAK_CHARS },
      vision: app.router.canSee(),
      pcControl: app.tools.groups().some((g) => g.name === "pc"),
      email: Boolean(app.gmail),
      selfImprove: app.config.selfImprove,
      channels: app.notifier.channels(),
      settings: s,
      personalitySettings: true,
      counts: {
        memory: app.memory.current().length, skills: app.skills.list().length, lessons: app.insights.list().length,
        schedules: app.schedule.list().length, goals: app.goals.list().filter((g) => g.status === "active" || g.status === "blocked").length, workflows: app.workflows.list().length,
        connections: app.connections.list().length, tools: app.tools.specs().length,
      },
      inbox: app.inbox.latestId(),
      report: statusReport(app),
    };
  }

  async function overview(): Promise<unknown> {
    // Every job, wherever it is kept: on the PC a job moves to the server, so the PC's own list is not the whole
    // picture (the Automations panel read only that list and offered a running preset again, making duplicates).
    let schedules: Array<{ id: string; objective: string; next: string; repeat: string; quiet: boolean }>;
    try {
      schedules = (await app.schedules.jobs()).jobs.map((j) => ({ id: j.id, objective: j.objective, next: j.nextRunAt, repeat: describeRepeat(j), quiet: Boolean(j.quiet) }));
    } catch {
      schedules = app.schedule.list().map((j) => ({ id: j.id, objective: j.objective, next: j.nextRunAt, repeat: describeRepeat(j), quiet: Boolean(j.quiet) }));
    }
    return {
      goals: app.goals.list().slice(0, 30),
      workflows: app.workflows.list(),
      schedules,
      memory: app.memory.current().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 100),
      skills: app.skills.list().map((s) => ({ name: s.name, description: s.description, steps: s.steps, uses: s.uses, wins: s.wins ?? 0, fails: s.fails ?? 0 })),
      lessons: app.insights.list().slice(0, 150),
      failures: app.experience.lessons(20),
      connections: app.connections.list(),
      accounts: app.accounts.list(),
      catalog: [{ ...GOOGLE_CONNECTOR, open: false }, ...CATALOG.map((c) => ({ id: c.id, title: c.title, about: c.about, open: Boolean(c.open), keySetup: Boolean(c.keySetup), url: c.url }))],
      tools: app.customTools?.list() ?? [],
      groups: app.tools.groups().map((g) => ({ name: g.name, description: g.description, tools: g.tools.length })),
      folders: { workspace: path.resolve("workspace"), data: path.resolve(app.config.dataDir) }, // where a goal's file and the notification history are (E-1024)
      tasks: app.recentTasks(25).map((t) => ({ id: t.id, session: t.sessionId, objective: t.objective.slice(0, 200), status: t.status, at: t.startedAt, steps: t.steps.length, costUsd: t.costUsd, unfinished: isUnfinished(t) })),
    };
  }


  const receiptFile = path.join(app.config.dataDir, "photon-receipts.sqlite");
  const photon = createPhotonConnector(app.vault, photonReceipts(receiptFile), undefined, undefined, (text) => app.safeword.hear(text, "imessage"));
  const photonChannel = startPhotonChannel(app, photon, receiptFile, undefined, { welcome: true });
  // Once his phone is connected a first safeword is chosen there, where no program on a computer can type (ADR-0404).
  const hisPhone = () => { try { if (photon.pairedAt() !== undefined) app.safeword.line(); } catch { /* the channel says what is wrong */ } };
  hisPhone();
  app.vault.onUnlock(hisPhone);
  // What he texts in his linked iMessage chat, once he switched that on from the phone (ADR-0519).
  const appChat = startAppChat(app);
  const callRoutes = createCallRoutes({ desk: app.calls, voice: app.voice, readBody, logger: app.logger });
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const route = url.pathname;
      // web: a fingerprint of the app's files, so an open window (PC app, browser, phone) reloads itself when they change.
      if (req.method === "POST" && route === "/photon/webhook") {
        let bytes: Buffer;
        try { bytes = await readBody(req, 256 * 1024); }
        catch { res.writeHead(413).end(); return; }
        let status: number;
        try { status = photon.ingest(bytes, req.headers); }
        catch { app.logger.warn("photon_webhook_storage_failure"); status = 503; }
        res.writeHead(status, { "cache-control": "no-store" }).end();
        if (status === 204) { hisPhone(); void photonChannel.kick(); }
        return;
      }
      // A service posting an event to a watch-only webhook (ADR-0186): the secret in the address is the credential. 404 for a wrong id or secret.
      const hook = req.method === "POST" ? /^\/hook\/observer\/([a-z0-9][a-z0-9-]{1,39})\/([A-Za-z0-9_-]{16,64})$/.exec(route) : null;
      if (hook) {
        let bytes: Buffer;
        try { bytes = await readBody(req, 64 * 1024); }
        catch { res.writeHead(413).end(); return; }
        const outcome = app.observer.ingest(hook[1]!, hook[2]!, bytes, String(req.headers["content-type"] ?? ""));
        res.writeHead(outcome === "ok" ? 204 : outcome === "limited" ? 429 : 404, { "cache-control": "no-store" }).end();
        return;
      }
      if ((req.method === "GET" || req.method === "HEAD") && route === "/health") return send(res, 200, { ok: true, providers: app.providers, web: webVersion() });
      // Websites IMPEX published (ADR-0071): public, sandboxed, no sign-in.
      if ((req.method === "GET" || req.method === "HEAD") && route.startsWith("/sites/")) {
        if (serveSite(path.join(app.config.dataDir, "sites"), route, res)) return;
        return send(res, 404, { error: "No such page." });
      }
      // E-449: the window, the API, sign-in and the OAuth callback answer only to this machine's names and the configured
      // ones (DNS rebinding). The webhooks, health and published sites above are checked by their own secret or are public.
      if (!hostAllowed(req.headers.host, hosts)) {
        app.logger.warn("http_host_refused", { host: hostName(String(req.headers.host ?? "")).slice(0, 80) });
        return send(res, 421, { error: `This IMPEX does not answer to the name ${hostName(String(req.headers.host ?? "")).slice(0, 80) || "(none)"}. If it is yours, add it to IMPEX_HTTP_HOSTS in .env and restart.` });
      }
      if (!trust && !warnedProxy && LOOPBACK_PEER.test(req.socket.remoteAddress ?? "") && (req.headers["x-forwarded-for"] || req.headers["cf-connecting-ip"])) {
        // A proxy on this machine forwards requests but none is trusted: every sign-in try then counts against one
        // shared 127.0.0.1 lock-out (E-449). Said once per start; npm run doctor says it too when IMPEX_PUBLIC_URL is set.
        warnedProxy = true;
        app.logger.warn("proxy_not_trusted", { hint: "set IMPEX_TRUST_PROXY=xff (Caddy, nginx) or cloudflare (cloudflared)" });
      }
      // A live call opened from iMessage (ADR-0320): its own one-time key and cookie, no IMPEX sign-in.
      if (await callRoutes(req, res, url)) return;
      const file = req.method === "GET" || req.method === "HEAD" ? files.get(route) : undefined; // HEAD: uptime checks (GitHub 256)
      if (file) {
        res.writeHead(200, { "content-type": file.type, "content-length": file.data.length, "cache-control": "no-store", "x-frame-options": "DENY", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "content-security-policy": CSP });
        return void res.end(file.data);
      }
      if (req.method === "GET" && (route === "/oauth/callback" || route === GOOGLE_CALLBACK)) {
        const state = url.searchParams.get("state") ?? "";
        const code = url.searchParams.get("code") ?? undefined;
        const error = url.searchParams.get("error") ?? undefined;
        const google = route === GOOGLE_CALLBACK;
        const r = google ? await app.connectionSetup.finishGoogle(state, error ? undefined : code) : await app.connections.finishSignIn(state, code, error);
        if (google ? r.ok : "name" in r && r.name) void app.inbox.add({ kind: r.ok ? "message" : "alert", title: "Connections", text: r.message });
        res.writeHead(r.ok ? 200 : 400, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" });
        return void res.end(page(r.ok ? "Connected" : "Not connected", esc(r.message)));
      }
      if (!route.startsWith("/v1/")) return send(res, 404, { error: "Not found." });

      // Sign-in (ADR-0046): Michael's email and password, checked against a scrypt hash in .env, hand this browser
      // the API key once; it is remembered there. Five wrong tries lock sign-in for 15 minutes.
      if (route === "/v1/login" && req.method === "POST") {
        const who = clientKey(req, trust);
        const gate = loginGuard.check(who);
        if (!gate.ok) return send(res, gate.status, { error: gate.error });
        let body: { email?: unknown; password?: unknown } = {};
        try {
          body = JSON.parse((await readBody(req, 4096)).toString("utf8")) as typeof body;
        } catch { /* empty */ }
        if (await checkLogin(String(body.email ?? ""), String(body.password ?? ""))) { loginGuard.succeeded(who); return send(res, 200, { token: opts.token }); }
        loginGuard.failed(who);
        app.logger.warn("login_failed", {}); // never the email or password tried
        await new Promise((r) => setTimeout(r, 800));
        return send(res, 401, { error: process.env.IMPEX_LOGIN_HASH ? "Wrong email or password." : "Sign-in with a password is not set up on this IMPEX." });
      }

      const auth = req.headers.authorization ?? "";
      if (route === "/v1/widget/reminders") {
        if (req.method !== "GET") return send(res, 405, { error: "The widget feed is read-only." });
        if (!remindersWidget.accepts(auth)) return send(res, 401, { error: "Pair the widget again in IMPEX." });
        try {
          return send(res, 200, await remindersWidget.read());
        } catch {
          return send(res, 503, { error: "Reminders are temporarily unavailable." });
        }
      }
      // A key pasted into a Siri Shortcut by hand may lose "Bearer", gain spaces or quotes, or come as a key header.
      const pasted = (s: string) => s.trim().replace(/^bearer\b\s*/i, "").replace(/^["'“”‘’\s]+|["'“”‘’\s]+$/g, "");
      const given = route === "/v1/ask" ? pasted(auth || String(req.headers["x-impex-key"] ?? "")) : /^bearer /i.test(auth) ? auth.slice(7) : "";
      if (!given || !sameToken(given, opts.token)) {
        if (route === "/v1/ask") {
          // What was wrong, without the key: Michael's Shortcut can then be fixed from the log.
          app.logger.warn("siri_unauthorized", { header: auth ? "authorization" : req.headers["x-impex-key"] ? "x-impex-key" : "none", length: given.length, want: opts.token.length, scheme: /^(bearer|basic)\s/i.test(auth) ? auth.split(/\s/)[0]!.toLowerCase() : auth ? "other" : "" }); // never a piece of the key itself (E-436)
        }
        failures = failures.filter((t) => now() - t < 60_000);
        failures.push(now());
        if (failures.length > 20) await new Promise((r) => setTimeout(r, 1500));
        if (route === "/v1/ask") {
          res.writeHead(401, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
          return void res.end(given ? "The key in the shortcut is wrong. Copy it again from IMPEX." : "The shortcut has no key. Add the Authorization header with your key from IMPEX.");
        }
        return send(res, 401, { error: "Unauthorized." });
      }
      const get = req.method === "GET";
      const post = req.method === "POST";
      // The code is right. Is it Michael, in his window or on his phone, or only somebody on this computer who has read the code (ADR-0408)?
      const from = who.of(req);
      if (who.stale(req)) res.setHeader(PROOF_NOTE, "unknown");
      const notHis = who.refusal(req, req.method ?? "", route);
      if (notHis) {
        app.logger.warn("not_his_window", { route, method: req.method ?? "" });
        if (route !== "/v1/ask") return send(res, notHis.status, { error: notHis.error });
        res.writeHead(notHis.status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
        return void res.end(notHis.error);
      }
      const windowSeen = () => { if (from !== "address" || !who.strict()) app.windowSeen(); }; // a program that looks is not him at the window
      if (route === "/v1/window" && post) return from === "window" || who.introduce() ? send(res, 202, { ok: true }) : send(res, 409, { error: "There is no IMPEX window on this computer." });
      const artifact = get ? ARTIFACT_PATH.exec(route) : null;
      if (artifact) {
        const file = readArtifact(app.config.dataDir, artifact[1]!);
        if (!file) return send(res, 404, { error: "Artifact not found." });
        res.writeHead(200, {
          "content-type": file.contentType,
          "content-disposition": downloadHeader(file.name),
          "content-length": file.bytes.length,
          "cache-control": "private, no-store",
          "x-content-type-options": "nosniff",
        });
        return void res.end(file.bytes);
      }
      if (route === "/v1/widget/pairing") {
        if (get) return send(res, 200, { paired: remindersWidget.isPaired() });
        if (post) return send(res, 200, { key: remindersWidget.pair() });
        if (req.method === "DELETE") {
          remindersWidget.revoke();
          return send(res, 200, { paired: false });
        }
        return send(res, 405, { error: "Method not allowed." });
      }
      const json = async <T>(schema: z.ZodType<T>, hint: string, max = MAX_BODY): Promise<T | undefined> => {
        try {
          const p = schema.safeParse(parseBody(await readBody(req, max)));
          if (p.success) return p.data;
          send(res, 400, { error: p.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") });
        } catch (e) {
          if (e instanceof Error && e.message === "too large") send(res, 413, { error: `Body larger than ${max} bytes.` });
          else send(res, 400, { error: hint });
        }
        return undefined;
      };

      /** A conversation that cannot be opened: 404, or that its file is damaged, which is no reason to begin another without a word (GitHub 325). */
      const gone = (id: string, none: string) => app.sessions.damaged(id)
        ? send(res, 422, { error: "The saved file of this conversation is damaged, so IMPEX cannot open it. It was left as it is, in data/sessions. Start a new chat to go on." })
        : send(res, 404, { error: none });

      if (await diveRoutes(app.dive, req, res, route, { send, json })) return;
      if (route === "/v1/photon") {
        if (get) return send(res, 200, photon.status());
        if (req.method === "DELETE") {
          if (app.vault.state() !== "unlocked") return send(res, 409, { error: "Unlock the IMPEX vault first." });
          photon.disconnect();
          return send(res, 200, photon.status());
        }
        if (!post) return send(res, 405, { error: "Use GET, POST or DELETE." });
        const input = await json(photonSetup, "Enter the Photon project, owner phone, key and webhook secret.", 4096);
        if (!input) return;
        try { return send(res, 200, await photon.configure(input)); }
        catch (error) {
          return send(res, 400, { error: app.logger.redact(error instanceof Error ? error.message : "Photon setup failed.") });
        }
      }

      // His phone by iMessage (ADR-0519): link the number, check the code, test, disconnect. The number is shown masked only.
      if (route === "/v1/imessage" || route.startsWith("/v1/imessage/")) {
        const link = app.imessageLink;
        const view = (s: ReturnType<typeof link.status>) => ({ ...s, scheduled: app.schedule.list().filter((j) => reminderText(j) !== undefined).length });
        try {
          if (route === "/v1/imessage" && get) return send(res, 200, view(url.searchParams.get("fresh") === "1" ? await link.refresh() : link.status()));
          if (route === "/v1/imessage" && req.method === "DELETE") { await link.disconnect(); return send(res, 200, view(link.status())); }
          if (route === "/v1/imessage/link" && post) {
            const input = await json(z.object({ phone: z.string().min(7).max(30) }).strict(), "Enter your phone number.", 512);
            if (!input) return;
            return send(res, 200, { ...(await link.begin(input.phone)), status: view(link.status()) });
          }
          if (route === "/v1/imessage/test" && post) { const sent = await link.test(); return send(res, 200, { sent, status: view(link.status()) }); }
          return send(res, 404, { error: "Not found." });
        } catch (error) {
          return send(res, 400, { error: app.logger.redact(error instanceof Error ? error.message : "That did not work."), status: view(link.status()) });
        }
      }

      if (route === "/v1/state" && get) {
        windowSeen();
        return send(res, 200, state());
      }
      if (route === "/v1/connect/setup") {
        if (get) {
          const draft = app.connectionSetup.inspect(url.searchParams.get("id") ?? "");
          return send(res, draft ? 200 : 404, draft ?? { error: "This setup link expired. Ask IMPEX for a new one." });
        }
        if (!post) return send(res, 405, { error: "Use GET or POST." });
        const input = await json(setupInput, "Enter the connector setup details.", 32_768);
        if (!input) return;
        try {
          return send(res, 200, await app.connectionSetup.submit(input));
        } catch (e) {
          return send(res, 400, { error: app.logger.redact(e instanceof Error ? e.message : "Setup failed.") });
        }
      }
      if (route === "/v1/observe/setup") {
        if (get) {
          let draft;
          try { draft = app.observer.inspect(url.searchParams.get("id") ?? ""); } catch (e) { return send(res, 400, { error: app.logger.redact(e instanceof Error ? e.message : "Setup failed.") }); }
          return send(res, draft ? 200 : 404, draft ?? { error: "This setup link expired. Ask IMPEX for a new one." });
        }
        if (!post) return send(res, 405, { error: "Use GET or POST." });
        const input = await json(observeSubmit, "Enter the connection details.", 32_768);
        if (!input) return;
        try {
          return send(res, 200, await app.observer.submit(input));
        } catch (e) {
          return send(res, 400, { error: app.logger.redact(e instanceof Error ? e.message : "Setup failed.") });
        }
      }
      if (route === "/v1/inbox" && get) {
        windowSeen();
        const after = Number(url.searchParams.get("after"));
        return send(res, 200, { items: app.inbox.after(Number.isFinite(after) ? after : 0), latest: app.inbox.latestId() });
      }
      if (route === "/v1/overview" && get) return send(res, 200, await overview());
      // What IMPEX spent, by day, model and session, and whether the $0 rule held (ADR-0214).
      if (route === "/v1/costs" && get) {
        const asked = Number(url.searchParams.get("days"));
        const days = Number.isInteger(asked) && asked >= 1 && asked <= 90 ? asked : 7;
        return send(res, 200, costReport(readUsage(path.join(app.config.dataDir, "usage.jsonl")), { now: Date.now(), days, dailyBudgetUsd: app.config.dailyBudgetUsd, taskBudgetUsd: app.config.limits.maxCostUsd, paidServices: app.config.paidServices, claude: app.claude.line() }));
      }
      // Everything the owner's memory holds, notes the model no longer sees included, as a file to keep (ADR-0212).
      if (route === "/v1/memory/export" && get) {
        const at = Date.now();
        res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "content-disposition": `attachment; filename="impex-memory-${new Date(at).toISOString().slice(0, 10)}.json"` });
        return void res.end(JSON.stringify(exportMemory(app.memory, at), null, 2));
      }
      // What ChatGPT, Claude or another assistant knew of him, from the Memory page (ADR-0503): the text to paste there, its answer, and undo.
      // Read by rule like the chat's; here the list needs no first line, since nothing else is pasted into that box.
      if (route === "/v1/memory/import") {
        if (get) return send(res, 200, { how: HOW_TO_BRING_HERE, prompt: BRING_PROMPT, undoable: app.bring.undoable() });
        if (!post) return send(res, 405, { error: "Use GET or POST." });
        const b = await json(memoryImport, 'Body must be JSON: {"text": "the other assistant\'s answer"} or {"undo": true}.', MAX_IMPORT_BODY);
        if (!b) return;
        if ("undo" in b) {
          const gone = app.bring.undo();
          return gone === undefined ? send(res, 409, { error: "There is no import to undo." }) : send(res, 200, { said: `Took out ${gone} note${gone === 1 ? "" : "s"} of the last import.`, removed: gone, undoable: 0 });
        }
        const r = app.bring.save(b.text, { loose: true })!;
        return send(res, 200, { said: r.said.replace(/ Say “undo the import”[^.]*\./, ""), saved: r.saved, known: r.known, left: r.left, undoable: app.bring.undoable() });
      }
      // What IMPEX and Dive studied and kept (ADR-0509): every note with what it has earned and where it came from; ?q= finds like the tool does.
      if (route === "/v1/knowledge" && get) {
        const k = app.knowledge, q = url.searchParams.get("q")?.trim();
        const notes = (q ? k.find(q, { limit: 20, includePrivate: true }).map((f) => f.item) : k.list().reverse()).slice(0, 500);
        return send(res, 200, { count: k.list().length, notes: notes.map((n) => ({ ...n, standing: k.standing(n), confidence: k.confidence(n), stale: k.stale(n) })) });
      }
      if (route.startsWith("/v1/knowledge/") && req.method === "DELETE") {
        const id = decodeURIComponent(route.slice("/v1/knowledge/".length));
        return app.knowledge.remove(id) ? send(res, 200, { removed: id }) : send(res, 404, { error: "There is no note with that id." });
      }
      // Backups of what IMPEX knows (GitHub 303, ADR-0419): the list, a new one, one as a file to keep, and putting one back at a restart.
      if (route === "/v1/backups" || route.startsWith("/v1/backups/")) {
        const place = { dataDir: app.config.dataDir, dir: app.config.backups.dir };
        const [id = "", act] = route.slice("/v1/backups/".length).split("/");
        try {
          if (!id && get) return send(res, 200, { daily: app.config.backups.daily, waiting: restoreWaiting(place.dataDir), backups: listBackups(place) });
          if (!id && post) return send(res, 201, { ok: true, backup: await createBackup({ ...place, kind: "asked" }) });
          const b = listBackups(place).find((x) => x.id === id);
          if (!b) return send(res, 404, { error: "There is no such backup." });
          if (!act && get) {
            const file = fs.createReadStream(backupFile(place, b));
            res.writeHead(200, { "content-type": "application/gzip", "content-length": b.bytes, "cache-control": "no-store", "content-disposition": `attachment; filename="impex-backup-${b.id}.tar.gz"` });
            file.on("error", () => res.destroy());
            return void file.pipe(res);
          }
          if (act === "restore" && post) {
            if (!(await json(z.object({ confirm: z.literal(true) }).strict(), 'This replaces what IMPEX knows now. Send {"confirm": true}.'))) return;
            await prepareRestore({ ...place, backup: b });
            const started = app.restart("Restarted to put back a backup.");
            return send(res, 200, { ok: true, message: started ? await started : "Ready. It is put back the next time IMPEX starts: close it and open it again." });
          }
          return send(res, 405, { error: "Use GET or POST." });
        } catch (e) { return send(res, 409, { error: (e as Error).message }); }
      }
      // The Scheduled panel (2026-11-26): every reminder, repeating task and watch, wherever it is kept (on the PC: the
      // server's schedule, so it runs while the PC is off), and adding or cancelling one.
      if (route === "/v1/schedules" && get) {
        const zone = localZone();
        try {
          const r = await app.schedules.jobs();
          return send(res, 200, {
            zone, server: r.server, remote: app.schedules.remote,
            sentReminders: remindersWidget.recentlySent(),
            jobs: r.jobs.map((j) => ({
              id: j.id, where: j.where,
              kind: j.trigger ? "trigger" : reminderText(j) ? "reminder" : j.quiet ? "watch" : "task",
              text: reminderText(j) ?? j.objective,
              next: j.nextRunAt, nextLocal: localWhen(Date.parse(j.nextRunAt), zone),
              repeat: describeRepeat(j), ...(j.cron ? { cron: j.cron } : {}),
              ...(j.trigger ? { trigger: describeTrigger(j.trigger) } : {}),
              ...(j.lastResult ? { last: j.lastResult.slice(0, 200) } : {}),
            })),
          });
        } catch (e) {
          return send(res, 502, { error: e instanceof Error ? e.message : String(e) });
        }
      }
      if (route === "/v1/schedules/reminders/done" && post) {
        const input = await json(reminderDone, "Send {id}.", 8_000);
        if (!input) return;
        if (!remindersWidget.markDone(input.id)) return send(res, 404, { error: "No such sent reminder." });
        return send(res, 200, { ok: true });
      }
      if ((route === "/v1/schedules" || route === "/v1/schedules/cancel") && post) {
        const cancel = route.endsWith("/cancel");
        const m: unknown = cancel ? await json(scheduleCancel, "Send {id}.", 8_000) : await json(scheduleAdd, "Send {message or objective, and in_seconds, at, cron, repeat or every_minutes}.", 8_000);
        if (!m) return;
        try {
          const text = await app.schedules.tool(cancel ? "cancel_schedule" : "schedule_task", unsaid(m), { signal: AbortSignal.timeout(60_000), now, fetch: globalThis.fetch });
          return send(res, 200, { ok: true, text });
        } catch (e) {
          return send(res, 400, { error: e instanceof Error ? e.message : String(e) });
        }
      }
      if (route === "/v1/wake" && get) {
        return send(res, 200, { count: 0, offline: false });
      }
      if (route === "/v1/wallpaper" && get) {
        // The desktop wallpaper, for the window's glass look (ADR-0027). Windows keeps a copy here.
        const file = opts.wallpaper ?? (process.platform === "win32" && process.env.APPDATA ? `${process.env.APPDATA}\\Microsoft\\Windows\\Themes\\TranscodedWallpaper` : "");
        try {
          if (!file || fs.statSync(file).size > 30 * 1024 * 1024) throw new Error("none");
          const data = fs.readFileSync(file);
          const type = data[0] === 0x89 ? "image/png" : data[0] === 0x42 ? "image/bmp" : "image/jpeg";
          res.writeHead(200, { "content-type": type, "cache-control": "private, max-age=300" });
          return void res.end(data);
        } catch {
          return send(res, 404, { error: "No wallpaper picture." });
        }
      }
      if (route === "/v1/sessions" && get) {
        const q = url.searchParams.get("q")?.slice(0, 200) ?? "";
        const asked = url.searchParams.get("limit"), limit = asked === null ? 60 : Number(asked);
        if (!Number.isInteger(limit) || limit < 1 || limit > 5000) return send(res, 400, { error: "limit is a number from 1 to 5000." });
        const sessions = q ? app.sessions.search(q, limit + 1) : app.sessions.list(limit + 1, { archived: url.searchParams.get("archived") === "1" });
        return send(res, 200, { sessions: sessions.slice(0, limit).map((s) => ({ ...s, busy: running.has(s.id) })), ...(sessions.length > limit ? { more: true } : {}) }); // GitHub 258: there are older ones
      }
      // What IMPEX did, from its own records (GitHub 304).
      if (route === "/v1/activity" && get) {
        const p = (name: string) => url.searchParams.get(name)?.slice(0, 100) || undefined, kind = p("kind"), limit = Number(p("limit") ?? 50);
        if ((kind && !(KINDS as readonly string[]).includes(kind)) || !Number.isInteger(limit) || limit < 1 || limit > 500) return send(res, 400, { error: `kind is one of ${KINDS.join(", ")}; limit is a number from 1 to 500.` });
        const r = app.activity.find({ since: p("since"), until: p("until"), kind: kind as Kind | undefined, query: p("q"), limit });
        return r ? send(res, 200, r) : send(res, 400, { error: "since and until are today, yesterday, this week, last week or a date like 2026-12-24." });
      }
      // The deleted ones and bringing one back (GitHub 301).
      if (route === "/v1/sessions/deleted" && get) return send(res, 200, { sessions: app.sessions.deleted(60) });
      if (route === "/v1/sessions/deleted" && post) {
        const b = await json(z.object({ action: z.literal("restore"), key: z.string().regex(/^[\w-]{1,200}$/) }).strict(), 'Body must be JSON: {"action": "restore", "key": "..."}, with a key from the list of deleted conversations.', 4096);
        if (!b) return;
        const r = app.sessions.restore(b.key);
        return r === "unknown" ? send(res, 404, { error: "There is no such deleted conversation." })
          : r === "damaged" ? send(res, 422, { error: "The saved file of this conversation is damaged, so it cannot come back. It was left as it is." })
          : r === "taken" ? send(res, 409, { error: "This conversation is there already. Nothing was changed." })
          : send(res, 200, { ok: true, session: r.id, title: r.title });
      }
      // Michael's own changes to a conversation (ADR-0095): rename, fork, archive, bring back, delete.
      if (route.startsWith("/v1/sessions/") && post) {
        const id = route.slice("/v1/sessions/".length);
        const b = await json(sessionChange, "Body must be JSON: action is one of rename, fork, archive, unarchive, delete.", 4096);
        if (!b) return;
        const { action, title = "" } = b;
        if (action === "rename" && !hasInk(title)) return send(res, 400, { error: "Give a title." });
        if ((action === "delete" || action === "archive") && running.has(id)) return send(res, 409, { error: "IMPEX is working in this conversation. Stop it first." });
        if (action !== "delete" && !app.sessions.load(id)) return gone(id, "No such conversation.");
        if (action === "fork") {
          const forked = app.sessions.fork(id, app.orchestrator.createSession().id);
          return forked ? send(res, 200, { ok: true, session: forked.id, title: forked.title }) : send(res, 500, { error: "Could not fork it." });
        }
        const ok = action === "rename" ? app.sessions.rename(id, app.safeword.clean(title))
          : action === "delete" ? app.sessions.remove(id)
          : app.sessions.archive(id, action === "archive");
        if (ok && action === "delete") app.processes?.stopOwner(id, "its conversation was deleted"); // nothing left running for a conversation that is gone
        return ok ? send(res, 200, { ok: true, ...(action === "delete" ? { key: app.sessions.deleted(5).find((s) => s.id === id)?.key } : {}) }) : action === "delete" ? send(res, 404, { error: "No such conversation." }) : send(res, 400, { error: action === "rename" ? "Give a title." : "Could not do that." });
      }
      // Notifications on this browser (ADR-0045): the key to subscribe with, the subscription, and a test.
      if (route === "/v1/push/key" && get) return send(res, 200, { key: app.webPush.publicKey, devices: app.webPush.count() });
      if (route === "/v1/push/subscribe" && post) {
        try {
          app.webPush.subscribe(JSON.parse((await readBody(req)).toString("utf8")) as never);
        } catch (e) {
          return send(res, 400, { error: e instanceof Error ? e.message : String(e) });
        }
        return send(res, 200, { ok: true, devices: app.webPush.count() });
      }
      if (route.startsWith("/v1/push/message/") && get) {
        const m = app.webPush.message(route.slice("/v1/push/message/".length));
        return m ? send(res, 200, m) : send(res, 404, { error: "That notification is no longer kept." });
      }
      if (route === "/v1/push/test" && post) {
        const r = await app.webPush.send("IMPEX", "Notifications are on. I'll tell you here when I finish something or need you.");
        return send(res, 200, r);
      }
      // The console (ADR-0044): the newest lines of data/log.jsonl, already redacted when written.
      if (route === "/v1/logs" && get) {
        const q = new URL(req.url ?? "/", "http://x").searchParams;
        const since = q.get("since") ?? "";
        const file = path.join(app.config.dataDir, "log.jsonl");
        let lines: unknown[] = [];
        try {
          const size = fs.statSync(file).size;
          const fd = fs.openSync(file, "r");
          const len = Math.min(size, 768 * 1024);
          const buf = Buffer.alloc(len);
          fs.readSync(fd, buf, 0, len, size - len);
          fs.closeSync(fd);
          lines = buf.toString("utf8").split("\n").slice(size > len ? 1 : 0).filter(Boolean)
            .map((l) => { try { return JSON.parse(l) as { ts?: string }; } catch { return undefined; } })
            .filter((l): l is { ts?: string } => Boolean(l) && (!since || String(l!.ts ?? "") > since))
            .slice(-Math.min(1000, Number(q.get("limit")) || 400));
        } catch { /* no log yet */ }
        return send(res, 200, { lines });
      }
      if (route === "/v1/prompts") {
        if (get) return send(res, 200, { prompts: app.prompts.open() });
        if (!post) return send(res, 405, { error: "Use GET or POST." });
        const b = await json(promptAnswer, "Not JSON.", 8192);
        if (!b) return;
        return send(res, 200, { ok: app.prompts.answer(b.id, (b.answer ?? "").slice(0, 2000)) });
      }
      if (route === "/v1/react" && post) {
        const b = await json(reactionTo, "Not JSON.", 4096);
        if (!b) return;
        const sid = b.session, emoji = b.emoji.trim().slice(0, 8), snippet = (b.snippet ?? "").replace(/\s+/g, " ").slice(0, 160);
        if (!hasInk(emoji)) return send(res, 400, { error: "session and emoji are needed." });
        if (!running.has(sid) && !app.sessions.load(sid)) return gone(sid, "No such conversation.");
        const list = reactions.get(sid) ?? [];
        list.push({ reaction: emoji, ...(snippet ? { said: snippet } : {}) });
        reactions.set(sid, list.slice(-5));
        return send(res, 200, { ok: true });
      }
      // A file a phone job's report named, for the server to put in Michael's chat (ADR-0181).
      if (route === "/v1/pc/file" && post) {
        let want = "";
        try { want = String((JSON.parse((await readBody(req, 4096)).toString("utf8")) as { path?: unknown }).path ?? ""); } catch { /* none */ }
        const got = await phoneFiles.take(want);
        if (got.status !== 200) return send(res, got.status, { error: got.error });
        res.writeHead(200, { "content-type": "application/octet-stream", "content-length": got.bytes.length, "cache-control": "no-store" });
        res.end(got.bytes);
        return;
      }
      // A review of a conversation the server's IMPEX had, sent over the bridge so the executive controller on this PC can read it (ADR-0185).
      if (route === "/v1/session-findings" && post) {
        if (!app.sessionLog) return send(res, 404, { error: "The conversation review is off here." });
        let body: unknown;
        try { body = JSON.parse((await readBody(req, 128 * 1024)).toString("utf8")); } catch { return send(res, 400, { error: "Not JSON." }); }
        const got = acceptRemoteReview(app.sessionLog.dir, body, new Date().toISOString());
        return got.ok ? send(res, 200, got) : send(res, 400, got);
      }
      // The emergency stop (ADR-0200): GET its state; POST {on: true, reason?} stops everything that changes anything and ends
      // what is running, POST {on: false} lifts it. Michael's own switch: no tool reaches it, so no model can lift it.
      if (route === "/v1/ops" && get) return send(res, 200, opsSnapshot(app));
      if (route === "/v1/halt") {
        if (get) return send(res, 200, app.halt.get());
        if (!post) return send(res, 405, { error: "Use GET to read it, POST {on, reason} to change it." });
        let b: { on?: unknown; reason?: unknown } = {};
        try { b = JSON.parse((await readBody(req, 4096)).toString("utf8")) as typeof b; } catch { return send(res, 400, { error: "Not JSON." }); }
        if (typeof b.on !== "boolean") return send(res, 400, { error: "Send {\"on\": true} or {\"on\": false}." });
        if (!b.on) {
          const no = who.order(req);
          if (no) return send(res, no.status, { error: no.error });
          app.logger.warn("halt_lifted", { by: "http" });
          return send(res, 200, app.halt.resume("http"));
        }
        const state = app.halt.halt(typeof b.reason === "string" ? app.safeword.clean(b.reason) : "", "http");
        app.logger.warn("halt_on", { by: "http", reason: app.logger.redact(state.reason ?? "") });
        let ended = 0;
        for (const all of [...running.values()]) for (const ac of [...all]) { ac.abort(); ended++; }
        app.processes?.stopAll("Michael's emergency stop");
        return send(res, 200, { ...state, ended });
      }
      // Between his two computers (ADR-0404). It never opens anything: a number for the proof of one job, his "close full access" on the
      // phone (`ago`: how long since, so that what he opened here afterwards stays), and that there is something new to fetch.
      if (route === "/v1/full-access") {
        if (get) return send(res, 200, { open: app.safeword.access.until() !== undefined, nonce: app.safeword.challenge() });
        if (!post) return send(res, 405, { error: "Use GET or POST." });
        const b = await json(fullAccessNews, 'Body must be JSON: {"open": false} or {"changed": true}.');
        if (!b) return;
        if ("changed" in b) return send(res, 200, { fetching: app.safeword.refresh() });
        const was = app.safeword.access.close(b.ago === undefined ? undefined : now() - b.ago);
        return send(res, 200, { open: app.safeword.access.until() !== undefined, was });
      }
      if (route === "/v1/stop" && post) {
        const b = await json(stopWhat, "Not JSON.", 4096); // "stopped: false" to a request that could not be read said that nothing was running (GitHub 263)
        if (!b) return;
        const sid = b.session, a = running.get(sid);
        for (const ac of [...(a ?? [])]) ac.abort(); // what waits behind it too: he stops the conversation, and his words stay in it
        // A task that waits to be carried on after a restart or a sign-in is stopped too (ADR-0301, ADR-0514).
        const waiting = !a ? app.resumes?.cancel(sid) ?? app.goOn?.cancel(sid) : undefined;
        // Stop ends what the task started in the background too (ADR-0095).
        const processes = app.processes?.stopOwner(sid) ?? 0;
        return send(res, 200, { stopped: Boolean(a) || waiting !== undefined, processes });
      }
      // A message for a conversation IMPEX is working on (ADR-0095): it joins the running task at its next step.
      if (route === "/v1/steer" && post) {
        const b = await json(steerWith, "Not JSON.", 64 * 1024);
        if (!b) return;
        const sid = b.session, text = b.text.trim().slice(0, 20_000);
        if (!hasInk(text)) return send(res, 400, { error: "session and text are needed." });
        if (!onlyStops(text) && await app.hands.justNow()) return send(res, 409, { error: TYPED_MYSELF });
        const { left, ...rest } = hear(text, sid, who.money(req));
        const told = { ...rest, ...(left !== text ? { text: left ?? "" } : {}) };
        if (left === undefined) return send(res, 200, { steered: true, ...told });
        if (!steerable.has(sid) || (app.claude.status().state === "on" && who.money(req))) return send(res, 200, { steered: false, ...told }); // nothing running that would read it: the window sends it as a message
        const list = steering.get(sid) ?? [];
        if (list.length >= 20) return send(res, 429, { error: "Too many messages are waiting for this task." });
        list.push(left);
        steering.set(sid, list);
        return send(res, 200, { steered: true, ...told });
      }
      if (route.startsWith("/v1/sessions/") && get) {
        const id = route.slice("/v1/sessions/".length), s = app.sessions.load(id) ?? (running.has(id) ? { id, messages: [] } : undefined); // its first answer is on the way (GitHub 244)
        if (!s) return gone(id, "No such conversation.");
        const busy = running.has(s.id);
        // What Michael and IMPEX said; tool traffic and IMPEX's notes to itself are left out.
        const messages = shownMessages(s.messages).map((m) => ({ role: m.role, text: m.role === "user" && m.text.startsWith(STEER_PREFIX) ? m.text.slice(STEER_PREFIX.length) : m.text, ...(m.at ? { at: m.at } : {}) }));
        return send(res, 200, { id: s.id, messages, busy });
      }
      // This machine's measured specs, for the other IMPEX (the server asks the PC through the bridge, ADR-0097).
      if (route === "/v1/machine") {
        if (!get) return send(res, 405, { error: "Use GET." });
        return send(res, 200, app.machines.here());
      }
      // Where work runs: both machines, the advice and Michael's setting, for the Settings page (ADR-0097).
      if (route === "/v1/execution") {
        if (!get) return send(res, 405, { error: "Use GET; change the setting with POST /v1/settings {executionMode}." });
        const seen = await app.machines.seen(url.searchParams.get("recheck") === "1");
        const mode = app.settings.get().executionMode ?? "both";
        return send(res, 200, { mode, here: app.machines.place(), machines: seen, report: executionReport(mode, app.machines.place(), seen) });
      }
      if (route === "/v1/settings") {
        if (get) return send(res, 200, { settings: app.settings.get(), autonomy: app.autonomy(), levels: AUTONOMY_LEVELS, ...(app.config.ownerName ? { ownChoice: true } : {}) });
        if (!post) return send(res, 405, { error: "Use GET or POST." });
        const patch = await json(z.record(z.string(), z.unknown()), "Body must be a JSON object of settings.");
        if (!patch) return;
        try {
          const { guardrails, relayed, guardrailsOwed: _own, ...rest } = patch;
          if (guardrails !== undefined) {
            if (guardrails !== "off" && guardrails !== "on" && guardrails !== null) return send(res, 400, { error: 'guardrails: "on" or "off".' });
            const no = guardrails === "off" ? who.money(req) : undefined;
            if (no) return send(res, no.status, { error: no.status === 409 ? no.error : WHERE });
            if (guardrails === "off" && relayed !== true && await app.hands.justNow()) return send(res, 409, { error: TYPED_MYSELF });
          }
          const settings = app.settings.set(unsaid(rest));
          if (guardrails !== undefined) app.guardrails.set(guardrails === "off", relayed === true);
          if ("autonomy" in patch) app.logger.warn("autonomy_changed", { level: app.autonomy() });
          if ("privateRouting" in patch) app.logger.warn("private_routing_changed", { mode: settings.privateRouting ?? "strict" });
          return send(res, 200, guardrails === undefined ? { settings, autonomy: app.autonomy() } : { settings: app.settings.get(), autonomy: app.autonomy(), guardrails: app.guardrails.off() ? "off" : "on" });
        } catch (e) {
          return send(res, 400, { error: e instanceof Error ? e.message : String(e) });
        }
      }
      // Michael's own restart button (ADR-0029): the same hand-over IMPEX uses after changing its code.
      if (route === "/v1/business" || route.startsWith("/v1/business/")) {
        let body: unknown;
        if (post) {
          body = await json(z.record(z.string(), z.unknown()), "Send JSON.", 6 * 1024 * 1024);
          if (!body) return;
        }
        const r = await businessApi({
          os: app.businessOs, providers: app.businessProviders, copy: Boolean(app.config.ownerName),
          setSecret: (name, value) => { if (app.vault.state() !== "unlocked") throw new Error("Unlock the vault first (in the IMPEX window)."); app.vault.put(name, value); },
          ...(process.env.IMPEX_BUSINESS_OS === "on" ? { runNow: () => businessRuntime(app).tick() } : {}),
        }, route, req.method ?? "GET", body);
        return send(res, r.status, r.data);
      }
      if (route === "/v1/restart") {
        if (!post) return send(res, 405, { error: "Use POST." });
        const started = app.restart("Restarted from the window.");
        if (!started) return send(res, 409, { error: "IMPEX cannot restart itself in this mode. Close it and start it again from the desktop icon." });
        return send(res, 200, { ok: true, message: await started });
      }
      // The models IMPEX thinks with (ADR-0028): the rotation with what was learned about each, and adding a free provider's key.
      if (route === "/v1/models" && get) {
        return send(res, 200, { models: app.models(), providers: app.modelProviders(), openModels: app.openModels(), maxWaitMin: Math.round(app.config.maxWaitMs / 60_000), switchAt: Math.round(app.config.switchAt * 100), keyless: app.config.keyless, privateRouting: app.settings.get().privateRouting ?? "strict" });
      }
      // What works, what is missing and how sure we are (ADR-0103). POST runs the live checks first (one small call per key).
      if (route === "/v1/status" && (get || post)) {
        if (post) await runChecks({ app });
        return send(res, 200, setupStatus(app));
      }
      // A setup chore IMPEX does itself on Michael's press (S-06): only with "apply": true; without it, what it would do.
      if (route === "/v1/status/fix") {
        if (!post) return send(res, 405, { error: "Use POST." });
        const b = await json(z.object({ id: z.enum(CHORE_IDS), apply: z.boolean().optional() }).strict(), 'Body must be JSON: {"id": "...", "apply": true}.');
        if (!b) return;
        const r = await fixFromApp(app, b.id, b.apply === true);
        return send(res, r.ok ? 200 : 409, r.ok ? r : { ...r, error: r.message });
      }
      if (route === "/v1/models/refresh" && post) {
        await app.discoverModels();
        return send(res, 200, { models: app.models(), providers: app.modelProviders() });
      }
      if (route === "/v1/models/key") {
        if (!post) return send(res, 405, { error: "Use POST." });
        const b = await json(z.union([z.object({ provider: z.string().min(2).max(30), key: z.string().min(8).max(500) }).strict(), z.object({ provider: z.literal("modelhost"), off: z.literal(true) }).strict()]), 'Body must be JSON: {"provider": "...", "key": "..."}.');
        if (!b) return;
        if ("off" in b) { const r = app.disconnectModelHost(); return send(res, r.ok ? 200 : 409, r); }
        const r = await app.addKey(b.provider, b.key); // the key itself is never sent back or logged
        return send(res, r.ok ? 200 : 400, r.ok ? { ok: true, models: r.models } : { error: r.error });
      }
      // The IMPEX account (ADR-0424). Only the desktop app's own window acts here: a program with the sign-in code could otherwise make an
      // account of its own and carry his information away in it. Passwords and codes are neither logged nor sent back.
      if (route === "/v1/account") {
        if (get) return send(res, 200, { ...(await app.account.status({ ask: from === "window" })), can: from === "window" });
        if (!post) return send(res, 405, { error: "Use GET or POST." });
        if (from !== "window") return who.stale(req) ? send(res, 409, { error: who.money(req)?.error ?? ACCOUNT_WINDOW }) : send(res, 403, { error: ACCOUNT_WINDOW });
        const b = await json(accountAct, 'Body must be JSON: {"action": "login", "name": "...", "password": "..."}.');
        if (!b) return;
        try {
          const done = b.action === "create" ? await app.account.create(b.name, b.password, { mix: b.mix })
            : b.action === "login" ? await app.account.login(b.name, b.password, { mix: b.mix })
            : b.action === "recover" ? await app.account.recover(b.name, b.code, b.password, { mix: b.mix })
            : b.action === "password" ? await app.account.changePassword(b.password, b.next)
            : b.action === "code" ? await app.account.newCode(b.password)
            : b.action === "logout" ? await app.account.logout()
            : b.action === "delete" ? await app.account.remove(b.password)
            : b.action === "save" ? await app.account.save()
            : b.action === "look" ? app.account.look(b.look) : app.account.later();
          return send(res, 200, { ok: true, ...(b.action === "look" ? {} : { ...(await app.account.status()), can: true }), ...(done ?? {}) });
        } catch (e) {
          const code = e instanceof AccountProblem ? e.code : undefined;
          return send(res, 400, { error: app.logger.redact(e instanceof Error ? e.message : String(e)), ...(code ? { code } : {}) });
        }
      }
      // The vault from the window (ADR-0374). No tool reaches this; the passphrase is neither logged nor sent back.
      if (route === "/v1/vault") {
        if (!post) return send(res, 405, { error: "Use POST." });
        const b = await json(z.object({ action: z.enum(["status", "create", "unlock", "lock", "remember", "forget"]), passphrase: z.string().max(500).default("") }).strict(), 'Body must be JSON: {"action": "unlock", "passphrase": "..."}.');
        if (!b) return;
        try {
          if (b.action === "create") app.vault.create(b.passphrase);
          else if (b.action === "unlock") { app.vault.unlock(b.passphrase); await app.activateVaultKeys(); }
          else if (b.action === "lock") app.vault.lock();
        } catch (e) { return send(res, 400, { error: app.logger.redact(e instanceof Error ? e.message : String(e)) }); }
        const r = await manageAction(app, { kind: "vault", action: b.action === "remember" || b.action === "forget" ? b.action : "status" }, now);
        return send(res, r.status, r.data);
      }
      if (route === "/v1/models/claude") {
        if (!get && !post) return send(res, 405, { error: "Use GET or POST." });
        // The one exception to $0 is the owner's, with his limits (ADR-0401): a copy that belongs to somebody else does not have it (ADR-0412).
        if (app.config.ownerName) return get ? send(res, 200, { state: "absent" }) : send(res, 403, { error: "This IMPEX works with free models only." });
        if (post) {
          const b = await json(claudeAct, 'Body must be JSON: {"action": "enter", "key": "...", "organization": "..."} or {"action": "on" | "off" | "remove"}.');
          if (!b) return;
          const no = b.action === "off" || b.action === "remove" ? undefined : who.money(req);
          if (no) return send(res, no.status, { error: no.error });
          if (b.action === "off") app.claude.turnOff();
          else if (b.action === "remove") app.claude.remove();
          else {
            const r = b.action === "enter" ? await app.claude.enter(b.key, b.organization) : await app.claude.turnOn();
            if (!r.ok) return send(res, 400, { error: r.error });
          }
        }
        return send(res, 200, app.claude.status());
      }
      if (route === "/v1/manage") {
        if (!post) return send(res, 405, { error: "Use POST." });
        const m = await json(manage, 'Body must be JSON: {"kind": "...", "action": "...", "id"?: "..."}.');
        if (!m) return;
        const r = await manageAction(app, unsaid(m), now, Boolean(who.money(req)));
        return send(res, r.status, r.data);
      }
      // IMPEX's own browser, live (ADR-0063): the current tab as a picture, and Michael's clicks and typing.
      if (route === "/v1/browser/frame" && get) {
        try {
          const f = await app.browser.frame();
          res.writeHead(200, { "content-type": "image/jpeg", "cache-control": "no-store", "x-url": encodeURIComponent(f.url), "x-title": encodeURIComponent(f.title.slice(0, 200)), "x-size": `${f.width}x${f.height}`, "x-where": f.where ?? "here" });
          return void res.end(f.jpeg);
        } catch (e) {
          return send(res, 503, { error: e instanceof Error ? e.message : String(e) });
        }
      }
      if (route === "/v1/browser") {
        if (!post) return send(res, 405, { error: "Use POST." });
        const a = await json(browserAct, 'Body must be JSON like {"do": "go", "to": "weather"}.');
        if (!a) return;
        try {
          await app.browser.act(a);
          return send(res, 200, { ok: true });
        } catch (e) {
          return send(res, 502, { error: e instanceof Error ? e.message : String(e) });
        }
      }
      if (route === "/v1/voice/transcribe") {
        if (!post) return send(res, 405, { error: "Use POST." });
        let audio: Buffer;
        try {
          audio = await readBody(req, MAX_AUDIO_BODY);
        } catch {
          return send(res, 413, { error: "That recording is too long." });
        }
        try {
          const { left = "", note } = strip(await app.voice.transcribe(audio, req.headers["content-type"] ?? "audio/webm"));
          return send(res, 200, { text: left, ...(note ? { note } : {}) });
        } catch (e) {
          return send(res, e instanceof VoiceError ? e.status : 502, { error: e instanceof Error ? e.message : String(e) });
        }
      }
      if (route === "/v1/voice/speak") {
        if (!post) return send(res, 405, { error: "Use POST." });
        const s = await json(speak, 'Body must be JSON: {"text": "..."}.');
        if (!s) return;
        try {
          const out = await app.voice.speak(s.text);
          res.writeHead(200, { "content-type": out.mime, "cache-control": "no-store" });
          return void res.end(out.audio);
        } catch (e) {
          return send(res, e instanceof VoiceError ? e.status : 502, { error: e instanceof Error ? e.message : String(e), problem: app.voice.speechProblem() ?? null, ...(e instanceof VoiceError && e.keepHome ? { private: true } : {}) });
        }
      }
      if (route === "/v1/proposals") {
        if (get) return send(res, 200, { proposals: app.proposals.list() });
        if (!post) return send(res, 405, { error: "Use POST." });
        const d = await json(decision, 'Body must be JSON: {"id": "...", "accept": true|false}.');
        if (!d) return;
        const r = app.decideProposal(d.id, d.accept);
        return r ? send(res, 200, { ok: true, ...r }) : send(res, 404, { error: "No such proposal." });
      }
      if (route === "/v1/approvals") {
        if (get) {
          windowSeen();
          return send(res, 200, { pending: app.approvals.list() });
        }
        if (!post) return send(res, 405, { error: "Use POST." });
        const a = await json(answer, 'Body must be JSON: {"id": "...", "approve": true|false, "remember"?: true}.');
        if (!a) return;
        // Money, a stored secret, full access: at any time, known window or not, more than the sign-in code is needed (ADR-0404).
        const own = a.approve && app.approvals.list().some((p) => p.id === a.id && p.hisOwn) ? who.money(req) : undefined;
        const no = a.approve ? who.order(req) ?? (own && own.status === 403 ? { ...own, error: HIS_YES } : own) : undefined;
        if (no) return send(res, no.status, { error: no.error });
        const ok = app.approvals.answer(a.id, a.approve, a.approve ? (a.all ? "task" : a.remember ? "tool" : undefined) : undefined, from);
        return ok ? send(res, 200, { ok: true }) : send(res, 404, { error: "No such pending approval (already answered or timed out)." });
      }
      // "Hey Siri, IMPEX" (ADR-0065): a Shortcut on the iPhone works with the IMPEX app closed and the phone locked.
      // Plain text (or JSON {text}) in, plain text to speak out. Siri gives up on a slow answer, so after `wait`
      // seconds (default 25) IMPEX says it is on it, finishes anyway, and sends the result as a notification.
      if (route === "/v1/ask") {
        const say = (status: number, text: string) => {
          res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
          res.end(text);
        };
        if (!post) return say(405, "Use POST.");
        let text: string;
        try {
          const raw = await readBody(req), plain = raw.toString("utf8"), given = askedInJson(plain);
          // A Shortcut that forgets the content type sends the same JSON; a model once answered the braces (GitHub 274).
          text = /json/i.test(req.headers["content-type"] ?? "") ? askText.parse(parseBody(raw)).text : given ?? plain;
        } catch (e) {
          return say(e instanceof Error && e.message === "too large" ? 413 : 400, "That was too long or not readable. Try again.");
        }
        text = text.trim().slice(0, 20_000);
        if (!hasInk(text)) return say(400, "I didn't catch that. Say IMPEX, then what you need.");
        const { left, note = "" } = strip(text);
        if (left === undefined) return say(200, note);
        text = left;
        const waitS = Math.min(55, Math.max(0.1, Number(url.searchParams.get("wait")) || 25));
        // Follow-ups within half an hour continue the same conversation, like talking to someone.
        const prior = url.searchParams.get("new") ? undefined : siri && now() - siri.at < 30 * 60_000 ? app.sessions.load(siri.id) : undefined;
        const fresh = prior ? undefined : app.orchestrator.createSession();
        const sessionId = prior?.id ?? fresh!.id;
        siri = { id: sessionId, at: now() };
        const ac = new AbortController(); // a locked phone hanging up does not stop the work; Stop in the app does
        begins(sessionId, ac);
        const previous = locks.get(sessionId) ?? Promise.resolve();
        const run: Promise<Reply> = previous.catch(() => {}).then(() => {
          const session = fresh ?? app.sessions.load(sessionId) ?? { id: sessionId, messages: [] };
          return app.orchestrator.handle(session, text, { signal: ac.signal, spoken: true, ...(who.money(req) ? { freeOnly: true } : {}), approve: (r) => app.askMichael(r, "what you asked by Siri") });
        });
        locks.set(sessionId, run);
        void run.catch(() => {}).finally(() => {
          ends(sessionId, ac);
          if (locks.get(sessionId) === run) locks.delete(sessionId);
          siri = siri?.id === sessionId ? { id: sessionId, at: now() } : siri;
        });
        let timer: NodeJS.Timeout | undefined;
        const late = new Promise<"late">((r) => (timer = setTimeout(() => r("late"), waitS * 1000)));
        try {
          const first = await Promise.race([run, late]);
          if (first !== "late") return say(200, spokenText(`${note} ${first.text}`));
        } catch (e) {
          const why = e instanceof ModelError ? app.logger.redact(e.message) : "something went wrong inside IMPEX";
          if (!(e instanceof ModelError)) app.logger.error("siri_error", { detail: e instanceof Error ? e.message : String(e) });
          return say(200, spokenText(`Sorry, that didn't work: ${why}`));
        } finally {
          clearTimeout(timer);
        }
        void run.then(
          (r) => app.notifier.notify(r.text, { title: finishTitle(r.status), session: sessionId, urgent: true, ...(app.byEmail.mode() === "urgent" ? { skipChannels: ["email"] } : {}) }),
          (e) => app.notifier.notify(`What you asked by Siri ("${text.slice(0, 80)}") did not finish: ${e instanceof Error ? app.logger.redact(e.message) : String(e)}`, { title: "IMPEX: failed", kind: "alert", session: sessionId }),
        );
        return say(200, `${note} I'm working on it. I'll send you a notification when it's done.`.trim());
      }
      if (route !== "/v1/messages") return send(res, 404, { error: "Not found." });
      if (!post) return send(res, 405, { error: "Use POST." });

      // Only a message that carries pictures may be large.
      let parsed: z.infer<typeof body>;
      try {
        const raw = await readBody(req, MAX_IMAGE_BODY);
        const data = parseBody(raw) as { images?: unknown } | null;
        if (raw.length > MAX_BODY && !Array.isArray(data?.images)) return send(res, 413, { error: `Body larger than ${MAX_BODY} bytes.` });
        const p = body.safeParse(data);
        if (!p.success) return send(res, 400, { error: p.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") });
        parsed = p.data;
        if (!hasInk(parsed.text) && !parsed.images?.length) return send(res, 400, { error: "text: there is nothing to read in it." });
      } catch (e) {
        if (e instanceof Error && e.message === "too large") return send(res, 413, { error: `Body larger than ${MAX_IMAGE_BODY} bytes.` });
        const length = Number(req.headers["content-length"]);
        if (length > MAX_BODY) return send(res, 413, { error: `Body larger than ${MAX_BODY} bytes.` });
        return send(res, 400, { error: 'Body must be JSON: {"text": "...", "session"?: "..."}.' });
      }
      if (!parsed.relayed && !parsed.via && !parsed.spoken && !onlyStops(parsed.text) && await app.hands.justNow()) return send(res, 409, { error: TYPED_MYSELF });
      if (who.money(req)) parsed.freeOnly = true;
      const fresh = parsed.session ? undefined : app.orchestrator.createSession();
      if (parsed.session && !running.has(parsed.session) && !app.sessions.load(parsed.session)) return gone(parsed.session, `Unknown session ${parsed.session}.`);
      const sessionId = parsed.session ?? fresh!.id;
      const his = !parsed.relayed && !parsed.via;
      const { left, note, shown } = his && !parsed.spoken ? hear(parsed.text, parsed.session, who.money(req)) : strip(parsed.text);
      const text = left || (parsed.images?.length ? "What is in this picture?" : "(empty)");
      // First of all, before the page keeps anything of what he typed. With nothing left to do the note is the answer itself.
      const told = shown === undefined ? undefined : { type: "heard", text: shown, ...(note && left !== undefined ? { note } : {}) };
      const streaming = () => {
        res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" });
        if (told) res.write(`${JSON.stringify(told)}\n`);
      };
      if (left === undefined && note && !parsed.images?.length) {
        // Dealt with here: no conversation is made for it and no model sees it.
        const answer = { session: parsed.session ?? null, reply: { text: note, notices: [], steps: [] } };
        if (!parsed.stream) return send(res, 200, answer);
        streaming();
        return void res.end(`${JSON.stringify({ type: "reply", ...answer })}\n`);
      }
      // His own request, typed or spoken: it counts from now, however long it waits its turn. A job from his phone brings a proof.
      const job = parsed.via && parsed.fullAccess ? app.safeword.forJob(parsed.fullAccess, parsed.text) : undefined;
      const fullAccess = his ? app.safeword.access.forTask(sessionId) : job;

      const ac = new AbortController();
      // A phone drops the connection when it locks or switches apps (ADR-0047): the work goes on and is saved with
      // the conversation, where the window picks it up. Only Stop (POST /v1/stop) ends it. A client that is not
      // streaming still ends it by leaving (it has no way to fetch the answer later).
      res.on("close", () => !res.writableEnded && !parsed.stream && ac.abort());
      begins(sessionId, ac);
      // A stream sends one JSON object per line as things happen; the last line is the reply or an error.
      let ping: NodeJS.Timeout | undefined;
      const emit = (event: object) => void (parsed.stream && !res.writableEnded && res.write(`${JSON.stringify(redactValue(event, app.safeword.hide))}\n`));
      if (parsed.stream) {
        streaming();
        emit({ type: "session", session: sessionId });
        ping = setInterval(() => emit({ type: "ping" }), 15_000);
      }
      const previous = locks.get(sessionId) ?? Promise.resolve();
      // Load the session only once it is our turn, so we build on the previous request's result.
      const run: Promise<Reply> = previous.catch(() => {}).then(() => {
        const session = fresh ?? app.sessions.load(sessionId) ?? { id: sessionId, messages: [] };
        const seen = reactions.get(sessionId);
        reactions.delete(sessionId);
        steerable.add(sessionId);
        app.pcScopes.set(sessionId, parsed.scopes);
        const marks = parsed.relayed ? marksOf(text) : parsed;
        return inTaskScope(marks.private === true, () => app.orchestrator.handle(session, text, {
          signal: ac.signal,
          ...(fullAccess ? { fullAccess } : {}),
          ...(seen?.length ? { quoted: seen } : {}), // beside his words, never in them (E-930)
          // A job the phone sent to this PC has scopes that live only here, and the server is told its outcome is unknown.
          // A caller that does not stream has no way to fetch the answer later, so its work ends with the connection.
          ...(parsed.scopes || parsed.via === "phone" || !parsed.stream || parsed.freeOnly ? { noResume: true } : {}),
          ...(parsed.freeOnly ? { freeOnly: true } : {}),
          ...(parsed.via === "phone" ? { handed: parsed.helper ? { helper: parsed.helper } : {} } : {}),
          ...(parsed.relayed ? { unattended: "a job handed over from Michael's computer", request: text } : {}),
          ...(parsed.unattended ? { unattended: "scheduled or background work on Michael's server", request: text, ...(parsed.often ? { often: parsed.often } : {}) } : {}),
          ...(marks.outside ? { outside: true, request: strip(marks.said ?? "").left ?? "", brief: "task" in marks ? marks.task : text, opens: text } : {}),
          ...(parsed.interactive ? { approve: approver(sessionId, ac.signal) } : {}),
          ...(parsed.images?.length ? { images: parsed.images } : {}),
          ...(parsed.spoken ? { spoken: true } : {}),
          inbox: () => {
            const got = steering.get(sessionId) ?? [];
            steering.delete(sessionId);
            return got;
          },
          ...(parsed.ultracode ? { ultracode: true } : {}),
          ...(parsed.rehearse ? { rehearse: true } : {}),
          ...(parsed.deepcode ? { deepcode: true } : {}),
          ...(parsed.stream
            ? {
                onStep: (step) => emit({ type: "step", step: { tool: step.tool, ok: step.ok, denied: step.denied ?? false, input: step.input, output: step.output.slice(0, 300), latencyMs: step.latencyMs } }),
                onPlan: (plan) => emit({ type: "plan", plan }),
                // The server's pc_do reads no wait: it gives this PC 20 minutes and is told then that the outcome is unknown (E-2744).
                ...(parsed.via === "phone" ? {} : { onWait: (provider: ProviderId, ms: number) => emit({ type: "wait", provider: PROVIDER_NAMES[provider], ms }) }),
              }
            : {}),
        }));
      }).then(
        // In the same step as it stops taking messages: one sent after this is answered "not steered" and goes as a
        // message of its own; one that came after the task's last step goes back to the window to send next.
        (reply) => {
          const late = endSteering(sessionId);
          return { ...reply, ...(late.length ? { unanswered: late } : {}), ...(note ? { notices: [note, ...reply.notices] } : {}) };
        },
        (e: unknown) => {
          const late = endSteering(sessionId);
          if (late.length) {
            const s = app.sessions.load(sessionId); // failed or stopped: kept in the conversation, so nothing he wrote is lost
            if (s) {
              s.messages.push(...late.map((t) => ({ role: "user" as const, text: t, at: new Date().toISOString() })));
              app.sessions.save(s);
            }
          }
          throw e;
        },
      );
      locks.set(sessionId, run);
      void run.catch(() => {}).finally(() => {
        ends(sessionId, ac);
        app.pcScopes.set(sessionId, undefined);
        job?.end();
      });
      try {
        const reply = await run;
        if (parsed.via === "phone") phoneFiles.offer(reply.text);
        if (parsed.stream) {
          emit({ type: "reply", session: sessionId, reply });
          res.end();
        } else send(res, 200, { session: sessionId, reply });
      } catch (e) {
        if (!parsed.stream) throw e;
        const kind = e instanceof ModelError ? e.kind : "INTERNAL";
        if (!(e instanceof ModelError)) app.logger.error("http_error", { detail: e instanceof Error ? e.message : String(e) });
        emit({ type: "error", kind, error: stoppedByRestart(ac.signal) ? (parsed.scopes || parsed.via === "phone" || parsed.freeOnly ? "IMPEX is restarting, so this was not finished. Your message is kept in the conversation: say \"continue\" there when it is back." : "IMPEX is restarting. It goes on with this by itself when it is back.") : e instanceof ModelError ? app.logger.redact(e.message) : "Internal error.", attempts: e instanceof ModelError ? e.attempts : [] });
        res.end();
      } finally {
        clearInterval(ping);
        if (locks.get(sessionId) === run) locks.delete(sessionId);
      }
    } catch (e) {
      if (e instanceof ModelError) {
        const status = e.kind === "BUDGET" ? 429 : e.kind === "CANCELLED" ? 499 : 502;
        return send(res, status, { error: e.message, kind: e.kind, attempts: e.attempts });
      }
      app.logger.error("http_error", { detail: e instanceof Error ? e.message : String(e) });
      if (!res.headersSent) send(res, 500, { error: "Internal error." });
      else res.end();
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port, opts.host ?? "127.0.0.1", () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  app.setLocalUrl(process.env.IMPEX_PUBLIC_URL?.trim().replace(/\/+$/, "") || `http://127.0.0.1:${port}`);
  app.logger.info("http_started", { port });
  const forgetDoor = knowOwnDoor({ port, names: hosts.names });
  // Work that does not come in through a request (a task carried on after a restart) takes its turn in the
  // conversation like a message does: one at a time, shown as busy, and ended by Stop (review finding 5).
  const runner = <T,>(sessionId: string, work: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    const ac = new AbortController();
    begins(sessionId, ac);
    const previous = locks.get(sessionId) ?? Promise.resolve();
    const run = previous.catch(() => {}).then(() => work(ac.signal));
    locks.set(sessionId, run);
    void run.catch(() => {}).finally(() => {
      ends(sessionId, ac);
      if (locks.get(sessionId) === run) locks.delete(sessionId);
    });
    return run;
  };
  app.sessionRunner = runner;
  return {
    port, who,
    close: () =>
      new Promise((resolve) => {
        for (const all of [...running.values()]) for (const ac of [...all]) ac.abort(RESTARTING); // interrupted, not cancelled: the next start carries it on
        photonChannel.close();
        appChat.stop();
        forgetDoor();
        app.setLocalUrl(undefined);
        if (app.sessionRunner === runner) delete app.sessionRunner;
        server.close(() => resolve());
        server.closeIdleConnections?.();
      }),
  };
}
