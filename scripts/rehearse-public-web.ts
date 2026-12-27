// Rehearses moving the public WEB service (impex-public.service) from one release folder to another and back (ADR-0424), on this machine with
// made-up people: the two folders' real src/public/index.ts run one after the other on one database. It checks that accounts, sessions, notes and
// conversations survive the switch and the way back, that public AI and sign-up stay as they were, the desktop app's accounts (/api/saved), and the
// memory each release needs at rest and with four full boxes at a time. The free broker and its relay stay on the running release all the time, as
// on the server, and the web release gets the settings the server's unit has, with made-up values (as root on Linux with python3, which stands in for
// systemd's socket; otherwise it says that it goes without them).
//
// Run: node scripts/rehearse-public-web.ts --old <running release folder> --new <new release folder> [--people 200]
// Exit code 1 when a check fails. Nothing leaves this machine. What it cannot show: systemd, Caddy, the real settings and the real data.
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { keysFrom, newDataKey, wrapKey } from "../src/account/crypto.ts";

const { values } = parseArgs({ options: { old: { type: "string" }, new: { type: "string" }, people: { type: "string", default: "200" } } });
if (!values.old || !values.new) throw new Error("Usage: node scripts/rehearse-public-web.ts --old <folder> --new <folder>");
const FOLDERS = { old: resolve(values.old), new: resolve(values.new) }, PEOPLE = Number(values.people), ORIGIN = "https://public.example";
const dir = mkdtempSync(join(tmpdir(), "impex-web-rehearsal-")), file = join(dir, "accounts.sqlite"), key = randomBytes(32);
let bad = 0;
const check = (ok: unknown, what: string) => { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} ${what}`); };
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const freePort = () => new Promise<number>((r) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => r(p)); }); });

const SOCKET = "/run/impex-rehearsal.sock", BROKER = process.platform === "linux" && process.getuid?.() === 0, beside: ChildProcess[] = [];
const hex = () => randomBytes(32).toString("hex");
/** The settings impex-public.service had on the server on 2026-12-27 (names only are known), public AI off. */
const UNIT = BROKER ? {
  IMPEX_BILLING_ADMIN_TOKEN: hex(), IMPEX_PUBLIC_BILLING_BROKER: "1", IMPEX_PUBLIC_WA_NUMBER_ID: "100001", IMPEX_PUBLIC_WA_WABA_ID: "200001", IMPEX_PUBLIC_WA_DISPLAY_NUMBER: "+15555550100",
  IMPEX_PUBLIC_WA_VERSION: "v23.0", IMPEX_PUBLIC_WA_SECRET: hex(), IMPEX_PUBLIC_WA_VERIFY_TOKEN: hex(), IMPEX_PUBLIC_WA_EMERGENCY_STOP: "1",
} : {};
async function startBroker() {
  if (!BROKER) return console.log("---- without the free broker and its relay: that part needs root on Linux");
  const state = join(dir, "broker"), said: string[] = [];
  mkdirSync(state, { mode: 0o700 });
  rmSync(SOCKET, { force: true });
  const activate = `import os,socket,sys\ns=socket.socket(socket.AF_UNIX);s.bind(${JSON.stringify(SOCKET)});s.listen(32);s.fileno()==3 or os.dup2(s.fileno(),3);os.set_inheritable(3,True)\nos.environ.update(LISTEN_PID=str(os.getpid()),LISTEN_FDS="1")\nos.execv(sys.argv[1],sys.argv[1:])`;
  beside.push(spawn("python3", ["-c", activate, process.execPath, join(FOLDERS.old, "src/billing/broker-index.ts")], { cwd: FOLDERS.old, stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH, HOME: dir, NODE_ENV: "production",
    STATE_DIRECTORY: state, IMPEX_BROKER_SUBJECT_KEY: hex(), IMPEX_BROKER_ADMIN_TOKEN: hex(), IMPEX_BROKER_META_EMERGENCY_STOP: "1" } }));
  for (const end = Date.now() + 5_000; !existsSync(SOCKET) && Date.now() < end;) await sleep(50);
  beside.push(spawn(process.execPath, [join(FOLDERS.old, "src/billing/broker-relay.ts"), SOCKET], { cwd: FOLDERS.old, stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH, HOME: dir } }));
  for (const c of beside) c.stderr!.on("data", (d: Buffer) => said.push(String(d)));
  await sleep(1_000);
  const answer = await fetch("http://127.0.0.1:7711/").then((r) => r.status, () => 0);
  check(answer && beside.every((c) => c.exitCode === null), `the free broker and its relay of the running release run and answer (${answer}) ${said.join("").slice(0, 300)}`);
}

interface Running { child: ChildProcess; port: number; said: string[]; name: string; most: number; watch: NodeJS.Timeout }
async function start(which: "old" | "new"): Promise<Running> {
  const port = await freePort(), said: string[] = [], at = Date.now();
  // The unit's own settings (deploy/impex-public.service, impex-public-memory.conf): no provider, no broker, no messages line.
  const child = spawn(process.execPath, [join(FOLDERS[which], "src/public/index.ts")], { cwd: FOLDERS[which], stdio: ["ignore", "pipe", "pipe"], env: {
    PATH: process.env.PATH, HOME: dir, NODE_ENV: "production", IMPEX_PUBLIC_DB: file, IMPEX_PUBLIC_ACCOUNT_KEY: key.toString("hex"), IMPEX_PUBLIC_ORIGIN: ORIGIN, IMPEX_PUBLIC_PORT: String(port),
    IMPEX_PUBLIC_TRUST_PROXY: "1", IMPEX_PUBLIC_BACKUP_DIR: join(dir, "backups"), MALLOC_ARENA_MAX: "2", MALLOC_TRIM_THRESHOLD_: "131072", MALLOC_MMAP_THRESHOLD_: "131072", ...UNIT } });
  for (const s of [child.stdout!, child.stderr!]) s.on("data", (d: Buffer) => said.push(String(d)));
  const r: Running = { child, port, said, name: which, most: 0, watch: setInterval(() => { try { r.most = Math.max(r.most, memory(r).now); } catch { /* gone */ } }, 25) };
  for (const end = Date.now() + 30_000; ; await sleep(100)) {
    if (child.exitCode !== null || Date.now() > end) throw new Error(`${which} did not start: ${said.join("").slice(-800)}`);
    if ((await fetch(`http://127.0.0.1:${port}/health`).catch(() => undefined))?.ok) break;
  }
  console.log(`---- ${which} runs after ${Date.now() - at} ms, ${memory(r).now} MB`);
  return r;
}
const memory = (r: Running) => { const s = readFileSync(`/proc/${r.child.pid}/status`, "utf8"), mb = (n: string) => Math.round(Number(new RegExp(`${n}:\\s+(\\d+)`).exec(s)![1]) / 1024); return { now: mb("RssAnon") }; };
async function stop(r: Running) {
  clearInterval(r.watch);
  const gone = new Promise<number | null>((x) => r.child.once("exit", x)), at = Date.now();
  r.child.kill("SIGTERM");
  const code = await Promise.race([gone, sleep(20_000).then(() => "late")]);
  check(code === 0, `${r.name} stops when asked (${Date.now() - at} ms), at most ${r.most} MB`);
  if (code === "late") r.child.kill("SIGKILL");
  const trouble = r.said.join("").split("\n").filter((l) => /error|failed|exception/i.test(l));
  check(!trouble.length, `${r.name} reported no trouble ${trouble.slice(0, 2).join(" | ")}`);
}
const post = (r: Running, path: string, body: unknown, headers: Record<string, string> = {}) => fetch(`http://127.0.0.1:${r.port}${path}`, {
  method: "POST", headers: { origin: ORIGIN, "x-impex-client-ip": "203.0.113.5", "content-type": "application/json", ...headers }, body: Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body) });
