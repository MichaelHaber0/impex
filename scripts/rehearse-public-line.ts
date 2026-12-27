// Rehearses moving the public iMessage line from one release folder to another and back (ADR-0340), on this machine
// with made-up people: the two folders' real src/public/index.ts run one after the other on one data folder, with
// Photon and the model broker replaced by stand-ins. It checks that accounts, conversations, memories, reminders,
// seats and unfinished messages survive the switch and the way back, and that nobody is answered twice. When only the new
// release keeps to-dos and events (ADR-0422), it also goes forward a second time: the old one must leave them alone, and what
// came due meanwhile must arrive once.
//
// Run: node scripts/rehearse-public-line.ts --old <running release folder> --new <new release folder> [--memory <MB>]
// --memory sets the limit both releases measure themselves against (180 without it); 100 shows them short of memory.
// Exit code 1 when a check fails. Nothing leaves this machine. What it cannot show: Photon, the free models, a phone,
// systemd, Caddy, the server's memory and disk, and the real data (its size and age).
import { spawn, type ChildProcess } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { old: { type: "string" }, new: { type: "string" }, memory: { type: "string" }, verbose: { type: "boolean", default: false } } });
if (!values.old || !values.new) throw new Error("Usage: node scripts/rehearse-public-line.ts --old <folder> --new <folder>");
const FOLDERS = { old: resolve(values.old), new: resolve(values.new) };
const PROJECT = "pho_prj_rehearsal", LINE = "+12025550199", ORIGIN = "https://public.example";
const MARK = /\bp\d[a-z]+\b/g;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const dir = mkdtempSync(join(tmpdir(), "impex-rehearsal-"));
const data = join(dir, "data"), backup = join(dir, "backup");
const hookKey = randomBytes(32), accountKey = randomBytes(32).toString("hex");

interface Person { n: number; phone: string; space: string; user: string; phrase?: string; bubbles: { key: string; type: string; text: string }[]; tail: Promise<void> }
const people = Array.from({ length: 9 }, (_, n): Person => ({ n, phone: `+1202555${String(100 + n).padStart(4, "0")}`, space: `pho_spc_${n}`, user: `pho_usr_${n}`, bubbles: [], tail: Promise.resolve() }));
const [, p1, p2, p3, p4, p5, p6, p7] = people as [Person, Person, Person, Person, Person, Person, Person, Person];

// ---- Stand-ins: Photon and the model broker on one local port ----
let holding = false, ended = false, serial = 0, port = 0;
const refused = new Set<Person>(); // Photon answers 500 to messages for these people
const sent = new Map<string, string>(); // idempotency key -> message id: Photon sends a repeated key once
const seats = new Map<string, string>(); // handle -> assignment id
const held = new Set<ServerResponse>();
const asked: string[] = []; // every text the model was asked about

function model(raw: string) {
  const req = JSON.parse(raw) as { system?: string; messages: { role: string; text: string }[] };
  const last = req.messages.at(-1)!;
  const base = { model: "m", tokens: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 } };
  if (last.role === "tool" && /p3(?:cal|todo)|time zone/i.test(last.text)) return { ...base, text: `Kept: ${last.text}`, stopReason: "end" };
  if (last.role === "tool") return { ...base, text: /reminder set|remember|saved/i.test(last.text) ? "Saved." : `Refused: ${last.text}`, stopReason: "end" };
  asked.push(last.text);
  const mark = last.text.match(MARK)?.at(-1) ?? "none";
  if (/remember/.test(last.text)) return { ...base, text: "", stopReason: "tool_use", toolCalls: [{ id: "c1", name: "remember", input: { text: `The code word is ${mark}` } }] };
  // In minutes: a clock time is refused until the person's time zone is known (E-1446).
  if (/remind me in a minute/.test(last.text)) return { ...base, text: "", stopReason: "tool_use", toolCalls: [{ id: "c1", name: "set_reminder", input: { text: `Reminder ${mark}`, in_minutes: 1 } }] };
  const call = (name: string, input: object) => ({ ...base, text: "", stopReason: "tool_use", toolCalls: [{ id: "c1", name, input }] });
  if (/my time zone is/.test(last.text)) return call("set_timezone", { zone: "America/New_York" });
  if (/on my calendar/.test(last.text)) return call("calendar", { action: "add", title: `Dentist ${mark}`, start: eventStart(), minutes: 60, remind_minutes: 10 });
  if (/to my to-do list/.test(last.text)) return call("todo", { action: "add", items: [`Taxes ${mark}`], due: "tomorrow" });
  if (/what is on my to-do list/.test(last.text)) return call("todo", { action: "show" });
  const seen = [...new Set([req.system ?? "", ...req.messages.map((m) => m.text)].join("\n").match(MARK) ?? [])].sort();
  return { ...base, text: `re:${(last.text.match(MARK) ?? []).join(",")} seen:${seen.join(",")}.`, stopReason: "end" };
}

