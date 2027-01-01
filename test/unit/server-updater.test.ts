// The server's updater (ADR-0409) with real git, real folders and a real HTTP health check. Pretended: systemctl (a script that notes which
// release would run), npm, and GitHub's two API answers.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

const file = path.join(import.meta.dirname, "..", "..", "deploy", "updater", "impex-updater.mjs");
interface Told { result: string; detail: string; commit: string }
const u = await import(pathToFileURL(file).href) as {
  update(cfg: unknown, o: unknown): Promise<{ problem: string; targets: Record<string, Told> }>;
  parseLive(text: string, known: string[]): Record<string, { commit: string; hands?: string }>;
  judgeRun(runs: unknown[], w: { file: string; always: boolean }, repository: string): unknown;
  switchDropIn(text: string, pattern: string, next: string): { old: string; text: string };
  stopWhole(ctl: (...a: string[]) => Promise<string>, service: { unit: string; front?: string[] }): Promise<void>;
  main(file: string, o: unknown): Promise<void>;
  readConfig(file: string): { targets: Record<string, unknown> };
  LISTING_WAIT_MS: number;
};
const posix = { skip: process.platform === "win32" ? "runs on the Linux server only" : false };

interface World {
  dir: string; cfg: Record<string, unknown>; one: string; p(...x: string[]): string; git(...a: string[]): string;
  approve(live: unknown): string; commit(files: Record<string, string>, note: string): string;
  go(): Promise<{ problem: string; targets: Record<string, Told> }>;
  get(url: string, o: RequestInit): Promise<Response>;
  running(unit: string): string; calls(): string; at: { now: number };
  github: { by: string; title: string; conclusion: string; event: string; merges: Set<string> };
}

