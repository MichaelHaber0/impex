// Load test of the public iMessage line with simulated people (ADR-0305). Everything is local and free: the line runs as
// its own process (scripts/load-imessage-server.ts), Photon is a stand-in in this process, the model is a fake.
// Every text carries a marker (u017m00003); the fake model answers with the markers it was asked about and the owners of
// every marker it was shown, so loss, duplicates, order and one person's data reaching another are counted, not guessed.
//
// Run: node scripts/load-imessage.ts [scenario ...] [--users 100] [--seconds 60] [--rate 1] [--model-ms 1500] [--limit-mb 180 [--bare]] [--json file]
// Scenarios: steady burst flood slowfile bigfiles badfiles voicenotes scans faults kill ratelimit broker soak (default: all but soak). Exit code 1 when
// a text was lost in silence, answered twice or out of order, or reached another person. What it cannot show: Photon's and
// the free models' real speed and limits, a real phone, the 1 GB server's disk and CPU (--limit-mb sets its memory limit; --bare leaves out
// the settings of deploy/impex-public-memory.conf).
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { deflateSync } from "node:zlib";
import { isEntryPoint } from "../src/shared/entry.ts";
import { SMALL_FLAGS } from "../src/shared/room.ts";
import { imagePdf } from "../test/unit/scan-kit.ts";
import { zipStore } from "../test/unit/zip-helper.ts";
import type { ServerConfig } from "./load-imessage-server.ts";

const PROJECT = "pho_prj_loadtest", LINE = "+12025550199", ORIGIN = "https://public.example";
const TOKEN = /u\d{3}m\d{5}/g;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const pct = (xs: readonly number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]!) : 0; };
const mb = (n: number) => Math.round(n / 1048576);

