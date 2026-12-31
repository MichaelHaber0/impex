// The public iMessage line on this machine, for holding made-up conversations with it (scripts/talk-public-line.ts): the
// real accounts, platform, seats, conversation layer, model gate, model broker and HTTP server, assembled as index.ts
// does it. Replaced: Photon (a stand-in that keeps the bubbles), the clock (it can be moved, so a reminder for tomorrow
// arrives now) and, unless told otherwise, speech. Models are live free endpoints that need no key; the web is live.
//
// Only invented people belong here: open endpoints may keep and train on what they are sent. Nothing reaches Photon or a
// real phone number (the numbers are 555-01xx, which nobody has).
import { createHmac, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { brokerModels, brokerSpeech } from "../src/billing/model-broker-client.ts";
import { modelBroker, ModelPool, modelTransports, type SpeechTransport } from "../src/billing/model-broker.ts";
import type { CallEvent } from "../src/call/desk.ts";
import type { AdapterRequest, AdapterResult, ProviderAdapter } from "../src/models/types.ts";
import { Accounts } from "../src/public/accounts.ts";
import { PublicAssistant } from "../src/public/assistant.ts";
import { createIMessageLine } from "../src/public/imessage-line.ts";
import type { Candidate, ProviderPolicy } from "../src/public/model-gate.ts";
import { createPlatform } from "../src/public/platform.ts";
import { publicServer } from "../src/public/server.ts";
import { publicFetch } from "../src/public/web.ts";

const PROJECT = "pho_prj_talk", LINE = "+12025550199", ORIGIN = "https://public.example";

export interface Bubble { at: number; kind: string; text: string; replyTo?: string; file?: { name: string; mime: string; bytes: Buffer } }
export interface ModelCall { at: number; model: string; ms: number; tools: string[]; text: string; error?: string; tokens?: number; offered: number }
export interface Person { name: string; phone: string; user: string; space: string; bubbles: Bubble[]; read: number; account?: string }

export interface WorldOptions {
  /** `provider/model` ids, tried by the gate as in production (same tier, least used first). */
  models: string[];
  /** Those of `models` that see pictures. */
  sees?: string[];
  /** Open endpoints that must answer (IMPEX_BROKER_KEYLESS). */
  keyless?: string;
  /** Writes a recording down. Default: the stand-in below, which knows what the pretend phone said. */
  speech?: SpeechTransport;
  /** A scripted model instead of the live ones (the rig's own test). */
  scripted?: (req: AdapterRequest) => Promise<Pick<AdapterResult, "text"> & { tools?: [string, object][] }>;
  /** What one person may use a day. */
  perPerson?: { requests: number; tokens: number };
  /** What the whole line may use a day at one provider. */
  pool?: { requestsPerDay: number; tokensPerDay: number };
  /** Made-up web pages by their address, such as one person's appointment; every other address is the real web. */
  pages?: Readonly<Record<string, string>>;
  onEvent?: (line: string) => void;
}

/** A WAV of silence as a phone or the call page sends one; its length says which words the stand-in ear hears. */
export function recording(words: string): Buffer {
  const pcm = Buffer.alloc(32_000 + words.length * 2), h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(16_000, 24); h.writeUInt32LE(32_000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

const until = async (ok: () => boolean, ms: number) => { const end = Date.now() + ms; while (Date.now() < end) { if (ok()) return true; await new Promise((r) => setTimeout(r, 50)); } return ok(); };

export async function openWorld(o: WorldOptions) {
  const dir = mkdtempSync(join(tmpdir(), "impex-talk-"));
  const clock = { ahead: 0 };
  const now = () => Date.now() + clock.ahead;
  const events: string[] = [];
  const log = (event: string) => { events.push(event); o.onEvent?.(event); };
  const accounts = new Accounts(join(dir, "accounts.sqlite"), randomBytes(32));

  // ---- Models: the line's own client -> the real broker -> the live endpoint. ----
  const split = o.models.map((id) => { const i = id.indexOf("/"); return { provider: id.slice(0, i), model: id.slice(i + 1) }; });
  const pool = o.pool ?? { requestsPerDay: 100_000, tokensPerDay: 1e9 };
  // Treated as a normal provider, not a last resort, so tools and memory are used as they are with Groq and Gemini.
  const policies: ProviderPolicy[] = [...new Set([...split.map((s) => s.provider), "groq"])].map((provider) => ({ provider, endUsers: "allowed", trainsOnPrompts: provider === "groq" ? false : "unknown", pool }));
  const candidates: Candidate[] = split.map((s) => ({ ...s, price: { input: 0, output: 0 }, tier: "efficient", context: 128_000, tools: true, ...(o.sees?.includes(`${s.provider}/${s.model}`) ? { vision: true } : {}) }));
  const calls: ModelCall[] = [];
  const heardOf = new Map<number, string>(); // what the pretend phone recorded, by the recording's length (the stand-in's ear)
  const transports = o.scripted ? new Map<string, Pick<ProviderAdapter, "complete">>() : modelTransports({ IMPEX_BROKER_KEYLESS: o.keyless ?? "kilo,pollinations,llm7,zen,horde" });
  const broker = modelBroker({
    policies: () => ({ policies, candidates }), transports, pool: new ModelPool(new DatabaseSync(":memory:")), timeoutMs: 40_000,
    speech: new Map([["groq", o.speech ?? (async (audio) => { await new Promise((r) => setTimeout(r, 700)); return heardOf.get(audio.length) ?? [...heardOf.values()].at(-1) ?? ""; })]]),
  });
  const overBroker = (async (url: string | URL | Request, init?: RequestInit) => {
    const raw: unknown = await new Response(init?.body as ConstructorParameters<typeof Response>[0], { headers: { "content-type": "application/json" } }).json();
    const r = String(url).endsWith("/transcribe") ? await broker.transcribe(raw) : await broker.complete(raw);
    return Response.json(r.body, { status: r.status });
  }) as typeof fetch;
  const live = brokerModels({ fetch: overBroker })("");
  const rules = { fail: undefined as undefined | ((req: AdapterRequest) => { status: number; retryAfterMs?: number; message: string } | undefined) };
  const complete = async (req: AdapterRequest): Promise<AdapterResult> => {
    const at = Date.now(), entry: ModelCall = { at, model: `${req.model.provider}/${req.model.id}`, ms: 0, tools: [], text: "", offered: req.tools?.length ?? 0 };
    calls.push(entry);
    try {
      const refuse = rules.fail?.(req);
      if (refuse) throw Object.assign(new Error(refuse.message), refuse);
      let r: AdapterResult;
      if (o.scripted) {
        const s = await o.scripted(req);
        r = { text: s.text, toolCalls: (s.tools ?? []).map(([name, input], i) => ({ id: `c${calls.length}_${i}`, name, input })), model: req.model.id, stopReason: "end", tokens: { input: 50, output: 10, cacheRead: 0, cacheWrite: 0 }, native: null };
      } else r = await live.complete(req);
      entry.tools = (r.toolCalls ?? []).map((c) => `${c.name} ${JSON.stringify(c.input)}`);
      entry.text = r.text;
      entry.tokens = r.tokens.input + r.tokens.output;
      return r;
    } catch (e) { entry.error = `${String((e as { status?: unknown }).status ?? "")} ${e instanceof Error ? e.message : String(e)}`.trim(); throw e; } finally { entry.ms = Date.now() - at; }
  };

  const wishes: string[] = [], opened: string[] = [], { pages } = o;
  const webFetch: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input)).href, ours = Object.keys(pages ?? {}).some((p) => new URL(p).origin === new URL(url).origin);
    if (!ours) return publicFetch(input, init);
    opened.push(url);
    return new Response(pages![url] ?? "<p>Done. Thank you.</p>", { headers: { "content-type": "text/html" } });
  };
  const platform = createPlatform({
    accounts, dataDir: dir, memoryLimit: 1e12, now, policies, candidates, webFetch,
    providers: () => ({ complete }), speech: brokerSpeech({ provider: "groq", fetch: overBroker }), log,
    feedback: { mailer: { deliver: async (d) => { wishes.push(...d.items.map((i) => i.text)); return true; } } },
  });
  platform.control.update("talk", { userRequestsPerDay: o.perPerson?.requests ?? 100_000, userTokensPerDay: o.perPerson?.tokens ?? 1e9 });

  // ---- The Photon stand-in: keeps what a phone would show. ----
  const people = new Map<string, Person>();
  const files = new Map<string, { name: string; type: string; bytes: Buffer }>();
  let ids = 0;
  const request = (async (resource: Request | string | URL, init?: RequestInit) => {
    const req = new Request(resource, init), url = new URL(req.url), at = url.pathname;
    if (url.origin !== "https://api.photon.codes") throw new Error("The pretend phone only knows Photon's address.");
    if (at.endsWith("/platforms/imessage/assignments") && req.method === "POST") return Response.json({ id: `pho_asg_${++ids}`, projectId: PROJECT, platform: "imessage", handle: (await req.json() as { handle: string }).handle, assignedPhoneNumber: LINE }, { status: 201 });
    if (/\/assignments\//.test(at)) return Response.json({ id: at.split("/").at(-1), projectId: PROJECT, platform: "imessage", handle: LINE, assignedPhoneNumber: LINE, releasedAt: new Date(now()).toISOString() });
    const att = /\/attachments\/([\w-]+)(\/content)?$/.exec(at), f = att && files.get(att[1]!);
    if (f) return att[2] ? new Response(new Uint8Array(f.bytes), { headers: { "content-type": f.type } }) : Response.json({ id: att[1], filename: f.name, contentType: f.type, sizeBytes: f.bytes.length });
    if (at.endsWith("/attachments") && req.method === "POST") {
      // multipart/related: a JSON part that names the file, then its bytes.
      const id = `pho_att_out${++ids}`, body = Buffer.from(await req.arrayBuffer()), edge = /boundary=(\S+)/.exec(req.headers.get("content-type") ?? "")?.[1] ?? "";
      const [, about, bytes] = body.toString("latin1").split(`--${edge}`).map((part) => part.slice(part.indexOf("\r\n\r\n") + 4, -2));
      const f2 = JSON.parse(Buffer.from(about ?? "", "latin1").toString("utf8")) as { filename?: string; contentType: string };
      files.set(id, { name: f2.filename ?? "file", type: f2.contentType, bytes: Buffer.from(bytes ?? "", "latin1") });
      return Response.json({ id }, { status: 201 });
    }
    if (req.method === "GET") return Response.json({ id: at.split("/").at(-1), status: "delivered" });
    if (at.endsWith("/messages")) {
      const b = await req.json() as { spaceId: string; parentMessageId?: string; content: { type: string; text?: string; attachmentId?: string } };
      const p = [...people.values()].find((x) => x.space === b.spaceId), file = b.content.attachmentId ? files.get(b.content.attachmentId) : undefined;
      if (p && !["typing", "message.read"].includes(b.content.type)) p.bubbles.push({ at: Date.now(), kind: b.content.type, text: b.content.text ?? (file ? `[${file.name}, ${file.bytes.length} bytes]` : `[${b.content.type}]`), ...(b.parentMessageId ? { replyTo: b.parentMessageId } : {}), ...(file ? { file: { name: file.name, mime: file.type, bytes: file.bytes } } : {}) });
    }
    return Response.json({ id: `pho_msg_out${++ids}`, status: "dispatched" }, { status: 202 });
  }) as typeof fetch;

  const secret = randomBytes(32);
  const line = createIMessageLine({
    mode: "public", projectId: PROJECT, apiKey: "talk-key-0123456789abcdef", webhookSecret: `whsec_${secret.toString("base64")}`, now,
    accounts, platform, dbFile: join(dir, "imessage-os.sqlite"), cardUrl: ORIGIN, callOrigin: ORIGIN, request, log,
  });
  const { server, drained } = publicServer({ accounts, assistant: new PublicAssistant(accounts), origin: ORIGIN, platform: platform.api, trustProxy: true, imessage: line.imessage, imessageOs: line.imessageOs, ...(line.callRoutes ? { calls: line.callRoutes } : {}), now, log });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;

  let seq = Date.now() % 1e9;
  /** One message from the person's phone, signed as Photon signs it. Returns its id. */
  async function hook(p: Person, content: Record<string, unknown>, parent?: string): Promise<string> {
    const n = ++seq, id = `pho_evt_${n}`, message = `pho_msg_in${n}`, common = { projectId: PROJECT, platform: "imessage" };
    const body = JSON.stringify({ id, type: "message.received", data: { projectId: PROJECT, object: {
      ...common, id: message, status: "received", sentBy: { ...common, id: p.user, handle: p.phone, kind: "human" }, receivedBy: { ...common, id: "pho_usr_line", handle: LINE, kind: "agent" },
      space: { ...common, id: p.space, kind: "direct", participantIds: [p.user, "pho_usr_line"] }, content, ...(parent ? { parentMessageId: parent } : {}),
    } } });
    const ts = String(Math.floor(Date.now() / 1000)), signature = "v1," + createHmac("sha256", secret).update(`${id}.${ts}.`).update(body).digest("base64");
    const res = await fetch(`http://127.0.0.1:${port}/photon/public-webhook`, { method: "POST", headers: { "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": signature, "x-impex-client-ip": "198.51.100.1" }, body });
    await res.arrayBuffer();
    if (res.status !== 204) throw new Error(`The webhook answered ${res.status}.`);
    return message;
  }
  const person = (name: string): Person => {
    const known = people.get(name);
    if (known) return known;
    const n = 100 + people.size, p: Person = { name, phone: `+12025550${n}`, user: `pho_usr_${n}`, space: `pho_spc_${n}`, bubbles: [], read: 0 };
    people.set(name, p);
    return p;
  };

  return {
    dir, port, platform, line, accounts, calls, events, wishes,
    /** Addresses of the made-up sites that were asked for, in order. */
    opened, people, files, rules, now, person, hook,
    /** The website's Start button, then the phrase it shows, texted from the phone. */
    async signUp(name: string): Promise<string> {
      const p = person(name);
      const res = await fetch(`http://127.0.0.1:${port}/api/imessage/start`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", "x-impex-client-ip": `203.0.113.${people.size}` }, body: JSON.stringify({ phone: p.phone }) });
      const { phrase } = await res.json() as { phrase?: string };
      if (!phrase) throw new Error(`Sign-up answered ${res.status}.`);
      await hook(p, { type: "text", text: phrase });
      await until(() => line.imessage.counts().active >= [...people.values()].filter((x) => x.account).length + 1, 10_000);
      p.account = String(accounts.attach((db) => db.prepare("SELECT account FROM imessage_lines WHERE state = 'active' ORDER BY updated DESC, rowid DESC LIMIT 1").get()!.account));
      return phrase;
    },
    say: (name: string, text: string, parent?: string) => hook(person(name), { type: "text", text }, parent),
    /** A file, photo or voice note from the phone. `words`: what a voice note says, for the stand-in ear. */
    async sendFile(name: string, f: { name: string; type: string; bytes: Buffer }, words?: string): Promise<string> {
      const id = `pho_att_in${++ids}`;
      files.set(id, f);
      if (words !== undefined) heardOf.set(f.bytes.length, words);
      return hook(person(name), { type: words !== undefined ? "voice" : "attachment", attachmentId: id });
    },
    /** Opens the newest call link as the call page does and talks: words in, the sentences the phone would speak out. */
    async call(name: string) {
      const key = person(name).bubbles.map((b) => /\/call#([a-f0-9]{64})/.exec(b.text)?.[1]).findLast(Boolean), spoken: CallEvent[] = [];
      let cookie = "";
      const ask = (path: string, body?: Buffer | string) => new Promise<{ status: number; text: string }>((resolve, reject) => {
        httpRequest({ host: "127.0.0.1", port, path, method: body === undefined ? "GET" : "POST", headers: { host: new URL(ORIGIN).host, origin: ORIGIN, "x-impex-client-ip": "203.0.113.9", ...(cookie ? { cookie } : {}) } }, (res) => {
          cookie = res.headers["set-cookie"]?.[0]?.split(";")[0] ?? cookie;
          const stream = path === "/call/events";
          let text = "";
          res.setEncoding("utf8").on("data", (d: string) => {
            text += d;
            if (stream) for (let i; (i = text.indexOf("\n\n")) >= 0; text = text.slice(i + 2)) { const e = /^data: (.*)$/m.exec(text.slice(0, i))?.[1]; if (e) spoken.push(JSON.parse(e) as CallEvent); }
          }).on("end", () => resolve({ status: res.statusCode!, text }));
          if (stream) resolve({ status: res.statusCode!, text });
        }).on("error", reject).end(body);
      });
      const opened = await ask("/call/open", JSON.stringify({ key }));
      if (opened.status !== 200) throw new Error(`The call did not open: ${opened.status} ${opened.text}`);
      await ask("/call/events");
      return {
        /** Says it, and waits until IMPEX has said all of its answer. */
        async say(words: string, maxMs = 90_000): Promise<{ spoken: string[]; firstMs: number }> {
          const wav = recording(words), from = spoken.length, began = Date.now(), said = () => spoken.slice(from).filter((e) => e.type === "say");
          let firstMs = 0, seen = 0, at = began;
          heardOf.set(wav.length, words);
          const r = await ask("/call/turn", wav);
          if (r.status !== 200) throw new Error(`The call answered ${r.status}: ${r.text}`);
          while (Date.now() - began < maxMs && !(seen && Date.now() - at > 2_500 && !line.imessageOs.stats().running)) {
            await new Promise((done) => setTimeout(done, 50));
            if (said().length > seen) { seen = said().length; at = Date.now(); firstMs ||= at - began; }
          }
          for (const e of said()) await ask(`/call/heard?id=${e.id}`, "");
          return { spoken: said().map((e) => e.text), firstMs };
        },
        hangUp: () => ask("/call/end", ""),
      };
    },
    /** Moves the clock, so that what is due by then arrives now. */
    later(ms: number) { clock.ahead += ms; },
    /** The bubbles since the last look, once nothing has come for `quietMs` and nobody is being answered. */
    async replies(name: string, o2: { quietMs?: number; maxMs?: number; atLeast?: number } = {}): Promise<Bubble[]> {
      const p = person(name), quiet = o2.quietMs ?? 2_500, end = Date.now() + (o2.maxMs ?? 200_000), began = Date.now();
      for (;;) {
        const s = line.imessageOs.stats();
        const last = Math.max(began, p.bubbles.at(-1)?.at ?? 0), fresh = p.bubbles.length - p.read;
        if (fresh >= (o2.atLeast ?? 1) && Date.now() - last > quiet && !s.running && !s.waiting) break;
        if (Date.now() > end) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      const out = p.bubbles.slice(p.read);
      p.read = p.bubbles.length;
      return out;
    },
    async close() { line.hangUp(); server.closeIdleConnections(); await new Promise<void>((r) => server.close(() => r())); await drained(); accounts.close(); rmSync(dir, { recursive: true, force: true }); },
  };
}
export type World = Awaited<ReturnType<typeof openWorld>>;
