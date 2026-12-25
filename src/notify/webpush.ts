// Web Push (ADR-0045): IMPEX's notifications on the PC browser and on the iPhone (the app added to the Home Screen),
// even with the window closed. No dependency: VAPID (RFC 8292) signs with ES256 and the message is encrypted with
// aes128gcm (RFC 8291) using node:crypto. Keys and subscriptions live in data/push.json.
import crypto from "node:crypto";
import fs from "node:fs";
import { writeFileAtomic } from "../shared/json-store.ts";
import type { Channel } from "./notifier.ts";

export interface PushSubscription { endpoint: string; keys: { p256dh: string; auth: string } }
interface PushFile { publicKey: string; privateJwk: crypto.JsonWebKey; subs: PushSubscription[] }

const b64u = (b: Buffer) => b.toString("base64url");
const unb64u = (s: string) => Buffer.from(s, "base64url");
const hmac = (key: Buffer, data: Buffer) => crypto.createHmac("sha256", key).update(data).digest();

/** RFC 8291: the payload encrypted for one browser, as the request body. */
export function encryptPayload(payload: Buffer, sub: PushSubscription): Buffer {
  const uaPublic = unb64u(sub.keys.p256dh);
  const auth = unb64u(sub.keys.auth);
  const ecdh = crypto.createECDH("prime256v1");
  const asPublic = ecdh.generateKeys();
  const shared = ecdh.computeSecret(uaPublic);
  const ikm = hmac(hmac(auth, shared), Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic, Buffer.from([1])]));
  const salt = crypto.randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01", "binary")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01", "binary")).subarray(0, 12);
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([payload, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
}

/** A banner that reads well on a lock screen: a short title with a fitting symbol, plain text, no markdown. */
export function banner(title: string, body: string): { title: string; body: string } {
  const plain = body
    .replace(/\*\*|__|`/g, "").replace(/^#+\s*/gm, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^\s*[-*•]\s+/gm, "• ").replace(/\n{2,}/g, "\n").trim();
  const t = title.replace(/^IMPEX:\s*/i, "").trim() || "IMPEX";
  const icon = /starting soon|meeting|calendar/i.test(t) ? "📅" : /remind/i.test(t) ? "⏰" : /needs you|approve/i.test(t) ? "👋" : /brief|morning/i.test(t + plain.slice(0, 40)) ? "☀️" : /replied/i.test(t) ? "💬" : /fail|error|alert/i.test(t) ? "⚠️" : "✨";
  return { title: `${icon} ${t}`.slice(0, 60), body: plain.length > 220 ? `${plain.slice(0, 217).trimEnd()}…` : plain };
}

export interface WebPush {
  publicKey: string;
  subscribe(sub: PushSubscription): void;
  unsubscribe(endpoint: string): void;
  count(): number;
  send(title: string, body: string): Promise<{ sent: number; failed: number }>;
  /** The full text of a sent notification, for "tap to hear it" (ADR-0058). */
  message(id: string): { title: string; text: string } | undefined;
  channel(): Channel;
}

export function createWebPush(o: { file: string; fetch?: typeof globalThis.fetch; warn?: (event: string, detail: string) => void; onChange?: () => void }): WebPush {
  const fetchFn = o.fetch ?? globalThis.fetch;
  let data: PushFile;
  try {
    data = JSON.parse(fs.readFileSync(o.file, "utf8")) as PushFile;
    if (!data.publicKey || !data.privateJwk) throw new Error("incomplete");
  } catch {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const jwk = publicKey.export({ format: "jwk" });
    data = { publicKey: b64u(Buffer.concat([Buffer.from([4]), unb64u(jwk.x!), unb64u(jwk.y!)])), privateJwk: privateKey.export({ format: "jwk" }), subs: [] };
  }
  const save = () => {
    try {
      writeFileAtomic(o.file, JSON.stringify(data, null, 2), 0o600);
    } catch (e) {
      o.warn?.("push_save_failed", e instanceof Error ? e.message : String(e));
    }
  };
  save();
  const key = crypto.createPrivateKey({ key: data.privateJwk, format: "jwk" });

  /** RFC 8292: a short-lived signed token for the push service of that endpoint. */
  function vapid(endpoint: string): string {
    const head = b64u(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
    const claims = b64u(Buffer.from(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "mailto:impex@users.noreply.github.com" })));
    const sig = crypto.sign("sha256", Buffer.from(`${head}.${claims}`), { key, dsaEncoding: "ieee-p1363" });
    return `vapid t=${head}.${claims}.${b64u(sig)}, k=${data.publicKey}`;
  }

  const recent = new Map<string, { title: string; text: string }>();
  async function send(title: string, body: string) {
    const id = crypto.randomBytes(6).toString("hex");
    recent.set(id, { title, text: body });
    if (recent.size > 50) recent.delete(recent.keys().next().value as string);
    const b = banner(title, body);
    const long = body.length > 160;
    const payload = Buffer.from(JSON.stringify({ ...b, ...(long ? { body: `${b.body.split(/(?<=[.!?])\s/)[0]!.slice(0, 140)} Tap to hear the rest.` } : {}), id }));
    let sent = 0, failed = 0;
    for (const sub of [...data.subs]) {
      try {
        const res = await fetchFn(sub.endpoint, {
          method: "POST",
          headers: { authorization: vapid(sub.endpoint), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "86400", urgency: "high" },
          body: new Uint8Array(encryptPayload(payload, sub)),
          signal: AbortSignal.timeout(20_000),
        });
        if (res.status === 404 || res.status === 410) {
          data.subs = data.subs.filter((s) => s.endpoint !== sub.endpoint); // that browser unsubscribed
          save();
          failed++;
        } else if (!res.ok) {
          failed++;
          o.warn?.("push_failed", `HTTP ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`);
        } else sent++;
      } catch (e) {
        failed++;
        o.warn?.("push_failed", e instanceof Error ? e.message : String(e));
      }
    }
    return { sent, failed };
  }

  return {
    publicKey: data.publicKey,
    subscribe(sub) {
      if (!/^https:\/\//.test(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) throw new Error("That is not a push subscription.");
      data.subs = [...data.subs.filter((s) => s.endpoint !== sub.endpoint), { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } }].slice(-20);
      save();
      o.onChange?.();
    },
    unsubscribe(endpoint) {
      data.subs = data.subs.filter((s) => s.endpoint !== endpoint);
      save();
    },
    count: () => data.subs.length,
    message: (id) => recent.get(id),
    send,
    channel: () => ({
      name: "webpush", priority: 5, kind: "local",
      send: async (text, { title }) => {
        // Never counted as delivered when there is nothing to deliver to: the email fallback depends on it (ADR-0098).
        if (!data.subs.length) throw new Error("No device has notifications turned on.");
        const r = await send(title ?? "IMPEX", text);
        if (!r.sent && r.failed) throw new Error("No browser accepted the notification.");
      },
    }),
  };
}
