// A small client for WebDriverAgent (WDA), Apple's own UI-testing automation running on the owner's iPhone (ADR-0315).
// It is what gives real element names, so a text-only free model can operate the phone. Every request travels over the
// USB cable through `open`; nothing listens on this computer.
import http from "node:http";
import type net from "node:net";

/** The phone's helper refused a request and said why: the request was not carried out. */
export class WdaRefused extends Error {
  override name = "WdaRefused";
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** The request never left this computer: no phone, or the helper is not running there. */
export class WdaUnreachable extends Error {
  override name = "WdaUnreachable";
}

export interface WdaStatus { ready: boolean; os?: string }
export interface ActiveApp { bundleId: string; name: string }
export type Direction = "up" | "down" | "left" | "right";

export interface Wda {
  status(signal?: AbortSignal): Promise<WdaStatus>;
  locked(signal?: AbortSignal): Promise<boolean>;
  activeApp(signal?: AbortSignal): Promise<ActiveApp>;
  /** The element tree of the app on screen, as WDA writes it. */
  source(signal?: AbortSignal): Promise<unknown>;
  screenshot(signal?: AbortSignal): Promise<string>;
  home(signal?: AbortSignal): Promise<void>;
  activate(bundleId: string, signal?: AbortSignal): Promise<void>;
  openUrl(url: string, signal?: AbortSignal): Promise<void>;
  windowSize(signal?: AbortSignal): Promise<{ width: number; height: number }>;
  tap(x: number, y: number, signal?: AbortSignal): Promise<void>;
  hold(x: number, y: number, seconds: number, signal?: AbortSignal): Promise<void>;
  drag(from: { x: number; y: number }, to: { x: number; y: number }, seconds: number, signal?: AbortSignal): Promise<void>;
  /** Type into the focused field (added to what is there). */
  keys(text: string, signal?: AbortSignal): Promise<void>;
  /** The field that has the keyboard, or undefined. `type` is the phone's own name for it (…SecureTextField: a password). */
  focused(signal?: AbortSignal): Promise<{ id: string; type: string } | undefined>;
  clear(id: string, signal?: AbortSignal): Promise<void>;
}

const MAX_ANSWER = 24_000_000;
const EXCLUDED = "frame,nativeFrame,accessible,traits,nativeAccessibilityElement,minValue,maxValue";

export interface WdaOptions {
  /** Opens a connection to the helper's port on the phone; a failure means nothing was sent. */
  open(): Promise<net.Socket>;
  timeoutMs?: number;
}

export function createWda(o: WdaOptions): Wda {
  const timeoutMs = o.timeoutMs ?? 30_000;
  let session: string | undefined;

  async function send(method: "GET" | "POST", path: string, body: unknown, signal?: AbortSignal): Promise<unknown> {
    signal?.throwIfAborted();
    let socket: net.Socket;
    try { socket = await o.open(); } catch (e) { throw new WdaUnreachable((e as Error).message); }
    const text = body === undefined ? undefined : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const req = http.request({
        method, path, host: "127.0.0.1", createConnection: () => socket,
        headers: { connection: "close", ...(text === undefined ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(text) }) },
      });
      const done = (f: () => void) => { clearTimeout(timer); signal?.removeEventListener("abort", abort); f(); };
      const stop = (e: Error) => done(() => { req.destroy(); socket.destroy(); reject(e); });
      const abort = () => stop(signal!.reason instanceof Error ? signal!.reason : new Error("stopped"));
      const timer = setTimeout(() => stop(new Error(`The iPhone did not answer within ${Math.round(timeoutMs / 1000)} s`)), timeoutMs);
      signal?.addEventListener("abort", abort, { once: true });
      req.on("socket", (s) => s.resume()); // it was paused after the USB service handed it over
      req.on("error", (e) => stop(new Error(`The connection to the iPhone was lost: ${e.message}`)));
      req.on("response", (res) => {
        const parts: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => { size += c.length; if (size > MAX_ANSWER) stop(new Error("The iPhone's answer was too large")); else parts.push(c); });
        res.on("error", (e) => stop(new Error(`The connection to the iPhone was lost: ${e.message}`)));
        res.on("end", () => done(() => {
          socket.destroy();
          let value: unknown;
          let sid: unknown;
          try {
            const j = JSON.parse(Buffer.concat(parts).toString("utf8")) as { value?: unknown; sessionId?: unknown };
            value = j.value;
            sid = j.sessionId;
          } catch { return reject(new Error("The iPhone sent an answer that is not JSON; the connection may have been cut off (no response)")); }
          const err = value as { error?: unknown; message?: unknown } | null;
          if ((res.statusCode ?? 200) >= 400 || (err && typeof err === "object" && typeof err.error === "string")) {
            const code = typeof err?.error === "string" ? err.error : `HTTP ${res.statusCode}`;
            const message = typeof err?.message === "string" ? err.message.split("\n")[0]!.slice(0, 300) : "";
            return reject(new WdaRefused(code, `${code}${message ? `: ${message}` : ""}`));
          }
          resolve(path === "/session" ? { value, sid } : value);
        }));
      });
      req.end(text);
    });
  }

  async function open(signal?: AbortSignal): Promise<string> {
    if (session) return session;
    // Quiescence waits hang on apps that never stop animating, and a hung wait blocks every later request.
    const r = await send("POST", "/session", { capabilities: { alwaysMatch: { shouldWaitForQuiescence: false } } }, signal) as { value?: { sessionId?: unknown } | null; sid?: unknown };
    const id = typeof r.value?.sessionId === "string" ? r.value.sessionId : typeof r.sid === "string" ? r.sid : undefined;
    if (!id || !/^[\w-]{8,80}$/.test(id)) throw new Error("The iPhone's helper started no session");
    session = id;
    // System pop-ups (permissions) are read as part of the screen, so they are seen and answered, never dismissed blindly.
    await send("POST", `/session/${id}/appium/settings`, { settings: { respectSystemAlerts: true, animationCoolOffTimeout: 0, waitForIdleTimeout: 0 } }, signal).catch((e: unknown) => { if (!(e instanceof WdaRefused)) throw e; });
    return id;
  }

  /** A request inside the session. "invalid session id" means it was not carried out, so it is made once more in a new one. */
  async function inSession(method: "GET" | "POST", path: string, body?: unknown, signal?: AbortSignal): Promise<unknown> {
    const id = await open(signal);
    try { return await send(method, `/session/${id}${path}`, body, signal); } catch (e) {
      if (!(e instanceof WdaRefused) || e.code !== "invalid session id") throw e;
      session = undefined;
      return send(method, `/session/${await open(signal)}${path}`, body, signal);
    }
  }
  const act = async (path: string, body: unknown, signal?: AbortSignal) => { await inSession("POST", path, body, signal); };

  return {
    async status(signal) {
      const v = await send("GET", "/status", undefined, signal) as { ready?: unknown; os?: { version?: unknown } } | null;
      return { ready: v?.ready !== false, ...(typeof v?.os?.version === "string" ? { os: v.os.version } : {}) };
    },
    locked: async (signal) => await send("GET", "/wda/locked", undefined, signal) === true,
    async activeApp(signal) {
      const v = await send("GET", "/wda/activeAppInfo", undefined, signal) as { bundleId?: unknown; name?: unknown } | null;
      return { bundleId: typeof v?.bundleId === "string" ? v.bundleId : "", name: typeof v?.name === "string" ? v.name : "" };
    },
    async source(signal) {
      await open(signal); // its settings decide whether system pop-ups are part of the tree
      return inSession("GET", `/source?format=json&excluded_attributes=${EXCLUDED}`, undefined, signal);
    },
    async screenshot(signal) {
      const v = await send("GET", "/screenshot", undefined, signal);
      if (typeof v !== "string" || !v) throw new Error("The iPhone gave no picture of its screen");
      return v.replace(/\s+/g, "");
    },
    home: async (signal) => { await send("POST", "/wda/homescreen", {}, signal); },
    activate: (bundleId, signal) => act("/wda/apps/activate", { bundleId }, signal),
    openUrl: (url, signal) => act("/url", { url }, signal),
    async windowSize(signal) {
      const v = await inSession("GET", "/window/size", undefined, signal) as { width?: unknown; height?: unknown } | null;
      if (typeof v?.width !== "number" || typeof v.height !== "number") throw new Error("The iPhone gave no screen size");
      return { width: v.width, height: v.height };
    },
    tap: (x, y, signal) => act("/wda/tap", { x, y }, signal),
    hold: (x, y, duration, signal) => act("/wda/touchAndHold", { x, y, duration }, signal),
    drag: (from, to, duration, signal) => act("/wda/dragfromtoforduration", { fromX: from.x, fromY: from.y, toX: to.x, toY: to.y, duration }, signal),
    keys: (text, signal) => act("/wda/keys", { value: [...text] }, signal),
    async focused(signal) {
      let v: Record<string, unknown> | null;
      try { v = await inSession("GET", "/element/active", undefined, signal) as Record<string, unknown> | null; } catch (e) {
        if (e instanceof WdaRefused) return undefined; // "no such element": nothing has the keyboard
        throw e;
      }
      const id = v ? Object.values(v).find((x): x is string => typeof x === "string") : undefined;
      if (!id || !/^[\w-]{8,80}$/.test(id)) return undefined;
      const type = await inSession("GET", `/element/${id}/attribute/type`, undefined, signal);
      return { id, type: typeof type === "string" ? type : "" };
    },
    clear: (id, signal) => act(`/element/${id}/clear`, {}, signal),
  };
}