/** Twelve minutes from now in New York, to the minute: with ten minutes' notice the text is due in one to two minutes. */
const eventStart = () => new Date(Date.now() + 12 * 60_000).toLocaleString("sv-SE", { timeZone: "America/New_York" }).slice(0, 16).replace(" ", "T");

const outside = createServer((req, res) => { void answer(req, res).catch(() => { res.destroy(); }); });
async function answer(req: IncomingMessage, res: ServerResponse) {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks).toString(), path = req.url!;
  const json = (status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  if (path === "/v1/model/complete") {
    if (holding) { asked.push((JSON.parse(raw) as { messages: { text: string }[] }).messages.at(-1)!.text); held.add(res); return; }
    return json(200, model(raw));
  }
  if (!path.startsWith("/v1/projects/")) return json(503, { error: "not-connected" });
  if (path.endsWith("/platforms/imessage/assignments")) {
    const { handle } = JSON.parse(raw) as { handle: string };
    if (!seats.has(handle)) seats.set(handle, `pho_asg_${handle.slice(1)}`);
    return json(201, { id: seats.get(handle), projectId: PROJECT, platform: "imessage", handle, assignedPhoneNumber: LINE });
  }
  const seat = /assignments\/(pho_asg_\w+)/.exec(path)?.[1];
  if (seat) {
    const handle = `+${seat.slice(8)}`;
    seats.delete(handle);
    return json(200, { id: seat, projectId: PROJECT, platform: "imessage", handle, assignedPhoneNumber: LINE, releasedAt: new Date().toISOString() });
  }
  if (path.endsWith("/attachments")) return json(201, { id: `pho_att_up${++serial}` });
  if (req.method === "GET") return json(200, { id: path.split("/").at(-1), status: "delivered" });
  if (/\/spaces\/[\w-]+\/read(?:\?|$)/.test(path)) return json(202, {});
  const body = JSON.parse(raw) as { spaceId: string; content: { type: string; text?: string } };
  if (body.content.type === "message.read") return json(422, { code: "UNSUPPORTED_CONTENT" }); // as Photon since 2026-12-12 (E-1304)
  if (body.content.type === "typing") return json(202, { id: "pho_msg_signal", status: "dispatched" });
  const person = people.find((p) => p.space === body.spaceId);
  if (!person) return json(404, { error: { code: "SPACE_NOT_FOUND" } });
  if (refused.has(person)) return json(500, { error: { code: "INTERNAL" } });
  const key = String(req.headers["idempotency-key"] ?? `none-${++serial}`);
  if (!sent.has(key)) { sent.set(key, `pho_msg_out${++serial}`); person.bubbles.push({ key, type: body.content.type, text: body.content.text ?? "" }); }
  json(202, { id: sent.get(key), status: "dispatched" });
}