/** Every row of the people's tables, as one fingerprint each. Counters of limits change by looking and are left out. */
const columns = new Map<string, string>(); // as the release before had them: a new one may add some
function prints(only?: Iterable<string>): Map<string, string> {
  const db = new DatabaseSync(file, { readOnly: true });
  const names = only ?? db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((t) => String(t.name));
  const out = new Map<string, string>();
  for (const n of names) {
    if (/rate|limit|usage|sessions|_fts/.test(n)) continue;
    const cols = columns.get(n) ?? db.prepare(`SELECT name FROM pragma_table_info(?)`).all(n).map((c) => `"${c.name}"`).join(", ");
    columns.set(n, cols);
    const rows = db.prepare(`SELECT ${cols} FROM "${n}"`).all().map((x) => JSON.stringify(x, (_, v) => (typeof v === "bigint" ? String(v) : v))).sort();
    out.set(n, `${rows.length} ${createHash("sha256").update(rows.join("\n")).digest("hex").slice(0, 12)}`);
  }
  db.close();
  return out;
}
const same = (a: Map<string, string>, b: Map<string, string>) => [...a].filter(([t, p]) => b.get(t) !== p).map(([t, p]) => `${t}: ${p} -> ${b.get(t) ?? "gone"}`);
const cookie = (token: string) => ({ cookie: `__Host-impex=${token}` });
const PASSWORD = "a strong password";