/** Notes that are not an answer, by what they tell the person. */
const NOTES: readonly [string, RegExp][] = [
  ["busy", /still on your last message/i], ["flood", /faster than I can read/i], ["restart", /I restarted/i],
  ["no-model", /free AI (?:model|capacity|allowance)|AI is paused/i], ["failed", /couldn't|could not|too many/i], ["stop", /^(?:Stopped|Nothing is running)/],
];

interface Text { token: string; due: number; accepted?: number }
interface Bubble { id: string; at: number; text: string }
interface Person { n: number; phone: string; space: string; user: string; seq: number; texts: Text[]; bubbles: Bubble[]; tail: Promise<void>; flood?: boolean }
interface Faults { refuse?: number; limit?: number; lost?: number; duplicate?: number; delayMs?: number }
interface Stats { rss: number; heap: number; external: number; cpuMs: number; loopP99Ms: number; loopMaxMs: number; calls: number; peakTurns: number; limited: number; events: Record<string, number>; layer: { outbox: Record<string, number>; running: number }; seats: Record<string, number> }

export interface World { users: number; modelMs: number; models?: number; modelRpm?: number; providers?: number; atOnce?: number; faults?: Faults; gc?: boolean; receipts?: boolean; verbose?: boolean;
  /** Megabytes the server process may use, enforced by the kernel as systemd's MemoryMax does (Linux cgroup v1, root); 0: no limit. */
  limitMb?: number;
  /** Without the memory settings of deploy/impex-public-memory.conf, as a unit runs that does not have them. */
  bare?: boolean }

/** What the service's memory drop-in sets, so that the test measures what is installed. */
const SERVICE_ENV: Record<string, string> = Object.fromEntries([.../^Environment=(.*)$/m.exec(readFileSync(new URL("../deploy/impex-public-memory.conf", import.meta.url), "utf8"))![1]!.matchAll(/(\w+)=(\S+)/g)].map((m) => [m[1]!, m[2]!]));

function memoryDir(): string | undefined {
  try {
    const own = /^\d+:memory:(\S+)$/m.exec(readFileSync("/proc/self/cgroup", "utf8"))?.[1];
    return own ? `/sys/fs/cgroup/memory${own}/impex-load-${process.pid}` : undefined;
  } catch { return undefined; }
}

/** A shell prefix that puts the server in its own memory group below this process's own, or "" when that is not possible here. */
function memoryGroup(mb: number): string {
  if (!mb) return "";
  try {
    const dir = memoryDir();
    if (!dir) return "";
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/memory.limit_in_bytes`, String(mb * 1024 * 1024));
    return `echo $$ > '${dir}/cgroup.procs' && `;
  } catch { return ""; }
}

export class LoadWorld {
  readonly people: Person[] = [];
  readonly dir = mkdtempSync(join(tmpdir(), "impex-imsg-load-"));
  readonly faults: Faults;
  private readonly o: World;
  private readonly key = randomBytes(32);
  private readonly accountKey = randomBytes(32).toString("hex");
  private readonly bySpace = new Map<string, Person>();
  private readonly sends = new Map<string, string>();
  private readonly photon = createServer((req, res) => { void this.answer(req, res).catch(() => { res.destroy(); }); });
  private child!: ChildProcess;
  private port = 0;
  private clock = 0;
  private events = 0;
  private bubbles = 0;
  private closing = false;
  private killing = false;
  private watch: ReturnType<typeof setInterval> | undefined;
  /** Whether the kernel's memory limit is on, and each time the server ended without being asked (it is started again). */
  limited = false;
  died: string[] = [];
  cpuBefore = 0;
  hookMs: number[] = [];
  redelivered = 0;
  hookFailures = 0;
  /** Voice notes the speech engine got whole, and any that arrived damaged. */
  heard = 0;
  garbled = 0;
  /** What an iPhone records for a five-minute voice note; the line turns it into 9.6 MB of sound first. */
  caf = Buffer.alloc(0);
  /** Files a scenario made itself, by the word in their attachment id (pho_att_own_<word>). */
  readonly files = new Map<string, { name: string; type: string; bytes: Buffer }>();
  peakRss = 0;
  samples: { at: number; rss: number; heap: number; external: number }[] = [];

  constructor(o: World) { this.o = o; this.faults = {}; }

  async open() {
    await new Promise<void>((r) => this.photon.listen(0, "127.0.0.1", r));
    await this.boot();
    for (let n = 0; n < this.o.users; n++) {
      const id = String(n).padStart(3, "0");
      const person: Person = { n, phone: `+1202556${String(n).padStart(4, "0")}`, space: `pho_spc_${id}`, user: `pho_usr_${id}`, seq: 0, texts: [], bubbles: [], tail: Promise.resolve() };
      this.people.push(person);
      this.bySpace.set(person.space, person);
    }
    // Sign-up as a visitor does it: the landing page, then the phrase from the phone. Three at a time (a line keeps unpaired seats to a share), the clock moved past
    // the ten-minute sign-up window between groups (those limits are not what this measures).
    for (let i = 0; i < this.people.length; i += 3) {
      await Promise.all(this.people.slice(i, i + 3).map(async (p) => {
        const res = await fetch(`http://127.0.0.1:${this.port}/api/imessage/start`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", "x-impex-client-ip": `203.0.113.${p.n % 250}` }, body: JSON.stringify({ phone: p.phone }) });
        const body = await res.json() as { phrase?: string; error?: string };
        if (!body.phrase) throw new Error(`Sign-up ${p.n} failed: ${res.status} ${body.error}`);
        await this.hook(p, { type: "text", text: body.phrase });
      }));
      if (i + 3 < this.people.length) await this.tellClock(601_000);
    }
    await this.until(() => this.people.every((p) => p.bubbles.length >= 3), 60_000);
    await sleep(4000);
    await this.tellClock(3_700_000); // the sign-up traffic is out of every per-minute and per-hour count
    Object.assign(this.faults, this.o.faults);
  }

  private async tellClock(ms: number) {
    this.clock += ms;
    await new Promise<void>((r) => { const on = (m: { type: string }) => { if (m.type === "clocked") { this.child.off("message", on); r(); } }; this.child.on("message", on); this.child.send({ type: "clock", ms }); });
  }

  async boot() {
    const config: ServerConfig = { dir: this.dir, port: this.port, photonPort: (this.photon.address() as { port: number }).port, accountKey: this.accountKey, projectId: PROJECT, secret: `whsec_${this.key.toString("base64")}`, seats: this.o.users, modelMs: this.o.modelMs, models: this.o.models ?? 3, modelRpm: this.o.modelRpm ?? 0, providers: this.o.providers ?? 1, atOnce: this.o.atOnce ?? 0, clock: this.clock, verbose: this.o.verbose };
    const args = [...(this.o.limitMb && !this.o.bare ? SMALL_FLAGS : []), ...(this.o.gc ? ["--expose-gc"] : []), fileURLToPath(new URL("./load-imessage-server.ts", import.meta.url))];
    const env = { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, LOAD_SERVER: JSON.stringify(config), ...(this.o.limitMb && !this.o.bare ? SERVICE_ENV : {}) };
    const group = memoryGroup(this.o.limitMb ?? 0);
    this.child = group ? spawn("/bin/sh", ["-c", `${group}exec "$0" "$@"`, process.execPath, ...args], { env, stdio: ["ignore", "inherit", "inherit", "ipc"] })
      : spawn(process.execPath, args, { env, stdio: ["ignore", "inherit", "inherit", "ipc"] });
    this.limited = group !== "";
    clearInterval(this.watch);
    this.watch = setInterval(() => this.note(), 100).unref();
    this.child.on("exit", (code, signal) => { if (this.closing || this.killing) return; this.died.push(String(code ?? signal)); void this.boot(); /* as systemd's Restart=on-failure */ });
    this.port = await new Promise<number>((resolve) => this.child.on("message", (m: { type: string; port?: number }) => { if (m.type === "ready") resolve(m.port!); }));
  }

  /** A request from someone's call page. */
  post(path: string, body: string | Buffer, cookie: string, n: number): Promise<Response> {
    const base = `http://127.0.0.1:${this.port}`;
    return fetch(base + path, { method: "POST", headers: { origin: base, "x-impex-client-ip": `203.0.113.${n % 250}`, ...(cookie ? { cookie } : {}) }, body: body as string });
  }

  get pid() { return this.child.pid!; }

  /** The kernel's kill: no clean-up, as when the memory limit is hit. */
  async kill() {
    this.note();
    const gone = new Promise<void>((r) => this.child.once("exit", () => r()));
    this.killing = true;
    this.child.kill("SIGKILL");
    await gone;
    this.killing = false;
  }

  /** The process's own memory (without the program file mapped from disk): what a memory limit cannot reclaim. */
  private note() { try { this.peakRss = Math.max(this.peakRss, Number(/RssAnon:\s+(\d+)/.exec(readFileSync(`/proc/${this.pid}/status`, "utf8"))?.[1] ?? 0) * 1024); } catch { /* not Linux, or gone */ } }

  /** The server's own numbers; asked again when it ended in the middle (it is started again). */
  async stats(): Promise<Stats> {
    this.note();
    for (;;) {
      const s = await new Promise<Stats | undefined>((r) => {
        const child = this.child;
        const done = (m?: Stats) => { clearTimeout(t); child.off("message", on); r(m); };
        const on = (m: Stats & { type: string }) => { if (m.type === "stats") done(m); };
        const t = setTimeout(() => done(), 3000);
        child.on("message", on);
        if (child.connected) child.send({ type: "stats" }, () => {});
      });
      if (!s) continue;
      this.samples.push({ at: Date.now(), rss: s.rss, heap: s.heap, external: s.external });
      return s;
    }
  }

  async close() {
    this.closing = true;
    clearInterval(this.watch);
    this.note();
    const gone = new Promise<void>((r) => this.child.once("exit", () => r()));
    this.child.kill("SIGKILL");
    await gone;
    this.photon.closeAllConnections();
    await new Promise<void>((r) => this.photon.close(() => r()));
    rmSync(this.dir, { recursive: true, force: true });
    if (this.limited) { try { rmdirSync(memoryDir()!); } catch { /* the kernel has not let go yet */ } }
  }

  dbBytes() { let n = 0; for (const f of ["accounts.sqlite", "accounts.sqlite-wal", "imessage-os.sqlite", "imessage-os.sqlite-wal"]) { try { n += statSync(join(this.dir, f)).size; } catch { /* absent */ } } return n; }

  async until(done: () => boolean, ms: number): Promise<boolean> { const end = Date.now() + ms; while (!done()) { if (Date.now() > end) return false; await sleep(50); } return true; }

  /** A person sends a text; `due` is when they meant to, so a slow line cannot hide its own delay. */
  say(p: Person, words = "please help me with", due = Date.now()): Text {
    const token = `u${String(p.n).padStart(3, "0")}m${String(++p.seq).padStart(5, "0")}`;
    const text: Text = { token, due };
    p.texts.push(text);
    void this.hook(p, { type: "text", text: `${words} ${token}.` }).then(() => { text.accepted = Date.now(); });
    return text;
  }

  /** Photon's webhook: in order per conversation, again until it is answered 2xx, sometimes twice. */
  hook(p: Person, content: Record<string, unknown>, extra: Record<string, unknown> = {}): Promise<void> {
    const n = ++this.events;
    const id = `pho_evt_${n}`, common = { projectId: PROJECT, platform: "imessage" };
    const body = JSON.stringify({ id, type: "message.received", data: { projectId: PROJECT, object: {
      ...common, id: `pho_msg_in${n}`, status: "received",
      sentBy: { ...common, id: p.user, handle: p.phone, kind: "human" }, receivedBy: { ...common, id: "pho_usr_line", handle: LINE, kind: "agent" },
      space: { ...common, id: p.space, kind: "direct", participantIds: [p.user, "pho_usr_line"] }, content, ...extra,
    } } });
    const once = async () => {
      const ts = String(Math.floor(Date.now() / 1000));
      const signature = "v1," + createHmac("sha256", this.key).update(`${id}.${ts}.`).update(body).digest("base64");
      const at = performance.now();
      const res = await fetch(`http://127.0.0.1:${this.port}/photon/public-webhook`, { method: "POST", headers: { "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": signature, "x-impex-client-ip": "198.51.100.1" }, body, signal: AbortSignal.timeout(10_000) });
      await res.arrayBuffer();
      this.hookMs.push(performance.now() - at);
      if (res.status !== 204) throw new Error(String(res.status));
    };
    p.tail = p.tail.then(async () => {
      for (let i = 0; !this.closing; i++) { try { await once(); break; } catch { this.hookFailures++; await sleep(Math.min(5000, 200 * 2 ** i)); } }
      if (Math.random() < (this.faults.duplicate ?? 0)) { this.redelivered++; await once().catch(() => {}); }
    });
    return p.tail;
  }

  // ---- The Photon stand-in ----
  private async answer(req: IncomingMessage, res: ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks);
    const path = req.url!;
    if (path === "/v1/speech/transcribe") return this.listen(raw, res);
    const json = (status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    await sleep((this.faults.delayMs ?? 60) * (0.5 + Math.random()));
    if (path.endsWith("/platforms/imessage/assignments")) {
      const { handle } = JSON.parse(raw.toString()) as { handle: string };
      return json(201, { id: `pho_asg_${handle.slice(1)}`, projectId: PROJECT, platform: "imessage", handle, assignedPhoneNumber: LINE });
    }
    const own = /\/attachments\/pho_att_own_(\w+)(\/content)?$/.exec(path), made = own && this.files.get(own[1]!);
    if (made) {
      if (!own[2]) return json(200, { id: path.split("/").at(-1), filename: made.name, contentType: made.type, sizeBytes: made.bytes.length });
      res.writeHead(200, { "content-type": made.type, "content-length": made.bytes.length });
      return res.end(made.bytes);
    }
    const file = /\/attachments\/pho_att_(\w+?)_(\d+)_(\d+)(\/content)?$/.exec(path); // pho_att_<label>_<bytes>_<delay ms>
    if (file) {
      const size = Number(file[2]);
      if (file[1] === "caf") {
        if (!file[4]) return json(200, { id: path.split("/").at(-1), filename: "Audio Message.caf", contentType: "audio/x-caf", sizeBytes: this.caf.length });
        res.writeHead(200, { "content-type": "audio/x-caf", "content-length": this.caf.length });
        return res.end(this.caf);
      }
      if (!file[4]) return json(200, { id: path.split("/").at(-1), filename: "note.m4a", contentType: "audio/mp4", sizeBytes: size });
      await sleep(Number(file[3]));
      const bytes = Buffer.alloc(size, 7);
      Buffer.from([0, 0, 0, 0x20]).copy(bytes, 0); bytes.write("ftypM4A ", 4, "latin1");
      res.writeHead(200, { "content-type": "audio/mp4", "content-length": size });
      return res.end(bytes);
    }
    if (path.endsWith("/attachments")) return json(201, { id: `pho_att_up${++this.bubbles}` });
    if (req.method === "GET") return json(200, { id: path.split("/").at(-1), status: "delivered" });
    if (/\/spaces\/[\w-]+\/read(?:\?|$)/.test(path)) return json(202, {});
    const body = JSON.parse(raw.toString()) as { spaceId: string; content: { type: string; text?: string } };
    if (body.content.type === "message.read") return json(422, { code: "UNSUPPORTED_CONTENT" }); // as Photon since 2026-12-12 (E-1304)
    if (body.content.type === "typing") return json(202, { id: "pho_msg_signal", status: "dispatched" });
    const key = String(req.headers["idempotency-key"] ?? "");
    const before = this.sends.get(key);
    if (before) return json(202, { id: before, status: "dispatched" });
    const dice = Math.random();
    if (dice < (this.faults.refuse ?? 0)) return json(500, { error: { code: "INTERNAL" } });
    if (dice < (this.faults.refuse ?? 0) + (this.faults.limit ?? 0)) return json(429, { error: { code: "RATE_LIMITED" } });
    const id = `pho_msg_out${++this.bubbles}`;
    this.sends.set(key, id);
    const p = this.bySpace.get(body.spaceId);
    p?.bubbles.push({ id, at: Date.now(), text: body.content.text ?? `[${body.content.type}]` });
    // Most phones with read receipts on report the bubble read a moment later: an event of its own.
    if (p && this.o.receipts !== false) setTimeout(() => { if (!this.closing) void this.hook(p, { type: "message.read" }, { parentMessageId: id }); }, 300 + 2000 * Math.random()).unref();
    if (dice > 1 - (this.faults.lost ?? 0)) { res.destroy(); return; } // taken, but the answer never arrives
    json(202, { id, status: "dispatched" });
  }

  /** The speech engine behind the broker: takes a second, and says so when the recording did not arrive whole. */
  private async listen(raw: Buffer, res: ServerResponse) {
    const audio = Buffer.from((JSON.parse(raw.toString("latin1")) as { audio: string }).audio, "base64");
    // ffmpeg writes the index of an M4A last; a sentence from a call ends with a byte the test chose.
    const whole = audio.toString("latin1", 4, 8) === "ftyp" ? audio.includes("moov") : audio.toString("latin1", 0, 4) === "RIFF" && audio.at(-1) === 7;
    if (whole) this.heard++; else this.garbled++;
    await sleep(1000);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ text: "a recording" }));
  }

  // ---- What the people saw ----
  tally(who: readonly Person[] = this.people) {
    const out = { texts: 0, accepted: 0, answered: 0, twice: 0, disorder: 0, foreign: 0, told: {} as Record<string, number>, silent: 0, latency: [] as number[], repeatedBubbles: 0, bubbles: 0 };
    for (const p of who) {
      const mine = `u${String(p.n).padStart(3, "0")}`;
      const when = new Map<string, number>();
      const answers = new Map<string, number>();
      let highest = 0;
      const seen = new Set<string>();
      for (const b of p.bubbles) {
        out.bubbles++;
        const m = /re:(\S*) saw:(\S*)\.(?:\n|$)/.exec(b.text); // a note about a file may follow the answer
        if (!m) { if (new RegExp(TOKEN).test(b.text)) out.foreign++; continue; }
        if (m[1] && seen.has(b.text)) out.repeatedBubbles++; // answers to voice notes carry no marker, so two of them look alike
        seen.add(b.text);
        if (m[2]!.split(",").some((o) => o && o !== mine)) out.foreign++;
        const got = m[1]!.match(TOKEN) ?? [];
        for (const t of got) { answers.set(t, (answers.get(t) ?? 0) + 1); if (!when.has(t)) when.set(t, b.at); if (!t.startsWith(mine)) out.foreign++; }
        const nums = got.map((t) => Number(t.slice(5)));
        if (nums.some((x, i) => i > 0 && x < nums[i - 1]!) || (nums.length && Math.min(...nums) < highest)) out.disorder++;
        highest = Math.max(highest, ...nums);
      }
      for (const t of p.texts) {
        out.texts++;
        if (t.accepted === undefined) continue;
        out.accepted++;
        const n = answers.get(t.token) ?? 0;
        if (n) { out.answered++; out.latency.push(when.get(t.token)! - t.due); if (n > 1) out.twice++; continue; }
        const note = p.bubbles.find((b) => b.at >= t.due && NOTES.some(([, r]) => r.test(b.text)) && !b.text.startsWith("re:"));
        const kind = note && NOTES.find(([, r]) => r.test(note.text))![0];
        if (kind) out.told[kind] = (out.told[kind] ?? 0) + 1; else out.silent++;
      }
    }
    return out;
  }

  /** Waits until every accepted text was answered or explained, or nothing more can be expected. */
  async settle(ms: number) {
    await Promise.all(this.people.map((p) => p.tail));
    const end = Date.now() + ms;
    while (Date.now() < end) { const t = this.tally(); if (t.silent === 0 && Object.values(t.told).every((n) => n === 0)) break; await sleep(500); if (t.silent === 0 && Date.now() > end - ms + 15_000) break; }
    await sleep(1000);
  }
}

