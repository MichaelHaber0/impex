// The server's updater (ADR-0409) with real git, real folders and a real HTTP health check. Pretended: systemctl (a script that notes which
// release would run), npm, and GitHub's two API answers.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const file = path.join(import.meta.dirname, "..", "..", "deploy", "updater", "impex-updater.mjs");
interface Told { result: string; detail: string; commit: string }
const u = await import(pathToFileURL(file).href) as {
  update(cfg: unknown, o: unknown): Promise<{ problem: string; targets: Record<string, Told> }>;
  parseLive(text: string, known: string[]): Record<string, { commit: string; hands?: string }>;
  judgeChecks(runs: unknown[], required: string[]): void;
  switchDropIn(text: string, prefix: string, suffix: string, next: string): { old: string; text: string };
  busyWith(log: string, open: string, now: number): string;
  readConfig(file: string): { targets: Record<string, unknown> };
};
const posix = { skip: process.platform === "win32" ? "runs on the Linux server only" : false };

interface World {
  dir: string; cfg: Record<string, unknown>; sha: Record<string, string>;
  approve(live: unknown): void; commit(files: Record<string, string>, note: string): string;
  go(): Promise<{ problem: string; targets: Record<string, Told> }>;
  running(unit: string): string; calls(): string; github: { verified: boolean; login: string; author: string; conclusion: string }; at: { now: number };
}

async function world(t: TestContext): Promise<World> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-updater-"));
  const p = (...x: string[]) => path.join(dir, ...x);
  const src = p("src"), git = (...a: string[]) => execFileSync("git", ["-C", src, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { encoding: "utf8" }).trim();
  fs.mkdirSync(src);
  git("init", "-q", "-b", "main");
  const commit = (files: Record<string, string>, note: string) => {
    for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(src, f)), { recursive: true }); fs.writeFileSync(path.join(src, f), text); }
    git("add", "-A"); git("commit", "-q", "-m", note);
    return git("rev-parse", "HEAD");
  };
  const sha: Record<string, string> = {};
  sha.one = commit({ "app.txt": "one", "package-lock.json": "{}" }, "one");
  for (const x of ["home", "rel/main-old/owner/node_modules/zod", "conf", "data", "units"]) fs.mkdirSync(p(x), { recursive: true });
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
echo "$@" >> "${p("calls")}"
case "$1" in
  restart) [ -e "${p("conf")}/$2" ] || exit 0
    n=$(cut -d' ' -f2 "${p("units")}/$2"); r=$(sed -n 's/^ExecStart=.*node \\(.*\\)\\/src.*/\\1/p' "${p("conf")}/$2"); echo "$r $((n+1))" > "${p("units")}/$2";;
  stop) ;;
  show) echo ActiveState=active; echo MainPID=$(cut -d' ' -f2 "${p("units")}/$2");;
esac
`, { mode: 0o755 });
  const running = (unit: string) => fs.readFileSync(p("units", unit), "utf8").split(" ")[0]!;
  const server = http.createServer((req, res) => {
    const broken = fs.existsSync(path.join(running(req.url!.slice(1)), "BROKEN"));
    res.writeHead(broken ? 500 : 200).end();
  }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => { server.close(); server.closeAllConnections(); fs.rmSync(dir, { recursive: true, force: true }); });
  const service = (unit: string, extra = {}) => ({ unit, dropIn: p("conf", unit), prefix: `${p("rel")}/main-`, suffix: "/owner", healthSeconds: 0.2,
    health: [{ name: "health", url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/${unit}`, status: 200 }], ...extra });
  const cfg = {
    home: p("home"), repo: p("home/repo.git"), remote: src, repository: "o/r", approvers: ["boss"], checks: ["check"], minFreeMb: 1, settleSeconds: 0.05, pollMs: 20,
    systemctl: p("systemctl"), statusFile: p("status.json"),
    targets: { line: { data: { path: p("data"), skip: ["kokoro"] }, services: [service("broker"), service("line", { dataHere: true, after: ["relay"] })] } },
  };
  const github = { verified: true, login: "web-flow", author: "boss", conclusion: "success" }, at = { now: Date.now() };
  const get = async (url: string, o: RequestInit) => {
    if (!url.startsWith("https://api.github.com/repos/o/r/commits/")) return fetch(url, o);
    return Response.json(url.includes("/check-runs")
      ? { check_runs: [{ name: "check", app: { slug: "github-actions" }, status: "completed", conclusion: github.conclusion }] }
      : { commit: { verification: { verified: github.verified } }, committer: { login: github.login }, author: { login: github.author } });
  };
  return {
    dir, cfg, sha, commit, running, github, at,
    approve: (live) => { commit({ "deploy/live.json": JSON.stringify(live) }, "approve"); },
    go: () => { const start = Date.now(); return u.update(cfg, { get, now: () => at.now + (Date.now() - start) }); },
    calls: () => fs.existsSync(p("calls")) ? fs.readFileSync(p("calls"), "utf8") : "",
  };
}

