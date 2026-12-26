// The HTTP side of a live call (ADR-0320): one page and six small endpoints under /call, on the owner's own HTTPS address. The
// link's key opens it once; after that a cookie that only these paths see is the credential. No IMPEX sign-in, API key or other
// route is reachable from it. Audio is transcribed and dropped, never stored.
import fs from "node:fs";
import type http from "node:http";
import { CALL_LIMITS, checkWav } from "../public/call.ts";
import type { Logger } from "../shared/logger.ts";
import { type Voice, VoiceError } from "../voice/voice.ts";
import { createServerVoice } from "./server-voice.ts";
import type { CallDesk } from "./desk.ts";

const WEB = new URL("./web/", import.meta.url);
const SHARED = new URL("../public/web/", import.meta.url); // the voice activity detector the public call page already uses
const FILES: Record<string, { file: URL; type: string }> = {
  "/call": { file: new URL("index.html", WEB), type: "text/html; charset=utf-8" },
  "/call/call.css": { file: new URL("call.css", WEB), type: "text/css; charset=utf-8" },
  "/call/call.js": { file: new URL("call.js", WEB), type: "text/javascript; charset=utf-8" },
  "/call/vad.js": { file: new URL("call-vad.js", SHARED), type: "text/javascript; charset=utf-8" },
  "/call/worklet.js": { file: new URL("call-worklet.js", SHARED), type: "text/javascript; charset=utf-8" },
};
const HEADERS = {
  "cache-control": "no-store", "x-frame-options": "DENY", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex, nofollow", "permissions-policy": "microphone=(self), camera=(), geolocation=()",
  "content-security-policy": "default-src 'none'; style-src 'self'; script-src 'self'; worker-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};
const COOKIE = "impex_call";
const OPENS_A_MINUTE = 20;
/** For a recording that is refused: the connection ends, instead of Node reading the rest only to throw it away (E-1513). */
const UNREAD = { connection: "close" };

/** Hearing and speech on a call. `ready`: may the server speak now, or does the phone's own voice? */
export interface CallVoice {
  transcribe: Voice["transcribe"];
  ready(): Promise<boolean>;
  speak(text: string, signal: AbortSignal): Promise<{ audio: Buffer; mime: string }>;
}
/** What takes calls: the owner's one desk, or a switchboard with a desk (and speech limits) for each account (ADR-0345). */
export interface CallHost {
  /** The cookie of the call this link opens, or undefined; throws a VoiceError that says why a good link cannot be opened now. */
  open(key: string): string | undefined;
  session(key: string | undefined): (NonNullable<ReturnType<CallDesk["session"]>> & { voice?: CallVoice }) | undefined;
}

export function createCallRoutes(o: { desk: CallHost; voice: Pick<Voice, "transcribe" | "speak" | "speechEngine"> | CallVoice; opensAMinute?: number; readBody: (req: http.IncomingMessage, max: number) => Promise<Buffer>; logger: Logger }) {
  for (const f of Object.values(FILES)) fs.accessSync(f.file);
  let opens: number[] = [];
  let own: CallVoice;
  if ("ready" in o.voice) own = o.voice;
  else {
    const { voice } = o, server = createServerVoice({ voice, logger: o.logger });
    own = { transcribe: (...a) => voice.transcribe(...a), ready: server.ready, speak: server.speak };
  }
  const cookieOf = (req: http.IncomingMessage) => /(?:^|;\s*)impex_call=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie ?? "")?.[1];
  /** A browser names the page a POST comes from; only this site's own page may post here. */
  const ownPage = (req: http.IncomingMessage) => {
    try { return new URL(req.headers.origin ?? "").host === req.headers.host; } catch { return false; }
  };

  /** Answers a /call request; false when the path is not one of these. */
  return async function call(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<boolean> {
    const route = url.pathname === "/call/" ? "/call" : url.pathname;
    if (route !== "/call" && !route.startsWith("/call/")) return false;
    const json = (status: number, body: object, extra: Record<string, string> = {}) => {
      res.writeHead(status, { ...HEADERS, "content-type": "application/json; charset=utf-8", ...extra }).end(JSON.stringify(body));
      return true;
    };
    const file = FILES[route];
    if (file) {
      if (req.method !== "GET" && req.method !== "HEAD") return json(405, { error: "Use GET." });
      res.writeHead(200, { ...HEADERS, "content-type": file.type }).end(req.method === "HEAD" ? undefined : fs.readFileSync(file.file));
      return true;
    }

    if (route === "/call/events" && req.method === "GET") {
      const call = o.desk.session(cookieOf(req));
      if (!call) return json(401, { error: "This call is over." });
      res.writeHead(200, { ...HEADERS, "content-type": "text/event-stream; charset=utf-8", "x-accel-buffering": "no" });
      res.write("retry: 1500\n\n");
      const after = Number(req.headers["last-event-id"]) || 0;
      const leave = call.listen(after, (e) => {
        res.write(`id: ${e.id}\ndata: ${JSON.stringify(e)}\n\n`);
      }, () => res.end());
      const ping = setInterval(() => res.write(": ping\n\n"), 10_000);
      ping.unref();
      res.on("close", () => { clearInterval(ping); leave(); });
      return true;
    }

    // Asked by the page before he taps Start: may the server speak, or does the phone? Says nothing else, so it needs no key.
    if (route === "/call/voice" && req.method === "GET") return json(200, { voice: await own.ready() });

    if (req.method !== "POST") return json(404, { error: "Not found." });
    if (!ownPage(req)) return json(403, { error: "Refused." });

    if (route === "/call/open") {
      let key: unknown;
      try { key = (JSON.parse((await o.readBody(req, 1024)).toString("utf8")) as { key?: unknown }).key; } catch { /* refused below */ }
      // A page that was reloaded, or a link tapped twice on the phone that opened it, goes on with its own call.
      let opened: string | undefined;
      try { opened = typeof key === "string" ? o.desk.open(key) : undefined; } catch (e) { if (e instanceof VoiceError) return json(e.status, { error: e.message }); throw e; }
      const mine = o.desk.session(opened ?? cookieOf(req));
      if (!mine) {
        // Only wrong keys count: a stranger who keeps trying them must not keep anybody out of a call (E-1514).
        const t = Date.now();
        opens = opens.filter((at) => t - at < 60_000);
        if (opens.length >= (o.opensAMinute ?? OPENS_A_MINUTE)) return json(429, { error: "Too many tries. Wait a minute." });
        opens.push(t);
        return json(401, { error: "This link was used or has expired. Text me \"call me\" for a new one." });
      }
      const local = /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(req.headers.host ?? "");
      return json(200, { voice: await (mine.voice ?? own).ready() }, opened ? { "set-cookie": `${COOKIE}=${opened}; Path=/call; Max-Age=3900; HttpOnly; SameSite=Strict${local ? "" : "; Secure"}` } : {});
    }

    const call = o.desk.session(cookieOf(req));
    if (!call) return json(401, { error: "This call is over. Text me \"call me\" for a new one." }, UNREAD);

    const voice = call.voice ?? own;

    if (route === "/call/turn") {
      const done = call.hear();
      if (!done) return json(429, { error: "Slow down a little and say that again." }, UNREAD);
      const from = Date.now();
      try {
        let audio: Buffer;
        try { audio = await o.readBody(req, CALL_LIMITS.maxBytes); } catch { return json(413, { error: "That was too long. Say it in shorter parts." }); }
        const wav = checkWav(audio);
        if (!wav.ok) return json(400, { error: wav.reason });
        const heard = await voice.transcribe(audio, "audio/wav");
        const listenMs = Date.now() - from;
        if (!heard) { o.logger.info("call_turn", { seconds: Math.round(wav.seconds * 10) / 10, listenMs, outcome: "nothing_heard" }); return json(200, { heard: "" }); }
        const outcome = call.said(heard, url.searchParams.get("barge") === "1");
        o.logger.info("call_turn", { seconds: Math.round(wav.seconds * 10) / 10, listenMs, outcome }); // never the words
        return json(200, { heard, listenMs, outcome });
      } catch (e) {
        o.logger.warn("call_listen_failed", { detail: o.logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 200) });
        return json(e instanceof VoiceError ? e.status : 502, { error: e instanceof VoiceError && e.status === 429 ? "My hearing is busy for a moment. Try again in a few seconds." : e instanceof VoiceError && e.status === 403 ? e.message : "I couldn't make that out. Please say it again." });
      } finally { done(); }
    }
    if (route === "/call/speak") {
      if (!call.maySpeak()) return json(429, { error: "Too much speech at once." });
      let words = "";
      try { words = String((JSON.parse((await o.readBody(req, 4096)).toString("utf8")) as { text?: unknown }).text ?? "").trim(); } catch { /* empty */ }
      if (!words || words.length > CALL_LIMITS.speakChars) return json(400, { error: "Nothing to say." });
      const ac = new AbortController();
      res.on("close", () => ac.abort()); // he talked over it: stop making speech nobody will hear
      try {
        const out = await voice.speak(words, ac.signal);
        res.writeHead(200, { ...HEADERS, "content-type": out.mime }).end(out.audio);
      } catch {
        if (!res.destroyed) json(502, { error: "No server voice right now." });
      }
      return true;
    }
    if (route === "/call/heard") {
      const id = Number(url.searchParams.get("id"));
      if (Number.isSafeInteger(id) && id > 0) call.heard(id);
      // How the sound was made, so a silent call can be explained afterwards: fixed words only, never what was said.
      const said = (name: string) => /^[a-z-]{1,12}$/.exec(url.searchParams.get(name) ?? "")?.[0];
      if (said("via")) o.logger.info("call_played", { via: said("via"), sound: said("sound") });
      if (said("mic")) o.logger[said("mic") === "ok" ? "info" : "warn"]("call_mic", { mic: said("mic"), sound: said("sound") });
      if (said("nosound")) o.logger.warn("call_no_sound", { via: said("nosound") });
      return json(200, {});
    }
    if (route === "/call/end") { call.hangUp(); return json(200, {}, { "set-cookie": `${COOKIE}=; Path=/call; Max-Age=0; HttpOnly; SameSite=Strict` }); }
    return json(404, { error: "Not found." });
  };
}