// ---- Scenarios ----
type Row = Record<string, unknown>;
interface Cli { users: number; seconds: number; rate: number; modelMs: number; verbose: boolean }

/** Independent arrivals: each person texts at random moments, `rate` a minute, whatever the line is doing. */
async function chatter(w: LoadWorld, who: readonly Person[], seconds: number, rate: number) {
  await Promise.all(who.map(async (p) => {
    const end = Date.now() + seconds * 1000;
    let next = Date.now() + Math.random() * 60_000 / rate;
    while (next < end) {
      await sleep(Math.max(0, next - Date.now()));
      w.say(p, undefined, next);
      // One text in four is the first half of a thought.
      if (Math.random() < 0.25) { await sleep(700); w.say(p, "and also"); }
      next += -Math.log(1 - Math.random()) * 60_000 / rate;
    }
  }));
}

async function result(name: string, w: LoadWorld, extra: Row = {}, who?: readonly Person[]): Promise<Row> {
  const s = await w.stats();
  const t = w.tally(who);
  return {
    scenario: name, people: w.people.length, texts: t.texts, accepted: t.accepted, answered: t.answered, told: t.told, silentlyLost: t.silent, answeredTwice: t.twice, repeatedBubbles: t.repeatedBubbles, outOfOrder: t.disorder, crossUser: t.foreign,
    answerMs: { p50: pct(t.latency, 0.5), p95: pct(t.latency, 0.95), max: pct(t.latency, 1) }, webhookMs: { p50: pct(w.hookMs, 0.5), p95: pct(w.hookMs, 0.95), max: pct(w.hookMs, 1) },
    webhookRetries: w.hookFailures, redelivered: w.redelivered, peakTurns: s.peakTurns, modelCalls: s.calls, modelLimited: s.limited, loopMaxMs: Math.round(s.loopMaxMs), cpuMsPerText: Math.round((s.cpuMs - w.cpuBefore) / Math.max(1, t.texts) * 10) / 10,
    peakOwnMemoryMb: mb(w.peakRss), ...(w.limited ? { memoryLimitMb: LIMIT } : {}), ...(w.died.length ? { died: w.died } : {}), dbMb: Math.round(w.dbBytes() / 104857.6) / 10, outbox: s.layer.outbox, events: s.events, ...extra,
  };
}

