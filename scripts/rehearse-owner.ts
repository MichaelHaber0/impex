// Rehearses moving the owner's IMPEX (the agent on the server) from one release folder to another and back, on this machine
// with made-up content (ADR-0381): the two folders' real src/cli/serve.ts run one after the other in one home folder (.env and
// data/, as on the server), with the phone service and the model replaced by stand-ins. It checks that the vault, the paired
// phone, conversations, memories, lists, reminders, goals and unfinished messages survive the switch and the way back, that
// nothing is answered twice, and which addresses each release tries to reach by itself.
//
// Run: node scripts/rehearse-owner.ts --old <running release folder> --new <new release folder> [--only=business] [--verbose] [--keep]
// Exit code 1 when a check fails. Nothing leaves this machine. What it cannot show: Photon, the free models, a phone, systemd,
// Caddy, the server's memory and disk, and the real data (its size and age).
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { old: { type: "string" }, new: { type: "string" }, verbose: { type: "boolean", default: false }, keep: { type: "boolean", default: false }, only: { type: "string" } } });
if (!values.old || !values.new) throw new Error("Usage: node scripts/rehearse-owner.ts --old <folder> --new <folder>");
const FOLDERS = { old: resolve(values.old), new: resolve(values.new) };
type Release = keyof typeof FOLDERS;
const PROJECT = "pho_prj_rehearsal", OWNER = "+12025550101", LINE = "+12025550199";
const MARK = /\bm\d+[a-z]+\b/g;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const dir = mkdtempSync(join(tmpdir(), "impex-owner-rehearsal-"));
let home = join(dir, "home"), data = join(home, "data");
const backup = join(dir, "backup");
const hookKey = randomBytes(32), token = randomBytes(24).toString("hex"), passphrase = randomBytes(16).toString("hex");
const pairing = `Connect IMPEX ${randomBytes(24).toString("base64url")}`;

// ---- Stand-ins: the phone service and the model, on one local port ----
let holding = false, refusing = false, ended = false, serial = 0, port = 0;
const bubbles: { key: string; type: string; text: string }[] = []; // what reached the owner's phone
const sent = new Map<string, string>(); // idempotency key -> message id: Photon sends a repeated key once
const held = new Set<ServerResponse>();
const asked: string[] = []; // every text the model was asked about
let offered: string[] = []; // the tools of the last request