/** Photon's webhook: in order per conversation, again until it is taken (also while the line is down). */
function text(p: Person, words: string) {
  const n = ++serial, id = `pho_evt_${n}`, common = { projectId: PROJECT, platform: "imessage" };
  const body = JSON.stringify({ id, type: "message.received", data: { projectId: PROJECT, object: {
    ...common, id: `pho_msg_in${n}`, status: "received",
    sentBy: { ...common, id: p.user, handle: p.phone, kind: "human" }, receivedBy: { ...common, id: "pho_usr_line", handle: LINE, kind: "agent" },
    space: { ...common, id: p.space, kind: "direct", participantIds: [p.user, "pho_usr_line"] }, content: { type: "text", text: words },
  } } });
  p.tail = p.tail.then(async () => {
    while (!ended) {
      const ts = String(Math.floor(Date.now() / 1000));
      const signature = "v1," + createHmac("sha256", hookKey).update(`${id}.${ts}.`).update(body).digest("base64");
      try {
        // As Caddy forwards it: with the proxy's own header (E-451).
        const res = await fetch(`http://127.0.0.1:${port}/photon/public-webhook`, { method: "POST", headers: { "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": signature, "x-forwarded-for": "198.51.100.1" }, body });
        await res.arrayBuffer();
        if (res.status === 204) return;
      } catch { /* down: again */ }
      await sleep(300);
    }
  });
}