/** One page that holds `words` words, all of them where they can be seen: small as a file, a few hundred megabytes when it is read. */
/** A scanned PDF of A4 pages, each one picture with fine noise like paper has. `jp2`: in the kind of picture that takes the most memory to draw. */
function scannedPdf(dir: string, pages: number, width: number, height: number, jp2 = false): Buffer {
  const to = join(dir, jp2 ? "page.j2k" : "page.jpg");
  const made = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", `testsrc2=size=${width}x${height}:rate=1${jp2 ? "" : ",noise=alls=12"}`, "-frames:v", "1", ...(jp2 ? ["-c:v", "jpeg2000", "-pix_fmt", "rgb24", "-f", "image2"] : ["-c:v", "mjpeg", "-pix_fmt", "yuvj420p", "-q:v", "8", "-f", "image2"]), "-y", to], { encoding: "utf8" });
  if (made.status !== 0) throw new Error(`ffmpeg could not make the scan: ${made.stderr || made.error}`);
  const pdf = imagePdf(Array.from({ length: pages }, () => readFileSync(to)), width, height);
  if (!jp2) return pdf;
  for (let at = pdf.indexOf("/DCTDecode"); at >= 0; at = pdf.indexOf("/DCTDecode", at)) pdf.write("/JPXDecode", at, "latin1");
  return pdf;
}

