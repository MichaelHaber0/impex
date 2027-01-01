// The whole public iMessage line in one process, for tests: the real line, layer, platform, jobs and web server; Photon is a stub
// fetch, the model is a script, speech is a stub; HTTP runs on loopback and SQLite is real. No phone, no network.
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { AdapterRequest } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { PublicAssistant } from "../../src/public/assistant.ts";
import type { ContactCardOptions } from "../../src/public/contact-card.ts";
import { createIMessageLine } from "../../src/public/imessage-line.ts";
import type { Speech } from "../../src/public/media.ts";
import type { Candidate, ProviderPolicy } from "../../src/public/model-gate.ts";
import { createPlatform } from "../../src/public/platform.ts";
import { publicServer } from "../../src/public/server.ts";

const projectId = "pho_prj_publicline", lineNumber = "+12025550199";
export const origin = "https://public.example";
export const alice = "+12025550111", bob = "+12025550122";
export type Step = { text?: string; tools?: [string, object][] };
export type Script = (req: AdapterRequest, last: string) => Step | Promise<Step>;
/** A second of silence as a WAV; the stub that writes speech down reads `mark` from it. */
export const wav = (mark = "") => { const pcm = Buffer.alloc(16_000 * 2); pcm.write(mark, 0, "utf8"); const h = Buffer.alloc(44); h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(16_000, 24); h.writeUInt32LE(32_000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40); return Buffer.concat([h, pcm]); };
/** Waits for something to happen. The limit is for what never happens: a busy GitHub machine takes 35 times as long as this test does elsewhere. */
export const until = async (ok: () => boolean, what: string, ms = 20_000) => { const end = Date.now() + ms; while (Date.now() < end) { if (ok()) return; await new Promise((r) => setTimeout(r, 10)); } assert.fail(`timed out: ${what}`); };

/** Every test begins at noon in New York, whatever the hour it runs at: the made-up phones are from Washington, and IMPEX texts nobody at night. */
const toNoon = (17 * 3_600_000 - Date.now() % 86_400_000 + 86_400_000) % 86_400_000;

