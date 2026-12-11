// The PC's side of the device link (ADR-0180): connects out to the relay, never listens. Registers once, shows the
// pairing code, asks the person on the PC to confirm the account that wants to link, then hands each text to the local
// agent and sends its answer back. A 401/410 from the relay (revoked from iMessage or swept) wipes the stored secret.
import fs from "node:fs";
import path from "node:path";
import type { DeviceItem } from "./relay.ts";

export interface DeviceCredentials { relay: string; deviceId: string; secret: string }

export interface DeviceLinkOptions {
  /** The relay's origin: https, or http on a loopback address (tests, local runs). */
  relay: string;
  /** Where the credentials are kept (the user's own app-data folder). */
  file: string;
  /** Runs one text through the local agent and returns the answer. Calls are made one at a time, in order. */
  onMessage: (text: string, signal: AbortSignal) => Promise<string>;
  /** Asks the person at the PC whether to link the account shown by `label` (a masked number). */
  onPairRequest: (label: string) => Promise<boolean>;
  onPaired?: () => void;
  /** The link was cut (from iMessage, the app or the relay). The credentials are already deleted. */
  onRevoked?: () => void;
  fetch?: typeof globalThis.fetch;
  log?: (event: string, data?: Record<string, unknown>) => void;
  /** Waits between retries after a network error (grows to 60 s). Tests shorten it. */
  backoffMs?: number;
}

export class DeviceUnlinked extends Error {}

/** Only https relays, except loopback for local runs: the secret never crosses a network in clear. */
export function checkRelayUrl(relay: string): string {
  const u = new URL(relay);
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && loopback)) throw new Error("The relay must use https.");
  return u.origin;
}

export function readCredentials(file: string): DeviceCredentials | undefined {
  try {
    const v = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<DeviceCredentials>;
    return typeof v.relay === "string" && typeof v.deviceId === "string" && typeof v.secret === "string" ? (v as DeviceCredentials) : undefined;
  } catch { return undefined; }
}

function writeCredentials(file: string, c: DeviceCredentials) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(c), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function createDeviceLink(o: DeviceLinkOptions) {
  const relay = checkRelayUrl(o.relay);
  const f = o.fetch ?? globalThis.fetch;
  const log = o.log ?? (() => {});
  const base = o.backoffMs ?? 1_000;
  let creds = readCredentials(o.file);
  if (creds && creds.relay !== relay) creds = undefined;

  async function call(method: string, route: string, body?: unknown, signal?: AbortSignal): Promise<unknown> {
    if (!creds && route !== "register") throw new DeviceUnlinked("not registered");
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (creds) headers.authorization = `Bearer ${creds.secret}`;
    const res = await f(`${relay}/device/v1/${route}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal });
    const value = await res.json().catch(() => ({})) as Record<string, unknown>;
    if ((res.status === 401 || res.status === 410) && route !== "register") { forget(); throw new DeviceUnlinked(String(value.error ?? "unlinked")); }
    if (!res.ok) throw new Error(`relay ${route}: ${res.status} ${String(value.error ?? "")}`.trim());
    return value;
  }

  function forget() {
    creds = undefined;
    fs.rmSync(o.file, { force: true });
    o.onRevoked?.();
  }

  /** Registers this PC when it has no link yet, or asks for a fresh code. Returns the code to show. */
  async function pairingCode(): Promise<{ code: string; expires: number }> {
    if (creds) {
      try {
        const v = await call("POST", "code") as { code: string; codeExpires: number };
        return { code: v.code, expires: v.codeExpires };
      } catch (e) { if (!(e instanceof DeviceUnlinked)) throw e; }
    }
    const v = await call("POST", "register") as { deviceId: string; secret: string; code: string; codeExpires: number };
    creds = { relay, deviceId: v.deviceId, secret: v.secret };
    writeCredentials(o.file, creds);
    return { code: v.code, expires: v.codeExpires };
  }

  // Texts run one at a time, in order, while polling continues (so a long task never makes the PC look offline).
  let chain: Promise<void> = Promise.resolve();
  function work(item: DeviceItem, signal: AbortSignal) {
    if (item.kind === "message") {
      chain = chain.then(async () => {
        let answer: string;
        try { answer = await o.onMessage(item.text, signal); }
        catch (e) { answer = `Something went wrong on your PC: ${e instanceof Error ? e.message : String(e)}`; }
        await call("POST", "reply", { id: item.id, text: answer || "Done." }).catch((e) => log("devicelink_reply_failed", { error: e instanceof Error ? e.name : "error" }));
      });
    } else if (item.kind === "pair-request") {
      void o.onPairRequest(item.label).then((accept) => call("POST", "confirm-pair", { accept })).catch((e) => log("devicelink_confirm_failed", { error: e instanceof Error ? e.message : "error" }));
    } else if (item.kind === "paired") o.onPaired?.();
  }

  /** Polls until `signal` aborts or the link is cut. Network errors back off and retry. */
  async function run(signal: AbortSignal): Promise<"stopped" | "unlinked"> {
    let wait = base;
    while (!signal.aborted) {
      try {
        const v = await call("GET", "poll", undefined, signal) as { items?: DeviceItem[] };
        wait = base;
        const items = v.items ?? [];
        // Acknowledge before working: an item the relay never hears back about is offered again, never lost.
        if (items.length) await call("POST", "ack", { ids: items.map((i) => i.id) });
        for (const item of items) work(item, signal);
      } catch (e) {
        if (e instanceof DeviceUnlinked) return "unlinked";
        if (signal.aborted) break;
        log("devicelink_poll_error", { error: e instanceof Error ? e.message.slice(0, 120) : "error" });
        await new Promise((r) => setTimeout(r, wait));
        wait = Math.min(wait * 2, 60_000);
      }
    }
    await chain;
    return "stopped";
  }

  /** Cuts the link from the PC (the app's Disconnect, uninstall). Works offline: the local secret is deleted either way. */
  async function disconnect(): Promise<void> {
    try { if (creds) await call("POST", "revoke", {}); } catch { /* offline: the relay sweeps silent devices */ }
    if (creds) forget();
  }

  return {
    pairingCode,
    run,
    disconnect,
    status: () => call("GET", "status") as Promise<{ linked: boolean; label?: string; waiting?: string }>,
    registered: () => Boolean(creds),
  };
}