function crowdedPdf(words: number): Buffer {
  const text = deflateSync(Buffer.from(`BT /F1 4 Tf ${Array.from({ length: words }, (_, i) => `1 0 0 1 ${10 + (i % 50) * 11} ${10 + (i % 700)} Tm (ABCDEFGH) Tj`).join(" ")} ET`));
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [5 0 R] /Count 1 >>", `<< /Length ${text.length} /Filter /FlateDecode >>\nstream\n${text.toString("latin1")}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 3 0 R /Resources << /Font << /F1 4 0 R >> >> >>"];
  let out = "%PDF-1.4\n";
  const at = objects.map((o, i) => { const start = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return `${String(start).padStart(10, "0")} 00000 n \n`; });
  return Buffer.from(`${out}xref\n0 6\n0000000000 65535 f \n${at.join("")}trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${out.length}\n%%EOF\n`, "latin1");
}

let LIMIT = 0, BARE = false;
const world = async (o: World) => { o = { limitMb: LIMIT, bare: BARE, ...o }; const w = new LoadWorld(o); await w.open(); const s = await w.stats(); w.hookMs = []; w.cpuBefore = s.cpuMs; return w; };

const SCENARIOS: Record<string, (c: Cli) => Promise<Row>> = {
  async steady(c) {
    const w = await world({ users: c.users, modelMs: c.modelMs, verbose: c.verbose });
    try { await chatter(w, w.people, c.seconds, c.rate); await w.settle(60_000); return await result("steady", w); } finally { await w.close(); }
  },
  async burst(c) {
    const w = await world({ users: c.users, modelMs: c.modelMs, verbose: c.verbose });
    try { for (const p of w.people) w.say(p); await w.settle(60_000); return await result("burst", w); } finally { await w.close(); }
  },
  /** One in ten people sends two texts a second; the others talk normally. Counted for the others only. */
  async flood(c) {
    const w = await world({ users: c.users, modelMs: c.modelMs, verbose: c.verbose });
    try {
      const floods = w.people.filter((p) => p.n % 10 === 0), calm = w.people.filter((p) => p.n % 10 !== 0);
      let on = true;
      const flooding = Promise.all(floods.map(async (p) => { while (on) { w.say(p); await sleep(500); } }));
      await chatter(w, calm, c.seconds, c.rate);
      on = false; await flooding;
      await w.settle(60_000);
      const f = w.tally(floods);
      return await result("flood", w, { counted: `${calm.length} normal people`, flooders: { people: floods.length, texts: f.texts, answered: f.answered, told: f.told, silentlyLost: f.silent } }, calm);
    } finally { await w.close(); }
  },
  /** One person's files take 15 s to download each; how long do the others wait? */
  async slowfile(c) {
    const w = await world({ users: c.users, modelMs: c.modelMs, verbose: c.verbose });
    try {
      const [one, ...rest] = w.people;
      for (let i = 0; i < 4; i++) void w.hook(one!, { type: "attachment", attachmentId: `pho_att_slow${i}_20000_15000` });
      await sleep(300);
      await chatter(w, rest, Math.min(c.seconds, 40), c.rate * 2);
      await w.settle(90_000);
      return await result("slowfile", w, { counted: `${rest.length} others` }, rest);
    } finally { await w.close(); }
  },
  /** Everyone sends three 9 MB voice notes at once: does the memory stay under the service's 180 MB? Needs ffmpeg. */
  async bigfiles(c) {
    const w = await world({ users: Math.min(c.users, 25), modelMs: c.modelMs, verbose: c.verbose });
    try {
      const made = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "anoisesrc=d=290:a=0.3:r=48000", "-ac", "2", "-c:a", "aac", "-aac_coder", "fast", "-b:a", "256k", "-f", "ipod", "-y", join(w.dir, "big")], { encoding: "utf8" });
      if (made.status !== 0) throw new Error(`ffmpeg could not make the voice note: ${made.stderr || made.error}`);
      w.files.set("big", { name: "note.m4a", type: "audio/mp4", bytes: readFileSync(join(w.dir, "big")) });
      for (const p of w.people) for (let i = 0; i < 3; i++) void w.hook(p, { type: "voice", attachmentId: "pho_att_own_big" });
      await sleep(500);
      for (const p of w.people) w.say(p, "about these recordings");
      for (let i = 0; i < 30; i++) { await sleep(500); await w.stats(); }
      await w.settle(480_000);
      return await result("bigfiles", w, { voiceNotesHeard: w.heard, voiceNotesDamaged: w.garbled });
    } finally { await w.close(); }
  },
  /**
   * Six people each send a small file made to use up the memory when it is opened, twice over; the others text. None may end the
   * line (E-1500, E-1501). Only meaningful with --limit-mb 180; needs pdftotext and ffmpeg in the PATH.
   */
  async badfiles(c) {
    const w = await world({ users: Math.max(10, Math.min(c.users, 25)), modelMs: c.modelMs, verbose: c.verbose });
    try {
      const heic = join(w.dir, "picture"); // one frame of 25 megapixels under the name an iPhone picture has
      const drawn = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=gray:size=4992x4992:rate=5", "-frames:v", "2", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-f", "mp4", "-y", heic], { encoding: "utf8" });
      if (drawn.status !== 0) throw new Error(`ffmpeg could not make the picture: ${drawn.stderr || drawn.error}`);
      const picture = readFileSync(heic);
      picture.write("heic", 8, "latin1");
      const office = (name: string, files: Record<string, string>) => ({ name, type: "application/octet-stream", bytes: zipStore({ "[Content_Types].xml": "<Types/>", "docProps/thumbnail": randomBytes(75_000).toString("base64"), ...files }) });
      const much = (s: string) => s.repeat(Math.floor(6_290_000 / s.length));
      w.files.set("sheet", office("a.xlsx", { "xl/workbook.xml": much("<a>"), "xl/worksheets/sheet1.xml": '<row><c r="A1"><v>1</v></c></row>' }));
      w.files.set("words", office("a.xlsx", { "xl/workbook.xml": "<workbook/>", "xl/sharedStrings.xml": much("<si><t>ab</t></si>"), "xl/worksheets/sheet1.xml": '<row><c r="A1" t="s"><v>340000</v></c></row>' }));
      w.files.set("letter", office("a.docx", { "word/document.xml": much("&#65;") }));
      w.files.set("page", { name: "a.pdf", type: "application/pdf", bytes: crowdedPdf(300_000) });
      w.files.set("picture", { name: "a.heic", type: "image/heic", bytes: picture });
      w.files.set("scan", { name: "scan.pdf", type: "application/pdf", bytes: scannedPdf(w.dir, 2, 3000, 4200, true) });
      const [bad, calm] = [w.people.slice(0, w.files.size), w.people.slice(w.files.size)];
      for (let round = 0; round < 2; round++) for (const [i, word] of [...w.files.keys()].entries()) void w.hook(bad[i]!, { type: "attachment", attachmentId: `pho_att_own_${word}` });
      await chatter(w, calm, Math.min(c.seconds, 40), c.rate * 2);
      await w.settle(90_000);
      return await result("badfiles", w, { counted: `${calm.length} others`, lineEnded: w.died.length, toldTheSenders: bad.map((p) => p.bubbles.at(-1)!.text.slice(0, 90)) }, calm);
    } finally { await w.close(); }
  },
  /** Everyone sends a scan of two pages at once: how many are read, and does the line stay? Needs ffmpeg and pdftoppm (E-2226). */
  async scans(c) {
    const w = await world({ users: Math.min(c.users, 25), modelMs: c.modelMs, verbose: c.verbose });
    try {
      w.files.set("scan", { name: "scan.pdf", type: "application/pdf", bytes: scannedPdf(w.dir, 2, 2480, 3508) });
      for (const p of w.people) void w.hook(p, { type: "attachment", attachmentId: "pho_att_own_scan" });
      await sleep(500);
      for (const p of w.people) w.say(p, "about this scan");
      await w.settle(240_000);
      const refused = w.people.filter((p) => p.bubbles.some((b) => /no text in it|can't read PDFs/i.test(b.text))).length;
      return await result("scans", w, { scanMb: mb(w.files.get("scan")!.bytes.length), scansRefused: refused, lineEnded: w.died.length });
    } finally { await w.close(); }
  },
  /** Everyone sends one five-minute voice note as an iPhone records it: small to download, 9.6 MB of sound once it is opened. Needs ffmpeg. */
  async voicenotes(c) {
    const w = await world({ users: Math.min(c.users, 25), modelMs: c.modelMs, verbose: c.verbose });
    try {
      const note = join(w.dir, "note.caf"); // the format needs a real file
      const made = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "anoisesrc=d=300:a=0.05:r=48000", "-ac", "1", "-c:a", "libopus", "-b:a", "24k", "-y", note], { encoding: "utf8" });
      if (made.status !== 0) throw new Error(`ffmpeg could not make the voice note: ${made.stderr || made.error}`);
      w.caf = readFileSync(note);
      for (const p of w.people) void w.hook(p, { type: "voice", attachmentId: "pho_att_caf_1_0" });
      await sleep(500);
      for (const p of w.people) w.say(p, "about this recording");
      await w.settle(240_000);
      return await result("voicenotes", w, { voiceNoteMb: Math.round(w.caf.length / 104857.6) / 10, voiceNotesHeard: w.heard, voiceNotesDamaged: w.garbled });
    } finally { await w.close(); }
  },
  /** Four people on a call each send 40 of the longest sentences a call page may send, all at once; the others text (E-1513). */
  async callers(c) {
    const w = await world({ users: Math.max(10, Math.min(c.users, 25)), modelMs: c.modelMs, verbose: c.verbose });
    try {
      const sentence = Buffer.alloc(800_044, 7);
      sentence.write("RIFF", 0, "latin1"); sentence.writeUInt32LE(800_036, 4); sentence.write("WAVEfmt ", 8, "latin1"); sentence.writeUInt32LE(16, 16); sentence.writeUInt16LE(1, 20); sentence.writeUInt16LE(1, 22);
      sentence.writeUInt32LE(16_000, 24); sentence.writeUInt32LE(32_000, 28); sentence.writeUInt16LE(2, 32); sentence.writeUInt16LE(16, 34); sentence.write("data", 36, "latin1"); sentence.writeUInt32LE(800_000, 40);
      const [talking, calm] = [w.people.slice(0, 4), w.people.slice(4)];
      const answers: Record<string, number> = {};
      const calls = Promise.all(talking.map(async (p) => {
        void w.hook(p, { type: "text", text: "call me" });
        const link = () => p.bubbles.map((b) => /\/call#([a-f0-9]{64})/.exec(b.text)?.[1]).find(Boolean);
        if (!await w.until(() => Boolean(link()), 20_000)) throw new Error("No link to call.");
        const opened = await w.post("/call/open", JSON.stringify({ key: link() }), "", p.n);
        const cookie = (opened.headers.get("set-cookie") ?? "").split(";")[0]!;
        await Promise.all(Array.from({ length: 40 }, async () => { const r = await w.post("/call/turn", sentence, cookie, p.n).then((x) => String(x.status), () => "cut off"); answers[r] = (answers[r] ?? 0) + 1; }));
      }));
      await chatter(w, calm, Math.min(c.seconds, 40), c.rate * 2);
      await calls;
      await w.settle(90_000);
      return await result("callers", w, { counted: `${calm.length} others`, lineEnded: w.died.length, sentences: answers }, calm);
    } finally { await w.close(); }
  },
  async faults(c) {
    const w = await world({ users: c.users, modelMs: c.modelMs, faults: { refuse: 0.06, limit: 0.06, lost: 0.04, duplicate: 0.15 }, verbose: c.verbose });
    try { await chatter(w, w.people, c.seconds, c.rate); await w.settle(200_000); return await result("faults", w, { injected: "6% 500, 6% 429, 4% answer lost, 15% webhooks sent twice" }); } finally { await w.close(); }
  },
  async kill(c) {
    const w = await world({ users: c.users, modelMs: c.modelMs, faults: { duplicate: 0.05 }, verbose: c.verbose });
    try {
      const talking = chatter(w, w.people, c.seconds, c.rate);
      const kills = Math.max(1, Math.floor(c.seconds / 12));
      const down: number[] = [];
      for (let i = 0; i < kills; i++) { await sleep(8000 + Math.random() * 4000); const at = Date.now(); await w.kill(); await w.boot(); down.push(Date.now() - at); }
      await talking; await w.settle(150_000);
      return await result("kill", w, { kills, restartMs: Math.round(Math.max(...down)) });
    } finally { await w.close(); }
  },
  /** Three free models at 20 calls a minute each: more people than the models can answer at once. */
  async ratelimit(c) {
    const w = await world({ users: c.users, modelMs: c.modelMs, models: 3, modelRpm: 20, verbose: c.verbose });
    try { for (const p of w.people) w.say(p); await w.settle(240_000); return await result("ratelimit", w, { modelsPerMinute: 60 }); } finally { await w.close(); }
  },
  /** The real broker's shape: two providers with three models each, four calls at once per provider. Everybody texts together. */
  async broker(c) {
    const w = await world({ users: c.users, modelMs: c.modelMs, models: 6, providers: 2, atOnce: 4, verbose: c.verbose });
    try { for (const p of w.people) w.say(p); await w.settle(240_000); return await result("broker", w, { providersAtOnce: "2 x 4" }); } finally { await w.close(); }
  },
  async soak(c) {
    const w = await world({ users: c.users, modelMs: Math.min(c.modelMs, 300), gc: true, verbose: c.verbose });
    try {
      const talking = chatter(w, w.people, c.seconds, c.rate);
      let on = true; void talking.then(() => { on = false; });
      while (on) { await sleep(5000); await w.stats(); }
      await w.settle(60_000);
      const n = Math.max(1, Math.floor(w.samples.length / 5)), avg = (xs: { heap: number; rss: number }[], k: "heap" | "rss") => Math.round(xs.reduce((a, x) => a + x[k], 0) / xs.length / 104857.6) / 10;
      const parts = Array.from({ length: 5 }, (_, i) => w.samples.slice(i * n, (i + 1) * n)).filter((x) => x.length);
      return await result("soak", w, { seconds: c.seconds, heapMbByFifth: parts.map((x) => avg(x, "heap")), rssMbByFifth: parts.map((x) => avg(x, "rss")) });
    } finally { await w.close(); }
  },
};