export async function setup(t: TestContext, script: Script, o: { dir?: string; key?: Buffer; phoneWaitMs?: number; progressMs?: number; speak?: boolean; calls?: boolean; web?: typeof fetch; workEveryMs?: number; card?: ContactCardOptions; candidates?: Candidate[]; signer?: string; feedback?: boolean; /** The owner's provider file, when a test is about it. */ policies?: ProviderPolicy[]; /** Parts of the speech engine that differ from the stub. */ speech?: Partial<Speech> } = {}) {
  const dir = o.dir ?? mkdtempSync(join(tmpdir(), "impex-parity-"));
  const key = o.key ?? randomBytes(32);
  const clock = { ahead: toNoon };
  const now = () => Date.now() + clock.ahead;
  const accounts = new Accounts(join(dir, "accounts.sqlite"), key);
  const asked: AdapterRequest[] = [];
  const speech = { broken: false, heard: 0 };
  const spokenTexts: string[] = [], log: string[] = [], logged: Record<string, unknown>[] = [];
  const platform = createPlatform({
    accounts, dataDir: dir, memoryLimit: 1e12, now,
    ...(o.web ? { webFetch: o.web } : {}), ...(o.signer ? { shortcutSigner: o.signer } : {}), ...(o.feedback ? { feedback: { mailer: { async send() { return true; } } as never } } : {}),
    policies: o.policies ?? [{ provider: "groq", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 1000, tokensPerDay: 10_000_000 } }, { provider: "cloudflare", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 1000, tokensPerDay: 10_000_000 } }],
    candidates: o.candidates ?? [{ provider: "groq", model: "m", price: { input: 0, output: 0 }, tier: "efficient", context: 128_000, tools: true }],
    speech: { provider: "groq", speakProvider: "cloudflare", transcribe: async (audio) => (speech.heard++, audio.subarray(44, 60)).toString("utf8").replace(/\0+$/, "") === "stop" ? "Stop." : "what is my dog called",
      ...(o.speak === false ? {} : { synthesize: async (text: string) => { spokenTexts.push(text); if (speech.broken) throw new Error("no voice"); return { audio: Buffer.from("mp3:" + text), mime: "audio/mpeg" }; } }), ...o.speech },
    providers: () => ({ async complete(req: AdapterRequest) {
      await new Promise((r) => setTimeout(r, 0)); // a real model answers over the network: meanwhile the others are served (E-1751 measures that)
      asked.push(structuredClone({ ...req, signal: undefined }) as unknown as AdapterRequest);
      const r = await script(req, req.messages.at(-1)!.text);
      return { text: r.text ?? "", toolCalls: (r.tools ?? []).map(([name, input], i) => ({ id: `c${asked.length}_${i}`, name, input })), model: "m", stopReason: "end", tokens: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0 }, native: null };
    } }) as never,
  });
  const secret = randomBytes(32);
  const sent: { to: string; type: string; text: string; id: string; parentMessageId?: string }[] = [];
  /** `bytes`: the request as it came; `file`: what is in it. */
  const uploads: { type: string; bytes: Buffer; name: string; file: Buffer }[] = [];
  const files = new Map<string, { name: string; type: string; bytes: Buffer }>(), downloads: string[] = [];
  let assignments = 0, ids = 0;
  const request = (async (resource: Request | string | URL, init?: RequestInit) => {
    const req = resource instanceof Request ? resource : new Request(resource, init), url = new URL(req.url);
    if (url.pathname.endsWith("/platforms/imessage/assignments") && req.method === "POST") return Response.json({ id: `pho_asg_${++assignments}`, projectId, platform: "imessage", handle: (await req.json() as { handle: string }).handle, assignedPhoneNumber: lineNumber }, { status: 201 });
    if (/\/assignments\//.test(url.pathname)) return Response.json({ id: url.pathname.split("/").at(-1), projectId, platform: "imessage", handle: alice, assignedPhoneNumber: lineNumber, releasedAt: new Date().toISOString() });
    const att = /\/attachments\/([\w-]+)(\/content)?$/.exec(url.pathname), f = att && files.get(att[1]!);
    if (f && att[2]) downloads.push(att[1]!);
    if (f) return att[2] ? new Response(new Uint8Array(f.bytes), { headers: { "content-type": f.type } }) : Response.json({ id: att[1], filename: f.name, contentType: f.type, sizeBytes: f.bytes.length });
    if (url.pathname.endsWith("/attachments")) {
      // The library's own form of an upload: a part that describes the file, then the file (multipart/related).
      const bytes = Buffer.from(await req.arrayBuffer());
      const about = bytes.indexOf("\r\n\r\n") + 4, end = bytes.indexOf("\r\n", about), start = bytes.indexOf("\r\n\r\n", end) + 4;
      const { filename, sizeBytes } = JSON.parse(bytes.toString("utf8", about, end)) as { filename: string; sizeBytes: number };
      uploads.push({ type: req.headers.get("content-type") ?? "", bytes, name: filename, file: bytes.subarray(start, start + sizeBytes) });
      return Response.json({ id: `pho_att_up${uploads.length}` }, { status: 201 });
    }
    if (url.pathname.endsWith("/messages")) {
      const b = await req.json() as { spaceId: string; parentMessageId?: string; content: { type: string; text?: string; attachmentId?: string } };
      if (b.content.type !== "typing") sent.push({ to: "+1202555" + b.spaceId.slice(-4), type: b.content.type, text: b.content.text ?? b.content.attachmentId ?? "", id: `pho_msg_out${ids + 1}`, ...(b.parentMessageId ? { parentMessageId: b.parentMessageId } : {}) });
    }
    return Response.json({ id: `pho_msg_out${++ids}`, status: "dispatched" }, { status: 202 });
  }) as typeof fetch;
  const line = createIMessageLine({
    mode: "operator", projectId, apiKey: "test-key-0123456789abcdef", webhookSecret: `whsec_${secret.toString("base64")}`, testHandles: [alice, bob], now,
    accounts, platform, dbFile: join(dir, "imessage-os.sqlite"), cardUrl: origin, request, ...(o.calls === false ? {} : { callOrigin: origin }),
    log: (e, d) => { log.push(e); if (d) logged.push({ event: e, ...d }); },
    layer: { quietMs: 60, ...(o.progressMs ? { progressMs: o.progressMs } : {}), contactCard: o.card ?? { name: "IMPEX", url: origin, intro: "Tap the card." }, phoneWaitMs: o.phoneWaitMs ?? 30_000, workEveryMs: o.workEveryMs ?? 15, encodeVoice: async (b) => Buffer.concat([Buffer.from("m4a:"), b]) },
  });
  const { server } = publicServer({ accounts, assistant: new PublicAssistant(accounts), origin, platform: platform.api, trustProxy: true, imessage: line.imessage, imessageOs: line.imessageOs, ...(line.callRoutes ? { calls: line.callRoutes } : {}), now });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  let closed = false;
  const close = async (keep = false) => { if (closed) return; closed = true; line.hangUp(); server.closeIdleConnections(); await new Promise<void>((r) => server.close(() => { accounts.close(); if (!keep) rmSync(dir, { recursive: true, force: true }); r(); })); };
  t.after(() => close());
  const port = (server.address() as { port: number }).port, base = `http://127.0.0.1:${port}`;
  let seq = Math.floor(Math.random() * 1e9);
  const send = async (phone: string, content: Record<string, unknown>, more: { parentMessageId?: string } = {}) => {
    const n = ++seq, id = `pho_evt_${n}`, common = { projectId, platform: "imessage" }, user = "pho_usr_" + phone.slice(-4);
    const body = JSON.stringify({ id, type: "message.received", data: { projectId, object: { ...common, id: `pho_msg_${n}`, status: "received",
      sentBy: { ...common, id: user, handle: phone, kind: "human" }, receivedBy: { ...common, id: "pho_usr_line", handle: lineNumber, kind: "agent" },
      space: { ...common, id: "pho_spc_" + phone.slice(-4), kind: "direct", participantIds: [user, "pho_usr_line"] }, content, ...more } } });
    const ts = String(Math.floor(Date.now() / 1000)), signature = "v1," + createHmac("sha256", secret).update(`${id}.${ts}.`).update(body).digest("base64");
    const res = await fetch(`${base}/photon/public-webhook`, { method: "POST", headers: { "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": signature, "x-impex-client-ip": "198.51.100.1" }, body });
    await res.arrayBuffer();
    return res.status;
  };
  const text = (phone: string, words: string) => send(phone, { type: "text", text: words });
  const texts = (phone: string) => sent.filter((m) => m.to === phone && m.type === "text").map((m) => m.text);
  const settle = async () => { for (let i = 0; i < 4; i++) { await line.imessage.kick(); await line.imessageOs.kick(); await line.imessageOs.idle(); await new Promise((r) => setTimeout(r, 10)); } };
  const first: string[] = []; // the texts a phone got while it was paired
  /** Pairs a phone and forgets the welcome messages. */
  const pair = async (phone: string) => {
    const res = await fetch(`${base}/api/imessage/start`, { method: "POST", headers: { origin, "content-type": "application/json", "x-impex-client-ip": "203.0.113.4" }, body: JSON.stringify({ phone }) });
    await text(phone, (await res.json() as { phrase: string }).phrase);
    await settle();
    first.push(...texts(phone));
    for (let i = sent.length - 1; i >= 0; i--) if (sent[i]!.to === phone) sent.splice(i, 1);
    return String(accounts.attach((db) => db.prepare("SELECT account FROM imessage_lines WHERE state = 'active' ORDER BY updated DESC, rowid DESC LIMIT 1").get()!.account));
  };
  const say = async (phone: string, words: string) => { const before = texts(phone).length; await text(phone, words); await until(() => { void line.imessageOs.kick(); return texts(phone).length > before; }, `an answer to: ${words}`); await settle(); return texts(phone).slice(before); };
  return { dir, key, line, platform, accounts, asked, sent, log, logged, uploads, files, downloads, spokenTexts, speech, send, text, texts, first, settle, pair, say, base, port, close, clock, now };
}
export type S = Awaited<ReturnType<typeof setup>>;
