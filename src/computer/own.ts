// IMPEX's own computer (ADR-0469): the small Linux desktop beside the owner's model server (deploy/model-host/computer), reached through the
// same door with the same password. What it can do, as calls; `src/computer/tools.ts` makes the tools of it, and the workspace browser runs
// there where IMPEX itself has no Chrome (the server).
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import net from "node:net";
import path from "node:path";
import type { Duplex } from "node:stream";
import { egressProxy, throughProxy } from "../tools/builtin/fetch-url.ts";

/** Where it is: `https://<name>`, and the password. Undefined: he has not connected the server. */
export type Where = () => { url: string; key: string } | undefined;

export interface Ran { code: number | null; stdout: string; stderr: string; stopped?: string }
export interface Seen {
  width: number; height: number; png: string;
  windows: Array<{ title: string; program: string; front: boolean; hidden: boolean }>;
  words: Array<{ text: string; x: number; y: number }>;
}
export interface Status { system: string; cores: number; memoryMB: number; memoryUsedMB: number; diskFreeGB: number; home: string; windows: string[]; browsers: number }
export interface Folder { folder: string; entries: Array<{ name: string; folder: boolean; bytes: number }> }
export interface Act { action: string; text?: string | undefined; file?: string | undefined; x?: number | undefined; y?: number | undefined; toX?: number | undefined; toY?: number | undefined }

export const MAX_FILE = 200_000_000;
/** Words, a folder's list or a picture of the screen: never more than this. The server that asks has 956 MB for everything it runs. */
const MAX_ANSWER = 20_000_000;
const NONE = "IMPEX has no computer of its own yet. It comes with the free Oracle server for his own models: docs/model-host.md says how to get it.";

/** The answer's bytes as they come, never more than `max`, whatever length it was said to have. */
async function* upTo(r: Response, max: number, what: string): AsyncGenerator<Uint8Array> {
  let size = 0;
  if (r.body) for await (const part of r.body as unknown as AsyncIterable<Uint8Array>) {
    size += part.length;
    if (size > max) throw new Error(`${what} has more than the ${max} bytes that fit here.`); // leaving the loop ends the line
    yield part;
  }
}
async function whole(r: Response, max: number, what: string): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  for await (const part of upTo(r, max, what)) parts.push(part);
  return Buffer.concat(parts);
}
const words = async (r: Response): Promise<string> => (await whole(r, MAX_ANSWER, "The answer of IMPEX's own computer")).toString("utf8");

/** Stands for the process of a browser that runs on the other machine. */
export class FarProcess extends EventEmitter {
  exitCode: number | null = null;
  private readonly end: () => Promise<void>;
  constructor(end: () => Promise<void>) { super(); this.end = end; }
  kill(): boolean {
    if (this.exitCode === null) { this.exitCode = 0; void this.end().catch(() => undefined).then(() => this.emit("exit", 0)); }
    return true;
  }
}

export class OwnComputer {
  private readonly where: Where;
  private readonly fetch: typeof fetch;
  constructor(o: { where: Where; fetch?: typeof fetch | undefined }) { this.where = o.where; this.fetch = o.fetch ?? fetch; }

  on(): boolean { return this.where() !== undefined; }