interface ChatMessage { role: string; content?: unknown; tool_calls?: unknown }
const words = (m: ChatMessage) => (typeof m.content === "string" ? m.content : Array.isArray(m.content) ? m.content.map((p: { text?: string }) => p.text ?? "").join("\n") : "");
function reply(messages: ChatMessage[]): { text?: string; tool?: string; input?: unknown } {
  const last = messages.at(-1)!;
  if (last.role === "tool") return { text: /refus|error|not allowed|denied/i.test(words(last)) ? `Refused: ${words(last).slice(0, 300)}` : "Saved." };
  const text = words(last);
  asked.push(text);
  const mark = text.match(MARK)?.at(-1) ?? "none";
  const at = /remind me at (\S+)/.exec(text)?.[1];
  if (/please remember/.test(text)) return { tool: "remember", input: { text: `Michael's code word is ${mark}` } };
  if (at) return { tool: "schedule_task", input: { message: `Reminder ${mark}`, at } };
  if (/on my groceries list/.test(text)) return { tool: "list_add", input: { list: "groceries", items: [mark] } };
  if (/show my groceries list/.test(text)) return { tool: "list_show", input: { list: "groceries" } };
  if (/start a goal/.test(text)) return { tool: "start_goal", input: { title: `Goal ${mark}`, objective: `Write one sentence about ${mark}.` } };
  const seen = [...new Set(messages.map(words).join("\n").match(MARK) ?? [])].sort();
  return { text: `re:${(text.match(MARK) ?? []).join(",")} seen:${seen.join(",")}.` };
}
function model(raw: string, res: ServerResponse) {
  const req = JSON.parse(raw) as { messages: ChatMessage[]; tools?: { function: { name: string } }[]; stream?: boolean };
  offered = (req.tools ?? []).map((t) => t.function.name);
  const r = reply(req.messages);
  const message = r.tool ? { role: "assistant", content: null, tool_calls: [{ id: `call_${++serial}`, type: "function", function: { name: r.tool, arguments: JSON.stringify(r.input) } }] } : { role: "assistant", content: r.text };
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ id: "x", object: "chat.completion", created: 1, model: "stand-in", choices: [{ index: 0, message, finish_reason: r.tool ? "tool_calls" : "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }));
}

const outside = createServer((req, res) => { void answer(req, res).catch(() => { res.destroy(); }); });
async function answer(req: IncomingMessage, res: ServerResponse) {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks).toString(), path = req.url!;
  const json = (status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  if (path.endsWith("/chat/completions")) {
    if (holding) { asked.push(words((JSON.parse(raw) as { messages: ChatMessage[] }).messages.at(-1)!)); held.add(res); return; }
    return model(raw, res);
  }
  if (path.endsWith("/models")) return json(200, { object: "list", data: [{ id: "stand-in", object: "model" }] });
  if (!path.startsWith("/v1/projects/")) return json(404, { error: "nothing here" });
  if (path.endsWith("/attachments")) return json(201, { id: `pho_att_up${++serial}` });
  if (req.method === "GET") return json(200, { id: path.split("/").at(-1), status: "delivered" });
  if (/\/spaces\/[\w-]+\//.test(path)) return json(202, {});
  const body = JSON.parse(raw || "{}") as { content?: { type: string; text?: string } };
  if (!body.content) return json(202, {});
  if (body.content.type === "message.read") return json(422, { code: "UNSUPPORTED_CONTENT" });
  if (body.content.type === "typing") return json(202, { id: "pho_msg_signal", status: "dispatched" });
  if (refusing) return json(500, { error: { code: "INTERNAL" } });
  const key = String(req.headers["idempotency-key"] ?? `none-${++serial}`);
  if (!sent.has(key)) { sent.set(key, `pho_msg_out${++serial}`); bubbles.push({ key, type: body.content.type, text: body.content.text ?? "" }); }
  json(202, { id: sent.get(key), status: "dispatched" });
}

/** Photon's webhook: in order, again until it is taken (also while IMPEX is down). */
let tail = Promise.resolve();
function text(said: string) {
  const n = ++serial, id = `pho_evt_${n}`, common = { projectId: PROJECT, platform: "imessage" };
  const body = JSON.stringify({ id, type: "message.received", data: { projectId: PROJECT, object: {
    ...common, id: `pho_msg_in${n}`, status: "received",
    sentBy: { ...common, id: "pho_usr_owner", handle: OWNER, kind: "human" }, receivedBy: { ...common, id: "pho_usr_line", handle: LINE, kind: "agent" },
    space: { ...common, id: "pho_spc_owner", kind: "direct", participantIds: ["pho_usr_owner", "pho_usr_line"] }, content: { type: "text", text: said },
  } } });
  tail = tail.then(async () => {
    while (!ended) {
      const ts = String(Math.floor(Date.now() / 1000));
      const signature = "v1," + createHmac("sha256", hookKey).update(`${id}.${ts}.`).update(body).digest("base64");
      try {
        const res = await fetch(`http://127.0.0.1:${port}/photon/webhook`, { method: "POST", headers: { "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": signature, "content-type": "application/json" }, body, signal: AbortSignal.timeout(5000) });
        await res.arrayBuffer();
        if (res.status === 204) return;
      } catch { /* down: again */ }
      await sleep(300);
    }
  });
}

// ---- The release under test ----
let child: ChildProcess | undefined, output = "", bootAt = 0;
const reached = { old: new Set<string>(), new: new Set<string>() };
async function boot(which: Release): Promise<number> {
  const to = `http://127.0.0.1:${(outside.address() as { port: number }).port}`;
  // Whatever the release would send to the phone service goes to the stand-in; any other address is refused and noted.
  const preload = `const real=globalThis.fetch,to=${JSON.stringify(to)};globalThis.fetch=async(r,i)=>{const q=new Request(r,i),u=new URL(q.url);if(u.hostname==="127.0.0.1"||u.hostname==="localhost")return real(q);if(u.origin!=="https://api.photon.codes"){process.stderr.write("\\nOUTSIDE "+u.origin+"\\n");throw new TypeError("fetch failed")}const b=q.method==="GET"||q.method==="HEAD"?undefined:await q.arrayBuffer();return real(to+u.pathname,{method:q.method,headers:q.headers,...(b?.byteLength?{body:b}:{}),signal:q.signal})};`;
  port = 20_000 + Math.floor(Math.random() * 20_000);
  writeFileSync(join(home, ".env"), [
    `IMPEX_API_TOKEN=${token}`, `IMPEX_API_PORT=${port}`, "IMPEX_AUTONOMY=auto", "IMPEX_KEYLESS=off", "IMPEX_DISCOVER=off", "IMPEX_MODEL_ORDER=custom", "IMPEX_SALES=off",
    `IMPEX_CUSTOM_BASE_URL=${to}/v1`, "IMPEX_CUSTOM_MODEL=stand-in", "IMPEX_CUSTOM_API_KEY=stand-in-key", "IMPEX_VAULT_REMEMBER=file", "IMPEX_BUSINESS_OS=on", "",
  ].join("\n"));
  output = "";
  bootAt = Date.now();
  const own = child = spawn(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(preload)}`, join(FOLDERS[which], "src/cli/serve.ts")], {
    cwd: home, stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH, HOME: home, NODE_ENV: "production" },
  });
  for (const s of [own.stdout!, own.stderr!]) s.on("data", (d: Buffer) => {
    output += d;
    for (const [, origin] of String(d).matchAll(/OUTSIDE (\S+)/g)) reached[which].add(origin!);
    if (values.verbose) process.stderr.write(`[${which}] ${d}`);
  });
  const up = async () => { while (own.exitCode === null && Date.now() - bootAt < 60_000) { try { if ((await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1000) })).ok) return true; } catch { /* not yet */ } await sleep(200); } return false; };
  if (!await up()) throw new Error(`The ${which} release did not start:\n${output.slice(-3000)}`);
  return Date.now() - bootAt;
}

/** As systemd stops it: SIGTERM, then SIGKILL. Returns how long it took, or "killed". */
async function halt(limitMs = 60_000): Promise<number | "killed"> {
  const own = child!, at = Date.now();
  const gone = new Promise<void>((r) => own.once("exit", () => r()));
  own.kill("SIGTERM");
  const quiet = await Promise.race([gone.then(() => true), sleep(limitMs).then(() => false)]);
  if (!quiet) { own.kill("SIGKILL"); await gone; }
  child = undefined;
  for (const r of held) r.destroy();
  held.clear();
  return quiet ? Date.now() - at : "killed";
}
const took = (t: number | "killed") => (t === "killed" ? "only when killed after 60 s" : `${t} ms`);
async function until(done: () => boolean, ms: number): Promise<boolean> { const end = Date.now() + ms; while (!done()) { if (Date.now() > end) return false; await sleep(50); } return true; }
const api = async (route: string, init: RequestInit = {}) => {
  const res = await fetch(`http://127.0.0.1:${port}${route}`, { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, signal: AbortSignal.timeout(20_000) });
  const body = await res.text();
  try { return { status: res.status, body: JSON.parse(body) as Record<string, any> }; } catch { return { status: res.status, body: { text: body } as Record<string, any> }; }
};
const photonState = async () => String((await api("/v1/photon")).body.state);
const megabytes = () => { try { return Math.round(Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${child!.pid}/status`, "utf8"))?.[1] ?? 0) / 1024); } catch { return 0; } };
/** Names of the warnings and errors the release logged since it was started, with counts. */
function complaints(since: number): string[] {
  const count = new Map<string, number>();
  for (const line of readFileSync(join(data, "log.jsonl"), "utf8").split("\n")) {
    try {
      const e = JSON.parse(line) as { event?: string; level?: string; ts?: string; time?: string; at?: string };
      if (Date.parse(e.ts ?? e.time ?? e.at ?? "") < since || !e.event) continue;
      if (e.level === "warn" || e.level === "error" || /unreadable|problem|damaged|crashed|failed/i.test(e.event)) count.set(e.event, (count.get(e.event) ?? 0) + 1);
    } catch { /* an unfinished line */ }
  }
  return [...count].map(([e, n]) => `${e} ${n}x`).sort();
}

/** The vault, with the release's own code while IMPEX is stopped: what the owner does by typing in the window. */
async function vault(which: Release, code: string): Promise<string> {
  const script = `const { createSecretVault } = await import(${JSON.stringify(join(FOLDERS[which], "src/secrets/vault.ts"))}); const { serverKeySealer } = await import(${JSON.stringify(join(FOLDERS[which], "src/secrets/seal.ts"))});
    const v = createSecretVault(${JSON.stringify(join(data, "vault.json"))}, { seal: serverKeySealer() }); ${code}`;
  const p = spawn(process.execPath, ["--input-type=module", "-e", script], { env: { PATH: process.env.PATH, IMPEX_VAULT_REMEMBER: "file" }, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  for (const s of [p.stdout, p.stderr]) s.on("data", (d: Buffer) => { out += d; });
  const exit = await new Promise((r) => p.once("exit", r));
  if (exit !== 0) throw new Error(`The vault could not be used with the ${which} release:\n${out.slice(-1500)}`);
  return out.trim();
}

// ---- The checks ----
let failures = 0;
const check = (name: string, ok: boolean, detail = "") => { if (!ok) failures++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`); };
const answers = (mark: string) => bubbles.filter((b) => new RegExp(`re:[^ ]*\\b${mark}\\b`).test(b.text)).length;
const seen = () => bubbles.findLast((b) => b.text.includes("re:"))?.text.split("seen:")[1]?.replace(/\.\s*$/s, "").split(",") ?? [];
const saved = () => bubbles.filter((b) => /Saved/.test(b.text)).length;
const came = (mark: string) => bubbles.filter((b) => b.text.includes(`Reminder ${mark}`)).length;
async function save(said: string): Promise<boolean> { const n = saved(); text(said); return until(() => saved() > n, 40_000); }
async function ask(said: string, mark: string): Promise<boolean> { text(`${said} ${mark}`); return until(() => answers(mark) > 0, 40_000); }
const lastWords = () => `the last bubble: ${JSON.stringify(bubbles.at(-1)?.text.slice(0, 200) ?? "none")}`;
/** What the window shows of the owner's things. */
async function things() {
  const [sessions, schedules, memory, overview, state] = await Promise.all(["/v1/sessions", "/v1/schedules", "/v1/memory/export", "/v1/overview", "/v1/state"].map((r) => api(r)));
  const size = (o: unknown): number => (Array.isArray(o) ? o.length : 0);
  return {
    ok: [sessions, schedules, memory, overview, state].every((r) => r!.status === 200), statuses: [sessions, schedules, memory, overview, state].map((r) => r!.status).join(" "),
    sessions: size(sessions!.body.sessions ?? sessions!.body), text: JSON.stringify([schedules!.body, memory!.body, overview!.body]),
  };
}

/** Leaves work unfinished in every way there is, then stops the release: an answer the phone service refuses, a turn in progress, a text sent while it is down. */
async function stopInTheMiddle(tag: string) {
  refusing = true;
  text(`an answer that cannot be sent m5${tag}`);
  await until(() => asked.some((t) => t.includes(`m5${tag}`)), 20_000);
  await sleep(1500);
  holding = true;
  text(`a turn in progress m2${tag}`);
  check(`${tag}: a turn was in progress when IMPEX stopped`, await until(() => asked.some((t) => t.includes(`m2${tag}`)), 20_000));
  const time = await halt();
  holding = false;
  text(`sent while IMPEX is down m1${tag}`);
  await sleep(500);
  return time;
}
/** ... and what the next release makes of it. */
async function pickedUp(tag: string) {
  refusing = false;
  check(`${tag}: a text sent while IMPEX was down is answered once`, await until(() => answers(`m1${tag}`) > 0, 90_000) && answers(`m1${tag}`) === 1, `${answers(`m1${tag}`)}x`);
  check(`${tag}: the answer the phone service had refused arrives`, await until(() => answers(`m5${tag}`) > 0, 90_000), `${answers(`m5${tag}`)}x`);
  const since = bubbles.length;
  const finished = await until(() => answers(`m2${tag}`) > 0, 90_000);
  check(`${tag}: the turn that was cut off is finished by itself, or the owner is told`, finished || bubbles.slice(since).some((b) => /send it again|cut off|interrupted/i.test(b.text)), finished ? "answered" : lastWords());
  await sleep(3000);
  check(`${tag}: nothing was answered twice`, [1, 2, 5].every((n) => answers(`m${n}${tag}`) <= 1), [1, 2, 5].map((n) => answers(`m${n}${tag}`)).join("/"));
}
const inAMinute = () => new Date(Date.now() + 55_000).toISOString();
const addresses = (which: Release) => [...reached[which]].sort().join(", ") || "none";

async function move() {
  await vault("old", `v.create(${JSON.stringify(passphrase)}); v.put("rehearsal.note", "m9vault"); v.put("photon.imessage", ${JSON.stringify(JSON.stringify({
    projectId: PROJECT, ownerPhone: OWNER, linePhone: LINE, apiKey: randomBytes(24).toString("hex"), webhookSecret: `whsec_${hookKey.toString("base64")}`,
    challenge: { digest: createHash("sha256").update(pairing).digest("hex"), expiresAt: Date.now() + 600_000 },
  }))}); v.remember();`);

  console.log("\n1. The old release, in use");
  const oldStart = await boot("old");
  text(pairing);
  check("the owner's phone is paired and welcomed", await until(() => bubbles.some((b) => /connected/i.test(b.text)), 30_000), await photonState());
  check("a text is answered", await ask("hello", "m1hist"), lastWords());
  check("a memory is saved", await save("please remember my code word m2mem"), lastWords());
  check("a list is kept", await save("put m4list on my groceries list"), lastWords());
  check("a reminder is set", await save(`please remind me at ${inAMinute()} about m3rem`), lastWords());
  check("a goal is started", await save("start a goal about m6goal"), lastWords());
  await sleep(4000);
  const before = await things();
  check("the window's pages answer", before.ok, before.statuses);
  const oldMemory = megabytes();
  const oldSays = complaints(bootAt);
  const stopOld = await stopInTheMiddle("sw");
  cpSync(data, backup, { recursive: true });
  console.log(`     up after ${oldStart} ms, ${oldMemory} MB; stopped: ${took(stopOld)}; warnings: ${oldSays.join(", ") || "none"}`);
  console.log(`     files: ${readdirSync(data).join(", ")}`);

  console.log("\n2. The new release on the same data");
  const newStart = await boot("new");
  check("the vault opens by itself and the phone is still paired", await photonState() === "paired", await photonState());
  await pickedUp("sw");
  check("the reminder set before the switch arrives, once", await until(() => came("m3rem") > 0, 90_000) && came("m3rem") === 1, `${came("m3rem")}x`);
  check("a text is answered", await ask("what do you know", "m1ask"), lastWords());
  check("earlier texts and the memory are still known", ["m1hist", "m2mem"].every((m) => seen().includes(m)), seen().join(" "));
  check("something new is saved", await save("please remember my code word m7mem"), lastWords());
  const after = await things();
  check("the window's pages answer", after.ok, after.statuses);
  check("no conversation is missing", after.sessions >= before.sessions, `${before.sessions} before, ${after.sessions} now`);
  check("the list, the memory and the goal are there", ["m2mem", "m6goal"].every((m) => after.text.includes(m)) && readFileSync(join(data, "lists.json"), "utf8").includes("m4list"));
  check("a reminder is set on the new release", await save(`please remind me at ${inAMinute()} about m3back`), lastWords());
  await sleep(4000);
  const newMemory = megabytes();
  const newSays = complaints(bootAt);
  const stopNew = await stopInTheMiddle("rb");
  console.log(`     up after ${newStart} ms, ${newMemory} MB; stopped: ${took(stopNew)}; warnings: ${newSays.join(", ") || "none"}`);
  const files = readdirSync(data), were = readdirSync(backup);
  console.log(`     files the new release added: ${files.filter((f) => !were.includes(f)).join(", ") || "none"}; removed: ${were.filter((f) => !files.includes(f)).join(", ") || "none"}`);

  console.log("\n3. Back to the old release, on the data the new one wrote");
  await boot("old");
  check("the vault opens by itself and the phone is still paired", await photonState() === "paired", await photonState());
  await pickedUp("rb");
  check("the reminder set on the new release arrives, once", await until(() => came("m3back") > 0, 90_000) && came("m3back") === 1 && came("m3rem") === 1, `${came("m3back")}x`);
  check("a text is answered", await ask("and now", "m1last"), lastWords());
  check("texts and memories from before and after the switch are known", ["m1hist", "m2mem", "m1ask", "m7mem"].every((m) => seen().includes(m)), seen().join(" "));
  const back = await things();
  check("the window's pages answer, nothing is missing", back.ok && back.sessions >= after.sessions, `${back.statuses}, ${back.sessions} conversations`);
  console.log(`     warnings: ${complaints(bootAt).join(", ") || "none"}`);
  await halt();

  console.log("\n4. The passphrase is typed on the new release, then the way back");
  const kept = ["vault.json", "vault.json.sealed"].filter((f) => existsSync(join(data, f)));
  for (const f of kept) cpSync(join(data, f), join(dir, f));
  const version = () => (JSON.parse(readFileSync(join(data, "vault.json"), "utf8")) as { version: number }).version;
  const was = version();
  const opened = await vault("new", `v.unlock(${JSON.stringify(passphrase)}); console.log(v.get("rehearsal.note"));`);
  console.log(`     vault format before ${was}, after ${version()}`);
  check("the passphrase opens the vault on the new release", opened === "m9vault");
  await boot("new");
  check("after a restart the new release opens it by itself", await photonState() === "paired", await photonState());
  await halt();
  await boot("old");
  const alone = await photonState();
  console.log(`     the old release with that vault file: ${alone}`);
  await halt();
  for (const f of kept) cpSync(join(dir, f), join(data, f));
  await boot("old");
  check("with the kept copy of the vault files the old release has the phone again", await photonState() === "paired", await photonState());
  check("and answers", await ask("hello again", "m1end"), lastWords());
  await halt();

  console.log(`\n5. Addresses each release tried to reach by itself (all refused here)\n     old: ${addresses("old")}\n     new: ${addresses("new")}`);
}

/** What a business that is switched on does by itself each day, on each release, in a home folder of its own (dry run stays on). */
async function business() {
  console.log("\n6. A business that is switched on, in dry run: one day's work");
  // Looking for leads on the web needs the owner's standing permission besides the switch.
  for (const [name, settings] of Object.entries({
    "as it is set up": {}, "allowed to look for leads": { mode: "autonomous", permissions: { "leads.discover": true } },
  })) for (const which of ["old", "new"] as const) {
    home = join(dir, `business-${which}-${Object.keys(settings).length}`);
    data = join(home, "data");
    mkdirSync(data, { recursive: true });
    reached[which].clear();
    await boot(which);
    const post = (route: string, body: unknown) => api(route, { method: "POST", body: JSON.stringify(body) }).catch((e: unknown) => ({ status: 0, body: { error: String(e) } as Record<string, any> }));
    const steps = [
      await post("/v1/business/saunders", {}),
      await post("/v1/business/saunders/settings", { enabled: true, ...settings, schedules: { cycleHour: 0, improveHour: 0, reportHour: 0 } }),
      await post("/v1/business/run", {}),
    ];
    await sleep(15_000);
    check(`${which}, ${name}: its day's work runs and nothing is sent`, steps.every((r) => r.status === 200) && !bubbles.length, JSON.stringify(steps.at(-1)!.body).slice(0, 200));
    console.log(`     tried to reach: ${addresses(which)}; warnings: ${complaints(bootAt).join(", ") || "none"}`);
    await halt();
  }
}

try {
  mkdirSync(data, { recursive: true });
  await new Promise<void>((r) => outside.listen(0, "127.0.0.1", r));
  if (values.only !== "business") await move();
  bubbles.length = 0;
  await business();
} catch (e) {
  failures++;
  console.log(`FAIL ${e instanceof Error ? e.message : String(e)}`);
} finally {
  ended = true;
  child?.kill("SIGKILL");
  outside.closeAllConnections();
  outside.close();
  if (values.keep) console.log(`kept: ${dir}`); else if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} checks failed.` : "\nEvery check passed.");
process.exit(failures ? 1 : 0);