if (isEntryPoint(import.meta.url)) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { users: { type: "string", default: "100" }, seconds: { type: "string", default: "60" }, rate: { type: "string", default: "1" }, "model-ms": { type: "string", default: "1500" }, json: { type: "string" }, "limit-mb": { type: "string", default: "0" }, bare: { type: "boolean", default: false }, verbose: { type: "boolean", default: false } } });
  const cli: Cli = { users: Number(values.users), seconds: Number(values.seconds), rate: Number(values.rate), modelMs: Number(values["model-ms"]), verbose: values.verbose };
  LIMIT = Number(values["limit-mb"]);
  BARE = values.bare;
  const names = positionals.length ? positionals : Object.keys(SCENARIOS).filter((n) => n !== "soak");
  const rows: Row[] = [];
  for (const name of names) {
    const run = SCENARIOS[name];
    if (!run) throw new Error(`Unknown scenario ${name}: ${Object.keys(SCENARIOS).join(", ")}`);
    const row = await run(cli);
    rows.push(row);
    if (["silentlyLost", "answeredTwice", "repeatedBubbles", "outOfOrder", "crossUser", "voiceNotesDamaged", "lineEnded"].some((k) => (row[k] ?? 0) !== 0)) process.exitCode = 1;
    console.log(JSON.stringify(row));
  }
  if (values.json) writeFileSync(values.json, JSON.stringify({ node: process.version, ...cli, rows }, null, 2));
}