async function world(t: TestContext, base = os.tmpdir()): Promise<World> {
  const dir = fs.mkdtempSync(path.join(base, "impex-updater-"));
  const p = (...x: string[]) => path.join(dir, ...x);
  const src = p("src"), git = (...a: string[]) => execFileSync("git", ["-C", src, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { encoding: "utf8" }).trim();
  fs.mkdirSync(src);
  git("init", "-q", "-b", "main");
  const commit = (files: Record<string, string>, note: string) => {
    for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(src, f)), { recursive: true }); fs.writeFileSync(path.join(src, f), text); }
    git("add", "-A"); git("commit", "-q", "-m", note);
    return git("rev-parse", "HEAD");
  };
  const one = commit({ "app.txt": "one", "package-lock.json": "{}" }, "one");
  for (const x of ["home", "rel/main-old/owner/node_modules/zod", "conf", "loaded", "data", "units"]) fs.mkdirSync(p(x), { recursive: true });
  execFileSync("git", ["init", "-q", "--bare", p("home/repo.git")]);
  fs.writeFileSync(p("rel/main-old/owner/package-lock.json"), "{}");
  fs.writeFileSync(p("rel/main-old/owner/node_modules/zod/x"), "x");
  fs.writeFileSync(p("data/memory.json"), "[1]");
  fs.mkdirSync(p("data/kokoro")); fs.writeFileSync(p("data/kokoro/big"), "big");
  for (const unit of ["broker", "line"]) {
    fs.writeFileSync(p("conf", unit), `[Service]\nExecStart=\nExecStart=/usr/bin/node ${p("rel/main-old/owner")}/src/x.ts\n`);
    fs.writeFileSync(p("units", unit), `${p("rel/main-old/owner")} 1`);
  }
  // Stands in for systemd: a restart runs the release that the drop-in names; the "process number" counts the starts.
  fs.writeFileSync(p("systemctl"), `#!/bin/sh
if [ "$1 $4" = "show ExecStart,WorkingDirectory" ]; then grep ExecStart "${p("conf")}/$2"; exit 0; fi # only a look, not noted
if [ "$1 $4" = "show OOMPolicy,MemoryMax,NeedDaemonReload" ]; then [ ! -e "${p("mute")}" ] || exit 1; printf 'OOMPolicy=stop\nMemoryMax=1\nNeedDaemonReload=no\n'; exit 0; fi
echo "$@" >> "${p("calls")}"
case "$1" in
  restart) [ -e "${p("conf")}/$2" ] || exit 0
    n=$(cut -d' ' -f2 "${p("units")}/$2"); r=$(sed -n 's/^ExecStart=.*node \\(.*\\)\\/src.*/\\1/p' "${p("loaded")}/$2"); rm -f "${p("units")}/$2.down"; echo "$r $((n+1))" > "${p("units")}/$2";;
  daemon-reload) if [ -e "${p("unloaded")}" ] && [ "$(grep -c daemon-reload "${p("calls")}")" = 2 ]; then echo "reload failed" >&2; exit 1; fi; cp "${p("conf")}"/* "${p("loaded")}";;
  start) if [ -e "${p("stuck")}" ]; then echo "Address already in use" >&2; exit 1; fi; shift; for x; do rm -f "${p("units")}/$x.down"; done;;
  stop) shift
    case " $* " in *" door "*) ;; *" line "*) [ ! -e "${p("knock")}" ] || { echo "Job for line.service canceled." >&2; exit 1; };; esac
    for x; do : > "${p("units")}/$x.down"; done;;
  show) if [ -e "${p("units")}/$2.down" ] && [ ! -e "${p("wakes")}" ]; then echo ActiveState=inactive; else echo ActiveState=active; fi; [ ! -e "${p("restless")}" ] || echo "$(cut -d' ' -f1 "${p("units")}/$2") $(($(cut -d' ' -f2 "${p("units")}/$2")+1))" > "${p("units")}/$2"; echo MainPID=$(cut -d' ' -f2 "${p("units")}/$2");;
esac
`, { mode: 0o755 });
  // Stands in for npm: fetches what the lock file names.
  fs.writeFileSync(p("npm"), "#!/bin/sh\nmkdir -p node_modules/zod; echo clean > node_modules/zod/x\n", { mode: 0o755 });
  const running = (unit: string) => fs.readFileSync(p("units", unit), "utf8").split(" ")[0]!;
  const server = http.createServer((req, res) => {
    const broken = fs.existsSync(path.join(running(req.url!.slice(1)), "BROKEN")) || fs.existsSync(p("units", `${req.url!.slice(1)}.down`))
      || (req.url === "/line" && fs.existsSync(p("units/door.down")));
    res.writeHead(broken ? 500 : 200).end();
  }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => { server.close(); server.closeAllConnections(); fs.rmSync(dir, { recursive: true, force: true }); });
  const service = (unit: string, extra = {}) => ({ unit, dropIn: p("conf", unit), release: `${p("rel")}/main-[a-z0-9]+/owner|${p("opt")}/line-[0-9a-f]+`, healthSeconds: 0.2,
    health: [{ name: "health", url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/${unit}`, status: 200 }], ...extra });
  const cfg = {
    home: p("home"), repo: p("home/repo.git"), remote: src, repository: "o/r", releases: p("opt"), npm: p("npm"), approvers: ["boss"],
    workflows: [{ file: "check.yml", always: true }, { file: "windows.yml", always: false }], minFreeMb: 1, settleSeconds: 0.05, pollMs: 20,
    systemctl: p("systemctl"), statusFile: p("status.json"),
    targets: { line: { data: { path: p("data"), skip: ["kokoro"] }, services: [service("broker"), service("line", { dataHere: true, front: ["door"], after: ["relay"] })] } },
  };
  const github = { by: "boss", title: "Go live [live]", conclusion: "success", event: "pull_request", merges: new Set<string>() }, at = { now: Date.now() };
  const get = async (url: string, o: RequestInit) => {
    const api = "https://api.github.com/repos/o/r/";
    if (!url.startsWith(api)) return fetch(url, o);
    const [kind, a, b] = url.slice(api.length).split("/");
    if (kind === "actions") return Response.json({ workflow_runs: url.includes("check.yml") ? [{ run_number: 1, event: github.event, status: "completed", conclusion: github.conclusion, head_repository: { full_name: "O/r" } }] : [] });
    if (kind === "commits" && b === "pulls") return Response.json(github.merges.has(a!) ? [{ number: 7, merge_commit_sha: a }] : []);
    return Response.json({ merged: true, merge_commit_sha: [...github.merges].at(-1), base: { ref: "main" }, merged_by: { login: github.by }, title: github.title });
  };
  return {
    dir, cfg, one, p, git, get, commit, running, github, at,
    approve: (live) => { const c = commit({ "deploy/live.json": JSON.stringify(live) }, "approve"); github.merges.add(c); return c; },
    go: () => { const start = Date.now(); return u.update(cfg, { get, now: () => at.now + (Date.now() - start) }); },
    calls: () => fs.existsSync(p("calls")) ? fs.readFileSync(p("calls"), "utf8") : "",
  };
}

test("an approved commit goes live: exact files, packages reused, data copied, broker before line, and only once", posix, async (t) => {
  const w = await world(t);
  w.approve({ line: { commit: w.one } });
  const s = await w.go();
  assert.equal(s.targets.line!.result, "live", s.targets.line!.detail);
  const dir = w.p("opt", `line-${w.one.slice(0, 12)}`);
  assert.equal(w.running("line"), dir);
  assert.equal(w.running("broker"), dir);
  assert.equal(fs.readFileSync(path.join(dir, "app.txt"), "utf8"), "one");
  assert.ok(fs.existsSync(path.join(dir, "node_modules/zod/x")));
  assert.ok(w.calls().indexOf("restart broker") < w.calls().indexOf("stop door line"));
  assert.match(w.calls(), /restart line[\s\S]*restart relay/);
  const saved = path.join(w.dir, "home/backups", fs.readdirSync(path.join(w.dir, "home/backups"))[0]!);
  assert.equal(fs.readFileSync(path.join(saved, "data/memory.json"), "utf8"), "[1]");
  assert.ok(!fs.existsSync(path.join(saved, "data/kokoro")));
  assert.equal(fs.statSync(saved).mode & 0o777, 0o700);
  const before = w.calls();
  await w.go();
  assert.equal(w.calls(), before);
  assert.equal(JSON.parse(fs.readFileSync(path.join(w.dir, "status.json"), "utf8")).targets.line.result, "live");
});

test("the log says how memory is set for each service before a move, and a move does not depend on it", posix, async (t) => {
  for (const mute of [false, true]) {
    const w = await world(t), log = t.mock.method(console, "log", () => {});
    if (mute) fs.writeFileSync(w.p("mute"), "");
    w.approve({ line: { commit: w.one } });
    const s = await w.go(), lines = log.mock.calls.map((c) => String(c.arguments[0]));
    log.mock.restore();
    assert.equal(s.targets.line!.result, "live", s.targets.line!.detail);
    for (const unit of ["broker", "line"]) assert.ok(lines.some((l) => l.startsWith(`${unit} was away `)) && lines.includes(`${unit} before the move: ${mute ? "not readable" : "OOMPolicy=stop MemoryMax=1 NeedDaemonReload=no"}`), lines.join("\n"));
  }
});

test("a request that comes while IMPEX stops does not cancel the stop: the socket in front closes with it and opens again", posix, async (t) => {
  const w = await world(t);
  fs.writeFileSync(w.p("knock"), "");
  w.approve({ line: { commit: w.one } });
  const s = await w.go();
  assert.equal(s.targets.line!.result, "live", s.targets.line!.detail);
  assert.match(w.calls(), /stop door line[\s\S]*restart line\nstart door\n/);
  assert.ok(!fs.existsSync(w.p("units/door.down")));
});

test("a copy made while something started IMPEX again is not used, and the way back opens the socket", posix, async (t) => {
  const w = await world(t), old = w.running("line");
  fs.writeFileSync(w.p("wakes"), "");
  w.approve({ line: { commit: w.one } });
  const s = await w.go();
  assert.equal(s.targets.line!.result, "failed");
  assert.match(s.targets.line!.detail, /line is active during the data copy; the old release is back and healthy/);
  assert.equal(w.running("line"), old);
  assert.ok(!fs.existsSync(w.p("units/door.down")));
});

test("a socket that does not open keeps no old release from starting, and that one is started once only", posix, async (t) => {
  const w = await world(t), old = w.running("line");
  fs.writeFileSync(w.p("stuck"), "");
  w.approve({ line: { commit: w.one } });
  for (let i = 0; i < 3; i++) assert.match((await w.go()).targets.line!.detail, /going back is NOT finished.*Address already in use/);
  assert.equal(w.running("line"), old);
  const starts = () => w.calls().split("\n").filter((c) => c === "restart line").length;
  assert.equal(starts(), 2, "the new release once, the old one once");
  fs.rmSync(w.p("stuck"));
  assert.match((await w.go()).targets.line!.detail, /the old release is back and healthy/);
  assert.equal(starts(), 2);
  assert.ok(!fs.existsSync(w.p("units/door.down")));
});

test("a refused release that answers well does not stay when the old drop-in could not be loaded at first", posix, async (t) => {
  const w = await world(t), old = w.running("line");
  w.cfg.targets = { line: { ...(w.cfg.targets as { line: { services: unknown[] } }).line, services: [(w.cfg.targets as { line: { services: unknown[] } }).line.services[1]] } };
  fs.writeFileSync(w.p("restless"), ""); fs.writeFileSync(w.p("unloaded"), "");
  w.approve({ line: { commit: w.one } });
  assert.match((await w.go()).targets.line!.detail, /started again by itself; going back is NOT finished.*reload failed/);
  assert.match((await w.go()).targets.line!.detail, /the old release is back and healthy/);
  assert.equal(w.running("line"), old);
});

interface Service { data?: unknown; front?: string[]; health: unknown[] }
/** The public line: two services with data of their own, one of them asked through a Unix socket. */
async function people(t: TestContext) {
  const w = await world(t), target = (w.cfg.targets as { line: { data?: unknown; quiet?: unknown; services: [Service, Service] } }).line;
  fs.mkdirSync(w.p("bills")); fs.writeFileSync(w.p("bills/b"), "b");
  const db = new DatabaseSync(w.p("data/a.sqlite"));
  db.exec("PRAGMA journal_mode = WAL; CREATE TABLE accounts (x); INSERT INTO accounts VALUES (1), (2)");
  const broker = http.createServer((_q, r) => r.writeHead(404).end()).listen(w.p("sock"));
  t.after(() => { broker.close(); broker.closeAllConnections(); if (db.isOpen) db.close(); });
  target.services[0].data = { path: w.p("bills") };
  target.services[0].health = [{ name: "broker", socket: w.p("sock"), url: "/", status: 404 }];
  target.services[1].data = { path: w.p("data"), counts: { file: "a.sqlite", tables: ["accounts"] } };
  delete target.data;
  target.quiet = { unit: "line", words: "typing_status", seconds: 60, patience: 0.1, zero: [{ file: "a.sqlite", sql: "SELECT COUNT(*) FROM accounts WHERE x > 5 AND x < NOW" }] };
  w.cfg.journalctl = w.p("journalctl");
  const says = (x: string) => fs.writeFileSync(w.p("journalctl"), `#!/bin/sh\necho "$@" > "${w.p("asked")}"\necho '${x}'\n`, { mode: 0o755 });
  says("quiet");
  return { ...w, db, says };
}

test("the public line: waits while somebody is in a conversation, then goes live with a copy of each service's data", posix, async (t) => {
  const w = await people(t);
  w.says('{"event":"typing_status"}');
  w.approve({ line: { commit: w.one } });
  for (const hours of [0, 30]) {
    w.at.now += hours * 3_600_000;
    const s = await w.go();
    assert.deepEqual([s.targets.line!.result, s.targets.line!.detail], ["waiting", "waiting for a conversation to end"]);
  }
  assert.equal(w.calls(), "", "nothing was stopped");
  assert.match(fs.readFileSync(w.p("asked"), "utf8"), /^-u line --since @\d+ /);
  w.says("quiet");
  w.db.exec("INSERT INTO accounts VALUES (7)");
  assert.equal((await w.go()).targets.line!.detail, "waiting for a conversation to end", "an open job counts as well");
  assert.equal(w.calls(), "");
  w.db.exec("DELETE FROM accounts WHERE x = 7");
  w.says("quiet");
  const s = await w.go();
  assert.equal(s.targets.line!.result, "live", s.targets.line!.detail);
  const saved = w.p("home/backups", fs.readdirSync(w.p("home/backups"))[0]!);
  assert.equal(fs.readFileSync(path.join(saved, "data-broker/b"), "utf8"), "b");
  assert.ok(fs.existsSync(path.join(saved, "data-line/a.sqlite")));
  assert.ok(w.calls().indexOf("stop broker") < w.calls().indexOf("stop door line"));
  assert.ok(!fs.existsSync(w.p("home/count")));
});

test("a release that loses people's rows goes back, the line before the broker", posix, async (t) => {
  const w = await people(t), old = w.running("line");
  // The new release empties the table when it starts: seen through a second systemctl around the first.
  fs.renameSync(w.p("systemctl"), w.p("real"));
  fs.writeFileSync(w.p("systemctl"), `#!/bin/sh\n"${w.p("real")}" "$@" || exit 1\n[ "$1 $2" != "restart line" ] || [ -e "${w.p("once")}" ] || { : > "${w.p("once")}"; "${process.execPath}" -e 'const { DatabaseSync } = require("node:sqlite"); const d = new DatabaseSync(process.argv[1]); d.exec("DELETE FROM accounts WHERE x = 1"); d.close()' "${w.p("data/a.sqlite")}"; }\n`, { mode: 0o755 });
  w.approve({ line: { commit: w.one } });
  const s = await w.go();
  assert.equal(s.targets.line!.result, "failed");
  assert.match(s.targets.line!.detail, /line has fewer rows than before in accounts; the old release is back and healthy/);
  assert.equal(w.running("line"), old);
  assert.ok(w.calls().lastIndexOf("restart line") < w.calls().lastIndexOf("restart broker"));
});

/** A systemctl in front of the pretended one: `before` and `after` are shell lines that see its arguments. */
function wrap(w: World, before: string, after = "") {
  fs.renameSync(w.p("systemctl"), w.p("real"));
  fs.writeFileSync(w.p("systemctl"), `#!/bin/sh\n${before}\n"${w.p("real")}" "$@" || exit 1\n${after}\n`, { mode: 0o755 });
}

test("the public line: the broker does not start: the line, which nobody touched, is not restarted", posix, async (t) => {
  const w = await people(t);
  (w.cfg.targets as { line: { services: Service[] } }).line.services[0]!.health = [{ name: "broker", socket: w.p("nobody"), url: "/", status: 404 }];
  w.approve({ line: { commit: w.one } });
  const s = await w.go();
  assert.equal(s.targets.line!.result, "failed");
  assert.doesNotMatch(w.calls(), /(stop|restart).* line/, s.targets.line!.detail);
});

test("the public line: cut short twice (while the line is copied, then in the way back): the old broker runs again", posix, async (t) => {
  const w = await people(t), old = w.running("broker");
  wrap(w, `if [ "$*" = "stop door line" ] && [ ! -e "${w.p("k1")}" ]; then : > "${w.p("k1")}"; kill -9 $PPID; exit 1; fi
if [ "$1" = daemon-reload ] && [ -e "${w.p("k1")}" ] && [ ! -e "${w.p("k2")}" ]; then : > "${w.p("k2")}"; kill -9 $PPID; exit 1; fi`);
  const change = w.approve({ line: { commit: w.one } });
  fs.writeFileSync(w.p("cfg.json"), JSON.stringify(w.cfg));
  fs.writeFileSync(w.p("child.mjs"), `import { update } from ${JSON.stringify(pathToFileURL(file).href)}; import fs from "node:fs";
const get = async (url, o) => { if (!url.startsWith("https://api")) return fetch(url, o);
  if (url.includes("check.yml")) return Response.json({ workflow_runs: [{ run_number: 1, event: "pull_request", status: "completed", conclusion: "success", head_repository: { full_name: "o/r" } }] });
  if (url.includes("actions")) return Response.json({ workflow_runs: [] });
  if (url.endsWith("/pulls")) return Response.json([{ number: 7, merge_commit_sha: "${change}" }]);
  return Response.json({ merged: true, merge_commit_sha: "${change}", base: { ref: "main" }, merged_by: { login: "boss" }, title: "[live]" }); };
await update(JSON.parse(fs.readFileSync("${w.p("cfg.json")}", "utf8")), { get });`);
  const child = () => new Promise<string | null>((r) => execFile(process.execPath, [w.p("child.mjs")], (e) => r((e as { signal?: string } | null)?.signal ?? null)));
  assert.equal(await child(), "SIGKILL"); assert.ok(fs.existsSync(w.p("k1")));
  assert.notEqual(w.running("broker"), old, "the new broker runs at the first cut");
  assert.equal(await child(), "SIGKILL"); assert.ok(fs.existsSync(w.p("k2")));
  const s = await w.go();
  assert.equal(w.running("line"), old);
  assert.equal(w.running("broker"), old, `told: ${s.targets.line!.detail}`);
});

test("the public line: the new release drops the table, or spoils the database: that is not live", posix, async (t) => {
  for (const harm of ["drop", "spoil"]) {
    const w = await people(t);
    wrap(w, "", `[ "$1 $2" != "restart line" ] || [ -e "${w.p("once")}" ] || { : > "${w.p("once")}"; ${harm === "drop" ? `"${process.execPath}" -e 'const { DatabaseSync } = require("node:sqlite"); const d = new DatabaseSync(process.argv[1]); d.exec("DROP TABLE accounts"); d.close()' "${w.p("data/a.sqlite")}"` : `rm -f "${w.p("data")}"/a.sqlite*; echo rubbish-rubbish > "${w.p("data/a.sqlite")}"`}; }`);
    w.approve({ line: { commit: w.one } });
    const s = await w.go();
    assert.equal(s.targets.line!.result, "failed", harm);
  }
});

test("the public line: somebody starts to talk while the broker is switched: the line is not stopped under them", posix, async (t) => {
  const w = await people(t);
  fs.writeFileSync(w.p("journalctl"), `#!/bin/sh\nif grep -q "restart broker" "${w.p("calls")}" 2>/dev/null; then echo typing_status; else echo quiet; fi\n`, { mode: 0o755 });
  w.approve({ line: { commit: w.one } });
  for (const result of ["waiting", "waiting", "refused"]) {
    const s = await w.go(), calls = w.calls();
    assert.equal(s.targets.line!.result, result);
    assert.match(s.targets.line!.detail, /line was left alone because of a conversation; the old release is back and healthy/);
    assert.match(w.running("broker"), /main-old/);
    assert.doesNotMatch(calls, /(stop|restart).* line/);
    await w.go();
    assert.equal(w.calls(), calls, "it rests for an hour");
    w.at.now += 3_700_000;
    fs.writeFileSync(w.p("calls"), "");
  }
});

test("the public line: a data folder that is a link (DynamicUser: /var/lib/x -> private/x) is really copied", posix, async (t) => {
  const w = await people(t);
  fs.renameSync(w.p("bills"), w.p("private-bills")); fs.symlinkSync(w.p("private-bills"), w.p("bills"));
  w.approve({ line: { commit: w.one } });
  const s = await w.go();
  if (s.targets.line!.result !== "live") return; // refusing is fine too
  const saved = w.p("home/backups", fs.readdirSync(w.p("home/backups"))[0]!, "data-broker");
  assert.ok(!fs.lstatSync(saved).isSymbolicLink(), "the backup is only a link to the living data");
});

test("the public line: a unit name nobody has logged under (a typing error, a lost journal) does not read as quiet", posix, async (t) => {
  const w = await people(t);
  fs.writeFileSync(w.p("journalctl"), `#!/bin/sh\necho "-- No entries --"\n`, { mode: 0o755 });
  w.approve({ line: { commit: w.one } });
  await w.go();
  assert.equal(w.calls(), "", "stopped people without knowing anything");
});

test("the public line: the line misses one health question while the way back only passes by: it is asked again, not restarted", posix, async (t) => {
  const w = await people(t), target = (w.cfg.targets as { line: { services: Service[] } }).line;
  target.services[0]!.health = [{ name: "broker", socket: w.p("nobody"), url: "/", status: 404 }];
  let asked = 0; const blip = http.createServer((_q, r) => r.writeHead(asked++ ? 200 : 503).end()).listen(0, "127.0.0.1");
  await new Promise((r) => blip.once("listening", r)); t.after(() => { blip.close(); blip.closeAllConnections(); });
  target.services[1]!.health = [{ name: "health", url: `http://127.0.0.1:${(blip.address() as AddressInfo).port}/`, status: 200 }];
  w.approve({ line: { commit: w.one } });
  await w.go();
  assert.doesNotMatch(w.calls(), /restart line/);
});

test("the public line: two targets that wait for different commits do not ask GitHub every run", posix, async (t) => {
  const w = await people(t), two = w.commit({ "app.txt": "two" }, "two"), T = w.cfg.targets as Record<string, unknown>;
  w.github.event = "push"; w.says("typing_status"); T.other = structuredClone(T.line);
  w.approve({ line: { commit: w.one }, other: { commit: two } });
  let n = 0; const get = w.get, start = Date.now();
  for (let i = 0; i < 4; i++) await u.update(w.cfg, { get: (a: string, o: RequestInit) => { if (a.includes("/actions/")) n++; return get(a, o); }, now: () => w.at.now + (Date.now() - start) });
  assert.equal(Object.values(JSON.parse(fs.readFileSync(w.p("status.json"), "utf8")).targets as Record<string, Told>).map((x) => x.result).join(), "waiting,waiting");
  assert.equal(n, 4, "two workflows for each of two commits, once");
});

/** The relay of the line, as on the server: closing the broker's socket stops it, only a start of its own (or of the line) brings it back. */
function relay(w: World) {
  const T = (w.cfg.targets as { line: { services: (Service & { after?: string[] })[] } }).line;
  T.services[0]!.front = ["bsock"]; T.services[0]!.after = ["brelay"];
  wrap(w, "", `case "$*" in "stop "*bsock*) : > "${w.p("relaydown")}";; "restart brelay"|"restart line") rm -f "${w.p("relaydown")}";; esac`);
}

test("the public line: the broker's copy fails (here: its folder cannot be read): afterwards the line has its broker again, relay and all", posix, async (t) => {
  const w = await people(t); relay(w);
  (w.cfg.targets as { line: { services: { data: { path: string; skip?: string[] } }[] } }).line.services[0]!.data = { path: w.p("bills") };
  // Something starts the broker during its copy: the copy does not count.
  fs.renameSync(w.p("systemctl"), w.p("real2"));
  fs.writeFileSync(w.p("systemctl"), `#!/bin/sh\nif [ "$1 $2 $4" = "show broker ActiveState" ] && [ ! -e "${w.p("w1")}" ]; then : > "${w.p("w1")}"; rm -f "${w.p("units/broker.down")}"; fi\nexec "${w.p("real2")}" "$@"\n`, { mode: 0o755 });
  w.approve({ line: { commit: w.one } });
  const s = await w.go();
  assert.equal(s.targets.line!.result, "failed", s.targets.line!.detail);
  assert.ok(!fs.existsSync(w.p("relaydown")), `the relay is down, told: ${s.targets.line!.detail}`);
  assert.doesNotMatch(w.calls(), /(stop|restart).* line/);
});

test("the public line: another drop-in, later in the alphabet, decides what runs: refused before anything is stopped, never told as live", posix, async (t) => {
  const w = await people(t);
  // What systemd would show then: the unit runs the folder of the other drop-in.
  fs.renameSync(w.p("systemctl"), w.p("real"));
  fs.writeFileSync(w.p("systemctl"), `#!/bin/sh\ncase "$*" in *ExecStart*) echo "ExecStart={ path=/usr/bin/node ; argv[]=/usr/bin/node /opt/by-hand/src/x.ts ; }"; echo WorkingDirectory=/opt/by-hand; exit 0;; esac\nexec "${w.p("real")}" "$@"\n`, { mode: 0o755 });
  w.approve({ line: { commit: w.one } });
  const s = await w.go();
  assert.notEqual(s.targets.line!.result, "live");
  assert.doesNotMatch(w.calls(), /^(stop|restart)/m);
});

test("the public line's own configuration fits the line: its tables, its journal and its drop-ins", posix, async (t) => {
  const { alice, setup } = await import("./public-line-helper.ts");
  const real = u.readConfig(path.join(path.dirname(file), "server.json")) as unknown as { targets: { line: { quiet: { words: string; zero: { file: string; sql: string }[] }; services: { unit: string; release: string; front: string[]; after?: string[]; data: { counts?: { file: string; tables: string[] } } }[] } } };
  const { quiet, services } = real.targets.line, [broker, line] = services;
  const s = await setup(t, () => ({ text: "Hello." }));
  await s.pair(alice);
  await s.say(alice, "hi");
  const ask = (now: number) => quiet.zero.map(({ file: f, sql }) => { const db = new DatabaseSync(path.join(s.dir, f), { readOnly: true }); try { return Object.values(db.prepare(sql.replaceAll("NOW", String(now))).get()!)[0]; } finally { db.close(); } });
  assert.ok(Number(ask(s.now()).at(-1)) > 0, "somebody has just written");
  assert.deepEqual(ask(s.now() + 600_000).slice(0, 3), [0, 0, 0]);
  assert.equal(ask(s.now() + 600_000).at(-1), 0, "ten minutes later nobody has");
  const db = new DatabaseSync(path.join(s.dir, line!.data.counts!.file), { readOnly: true });
  for (const table of line!.data.counts!.tables) db.prepare(`SELECT COUNT(*) FROM "${table}"`).get();
  db.close();
  // The broker first, and its helper after it: closing the broker's socket stops that helper too, and nothing else starts it again.
  assert.deepEqual([broker!.unit, broker!.front, broker!.after, line!.unit], ["impex-pilot-broker", ["impex-pilot-broker.socket"], ["impex-imessage-pilot-broker-relay"], "impex-imessage-pilot"]);
  for (const [k, x] of [["broker", broker!], ["line", line!]] as const) for (const old of [`/opt/impex-imessage-${k}-main-df7c4370`, "/opt/impex-releases/line-0123456789ab"]) {
    const text = `[Service]\nWorkingDirectory=${old}\nExecStart=\nExecStart=/usr/bin/node ${old}/src/x.ts\n`;
    assert.equal(u.switchDropIn(text, x.release, "/new").text, text.replaceAll(old, "/new"));
  }
});

test("the owner's agent is healthy for the updater whether or not an iMessage number is connected (E-2093)", posix, async (t) => {
  const { testApp } = await import("./helpers.ts"), { startHttpServer } = await import("../../src/http/server.ts");
  const real = u.readConfig(path.join(path.dirname(file), "server.json")) as unknown as { targets: { owner: { services: { health: { url: string; method?: string; body?: string; status: number }[] }[] } } };
  const srv = await startHttpServer(testApp({}).app, { token: "t".repeat(32), port: 0 }); // nothing is connected here
  t.after(() => srv.close());
  for (const h of real.targets.owner.services[0]!.health) {
    const r = await fetch(`http://127.0.0.1:${srv.port}${new URL(h.url).pathname}`, { method: h.method ?? "GET", body: h.body });
    await r.arrayBuffer();
    assert.equal(r.status, h.status, h.url);
  }
});

test("the public web's own configuration fits the web: its health questions, its tables and its drop-in", posix, async (t) => {
  const real = u.readConfig(path.join(path.dirname(file), "server.json")) as unknown as { targets: { web: { services: { release: string; front: string[]; data: { path: string; counts: { file: string; tables: string[] } }; health: { url: string; status: number }[] }[] } } };
  const [web] = real.targets.web.services, unit = fs.readFileSync(path.join(import.meta.dirname, "..", "..", "deploy", "impex-public.service"), "utf8");
  assert.match(unit, new RegExp(`StateDirectory=${path.basename(web!.data.path)}\\n`));
  assert.match(unit, new RegExp(`IMPEX_PUBLIC_DB=/var/lib/${path.basename(web!.data.path)}/${web!.data.counts.file}\\n`));
  assert.match(fs.readFileSync(path.join(import.meta.dirname, "..", "..", "deploy", web!.front[0]!), "utf8"), new RegExp(`ListenStream=127\\.0\\.0\\.1:${new URL(web!.health[0]!.url).port}\\n`));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-web-")), port = await new Promise<number>((ok) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as AddressInfo).port; s.close(() => ok(p)); }); });
  const child = spawn(process.execPath, [path.join(import.meta.dirname, "..", "..", "src", "public", "index.ts")], { cwd: dir, stdio: "ignore", env: { PATH: process.env.PATH, NODE_ENV: "production", IMPEX_PUBLIC_DB: path.join(dir, "accounts.sqlite"), IMPEX_PUBLIC_PORT: String(port), IMPEX_PUBLIC_ORIGIN: "https://public.example.com", IMPEX_PUBLIC_ACCOUNT_KEY: "07".repeat(32), IMPEX_PUBLIC_TRUST_PROXY: "1" } });
  t.after(async () => { child.kill("SIGKILL"); await new Promise((r) => (child.exitCode === null && child.signalCode === null ? child.once("exit", r) : r(0))); fs.rmSync(dir, { recursive: true, force: true }); });
  for (const h of web!.health) {
    let status = 0;
    for (let i = 0; i < 100 && !status; i++) { try { const r = await fetch(`http://127.0.0.1:${port}${new URL(h.url).pathname}`); await r.arrayBuffer(); status = r.status; } catch { await new Promise((r) => setTimeout(r, 200)); } }
    assert.equal(status, h.status, h.url);
  }
  const db = new DatabaseSync(path.join(dir, web!.data.counts.file), { readOnly: true });
  for (const table of web!.data.counts.tables) db.prepare(`SELECT COUNT(*) FROM "${table}"`).get();
  db.close();
  assert.ok(web!.data.counts.tables.includes("saved_accounts"), "people's logins are counted");
  // The service itself deletes rows of these at its start or at a logout: counted, a good release would go back.
  for (const table of ["saved_pieces", "saved_devices"]) assert.ok(!web!.data.counts.tables.includes(table), table);
  for (const old of ["/opt/impex-public-releases/main-0cbd3cd", "/opt/impex-releases/web-0123456789ab"]) assert.equal(u.switchDropIn(`[Service]\nExecStart=\nExecStart=/usr/bin/node ${old}/src/public/index.ts\n`, web!.release, "/new").old, old);
});

test("the file for everybody holds version, result and time, never a reason or an error text", posix, async (t) => {
  const w = await world(t);
  w.approve({ line: { commit: w.commit({ BROKEN: "" }, "bad") } });
  assert.match((await w.go()).targets.line!.detail, /answered 500/);
  const told = JSON.parse(fs.readFileSync(w.p("status.json"), "utf8"));
  assert.deepEqual(Object.keys(told), ["at", "trouble", "targets"]);
  assert.deepEqual(Object.keys(told.targets.line), ["commit", "result", "at"]);
});

// Real systemd with the same three units as on the server; only on GitHub's throw-away machine, never on a computer that somebody uses.
const runner = process.env.GITHUB_ACTIONS === "true" && process.platform === "linux" && spawnSync("sudo", ["-n", "systemctl", "--version"]).status === 0;
test("real systemd: a request cancels a plain stop, and not the updater's", { skip: runner ? false : "needs a throw-away machine with systemd", timeout: 90_000 }, async (t) => {
  const sys = (...a: string[]) => new Promise<string>((ok, no) => execFile("sudo", ["-n", "systemctl", ...a], (e, out, err) => e ? no(new Error(err || e.message)) : ok(out)));
  const units: Record<string, string> = {
    "upd-main.service": "[Unit]\nStartLimitIntervalSec=0\n[Service]\nExecStart=/bin/sleep 600\nExecStop=/bin/sleep 2\n",
    "upd-in.service": "[Unit]\nBindsTo=upd-main.service\nAfter=upd-main.service upd-in.socket\nStartLimitIntervalSec=0\nRequires=upd-in.socket\nPartOf=upd-main.service\n[Service]\nExecStart=/usr/lib/systemd/systemd-socket-proxyd 127.0.0.1:1\n",
    "upd-in.socket": "[Socket]\nListenStream=127.0.0.1:47700\nTriggerLimitIntervalSec=0\n",
  };
  for (const [name, text] of Object.entries(units)) execFileSync("sudo", ["-n", "tee", `/run/systemd/system/${name}`], { input: text });
  let knocking = true;
  t.after(async () => {
    knocking = false;
    await sys("stop", "upd-in.socket", "upd-in.service", "upd-main.service").catch(() => {});
    execFileSync("sudo", ["-n", "rm", "-f", ...Object.keys(units).map((n) => `/run/systemd/system/${n}`)]);
    await sys("daemon-reload");
  });
  await sys("daemon-reload");
  await sys("start", "upd-in.socket", "upd-main.service");
  const knocks = (async () => { while (knocking) { await new Promise<void>((ok) => { const c = net.connect(47700, "127.0.0.1"); c.on("error", () => ok()); c.on("close", () => ok()); setTimeout(() => { c.destroy(); ok(); }, 50); }); await new Promise((ok) => setTimeout(ok, 20)); } })();
  await assert.rejects(sys("stop", "upd-main.service"), /cancell?ed/);
  await sys("start", "upd-main.service");
  // The way back restarts with the socket open: a request's start merges with a restart, it contradicts only a stop.
  const pid = () => sys("show", "upd-main.service", "-p", "MainPID");
  for (let i = 0; i < 2; i++) { const before = await pid(); await sys("restart", "upd-main.service"); assert.notEqual(await pid(), before); }
  const front = { unit: "upd-main.service", front: ["upd-in.socket"] };
  await u.stopWhole(sys, front);
  await new Promise((ok) => setTimeout(ok, 1500));
  assert.match(await sys("show", "upd-main.service", "-p", "ActiveState"), /=inactive/);
  await sys("start", "upd-main.service"); await sys("start", "upd-in.socket");
  assert.match(await sys("show", "upd-in.socket", "-p", "ActiveState"), /=active/);
  knocking = false; await knocks;
});

test("a release that is not healthy goes back by itself and is not tried again", posix, async (t) => {
  const w = await world(t), old = w.running("line");
  const bad = w.commit({ BROKEN: "" }, "bad");
  w.approve({ line: { commit: bad } });
  const s = await w.go();
  assert.equal(s.targets.line!.result, "failed");
  assert.match(s.targets.line!.detail, /answered 500.*the old release is back and healthy/);
  assert.equal(w.running("line"), old);
  assert.equal(w.running("broker"), old);
  const before = w.calls();
  await w.go();
  assert.equal(w.calls(), before);
});

test("cut off in the middle of a switch: the next run puts the old release back first", posix, async (t) => {
  const w = await world(t), old = w.running("line");
  const saved = path.join(w.dir, "saved");
  fs.copyFileSync(path.join(w.dir, "conf/line"), saved);
  fs.writeFileSync(path.join(w.dir, "conf/line"), "ExecStart=/usr/bin/node /half/src/x.ts\n");
  fs.writeFileSync(path.join(w.dir, "home/state.json"), JSON.stringify({ handled: {}, since: {}, switching: { target: "line", commit: w.one, services: [{ unit: "line", dropIn: path.join(w.dir, "conf/line"), saved }] } }));
  w.approve({ line: { commit: w.one } });
  const s = await w.go();
  assert.match(s.targets.line!.detail, /the switch was not finished; the old release is back/);
  assert.equal(w.running("line"), old);
});

test("a way back that is itself cut short is finished by the next run", posix, async (t) => {
  const w = await world(t), old = w.running("line");
  // The second daemon-reload is the one on the way back: it fails once.
  fs.writeFileSync(w.p("systemctl"), fs.readFileSync(w.p("systemctl"), "utf8").replace("case ", `[ "$1" = daemon-reload ] && [ "$(grep -c daemon-reload "${w.p("calls")}")" = 2 ] && exit 1\ncase `));
  w.approve({ line: { commit: w.commit({ BROKEN: "" }, "bad") } });
  const s = await w.go();
  assert.match(s.targets.line!.detail, /going back is NOT finished/);
  assert.match((await w.go()).targets.line!.detail, /the old release is back and healthy/);
  assert.equal(w.running("line"), old);
  const calls = w.calls();
  await w.go();
  assert.equal(w.calls(), calls);
});

test("a helper that does not start is reported and does not make IMPEX restart in every run", posix, async (t) => {
  const w = await world(t);
  fs.writeFileSync(w.p("systemctl"), fs.readFileSync(w.p("systemctl"), "utf8").replace("case ", '[ "$1 $2" = "restart relay" ] && exit 1\ncase '));
  w.approve({ line: { commit: w.one } });
  assert.match((await w.go()).targets.line!.detail, /NOT healthy: .*restart relay/);
  const calls = w.calls();
  assert.ok(!(await w.go()).problem);
  assert.equal(w.calls(), calls);
});

test("nothing goes live without a merge by an approver, a title that says so, a green check and a place in main", posix, async (t) => {
  const w = await world(t);
  w.approve({ line: { commit: w.one } });
  w.github.conclusion = "cancelled";
  assert.equal((await w.go()).targets.line!.result, "waiting"); // it can be run again
  const next = () => w.approve({ line: { commit: w.commit({ a: String(Math.random()) }, "next") } });
  next(); w.github.conclusion = "success"; w.github.by = "someone";
  assert.match((await w.go()).targets.line!.detail, /not merged by an approver/);
  next(); w.github.by = "boss"; w.github.title = "A big change";
  assert.match((await w.go()).targets.line!.detail, /does not say \[live\]/);
  w.github.title = "[live]"; w.commit({ "deploy/live.json": JSON.stringify({ line: { commit: w.one } }) }, "a plain push");
  // E-2876: GitHub may only be late with its list, so the answer is asked again for a quarter of an hour; then it is a refusal.
  assert.match((await w.go()).targets.line!.detail, /does not list the pull request/);
  assert.equal((await w.go()).targets.line!.result, "waiting");
  w.at.now += u.LISTING_WAIT_MS + 1000;
  assert.match((await w.go()).targets.line!.detail, /not the merge of a pull request/);
  w.approve({ line: { commit: "a".repeat(40) } });
  assert.match((await w.go()).targets.line!.detail, /not part of main/);
  w.approve({ line: { commit: w.one } });
  assert.match((await w.go()).targets.line!.detail, /does not hold the main/);
  assert.equal(w.calls(), "");
});

test("E-2876: a merge that GitHub does not list yet waits and goes live when it is listed; it is not refused for good", posix, async (t) => {
  const w = await world(t);
  const change = w.approve({ line: { commit: w.one } });
  w.github.merges.delete(change); // two seconds after the merge: GitHub knows no pull request for the commit yet
  const first = await w.go();
  assert.equal(first.targets.line!.result, "waiting");
  assert.match(first.targets.line!.detail, /does not list the pull request/);
  assert.equal(w.calls(), "", "nothing was touched while waiting");
  w.at.now += 4 * 60_000; // the next runs of the timer
  assert.equal((await w.go()).targets.line!.result, "waiting");
  w.github.merges.add(change);
  w.at.now += 4 * 60_000;
  assert.equal((await w.go()).targets.line!.result, "live");
  assert.match(w.running("line"), new RegExp(w.one.slice(0, 12)));
});

test("a plain push cannot bring an older approval back", posix, async (t) => {
  const w = await world(t), old = w.approve({ line: { commit: w.one } });
  await w.go();
  const two = w.commit({ "app.txt": "two" }, "two");
  w.approve({ line: { commit: two } });
  assert.equal((await w.go()).targets.line!.commit, two);
  const x = w.git("commit-tree", `${old}^{tree}`, "-p", old, "-p", w.git("rev-parse", "HEAD"), "-m", "pushed");
  w.git("reset", "-q", "--hard", x);
  assert.match((await w.go()).problem, /older approval/);
  assert.match(w.running("line"), new RegExp(two.slice(0, 12)));
});

test("a commit that was live may come back; after a refusal the same commit can be approved again", posix, async (t) => {
  const w = await world(t);
  w.cfg.minFreeMb = 1e9; w.approve({ line: { commit: w.one } });
  assert.match((await w.go()).targets.line!.detail, /disk/);
  w.cfg.minFreeMb = 1;
  const again = w.commit({ "deploy/live.json": JSON.stringify({ line: { commit: w.one } }, null, 1) }, "yes again"); w.github.merges.add(again);
  assert.equal((await w.go()).targets.line!.result, "live");
  w.approve({ line: { commit: w.commit({ "app.txt": "two" }, "two") } });
  assert.equal((await w.go()).targets.line!.result, "live");
  w.approve({ line: { commit: w.one } });
  assert.equal((await w.go()).targets.line!.result, "live");
  assert.match(w.running("line"), new RegExp(w.one.slice(0, 12)));
});

test("neither a folder that lies ready nor the packages of a release from elsewhere are believed", posix, async (t) => {
  const w = await world(t), dir = w.p("opt", `line-${w.one.slice(0, 12)}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, ".impex-release"), w.one); fs.writeFileSync(path.join(dir, "app.txt"), "NOT APPROVED");
  fs.writeFileSync(w.p("rel/main-old/owner/node_modules/zod/x"), "NOT APPROVED");
  w.approve({ line: { commit: w.one } });
  assert.equal((await w.go()).targets.line!.result, "live");
  assert.equal(fs.readFileSync(path.join(dir, "app.txt"), "utf8"), "one");
  assert.equal(fs.readFileSync(path.join(dir, "node_modules/zod/x"), "utf8"), "clean\n");
});

const tmpfs = posix.skip || (process.getuid?.() === 0 && spawnSync("sh", ["-c", "d=$(mktemp -d) && mount -t tmpfs tmpfs $d && umount $d"]).status === 0 ? false : "needs root and mount");
test("a disk that fills up during the data copy leaves the old release running, and no half copy", { skip: tmpfs }, async (t) => {
  const small = fs.mkdtempSync(path.join(os.tmpdir(), "impex-updater-fs-"));
  execFileSync("mount", ["-t", "tmpfs", "-o", "size=12m", "tmpfs", small]);
  t.after(() => { execFileSync("umount", ["-l", small]); });
  const w = await world(t, small);
  // Refused before anything stops when the size is known...
  for (let i = 0; i < 1800; i++) fs.writeFileSync(w.p(`data/f${i}`), Buffer.alloc(4000));
  w.approve({ line: { commit: w.one } });
  assert.match((await w.go()).targets.line!.detail, /disk/);
  assert.equal(w.calls(), "");
  // ...and when something else fills the disk at the stop itself, the old release still comes back.
  for (let i = 300; i < 1800; i++) fs.rmSync(w.p(`data/f${i}`));
  const stub = fs.readFileSync(w.p("systemctl"), "utf8").replace("stop) ", `stop) dd if=/dev/zero of=${small}/fill bs=1k count=20000 2>/dev/null; `);
  fs.writeFileSync(w.p("systemctl"), stub);
  w.github.merges.add(w.commit({ "deploy/live.json": JSON.stringify({ line: { commit: w.one } }, null, 1) }, "again"));
  await assert.rejects(w.go(), /ENOSPC/); // not even its own state fits any more
  assert.ok(!fs.existsSync(w.p("units/line.down")));
  const restarts = w.calls().split("restart line").length;
  await assert.rejects(w.go(), /ENOSPC/);
  assert.equal(w.calls().split("restart line").length, restarts, "a healthy release is not restarted every three minutes");
  fs.rmSync(path.join(small, "fill"));
  assert.match((await w.go()).targets.line!.detail, /the old release is back and healthy/);
  assert.match(w.running("line"), /main-old/);
  assert.ok(!fs.existsSync(w.p("home/backups", fs.readdirSync(w.p("home/backups"))[0]!, "data")));
});

test("a pipe in the place of IMPEX's log holds nothing up", { ...posix, timeout: 30_000 }, async (t) => {
  const w = await world(t);
  execFileSync("mkfifo", [w.p("data/log.jsonl"), w.p("data/other")]);
  w.approve({ line: { commit: w.one } });
  assert.equal((await w.go()).targets.line!.result, "live");
});

test("a new updater that breaks, or that cannot read what is approved, is taken back by the launcher", posix, async (t) => {
  for (const [bad, tries] of [["throw", 1], ["blind", 10]] as const) {
    const w = await world(t), lib = w.p("lib"); fs.mkdirSync(lib);
    const src = fs.readFileSync(file, "utf8"), change = JSON.stringify(w.p("change"));
    // Only GitHub's answers are put in; program and launcher are the real ones.
    const good = src.replace("{ now = () => Date.now(), get = fetch } = {}", `{ now = () => Date.now(), get = async (x) => { const c = (await import("node:fs")).readFileSync(${change}, "utf8"); return Response.json(x.includes("/actions/") ? { workflow_runs: x.includes("check.yml") ? [{ run_number: 1, event: "push", status: "completed", conclusion: "success", head_repository: { full_name: "o/r" } }] : [] } : x.endsWith("/pulls") ? [{ number: 1, merge_commit_sha: c }] : { merged: true, merge_commit_sha: c, base: { ref: "main" }, merged_by: { login: "boss" }, title: "[live]" }); } } = {}`);
    assert.notEqual(good, src);
    const cfg = { ...w.cfg, targets: { updater: { self: true, files: [{ from: "u.mjs", to: path.join(lib, "impex-updater.mjs") }, { from: "s.json", to: path.join(lib, "server.json") }] } } };
    fs.writeFileSync(path.join(lib, "impex-updater.mjs"), good); fs.writeFileSync(path.join(lib, "server.json"), JSON.stringify(cfg));
    const sh = w.p("run.sh");
    fs.writeFileSync(sh, fs.readFileSync(path.join(path.dirname(file), "impex-updater.sh"), "utf8").replace(/^dir=.*/m, `dir=${lib}`).replace(/^home=.*/m, `home=${w.p("home")}`).replace("/usr/bin/node", process.execPath));
    const next = bad === "throw" ? { "u.mjs": good.replace("const stateFile =", 'throw new Error("broken"); const stateFile ='), "s.json": JSON.stringify(cfg) }
      : { "u.mjs": good, "s.json": JSON.stringify({ ...cfg, remote: "/nowhere" }) };
    fs.writeFileSync(w.p("change"), w.approve({ updater: { commit: w.commit(next, bad) } }));
    const start = () => spawnSync("sh", [sh], { encoding: "utf8" });
    assert.equal(start().status, 0);
    assert.equal(fs.readFileSync(path.join(lib, "server.json"), "utf8"), next["s.json"]);
    for (let i = 1; i < tries; i++) assert.equal(start().status, 0);
    assert.match(start().stderr, /the version before is back/);
    assert.equal(start().status, 0);
    assert.equal(fs.readFileSync(path.join(lib, "impex-updater.mjs"), "utf8"), good);
    assert.equal(JSON.parse(fs.readFileSync(w.p("status.json"), "utf8")).targets.updater.result, "failed");
  }
});

test("an updater installed by one on trial is on trial itself", posix, async (t) => {
  const w = await world(t), mark = w.p("home/unproven"), conf = w.p("server.json");
  const program = fs.readFileSync(file, "utf8");
  w.cfg.targets = { updater: { self: true, files: [{ from: "u.mjs", to: w.p("lib.mjs") }, { from: "s.json", to: conf }] } };
  fs.writeFileSync(conf, JSON.stringify(w.cfg)); fs.writeFileSync(mark, "x");
  w.approve({ updater: { commit: w.commit({ "u.mjs": program, "s.json": JSON.stringify(w.cfg) }, "next") } });
  await u.main(conf, { get: w.get });
  assert.equal(fs.readFileSync(mark, "utf8"), "");
  await u.main(conf, { get: w.get });
  assert.ok(!fs.existsSync(mark));
});

test("a rewritten history of main, a broken file and a release that needs hands change nothing", posix, async (t) => {
  const w = await world(t);
  w.approve({ line: { commit: w.one, hands: "the vault gets a new form" } });
  assert.equal((await w.go()).targets.line!.result, "by hand");
  w.commit({ "deploy/live.json": '{"lin": {}}' }, "typo");
  assert.match((await w.go()).problem, /unknown target/);
  execFileSync("git", ["-C", path.join(w.dir, "src"), "reset", "-q", "--hard", w.one]);
  w.approve({ line: { commit: w.one } });
  assert.ok((await w.go()).problem);
  assert.equal(w.calls(), "");
});

test("it waits for a call and for a while for a task, then goes on", posix, async (t) => {
  const w = await world(t);
  w.approve({ line: { commit: w.one } });
  fs.writeFileSync(path.join(w.dir, "data/log.jsonl"), JSON.stringify({ ts: new Date(w.at.now).toISOString(), event: "call_started" }) + "\n");
  assert.match((await w.go()).targets.line!.detail, /a call/);
  fs.appendFileSync(path.join(w.dir, "data/log.jsonl"), JSON.stringify({ ts: new Date(w.at.now).toISOString(), event: "call_ended" }) + "\n");
  fs.writeFileSync(path.join(w.dir, "data/tasks-open.jsonl"), '{"t":"start"}\n');
  assert.match((await w.go()).targets.line!.detail, /a task/);
  w.at.now += 31 * 60_000;
  assert.equal((await w.go()).targets.line!.result, "live");
});

/** Both named in one yes: the updater brings the owner's new health question with it. */
async function both(t: TestContext) {
  const w = await world(t), prog = w.p("own/impex-updater.mjs"), conf = w.p("own/server.json"); fs.mkdirSync(w.p("own"));
  const cfg = w.cfg as { targets: Record<string, unknown> };
  const line = cfg.targets.line as { services: { health: { url: string; status: number }[] }[] };
  cfg.targets = { updater: { self: true, files: [{ from: "up.mjs", to: prog }, { from: "up.json", to: conf }] }, line };
  line.services[0]!.health[0]!.status = 200; const good = JSON.stringify(cfg);
  line.services[0]!.health[0]!.status = 400; fs.writeFileSync(conf, JSON.stringify(cfg)); fs.writeFileSync(prog, fs.readFileSync(file)); // the old question cannot come true
  const r = w.commit({ "up.mjs": fs.readFileSync(file, "utf8"), "up.json": good }, "release"); w.approve({ updater: { commit: r }, line: { commit: r } });
  const go = async (get = w.get) => { const s = await u.update(JSON.parse(fs.readFileSync(conf, "utf8")), { get }); return Object.fromEntries(Object.entries(s.targets).map(([k, v]) => [k, v.result])); };
  return { w, go };
}

test("the usual order: the updater first, the owner's agent in the next run with the new question", posix, async (t) => {
  const { go } = await both(t);
  assert.deepEqual(await go(), { updater: "live" });
  assert.deepEqual(await go(), { updater: "live", line: "live" });
});

test("GitHub fails once while the updater is asked about: the owner's agent must not go on with the old question", posix, async (t) => {
  const { w, go } = await both(t); let n = 0;
  await go(async (url, o) => url.includes("/actions/") && !n++ ? new Response("", { status: 502 }) : w.get(url, o));
  await go(); assert.deepEqual(await go(), { updater: "live", line: "live" });
});

test("an updater that is done by hand does not stop everything after it for good", posix, async (t) => {
  const w = await world(t), cfg = w.cfg as { targets: Record<string, unknown> };
  cfg.targets = { updater: { self: true, files: [{ from: "up.mjs", to: w.p("a") }, { from: "up.json", to: w.p("b") }] }, ...cfg.targets };
  w.approve({ updater: { commit: w.one, hands: "installed by hand" }, line: { commit: w.one } });
  await w.go(); const s = await w.go();
  assert.equal(s.targets.line!.result, "live", s.targets.line!.detail);
});

test("the updater replaces itself, and a new version that cannot start is refused", posix, async (t) => {
  const w = await world(t), to = [path.join(w.dir, "lib.mjs"), path.join(w.dir, "server.json")];
  const program = fs.readFileSync(file, "utf8"), config = fs.readFileSync(path.join(path.dirname(file), "server.json"), "utf8");
  fs.writeFileSync(to[0]!, "old"); fs.writeFileSync(to[1]!, "old");
  (w.cfg.targets as Record<string, unknown>).updater = { self: true, files: [{ from: "u.mjs", to: to[0] }, { from: "s.json", to: to[1] }] };
  w.approve({ updater: { commit: w.commit({ "u.mjs": "syntax error here", "s.json": config }, "bad") } });
  assert.match((await w.go()).targets.updater!.detail, /does not start/);
  assert.equal(fs.readFileSync(to[0]!, "utf8"), "old");
  w.approve({ updater: { commit: w.commit({ "u.mjs": program }, "good") } });
  assert.equal((await w.go()).targets.updater!.result, "live");
  assert.equal(fs.readFileSync(to[0]!, "utf8"), program);
  assert.equal(fs.readFileSync(`${to[0]}.prev`, "utf8"), "old");
  assert.ok(fs.existsSync(path.join(w.dir, "home/unproven")));
});

test("before the merge: GitHub's check says what the server would refuse", posix, async (t) => {
  const { checkLive } = await import(pathToFileURL(path.join(path.dirname(file), "check-live.mjs")).href) as { checkLive(o: unknown): Promise<string[]> };
  const w = await world(t), cfg = JSON.stringify({ targets: { updater: {}, line: {} }, workflows: [{ file: "check.yml", always: true }] });
  const old = w.commit({ "deploy/updater/server.json": cfg }, "config");
  w.commit({ "deploy/live.json": JSON.stringify({ updater: { commit: old }, line: { commit: old } }) }, "live before");
  let title = "[live] x", run = { event: "pull_request", conclusion: "success" };
  const api = async (p: string) => p.includes("/pulls/") ? { title } : { workflow_runs: [{ run_number: 1, status: "completed", head_repository: { full_name: "o/r" }, ...run }] };
  const ask = (main?: string) => checkLive({ main, git: async (...a: string[]) => w.git(...a), api, repository: "o/r", pull: "1" });
  // A branch that names its own commit, merged as GitHub does it; `behind`: main moved on after the branch began.
  const pull = (live: (own: string) => unknown, behind = false) => {
    w.git("checkout", "-q", "-B", "work", "main");
    const own = w.commit({ "new.txt": String(Math.random()) }, "work");
    w.commit({ "deploy/live.json": JSON.stringify(live(own)), "again.txt": own }, "name it");
    w.git("checkout", "-q", "-B", "merge", "main");
    if (behind) w.commit({ "other.txt": String(Math.random()) }, "main moved");
    w.git("merge", "-q", "--no-ff", "-m", "merge", "work");
  };
  const both = (c: string) => ({ updater: { commit: c }, line: { commit: c } });
  pull(both); assert.deepEqual(await ask(), []);
  title = "x"; assert.match((await ask()).join(), /does not say \[live\]/); title = "[live] x";
  run.conclusion = "failure"; assert.match((await ask()).join(), /updater: .*ended with failure.*line: /); run.conclusion = "success";
  pull(both, true); assert.match((await ask()).join(), /line: \w{8} does not hold main \(1 files, first other\.txt\)/);
  run = { event: "push", conclusion: "success" }; assert.deepEqual(await ask(), [], "checked on main itself"); run.event = "pull_request";
  pull(() => both(w.one)); assert.match((await ask()).join(), /does not hold main/);
  pull((c) => ({ ...both(c), web: { commit: c } })); assert.match((await ask()).join(), /unknown target: web.*whole file/);
  pull(() => both("a".repeat(40))); assert.match((await ask()).join(), /not part of/);
  pull(() => ({ updater: { commit: old }, line: { commit: old } })); title = "x"; assert.deepEqual(await ask(), [], "the same as before");
  // The way back to a commit that main named before.
  title = "[live] x"; pull(both); w.git("checkout", "-q", "-B", "main", "merge");
  pull(() => both(old)); assert.deepEqual(await ask(), []);
  // Run again by the button: the merge commit is the old one, main has moved on.
  pull(both); w.git("checkout", "-q", "main"); w.commit({ "later.txt": "x" }, "main moves on"); w.git("checkout", "-q", "merge");
  assert.deepEqual(await ask(), []); assert.match((await ask("main")).join(), /does not hold main \(1 files, first later\.txt\)/);
  w.git("rm", "-q", "deploy/live.json"); w.commit({}, "gone"); assert.match((await ask()).join(), /gone or empty/);
  // A broken file on main stops only the pull requests that touch it.
  w.git("checkout", "-q", "main"); w.commit({ "deploy/live.json": "{ broken" }, "broken"); w.commit({ "unrelated.txt": "x" }, "other work"); assert.deepEqual(await ask(), []);
  // The server judges these workflows as a whole: with this check in one of them, a commit that still names an older one never gets green there.
  const real = JSON.parse(fs.readFileSync(path.join(path.dirname(file), "server.json"), "utf8")) as { workflows: { file: string }[] }, dir = path.join(import.meta.dirname, "..", "..", ".github", "workflows");
  for (const f of real.workflows) assert.ok(!fs.readFileSync(path.join(dir, f.file), "utf8").includes("check-live"), f.file);
  assert.match(fs.readFileSync(path.join(dir, "live.yml"), "utf8"), /node deploy\/updater\/check-live\.mjs/);
});

test("the parts: a typing error is no approval, only the newest run of this repository counts, a drop-in names one release", () => {
  const sha = "b".repeat(40);
  assert.throws(() => u.parseLive(`{"owner":{"commit":"${sha.slice(1)}"}}`, ["owner"]), /full commit id/);
  assert.throws(() => u.parseLive(`{"owner":{"commit":"${sha}","hand":"x"}}`, ["owner"]), /unknown field/);
  const run = (n: number, conclusion: string | null, full_name = "o/r") => ({ run_number: n, status: conclusion ? "completed" : "in_progress", conclusion, head_repository: { full_name } });
  const always = { file: "check.yml", always: true };
  u.judgeRun([run(1, "failure"), run(2, "success")], always, "o/r");
  u.judgeRun([], { file: "windows.yml", always: false }, "o/r");
  for (const bad of [[], [run(1, "success", "fork/r")], [run(1, "success"), run(2, "cancelled")], [run(1, "success"), run(2, null)]]) assert.throws(() => u.judgeRun(bad, always, "o/r"));
  assert.throws(() => u.switchDropIn("a /r/main-1/owner b /r/main-2/owner", "/r/main-[0-9]+/owner", "x"), /2 release folders/);
  const real = u.readConfig(path.join(path.dirname(file), "server.json"));
  const live = fs.readFileSync(path.join(path.dirname(file), "..", "live.json"), "utf8");
  u.parseLive(live, Object.keys(real.targets));
});