// ---- The line under test ----
let child: ChildProcess | undefined, output = "";
async function boot(which: "old" | "new") {
  // Everything the release would send to Photon or to the broker's loopback port goes to the stand-ins, nothing else out.
  const preload = `const real=globalThis.fetch,to="http://127.0.0.1:${(outside.address() as { port: number }).port}";globalThis.fetch=async(r,i)=>{const q=new Request(r,i),u=new URL(q.url);if(u.origin!=="https://api.photon.codes"&&u.origin!=="http://127.0.0.1:7711")throw new Error("The rehearsal does not reach "+u.origin);const b=q.method==="GET"||q.method==="HEAD"?undefined:await q.arrayBuffer();return real(to+u.pathname,{method:q.method,headers:q.headers,...(b?.byteLength?{body:b}:{}),signal:q.signal})};`;
  port = 20_000 + Math.floor(Math.random() * 20_000);
  output = "";
  const own = child = spawn(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(preload)}`, join(FOLDERS[which], "src/public/index.ts")], {
    cwd: FOLDERS[which], stdio: ["ignore", "pipe", "pipe"],
    // The names the running unit sets (unit-and-caddy.txt of the server snapshot), with made-up values.
    env: {
      PATH: process.env.PATH, NODE_ENV: "production", ...(values.memory ? { IMPEX_PUBLIC_MEMORY_MAX_MB: values.memory } : {}), IMPEX_PUBLIC_PORT: String(port), IMPEX_PUBLIC_DB: join(data, "accounts.sqlite"), IMPEX_PUBLIC_ORIGIN: ORIGIN, IMPEX_PUBLIC_LANDING_ORIGIN: "https://landing.example",
      IMPEX_PUBLIC_TRUST_PROXY: "1", IMPEX_PUBLIC_ACCOUNT_KEY: accountKey, IMPEX_PUBLIC_FEEDBACK: "1", IMPEX_PUBLIC_MODEL_BROKER: "1", IMPEX_PUBLIC_PROVIDERS: join(dir, "providers.json"),
      IMPEX_PUBLIC_IMESSAGE: "public", IMPEX_PUBLIC_IMESSAGE_VERIFIED: "1", IMPEX_PUBLIC_IMESSAGE_CAPACITY: "25", IMPEX_PUBLIC_PHOTON_PROJECT_ID: PROJECT, IMPEX_PUBLIC_PHOTON_API_KEY: "rehearsal-key-0123456789", IMPEX_PUBLIC_PHOTON_WEBHOOK_SECRET: `whsec_${hookKey.toString("base64")}`,
      IMPEX_MAIL: "on", IMPEX_MAIL_DOMAIN: "mail.example", IMPEX_MAIL_INBOUND_SECRET: "rehearsal-inbound-secret-0123456789abcdef",
    },
  });
  for (const s of [own.stdout!, own.stderr!]) s.on("data", (d: Buffer) => { output += d; if (values.verbose) process.stderr.write(`[${which}] ${d}`); });
  if (!await until(() => output.includes("listening on loopback") || own.exitCode !== null, 20_000) || own.exitCode !== null) throw new Error(`The ${which} release did not start:\n${output.slice(-2000)}`);
}

/** As systemd stops it: SIGTERM, then SIGKILL. Returns how long it took, or "killed". */
async function halt(limitMs = 15_000): Promise<number | "killed"> {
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

async function until(done: () => boolean, ms: number): Promise<boolean> { const end = Date.now() + ms; while (!done()) { if (Date.now() > end) return false; await sleep(50); } return true; }

/** Rows per table of both databases, and the seats by state. Only counts are read. */
function rows() {
  const out: Record<string, number> = {};
  for (const file of ["accounts.sqlite", "imessage-os.sqlite"]) {
    const db = new DatabaseSync(join(data, file));
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%fts%'").all() as { name: string }[]) out[name] = Number((db.prepare(`SELECT COUNT(*) n FROM "${name}"`).get() as { n: number }).n);
    const check = (db.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check;
    if (check !== "ok") throw new Error(`${file}: ${check}`);
    db.close();
  }
  return out;
}

/** Reminders that are due and still waiting. Releases before E-1303 hold them back while the process is near its memory limit. */
function heldReminders(): number {
  const db = new DatabaseSync(join(data, "accounts.sqlite"), { readOnly: true });
  try { return Number((db.prepare("SELECT COUNT(*) n FROM jobs WHERE kind = 'reminder' AND status = 'queued' AND run_at <= ?").get(Date.now()) as { n: number }).n); } finally { db.close(); }
}

/** Both releases in one: the new one keeps to-dos and events, the old one knows nothing of them. */
const PLANS = existsSync(join(FOLDERS.new, "src/public/plans.ts")) && !existsSync(join(FOLDERS.old, "src/public/plans.ts"));
const LINK = "https://calendar.example/private-rehearsal/basic.ics";
/** The timer jobs of the plans, by state. */
function planJobs(): { status: string; attempts: number; due: number }[] {
  const db = new DatabaseSync(join(data, "accounts.sqlite"), { readOnly: true });
  try { return (db.prepare("SELECT status, attempts, run_at FROM jobs WHERE kind = 'plan' AND status <> 'cancelled' ORDER BY run_at").all() as { status: string; attempts: number; run_at: number }[]).map((j) => ({ status: j.status, attempts: Number(j.attempts), due: Number(j.run_at) })); } finally { db.close(); }
}
/** The plans and the linked calendar of the one who has them, through the new release's own code, while the line is down. `link` writes one first. */
async function plansRow(link = false): Promise<{ plans: string; feed: unknown }> {
  const { AccountState } = await import(pathToFileURL(join(FOLDERS.new, "src/public/account-state.ts")).href) as { AccountState: new (db: DatabaseSync, key: Buffer) => { get(a: string, n: string): unknown; set(a: string, n: string, v: unknown): void } };
  const db = new DatabaseSync(join(data, "accounts.sqlite"));
  try {
    const { account } = db.prepare("SELECT account FROM jobs WHERE kind = 'plan' LIMIT 1").get() as { account: string }, state = new AccountState(db, Buffer.from(accountKey, "hex"));
    if (link) state.set(account, "feed", LINK);
    return { plans: JSON.stringify(state.get(account, "plans")), feed: state.get(account, "feed") };
  } finally { db.close(); }
}

async function start(p: Person): Promise<number> {
  const res = await fetch(`http://127.0.0.1:${port}/api/imessage/start`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", "x-forwarded-for": `203.0.113.${p.n}`, "x-impex-client-ip": `203.0.113.${p.n}` }, body: JSON.stringify({ phone: p.phone }) });
  p.phrase = (await res.json() as { phrase?: string }).phrase;
  return res.status;
}

