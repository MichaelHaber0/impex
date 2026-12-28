// IMPEX Dive (ADR-0393): the same thing for the user as ChatGPT's Skydive, at $0. The desktop window (src/desktop/electron/dive/) sees,
// hears and draws; this process thinks and moves. One session at a time, for the window on this computer only.
//   POST /v1/dive/open {screen, screens, own}   -> one JSON object per line until it ends; closing the connection ends the session
//   POST /v1/dive/in {id, events: [...]}        -> what the window sends: sound, pictures, typed words, Stop, answers
//   GET  /v1/dive                               -> settings, what is remembered, what works here
//   POST /v1/dive/settings {...}, POST /v1/dive/forget
//   POST /v1/dive/keys {shortcut, ok}           -> whether the window got its keys, said again while it is open
import type http from "node:http";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { FromWindow, openDive, OpenRequest, type DiveParts, type DiveSession, type ToWindow } from "./session.ts";
import { SettingsChange, SHORTCUT, type DiveSettings, type DiveStore } from "./store.ts";

export interface DiveStatus {
  settings: DiveSettings;
  notes: string[];
  /** What it learned to do, by name. */
  skills: string[];
  /** Whether the live model can be asked at all, and if not, why. */
  live: boolean;
  liveWhy?: string;
  /** Whether it can use the mouse and keyboard. */
  hands: boolean;
  handsWhy?: string;
  hears: boolean;
  /** Whether the window got its keys; absent when no window has said so in the last minutes. */
  keys?: DiveKeys;
}
export type DiveKeys = z.infer<typeof Keys>;
const Keys = z.object({ shortcut: z.string().regex(SHORTCUT), ok: z.boolean() });
/** The window says it about every ten seconds. */
const KEYS_MS = 3 * 60_000;

export interface Dive {
  status(): DiveStatus;
  store: DiveStore;
  keys(said: DiveKeys): void;
  open(request: OpenRequest, send: (m: ToWindow) => void, onClose: () => void): DiveSession;
  session(id: string): DiveSession | undefined;
  /** Builds the Windows helper once and lets it go, so that the first opening after a start does not wait for Windows' compiler to be read
   *  from the disk and looked at by its virus scanner (seen: 7 to 15 s instead of 1). Only for somebody who uses Dive. */
  warm(): Promise<void>;
  close(): void;
}

export interface DiveOptions extends DiveParts {
  /** Undefined: it works. */
  noLive(): string | undefined;
  noHands: string | undefined;
  hears: boolean;
}

export function createDive(o: DiveOptions): Dive {
  let current: DiveSession | undefined;
  const now = o.now ?? Date.now;
  let keys: (DiveKeys & { at: number }) | undefined;
  return {
    store: o.store,
    status() {
      const liveWhy = o.noLive();
      return { settings: o.store.settings(), notes: o.store.notes(), skills: o.store.skills(), live: !liveWhy, ...(liveWhy ? { liveWhy } : {}), hands: !o.noHands, ...(o.noHands ? { handsWhy: o.noHands } : {}), hears: o.hears,
        ...(keys && now() - keys.at < KEYS_MS ? { keys: { shortcut: keys.shortcut, ok: keys.ok } } : {}) };
    },
    keys(said) {
      if (keys?.ok !== said.ok || keys.shortcut !== said.shortcut) o.logger[said.ok ? "info" : "warn"]("dive_keys", { shortcut: said.shortcut, ok: said.ok });
      keys = { ...said, at: now() };
    },
    open(request, send, onClose) {
      current?.close("Opened again.");
      const id = randomUUID();
      let over = false;
      const mine = openDive(id, request, o, send, () => { over = true; if (current?.id === id) current = undefined; onClose(); });
      if (!over) current = mine;
      return mine;
    },
    session: (id) => (current?.id === id ? current : undefined),
    async warm() {
      if (current || o.noHands || !o.store.settings().mode) return;
      let hands: ReturnType<DiveOptions["hands"]> = "";
      try { // nobody waits for this, so nothing may throw; the next opening says what is wrong
        hands = o.hands(() => {});
        if (typeof hands !== "string") await hands.front();
      } catch { /* above */ } finally { if (typeof hands !== "string") hands.close(); }
    },
    close: () => current?.close("IMPEX is closing."),
  };
}

const In = z.object({ id: z.string().max(64), events: z.array(FromWindow).min(1).max(400) });
const MAX_IN = 12 * 1024 * 1024;
const LOOPBACK = /^(?:127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/;

export interface DiveRouteTools {
  send(res: http.ServerResponse, status: number, data: unknown): void;
  json<T>(schema: z.ZodType<T>, hint: string, max?: number): Promise<T | undefined>;
}

/** After the access key was checked. True: the request was one of these and is answered. */
export async function diveRoutes(dive: Dive, req: http.IncomingMessage, res: http.ServerResponse, route: string, t: DiveRouteTools): Promise<boolean> {
  if (route !== "/v1/dive" && !route.startsWith("/v1/dive/")) return false;
  // It moves the mouse of the computer IMPEX runs on: only a window on that computer may ask, not a phone, a page through a tunnel, or
  // IMPEX on the server, whose own tunnel ends here as if it were this computer.
  const here = LOOPBACK.test(req.socket.remoteAddress ?? "") && !req.headers["x-forwarded-for"] && !req.headers["cf-connecting-ip"] && !req.headers.forwarded && dive.store.fromWindow([req.headers["x-impex-window"]].flat()[0]);
  if (!here) return t.send(res, 403, { error: "Dive works only in the IMPEX window on the computer itself." }), true;
  if (route === "/v1/dive" && req.method === "GET") return t.send(res, 200, dive.status()), true;
  if (req.method !== "POST") return t.send(res, 405, { error: "Use POST." }), true;
  switch (route) {
    case "/v1/dive/settings": {
      const change = await t.json(SettingsChange, "Settings as JSON.");
      if (change) { dive.store.change(change); t.send(res, 200, dive.status()); }
      return true;
    }
    case "/v1/dive/keys": {
      const said = await t.json(Keys, "The keys as JSON.");
      if (said) { dive.keys(said); t.send(res, 200, { ok: true }); }
      return true;
    }
    case "/v1/dive/forget":
      dive.store.forgetAll();
      return t.send(res, 200, dive.status()), true;
    case "/v1/dive/in": {
      const said = await t.json(In, "Events as JSON.", MAX_IN);
      if (!said) return true;
      const session = dive.session(said.id);
      if (!session) return t.send(res, 410, { error: "This session is over." }), true;
      for (const e of said.events) session.from(e);
      return t.send(res, 200, { ok: true }), true;
    }
    case "/v1/dive/open": {
      const request = await t.json(OpenRequest as z.ZodType<OpenRequest>, "The screen as JSON.");
      if (!request) return true;
      res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" });
      const session = dive.open(request, (m) => { if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(m)}\n`); }, () => res.end());
      res.on("close", () => session.close("The window closed."));
      return true;
    }
    default: return t.send(res, 404, { error: "Not found." }), true;
  }
}