  private async ask(method: "GET" | "POST" | "PUT", route: string, o: { body?: string | Blob; signal?: AbortSignal | undefined; ms?: number } = {}): Promise<Response> {
    const at = this.where();
    if (!at) throw new Error(NONE);
    const signal = AbortSignal.any([AbortSignal.timeout(o.ms ?? 60_000), ...(o.signal ? [o.signal] : [])]);
    const r = await this.fetch(`${at.url}/computer/${route}`, { method, signal, redirect: "error", headers: { authorization: `Bearer ${at.key}`, "content-type": "application/json" }, ...(o.body === undefined ? {} : { body: o.body }) })
      .catch((e: Error) => { o.signal?.throwIfAborted(); throw new Error(`IMPEX's own computer did not answer (${e.name === "TimeoutError" ? "too slow" : e.message})`); });
    if (r.ok) return r;
    const said = await words(r).then((t) => JSON.parse(t) as unknown).catch(() => undefined) as { error?: string } | undefined;
    // The model server is older than the computer: its door knows no such way.
    if (r.status === 404 && (!said || said.error === "not offered here")) throw new Error("The model server runs, but IMPEX's own computer is not set up on it yet (docs/model-host.md, \"IMPEX's own computer\").");
    throw new Error(said?.error ?? `IMPEX's own computer answered HTTP ${r.status}`);
  }
  private async json<T>(method: "GET" | "POST" | "PUT", route: string, o: { body?: string | Blob; signal?: AbortSignal | undefined; ms?: number } = {}): Promise<T> {
    const text = await words(await this.ask(method, route, o));
    let said: T & { error?: string };
    try { said = JSON.parse(text) as T & { error?: string }; } catch { throw new Error("The line to IMPEX's own computer broke before the answer was whole."); }
    if (said.error) throw new Error(said.error); // a long answer has begun before its end is known, so its error comes in a 200
    return said;
  }

  status(signal?: AbortSignal): Promise<Status> { return this.json("GET", "status", { signal, ms: 20_000 }); }
  run(command: string, o: { cwd?: string | undefined; timeoutMs: number; signal?: AbortSignal | undefined }): Promise<Ran> {
    return this.json("POST", "run", { body: JSON.stringify({ command, cwd: o.cwd, timeoutMs: o.timeoutMs }), signal: o.signal, ms: o.timeoutMs + 30_000 });
  }
  look(signal?: AbortSignal): Promise<Seen> { return this.json("POST", "look", { body: "{}", signal, ms: 90_000 }); }
  act(i: Act, signal?: AbortSignal): Promise<{ ok: true }> { return this.json("POST", "act", { body: JSON.stringify(i), signal, ms: 150_000 }); }
  /** Everything on it goes, and a new one starts from the image. */
  fresh(signal?: AbortSignal): Promise<{ ok: true }> { return this.json("POST", "fresh", { body: "{}", signal }); }

  /** A file there, its bytes still on the way, or what a folder holds. */
  private async open(file: string, signal?: AbortSignal): Promise<Folder | { size: number; r: Response }> {
    const r = await this.ask("GET", `file?path=${encodeURIComponent(file)}`, { signal, ms: 600_000 });
    if (r.headers.get("content-type")?.startsWith("application/json")) return JSON.parse(await words(r)) as Folder;
    return { size: Number(r.headers.get("content-length") ?? NaN), r };
  }
  private async fits(file: string, max: number, at: { size: number; r: Response }): Promise<void> {
    if (at.size > max) { await at.r.body?.cancel(); throw new Error(`${file} has ${at.size} bytes, more than the ${max} that fit here.`); }
  }
  /** What a folder holds, or how many bytes a file has. */
  async list(file: string, signal?: AbortSignal): Promise<Folder | number> {
    const at = await this.open(file, signal);
    if (!("r" in at)) return at;
    await at.r.body?.cancel();
    return at.size;
  }
  /** A file of its own as bytes, or what a folder holds. All of it is in memory: a large one goes with `fetchTo`. */
  async read(file: string, o: { signal?: AbortSignal | undefined; max?: number } = {}): Promise<Folder | Buffer> {
    const at = await this.open(file, o.signal), max = o.max ?? 2_000_000;
    if (!("r" in at)) return at;
    await this.fits(file, max, at);
    const data = await whole(at.r, max, file);
    if (data.length !== at.size) throw new Error("The file did not come whole.");
    return data;
  }
  write(file: string, data: string | Blob, signal?: AbortSignal): Promise<{ path: string; bytes: number }> {
    return this.json("PUT", `file?path=${encodeURIComponent(file)}`, { body: typeof data === "string" ? new Blob([data]) : data, signal, ms: 600_000 });
  }

