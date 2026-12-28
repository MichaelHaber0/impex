// The door of IMPEX's own model server (ADR-0416). Ollama has no password, so it listens on this computer only and this
// small program stands before it: it asks for the key, lets through the few calls IMPEX makes, fetches a model from the
// checked list when it is asked for and not on the disk, makes room by removing the one used longest ago, and runs one
// question at a time (two processor cores and 12 GB hold one model). Caddy puts HTTPS before it. Plain Node, no packages.
// The same password opens IMPEX's own computer beside it (ADR-0469, computer/): what lies under /computer/ is handed on, past the line of questions.
//
// Nothing of a question or an answer is ever written to the log.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";

const MAX_BODY = 12 * 1024 * 1024;
const GB = 1e9;

const digest = (s) => crypto.createHash("sha256").update(String(s)).digest();
const allowed = (req, key) => {
  const said = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "";
  return crypto.timingSafeEqual(digest(said), digest(key));
};
const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};
const read = (req) => new Promise((resolve, reject) => {
  const parts = [];
  let size = 0;
  req.on("data", (c) => {
    size += c.length;
    if (size > MAX_BODY) { reject(Object.assign(new Error("request too large"), { status: 413 })); req.destroy(); } else parts.push(c);
  });
  req.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
  req.on("error", reject);
});

/**
 * @param {{ key: string, models: Array<{ name: string, sizeGB: number, license: string, verdict: string, tools?: boolean, keep?: boolean }>,
 *   ollama?: string, computer?: string, stateFile?: string, freeBytes?: () => number, reserveGB?: number, beatMs?: number, settleMs?: number, queueMax?: number, context?: number, log?: (line: string) => void }} o
 */