// ---- The checks ----
let failures = 0;
const check = (name: string, ok: boolean, detail = "") => { if (!ok) failures++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`); };
/** Answers to a person's text with this marker (`re:` lists the texts an answer is for). */
const answers = (p: Person, mark: string) => p.bubbles.filter((b) => new RegExp(`re:[^ ]*\\b${mark}\\b`).test(b.text)).length;
const TOLD = /restarted|couldn't answer|Send it again/i;
const told = (p: Person, from: number) => p.bubbles.slice(from).filter((b) => TOLD.test(b.text)).length;
const seen = (p: Person) => p.bubbles.findLast((b) => b.text.startsWith("re:"))?.text.split("seen:")[1]?.replace(/\.$/, "").split(",") ?? [];
const cards = (p: Person) => p.bubbles.filter((b) => b.type !== "text").length;
const welcomes = (p: Person) => p.bubbles.filter((b) => /IMPEX/.test(b.text) && !b.text.startsWith("re:") && !TOLD.test(b.text)).length;
const foreign = () => people.some((p) => p.bubbles.some((b) => (b.text.match(MARK) ?? []).some((m) => m[1] !== String(p.n))));

/** Leaves work unfinished in every way there is, then stops the release: a turn in progress, an answer Photon has not taken, a text sent while the line is down. */
async function stopInTheMiddle(tag: string) {
  refused.add(p5);
  text(p5, `an answer that cannot be sent p5${tag}`);
  await until(() => asked.some((t) => t.includes(`p5${tag}`)), 15_000);
  await sleep(1500);
  holding = true;
  text(p2, `a turn in progress p2${tag}`);
  check(`${tag}: a turn was in progress when the line stopped`, await until(() => asked.some((t) => t.includes(`p2${tag}`)), 15_000));
  const took = await halt();
  holding = false;
  text(p1, `sent while the line is down p1${tag}`);
  await sleep(500);
  return took;
}
/** ... and what the next release makes of it. */
async function pickedUp(tag: string, marks: { p2: number }, from: "old" | "new") {
  refused.clear();
  check(`${tag}: a text sent while the line was down is answered once`, await until(() => answers(p1, `p1${tag}`) > 0, 30_000) && answers(p1, `p1${tag}`) === 1);
  check(`${tag}: the answer Photon had not taken arrives`, await until(() => answers(p5, `p5${tag}`) > 0, 90_000), `${answers(p5, `p5${tag}`)}x`);
  const fine = await until(() => answers(p2, `p2${tag}`) + told(p2, marks.p2) > 0, 30_000);
  // Releases before ADR-0305 forget a message when its turn begins (E-1164): only a quiet moment for the switch avoids that.
  if (!fine && !existsSync(join(FOLDERS[from], "src/public/imessage-inbox.ts"))) console.log(`note ${tag}: the ${from} release lost the text whose turn was cut off, in silence (E-1164): switch when no turn is running`);
  else check(`${tag}: the person whose turn was cut off is answered or told`, fine, answers(p2, `p2${tag}`) ? "answered" : fine ? "told to send it again" : "silence");
  await sleep(2500);
  check(`${tag}: nothing was answered twice`, answers(p1, `p1${tag}`) === 1 && answers(p5, `p5${tag}`) <= 1 && answers(p2, `p2${tag}`) <= 1);
}

try {
  writeFileSync(join(dir, "providers.json"), JSON.stringify({ providers: [{ provider: "groq", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 100_000, tokensPerDay: 100_000_000 } }], models: [{ provider: "groq", model: "m", price: { input: 0, output: 0 }, tier: "strong", context: 64_000, tools: true }] }));
  await new Promise<void>((r) => outside.listen(0, "127.0.0.1", r));

  console.log("\n1. The old release, in use");
  await boot("old");
  for (const p of [p1, p2, p3, p4, p5]) { if (await start(p) !== 200) throw new Error(`Sign-up ${p.n} failed.`); text(p, p.phrase!); }
  check("five people signed up", await until(() => [p1, p2, p3, p4, p5].every((p) => welcomes(p) > 0), 30_000));
  text(p1, "please remember my code word p1mem");
  await until(() => p1.bubbles.some((b) => /Saved/.test(b.text)), 30_000); // two quick texts would be one request
  const reminder = (mark: string) => text(p3, `please remind me in a minute about ${mark}`);
  const came = (mark: string) => p3.bubbles.filter((b) => b.text.includes(`Reminder ${mark}`)).length;
  reminder("p3rem");
  for (const p of [p1, p2, p5]) { await p.tail; await sleep(200); text(p, `hello p${p.n}hist`); }
  check("they were answered", await until(() => [p1, p2, p5].every((p) => answers(p, `p${p.n}hist`) === 1) && p3.bubbles.some((b) => /Saved/.test(b.text)), 40_000));
  text(p4, "STOP");
  check("one person left and the seat was given back", await until(() => !seats.has(p4.phone), 90_000));
  await start(p6);
  check("one person has a start phrase and has not used it", Boolean(p6.phrase));
  await until(() => [p1, p2, p5].every((p) => cards(p) > 0), 15_000);
  const before = new Map(people.map((p) => [p, { cards: cards(p), welcomes: welcomes(p) }]));
  let mark = { p2: p2.bubbles.length };
  let took = await stopInTheMiddle("sw");
  const old = rows();
  cpSync(data, backup, { recursive: true });
  console.log(`     the old release stopped: ${took === "killed" ? "only when killed after 15 s" : `${took} ms`}; files: ${readdirSync(data).join(", ")}`);

  console.log("\n2. The new release on the same data");
  await boot("new");
  await pickedUp("sw", mark, "old");
  check("the reminder set before the switch arrives", await until(() => came("p3rem") > 0, 60_000));
  text(p1, "what do you know p1ask");
  check("earlier texts and the memory are still known", await until(() => answers(p1, "p1ask") === 1, 30_000) && ["p1hist", "p1mem"].every((m) => seen(p1).includes(m)), seen(p1).join(" "));
  text(p6, p6.phrase!);
  check("the start phrase given out before the switch works", await until(() => welcomes(p6) > 0, 30_000));
  const quiet = p4.bubbles.length;
  text(p4, "are you there p4gone");
  check("a new person can sign up", await start(p7) === 200);
  text(p7, p7.phrase!);
  await until(() => welcomes(p7) > 0, 30_000);
  text(p7, "hello p7new");
  check("and is answered", await until(() => answers(p7, "p7new") === 1, 30_000));
  text(p7, "please remember my code word p7mem");
  check("and can save something", await until(() => p7.bubbles.some((b) => /Saved/.test(b.text)), 30_000));
  check("who left stays disconnected", p4.bubbles.length === quiet);
  check("nobody got a second welcome or contact card", [p1, p2, p5].every((p) => cards(p) === before.get(p)!.cards && welcomes(p) === before.get(p)!.welcomes), [p1, p2, p5].map((p) => `${cards(p)}/${before.get(p)!.cards}`).join(" "));
  check("the reminder came once", came("p3rem") === 1);
  const saved = p3.bubbles.length;
  reminder("p3back");
  await until(() => p3.bubbles.length > saved, 30_000);
  const planned = () => p3.bubbles.filter((b) => /p3cal” starts /.test(b.text)).length;
  if (PLANS) {
    for (const [words, kept] of [["my time zone is New York", /Kept: .*time zone/i], ["put the dentist p3cal on my calendar", /Kept: On the calendar.*p3cal/s], ["add taxes p3todo to my to-do list", /Kept: Added.*p3todo/s]] as const) {
      text(p3, words);
      check(`the new release does "${words}"`, await until(() => p3.bubbles.some((b) => kept.test(b.text)), 30_000));
    }
  }
  mark = { p2: p2.bubbles.length };
  took = await stopInTheMiddle("rb");
  const now = rows(), kept = PLANS ? await plansRow(true) : undefined;
  if (kept) check("the event, the to-do, the linked calendar and one timer are stored", /p3cal/.test(kept.plans) && /p3todo/.test(kept.plans) && kept.feed === LINK && planJobs().length === 1 && planned() === 0);
  console.log(`     the new release stopped: ${took === "killed" ? "only when killed after 15 s" : `${took} ms`}; files: ${readdirSync(data).join(", ")}`);
  check("no account, conversation, memory or seat is missing", now.accounts === old.accounts! + 2 && now.conversations === old.conversations! + 2 && now.memories === old.memories! + 1 && now.imessage_lines === old.imessage_lines! + 1, ["accounts", "conversations", "memories", "imessage_lines"].map((t) => `${t} ${old[t]} -> ${now[t]}`).join(", "));
  check("every table of the old release is still there", Object.keys(old).every((t) => t in now), `new: ${Object.keys(now).filter((t) => !(t in old)).join(", ") || "none"}`);

  console.log("\n3. Back to the old release, on the data the new one wrote");
  await boot("old");
  await pickedUp("rb", mark, "new");
  if (await until(() => came("p3back") > 0, 60_000)) check("a reminder set on the new release arrives, once", came("p3back") === 1 && came("p3rem") === 1);
  else {
    check("a reminder set on the new release is not lost", heldReminders() === 1 && came("p3rem") === 1);
    console.log("note the old release is holding a due reminder back because its memory is near the limit (E-1303)");
  }
  text(p7, "what do you know p7ask");
  check("someone who joined on the new release is still connected, with history and memory", await until(() => answers(p7, "p7ask") === 1, 30_000) && ["p7new", "p7mem"].every((m) => seen(p7).includes(m)), seen(p7).join(" "));
  text(p1, "and now p1last");
  check("texts from before and after the switch are known", await until(() => answers(p1, "p1last") === 1, 30_000) && ["p1hist", "p1mem", "p1ask"].every((m) => seen(p1).includes(m)), seen(p1).join(" "));
  check("nobody got a second contact card", [p1, p2, p5].every((p) => cards(p) === before.get(p)!.cards) && cards(p7) <= before.get(p1)!.cards);
  if (kept) {
    text(p3, "hello p3old");
    check("the old release answers the one who has a to-do and an event", await until(() => answers(p3, "p3old") === 1, 30_000));
    await sleep(Math.max(0, planJobs()[0]!.due + 5_000 - Date.now()));
    check("the old release leaves the timer alone when it is due", planned() === 0 && JSON.stringify(planJobs().map((j) => [j.status, j.attempts])) === '[["queued",0]]', JSON.stringify(planJobs()));
  }
  await halt();
  if (kept) {
    const after = await plansRow();
    check("the old release changed neither the plans nor the linked calendar", after.plans === kept.plans && after.feed === LINK);
    console.log("\n4. The new release once more");
    await boot("new");
    check("the text about the event arrives", await until(() => planned() > 0, 30_000));
    text(p3, "what is on my to-do list");
    check("the to-do is still on the list", await until(() => p3.bubbles.some((b) => /Kept: (?!Added)[^]*p3todo/.test(b.text)), 30_000));
    await sleep(6_000);
    const left = planJobs();
    check("the text about the event came once, and one timer waits for the to-do", planned() === 1 && left.filter((j) => j.status === "queued" && j.due > Date.now()).length === 1 && left.filter((j) => j.status === "done").length === 1 && left.length === 2, JSON.stringify(left.map((j) => [j.status, j.attempts])));
    check("no reminder came a second time", came("p3back") === 1 && came("p3rem") === 1);
    await halt();
    check("the linked calendar is still there", (await plansRow()).feed === LINK);
  }
  const last = rows();
  check("no account or seat was lost on the way back", last.accounts === now.accounts && last.imessage_lines === now.imessage_lines);
  check("no text ever reached another person", !foreign());
  check("Photon's seats and the line's seats agree", seats.size === last.imessage_lines, `${seats.size} and ${last.imessage_lines}`);
} finally {
  ended = true;
  child?.kill("SIGKILL");
  outside.closeAllConnections();
  outside.close();
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} checks failed.` : "\nEvery check passed.");
process.exit(failures ? 1 : 0);