  /** One line into its browser: bytes both ways through the server's door. */
  private line(name: string): Promise<Duplex> {
    const at = this.where();
    if (!at) return Promise.reject(new Error(NONE));
    const url = new URL(`${at.url}/computer/browser/${name}`), proxy = egressProxy();
    return new Promise((resolve, reject) => {
      const req = (url.protocol === "https:" ? httpsRequest : httpRequest)(url, {
        agent: proxy && url.protocol === "https:" ? throughProxy(proxy) : false, timeout: 20_000,
        headers: { authorization: `Bearer ${at.key}`, connection: "Upgrade", upgrade: "impex-line" },
      });
      req.on("upgrade", (_r, socket, head) => { socket.setTimeout(0); if (head.length) socket.unshift(head); resolve(socket); });
      req.on("response", (r) => { r.resume(); reject(new Error(`the browser's line was refused (HTTP ${r.statusCode})`)); });
      req.on("timeout", () => req.destroy(new Error("too slow"))).on("error", reject);
      req.end();
    });
  }

  /** Starts (or finds) the browser called `name` there. Its DevTools port is had here, on 127.0.0.1, for as long as `proc` lives. */
  async browser(name: string): Promise<{ port: number; proc: FarProcess; files: string }> {
    const { files } = await this.json<{ files: string }>("POST", "browser", { body: JSON.stringify({ name }), ms: 60_000 });
    const open = new Set<Duplex>();
    const door = net.createServer((near) => {
      near.on("error", () => near.destroy());
      this.line(name).then((far) => {
        open.add(far).add(near);
        const over = () => { near.destroy(); far.destroy(); open.delete(near); open.delete(far); };
        for (const s of [near, far]) s.on("error", over).on("close", over);
        near.pipe(far).pipe(near);
      }, () => near.destroy());
    });
    await new Promise<void>((resolve, reject) => { door.once("error", reject).listen(0, "127.0.0.1", resolve); });
    door.unref();
    const proc = new FarProcess(async () => {
      door.close();
      for (const s of open) s.destroy();
      await this.json("POST", "browser", { body: JSON.stringify({ name, close: true }), ms: 15_000 });
    });
    return { port: (door.address() as net.AddressInfo).port, proc, files };
  }

  /** A file from there into `file` here, which must not exist yet. It goes to the disk piece by piece; a half one is taken away again. */
  async fetchTo(there: string, file: string, max: number, signal?: AbortSignal): Promise<number> {
    const at = await this.open(there, signal);
    if (!("r" in at)) throw new Error(`${at.folder} is a folder. Pack it first with computer_run (zip -r), then bring the zip.`);
    await this.fits(there, max, at);
    const out = await fs.promises.open(file, "wx").catch(async (e: Error) => { await at.r.body?.cancel(); throw e; });
    let size = 0;
    try {
      for await (const part of upTo(at.r, max, there)) { await out.writeFile(part); size += part.length; }
      if (size !== at.size) throw new Error("The file did not come whole.");
      await out.close();
    } catch (e) { await out.close().catch(() => undefined); fs.rmSync(file, { force: true }); throw e; }
    return size;
  }
  async sendFrom(file: string, there: string): Promise<string> { return (await this.write(there, await fs.openAsBlob(file))).path; }
}

/** A name that is free in `dir`: "a.pdf", "a (2).pdf", ... */
export function freeName(dir: string, name: string): string {
  const base = path.basename(name.replace(/[\\/\0]/g, "_")).replace(/^\.+/, "") || "file", ext = path.extname(base);
  for (let n = 1; ; n++) {
    const file = path.join(dir, n === 1 ? base : `${base.slice(0, base.length - ext.length)} (${n})${ext}`);
    if (!fs.lstatSync(file, { throwIfNoEntry: false })) return file;
  }
}