export function createGateway(o) {
  if (!o.key || o.key.length < 32) throw new Error("the key must have 32 signs or more");
  const ollama = (o.ollama ?? "http://127.0.0.1:11434").replace(/\/+$/, "");
  const computer = (o.computer ?? "http://127.0.0.1:8090").replace(/\/+$/, "");
  const log = o.log ?? ((line) => console.log(line));
  const catalog = new Map(o.models.map((m) => [m.name, m]));
  const reserve = (o.reserveGB ?? 10) * GB;
  /** When each model was last asked, to remove the one used longest ago. */
  const used = (() => { try { return JSON.parse(fs.readFileSync(o.stateFile, "utf8")); } catch { return {}; } })();
  const note = (name) => {
    used[name] = Date.now();
    if (o.stateFile) try { fs.writeFileSync(o.stateFile, JSON.stringify(used)); } catch { /* the order is a convenience */ }
  };
  const call = (route, body, method = "POST") => fetch(`${ollama}${route}`, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
  /**
   * A question to Ollama. Not with fetch: Ollama sends nothing before a whole answer is there, and Node's fetch gives up
   * after 5 minutes without a first sign ("fetch failed").
   */
  const question = (body, signal) => new Promise((resolve, reject) => {
    const req = http.request(`${ollama}/api/chat`, { method: "POST", signal, headers: { "content-type": "application/json" } }, (r) => {
      const parts = [];
      r.on("data", (c) => parts.push(c));
      r.on("end", () => resolve({ status: r.statusCode, text: Buffer.concat(parts).toString("utf8") }));
      r.on("error", reject);
    });
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
  // Ollama writes a name without a tag with ":latest", and a Hugging Face name in its own spelling.
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  async function onDisk() {
    const r = await call("/api/tags", undefined, "GET");
    const list = (await r.json()).models ?? [];
    return o.models.filter((m) => list.some((x) => same(x.name, m.name) || same(x.name, `${m.name}:latest`))).map((m) => m.name);
  }

  // One thing at a time: a question, or a download. The rest waits in line.
  let tail = Promise.resolve();
  let waiting = 0;
  const inTurn = (work) => {
    waiting++;
    const mine = tail.then(work).finally(() => { waiting--; });
    tail = mine.catch(() => undefined);
    return mine;
  };

  async function makeRoom(name) {
    const need = catalog.get(name).sizeGB * GB * 1.05 + reserve;
    const free = o.freeBytes ?? (() => { const s = fs.statfsSync(process.env.OLLAMA_MODELS ?? "/usr/share/ollama"); return s.bavail * s.bsize; });
    while (free() < need) {
      const old = (await onDisk()).filter((n) => n !== name && !catalog.get(n).keep).sort((a, b) => (used[a] ?? 0) - (used[b] ?? 0))[0];
      if (!old) throw Object.assign(new Error(`no room for ${name} on the disk`), { status: 507 });
      log(`removing ${old} to make room for ${name}`);
      const r = await call("/api/delete", { model: old }, "DELETE");
      if (!r.ok) throw Object.assign(new Error(`could not remove ${old}`), { status: 507 });
    }
  }
  async function fetchModel(name) {
    if ((await onDisk()).includes(name)) return;
    await makeRoom(name);
    log(`fetching ${name}`);
    const r = await call("/api/pull", { model: name, stream: true });
    let last = "";
    let rest = "";
    for await (const chunk of r.body.pipeThrough(new TextDecoderStream())) {
      const lines = (rest + chunk).split("\n");
      rest = lines.pop();
      for (const l of lines) if (l.trim()) last = l;
    }
    if (rest.trim()) last = rest;
    if (!/"status":\s*"success"/.test(last)) throw Object.assign(new Error(`could not fetch ${name}: ${last.slice(0, 200) || `HTTP ${r.status}`}`), { status: 502 });
    log(`fetched ${name}`);
  }

  async function chat(req, res) {
    let body;
    // The reader may have gone (IMPEX's own time limit): then the work stops here too, and the next in line starts.
    const gone = new AbortController();
    res.on("close", () => { if (!res.writableEnded) gone.abort(); });
    let said;
    try { said = await read(req); } catch (e) { return json(res, e.status ?? 400, { error: e.message }); }
    // Not one byte before Caddy is done with sending: an answer that starts while Caddy still closes the question's body makes
    // it drop the line, and Ubuntu's Caddy (2.6) then hands on what came so far as if it were whole (one in some thousand).
    await new Promise((r) => setTimeout(r, o.settleMs ?? 500));
    if (gone.signal.aborted) return;
    try { body = JSON.parse(said); } catch { return json(res, 400, { error: "not JSON" }); }
    const model = catalog.get(body?.model);
    if (!model) return json(res, 404, { error: `model "${String(body?.model).slice(0, 80)}" is not on this server's list` });
    if (waiting >= (o.queueMax ?? 8)) return json(res, 503, { error: "the model server is busy: too many questions are waiting" });
    // An answer can take minutes on two cores, and a silent line is cut on the way. White space before JSON is allowed, so
    // a space now and then keeps it open; that is why an error comes as {"error": ...} in a 200 from here on.
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", "x-accel-buffering": "no" });
    res.write(" ");
    const beat = setInterval(() => res.write(" "), o.beatMs ?? 10_000);
    const start = Date.now();
    try {
      const text = await inTurn(async () => {
        gone.signal.throwIfAborted();
        await fetchModel(model.name);
        gone.signal.throwIfAborted();
        note(model.name);
        const options = body.options && typeof body.options === "object" ? body.options : {};
        const context = o.context ?? 16_384; // more does not fit beside the bigger models in 12 GB
        const { status, text: whole } = await question({
          model: model.name, messages: body.messages, stream: false, truncate: false,
          ...(Array.isArray(body.tools) ? { tools: body.tools } : {}), ...(body.think !== undefined ? { think: body.think } : {}),
          options: { ...options, num_ctx: Math.min(Number(options.num_ctx) || context, context) }, keep_alive: model.keep ? -1 : "30m",
        }, gone.signal);
        try { JSON.parse(whole); return whole; } catch { return JSON.stringify({ error: `the model server gave no answer (HTTP ${status})` }); }
      });
      log(`answered ${model.name} in ${Math.round((Date.now() - start) / 1000)} s`);
      res.end(text);
    } catch (e) {
      if (gone.signal.aborted) return;
      log(`failed ${model.name}: ${String(e?.message ?? e).slice(0, 200)}`);
      res.end(JSON.stringify({ error: String(e?.message ?? e).slice(0, 300) }));
    } finally {
      clearInterval(beat);
    }
  }

  const settled = () => new Promise((r) => setTimeout(r, o.settleMs ?? 500));
  /**
   * IMPEX's own computer. Nothing is held in memory here: a file may be larger than this program's allowance. The password stays behind.
   * What it is asked to do may take minutes in silence, so those answers begin with spaces, as in `chat`, and an error comes in a 200.
   */
  function toComputer(req, res) {
    const long = req.method === "POST";
    let beat;
    const fail = (e) => {
      clearInterval(beat);
      if (res.destroyed) return;
      const error = e.code === "ECONNREFUSED" ? "IMPEX's own computer is not running: it is still being set up, or it is starting again" : "the line to IMPEX's own computer broke";
      if (!res.headersSent) json(res, 503, { error }); else if (long) res.end(JSON.stringify({ error })); else res.destroy();
    };
    const up = http.request(`${computer}${req.url}`, { method: req.method, headers: { "x-impex-door": "1", ...(req.headers["content-length"] ? { "content-length": req.headers["content-length"] } : {}) } }, (r) => void hand(r).catch((e) => { r.destroy(); fail(e); }));
    /** What is still coming is read to its end first: Caddy passes on an answer that comes before it as an empty one. */
    const rest = async () => { req.unpipe(up); req.resume(); await (long ? begun : ended.then(settled)); };
    // Whatever the computer answers, it cannot end this program: it runs what others wrote.
    const hand = async (r) => {
      const { "content-type": type = "application/json", "content-length": length } = r.headers;
      if (req.method !== "GET") await rest();
      if (!long) {
        res.writeHead(r.statusCode, { "content-type": type, "cache-control": "no-store", ...(length ? { "content-length": length } : {}) });
      }
      clearInterval(beat);
      r.on("error", () => res.destroy()).pipe(res);
    };
    const broke = async (e) => { if (req.method !== "GET") await rest(); fail(e); };
    up.on("error", broke).on("upgrade", (_r, line) => { line.destroy(); void broke(new Error("not asked for")); });
    res.on("close", () => { clearInterval(beat); if (!res.writableEnded || !up.writableEnded) up.destroy(); });
    const ended = new Promise((resolve) => { req.once("end", resolve); });
    const begun = !long ? undefined : new Promise((resolve) => {
      req.on("end", async () => {
        await settled();
        if (!res.destroyed) {
          res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", "x-accel-buffering": "no" });
          res.write(" ");
          beat = setInterval(() => res.write(" "), o.beatMs ?? 10_000);
        }
        resolve();
      });
    });
    req.on("error", () => up.destroy()).pipe(up);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const route = `${req.method} ${(req.url ?? "").split("?")[0]}`;
      if (route === "GET /health") return json(res, 200, { ok: true });
      if (!allowed(req, o.key)) return json(res, 401, { error: "wrong or missing key" });
      if (/^(?:GET|POST|PUT) \/computer\/[a-z]+$/.test(route)) return toComputer(req, res);
      if (route === "GET /v1/models") {
        const here = new Set(await onDisk().catch(() => []));
        return json(res, 200, { object: "list", data: o.models.map((m) => ({ id: m.name, object: "model", owned_by: "impex-model-host", ...m, installed: here.has(m.name) })) });
      }
      if (route === "POST /api/chat") return await chat(req, res);
      return json(res, 404, { error: "not offered here" });
    } catch (e) {
      log(`error: ${String(e?.message ?? e).slice(0, 200)}`);
      if (!res.headersSent) json(res, 500, { error: "the model server had a problem" }); else res.end();
    }
  });
  server.requestTimeout = 0; // a question may wait and be worked on for minutes; the body's size is limited above
  server.headersTimeout = 20_000;
  // The line of the computer's browser: opened with the password, then bytes both ways.
  server.on("upgrade", (req, socket, head) => {
    const refuse = (status) => socket.end(`HTTP/1.1 ${status}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`, () => socket.destroy()); // else it stays half open for ever
    socket.on("error", () => socket.destroy());
    if (!allowed(req, o.key)) return void refuse("401 Unauthorized");
    if (!/^\/computer\/browser\/[a-z0-9-]{1,40}$/.test(req.url ?? "")) return void refuse("404 Not Found");
    const up = http.request(`${computer}${req.url}`, { headers: { connection: "Upgrade", upgrade: "impex-line", "x-impex-door": "1" } });
    up.on("response", (r) => { r.resume(); refuse(`${r.statusCode} ${r.statusMessage}`); });
    up.on("error", () => refuse("503 Service Unavailable"));
    up.on("upgrade", (_r, line, first) => {
      socket.write("HTTP/1.1 101 Switching Protocols\r\nconnection: Upgrade\r\nupgrade: impex-line\r\n\r\n");
      if (first.length) socket.write(first);
      if (head.length) line.write(head);
      line.pipe(socket).pipe(line);
      line.on("error", () => socket.destroy()).on("close", () => socket.destroy());
      socket.on("close", () => line.destroy());
    });
    socket.on("close", () => up.destroy());
    up.end();
  });

  /** Fill the disk while there is room: the kept ones, then the useful ones, then the rest, small before large. Nothing is removed for it. */
  async function stock() {
    const place = (m) => (m.keep ? 0 : m.verdict === "useful" ? 1 : 2);
    for (const m of [...o.models].sort((a, b) => place(a) - place(b) || a.sizeGB - b.sizeGB)) {
      const free = o.freeBytes ?? (() => { const s = fs.statfsSync(process.env.OLLAMA_MODELS ?? "/usr/share/ollama"); return s.bavail * s.bsize; });
      if (free() < m.sizeGB * GB * 1.05 + reserve) continue;
      try { await inTurn(() => fetchModel(m.name)); } catch (e) { log(`not fetched: ${m.name}: ${String(e?.message ?? e).slice(0, 160)}`); }
    }
    log(`the disk holds ${(await onDisk()).length} of ${o.models.length} models; the others are fetched when they are asked for`);
  }
  return { server, stock };
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const here = path.dirname(fs.realpathSync(process.argv[1]));
  const key = fs.readFileSync("/etc/impex-models/key", "utf8").trim();
  const models = JSON.parse(fs.readFileSync(path.join(here, "models.json"), "utf8")).models;
  const { server, stock } = createGateway({ key, models, stateFile: path.join(process.env.STATE_DIRECTORY ?? "/var/lib/impex-models", "used.json") });
  server.listen(Number(process.env.PORT ?? 8080), "127.0.0.1", () => console.log(`model server: ${models.length} models on the list`));
  void stock();
}