test("an approved commit goes live: exact files, packages reused, data copied, broker before line, and only once", posix, async (t) => {
  const w = await world(t);
  w.approve({ line: { commit: w.sha.one } });
  const s = await w.go();
  assert.equal(s.targets.line!.result, "live", s.targets.line!.detail);
  const dir = path.join(w.dir, "rel", `main-${w.sha.one!.slice(0, 8)}`, "owner");
  assert.equal(w.running("line"), dir);
  assert.equal(w.running("broker"), dir);
  assert.equal(fs.readFileSync(path.join(dir, "app.txt"), "utf8"), "one");
  assert.ok(fs.existsSync(path.join(dir, "node_modules/zod/x")));
  assert.ok(w.calls().indexOf("restart broker") < w.calls().indexOf("stop line"));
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
  fs.writeFileSync(path.join(w.dir, "home/state.json"), JSON.stringify({ handled: {}, since: {}, switching: { target: "line", commit: w.sha.one, services: [{ unit: "line", dropIn: path.join(w.dir, "conf/line"), saved }] } }));
  w.approve({ line: { commit: w.sha.one } });
  const s = await w.go();
  assert.match(s.targets.line!.detail, /cut off during the switch; the old release is back/);
  assert.equal(w.running("line"), old);
});

test("nothing goes live without a merge by an approver, a green check and a place in main", posix, async (t) => {
  const w = await world(t);
  w.approve({ line: { commit: w.sha.one } });
  w.github.conclusion = "failure";
  assert.equal((await w.go()).targets.line!.result, "waiting"); // it can be run again
  w.github.conclusion = "success"; w.github.login = "boss"; // pushed, not merged on GitHub
  assert.match((await w.go()).targets.line!.detail, /not merged on GitHub/);
  w.github.login = "web-flow"; w.github.author = "someone";
  w.approve({ line: { commit: w.commit({ a: "2" }, "two") } });
  assert.match((await w.go()).targets.line!.detail, /not merged by an approver/);
  w.github.author = "boss";
  w.approve({ line: { commit: "a".repeat(40) } });
  assert.match((await w.go()).targets.line!.detail, /not part of main/);
  assert.equal(w.calls(), "");
});

test("a rewritten history of main, a broken file and a release that needs hands change nothing", posix, async (t) => {
  const w = await world(t);
  w.approve({ line: { commit: w.sha.one, hands: "the vault gets a new form" } });
  assert.equal((await w.go()).targets.line!.result, "by hand");
  w.commit({ "deploy/live.json": '{"lin": {}}' }, "typo");
  assert.match((await w.go()).problem, /unknown target/);
  execFileSync("git", ["-C", path.join(w.dir, "src"), "reset", "-q", "--hard", w.sha.one!]);
  w.approve({ line: { commit: w.sha.one } });
  assert.ok((await w.go()).problem);
  assert.equal(w.calls(), "");
});

test("it waits for a call and for a while for a task, then goes on", posix, async (t) => {
  const w = await world(t);
  w.approve({ line: { commit: w.sha.one } });
  fs.writeFileSync(path.join(w.dir, "data/log.jsonl"), JSON.stringify({ ts: new Date(w.at.now).toISOString(), event: "call_started" }) + "\n");
  assert.match((await w.go()).targets.line!.detail, /a call/);
  fs.appendFileSync(path.join(w.dir, "data/log.jsonl"), JSON.stringify({ ts: new Date(w.at.now).toISOString(), event: "call_ended" }) + "\n");
  fs.writeFileSync(path.join(w.dir, "data/tasks-open.jsonl"), '{"t":"start"}\n');
  assert.match((await w.go()).targets.line!.detail, /a task/);
  w.at.now += 31 * 60_000;
  assert.equal((await w.go()).targets.line!.result, "live");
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

test("the parts: a typing error is no approval, both checks named check count, a drop-in names one release", () => {
  const sha = "b".repeat(40);
  assert.throws(() => u.parseLive(`{"owner":{"commit":"${sha.slice(1)}"}}`, ["owner"]), /full commit id/);
  assert.throws(() => u.parseLive(`{"owner":{"commit":"${sha}","hand":"x"}}`, ["owner"]), /unknown field/);
  const run = (conclusion: string | null, slug = "github-actions") => ({ name: "check", app: { slug }, status: conclusion ? "completed" : "in_progress", conclusion });
  u.judgeChecks([run("success"), run("success"), run("cancelled")], ["check"]);
  for (const bad of [[], [run("success", "other")], [run("success"), run("failure")], [run("success"), run(null)], [run("cancelled")]]) assert.throws(() => u.judgeChecks(bad, ["check"]));
  assert.throws(() => u.switchDropIn("a /r/main-1/owner b /r/main-2/owner", "/r/main-", "/owner", "x"), /2 release folders/);
  const real = u.readConfig(path.join(path.dirname(file), "server.json"));
  const live = fs.readFileSync(path.join(path.dirname(file), "..", "live.json"), "utf8");
  u.parseLive(live, Object.keys(real.targets));
});