let running: Running | undefined;
const put = (p: { token: string; box: Buffer }, rev: number) => post(running!, "/api/saved/put", p.box, { authorization: `Bearer ${p.token}`, "content-type": "application/octet-stream", "x-impex-rev": String(rev) });
let made = 0; // each from an address of its own: one address may make five a day
/** An account of the desktop app; its login, or nothing. */
async function desktop(r: Running, name: string): Promise<string | undefined> {
  const k = await keysFrom(PASSWORD, name, "password"), proof = { auth: k.auth, wrap: wrapKey(k.wrap, newDataKey(), name) };
  const answer = await post(r, "/api/saved/create", { name, password: proof, recovery: proof }, { "x-impex-client-ip": `203.0.113.${100 + made++}` });
  if (answer.status === 200) return (await answer.json() as { token: string }).token;
  check(false, `account ${name}: ${answer.status} ${await answer.text()}`);
}
try {
  mkdirSync(join(dir, "backups"), { mode: 0o700 });
  // People made by the running release's own code.
  const { Accounts } = await import(pathToFileURL(join(FOLDERS.old, "src/public/accounts.ts")).href) as typeof import("../src/public/accounts.ts");
  const { hashPasswordSync } = await import(pathToFileURL(join(FOLDERS.old, "src/public/passwords.ts")).href) as typeof import("../src/public/passwords.ts");
  const accounts = new Accounts(file, key), hash = hashPasswordSync(PASSWORD), tokens: string[] = [];
  for (let i = 0; i < PEOPLE; i++) tokens.push(accounts.startSession(accounts.createPasswordAccount(`p${i}@example.com`, hash, Date.now())!, Date.now()));
  accounts.close();

  await startBroker();
  running = await start("old");
  const first = await (await fetch(`http://127.0.0.1:${running.port}/api/bootstrap`, { headers: { "x-impex-client-ip": "203.0.113.5" } })).json() as Record<string, unknown>;
  // A release from before the accounts answers 401 there, and the app shows no card. One that has them must hand over a login and its box.
  const hello = await post(running, "/api/saved/hello", {}), had = hello.status === 200 ? { name: "before", box: randomBytes(3 * 1024 * 1024), token: "" } : undefined;
  if (had) {
    had.token = (await desktop(running, had.name)) ?? "";
    check((await put(had, 0)).ok, "/api/saved/hello 200: the running release has accounts for the desktop app, and one saves its box");
  } else check(hello.status === 401, `/api/saved/hello ${hello.status}: the running release has no accounts for the desktop app: no card comes up`);
  const survives = async (r: Running) => {
    if (!had) return;
    const box = Buffer.from(await (await post(r, "/api/saved/get", {}, { authorization: `Bearer ${had.token}` })).arrayBuffer());
    const again = await post(r, "/api/saved/login", { name: had.name, auth: (await keysFrom(PASSWORD, had.name, "password")).auth });
    check(box.equals(had.box) && again.ok, `a desktop login made on the older release goes on in ${r.name}, its box is whole and its password opens it (${again.status})`);
  };
  let filled = 0;
  for (const [i, t] of tokens.entries()) {
    const a = await post(running, "/api/memory/add", { layer: "fact", text: `Person ${i} likes blue doors` }, cookie(t)), b = await post(running, "/api/conversations/create", { title: `Talk ${i}` }, cookie(t));
    if (a.ok && b.ok) filled++; else if (!i) console.log(a.status, await a.text(), b.status, await b.text());
  }
  check(filled === PEOPLE, `${filled} of ${PEOPLE} people have a note and a conversation`);
  await stop(running);
  const before = prints();
  console.log(`     ${before.size} tables, ${Math.round(statSync(file).size / 1024)} KB`);

  running = await start("new");
  check(!same(before, prints(before.keys())).length, `nothing in the ${before.size} tables changed by starting the new release ${same(before, prints(before.keys())).join("; ")}`);
  const now = await (await fetch(`http://127.0.0.1:${running.port}/api/bootstrap`, { headers: { "x-impex-client-ip": "203.0.113.5" } })).json() as Record<string, unknown>;
  for (const k of Object.keys(first)) check(JSON.stringify(now[k]) === JSON.stringify(first[k]), `bootstrap says the same: ${k} = ${JSON.stringify(now[k])}`);
  console.log(`     new in bootstrap: ${Object.keys(now).filter((k) => !(k in first)).map((k) => `${k}=${JSON.stringify(now[k])}`).join(", ") || "nothing"}`);
  for (const path of ["/health", "/"]) check((await fetch(`http://127.0.0.1:${running.port}${path}`)).status === 200, `the updater's question ${path} is answered with 200`);
  const list = await (await post(running, "/api/memory/list", {}, cookie(tokens[7]!))).text();
  check(list.includes("Person 7 likes"), "a session goes on and its note is there");
  check((await post(running, "/api/login", { email: "p3@example.com", password: PASSWORD })).status === 200, "a password still opens its account");
  const conversation = (await (await post(running, "/api/conversations/create", { title: "x" }, cookie(tokens[1]!))).json() as { id: string }).id;
  const ai = await post(running, "/api/messages", { conversation, text: "hello", requestId: randomBytes(16).toString("hex") }, cookie(tokens[1]!));
  check(ai.status >= 400, `public AI stays off (${ai.status})`);
  for (const p of ["/", "/privacy", "/app"]) check((await fetch(`http://127.0.0.1:${running.port}${p}`, { headers: { "x-impex-client-ip": "203.0.113.5" } })).ok, `page ${p}`);

  await survives(running);
  for (let i = 0; i < 400; i++) await (await post(running, "/api/memory/list", {}, cookie(tokens[i % PEOPLE]!))).text(); // a service that has worked still takes new accounts and boxes (E-2275)

  // The desktop app's accounts, with full boxes.
  const rest = memory(running), people: { token: string; box: Buffer }[] = [];
  for (let i = 0; i < 5; i++) {
    const token = await desktop(running, `desktop${i}`);
    if (token) people.push({ token, box: randomBytes(4 * 1024 * 1024 - 1024) });
  }
  for (let round = 0; round < 5; round++) {
    const r = await Promise.all(people.slice(0, 4).map((p) => put(p, round)));
    if (!r.every((x) => x.ok)) { check(false, `round ${round}: ${r.map((x) => x.status)}`); break; }
    await Promise.all(r.map((x) => x.text()));
    const got = await Promise.all(people.slice(0, 4).map(async (p) => Buffer.from(await (await post(running!, "/api/saved/get", {}, { authorization: `Bearer ${p.token}` })).arrayBuffer()).equals(p.box)));
    if (!got.every(Boolean)) { check(false, `round ${round}: a box came back different`); break; }
  }
  await sleep(2_000);
  const full = memory(running);
  check(running.most < 150, `memory: ${rest.now} MB at rest, ${running.most} MB at most with four full boxes at a time, ${full.now} MB after (limit 180)`);
  await stop(running);
  const with5 = prints();

  running = await start("old");
  check(!same(with5, prints(with5.keys())).length, `the way back: the older release starts on the new database and changes nothing ${same(with5, prints(with5.keys())).join("; ")}`);
  check((await (await post(running, "/api/memory/list", {}, cookie(tokens[7]!))).text()).includes("Person 7 likes"), "the way back: a session goes on and its note is there");
  await survives(running);
  const gone = await post(running, "/api/account/delete", { password: PASSWORD }, cookie(tokens[9]!));
  check(gone.ok, `the way back: an account can be deleted (${gone.status})`);
  await stop(running);

  running = await start("new");
  const again = Buffer.from(await (await post(running, "/api/saved/get", {}, { authorization: `Bearer ${people[0]!.token}` })).arrayBuffer());
  check(again.equals(people[0]!.box), "forward once more: a saved box and its login are still there");
  await stop(running);
  running = undefined;
} finally {
  running?.child.kill("SIGKILL");
  check(beside.every((c) => c.exitCode === null), "the free broker and its relay were never touched and still run");
  for (const c of beside) c.kill("SIGKILL");
  if (BROKER) rmSync(SOCKET, { force: true });
  rmSync(dir, { recursive: true, force: true });
}
console.log(bad ? `${bad} checks FAILED` : "All checks passed.");
process.exitCode = bad ? 1 : 0;
