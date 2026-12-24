// Puts an approved release live on the server, without the owner's PC (ADR-0409).
//
// Started by impex-updater.timer as root, one short run every few minutes. It fetches `main`, reads `deploy/live.json` there and, when
// that file names another commit than last time, checks the approval and the CI result, builds a new release folder, switches the
// service, watches its health and puts the old release back by itself when something is wrong. Nothing reaches into the server and no key
// lies on GitHub: the server only reads a public repository.
//
// Installed outside every folder IMPEX can write (/usr/local/lib/impex-updater); node's own modules only.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const SHA = /^[0-9a-f]{40}$/;
const FILE = "deploy/live.json";
const API = "https://api.github.com";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A condition that can pass by itself: tried again on the next run. Anything else ends the attempt for this commit. */
class NotYet extends Error {}

function run(cmd, args, { timeoutMs = 60_000, ...opts } = {}) {
  return new Promise((resolve, reject) => execFile(cmd, args, { timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: 16 * 1024 * 1024, ...opts },
    (err, stdout, stderr) => err
      ? reject(new Error(`${path.basename(cmd)} ${args.slice(0, 3).join(" ")}: ${(String(stderr).trim() || err.message).slice(-300)}`))
      : resolve(String(stdout))));
}

/** Written beside and renamed, so that a power cut leaves the old or the new text, never half of one. */
function writeWhole(file, text, mode = 0o644) {
  const tmp = `${file}.new`;
  const fd = fs.openSync(tmp, "w", mode);
  try { fs.writeFileSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.chmodSync(tmp, mode);
  fs.renameSync(tmp, file);
}

/** What `deploy/live.json` asks for: { target: { commit, hands? } }. Unknown fields are refused, so a typing error never reads as a yes. */
export function parseLive(text, known) {
  const all = JSON.parse(text);
  if (!all || typeof all !== "object" || Array.isArray(all)) throw new Error(`${FILE} is not an object`);
  const out = {};
  for (const [name, want] of Object.entries(all)) {
    if (!known.includes(name)) throw new Error(`${FILE} names an unknown target: ${name.slice(0, 40)}`);
    if (!want || typeof want !== "object") throw new Error(`${FILE}: ${name} is not an object`);
    const odd = Object.keys(want).find((k) => k !== "commit" && k !== "hands");
    if (odd) throw new Error(`${FILE}: ${name} has an unknown field: ${odd.slice(0, 40)}`);
    if (typeof want.commit !== "string" || !SHA.test(want.commit)) throw new Error(`${FILE}: ${name}.commit is not a full commit id`);
    if (want.hands !== undefined && (typeof want.hands !== "string" || !want.hands)) throw new Error(`${FILE}: ${name}.hands must say why`);
    out[name] = { commit: want.commit, ...(want.hands ? { hands: want.hands.slice(0, 200) } : {}) };
  }
  return out;
}

/**
 * Every required check must have passed and none may have failed. The API names each check once per workflow (the newest try), and two
 * workflows share the name "check" (Linux and Windows): both count. A red one can be run again, so it is waited for, not given up.
 */
export function judgeChecks(runs, required) {
  for (const name of required) {
    const own = runs.filter((r) => r?.name === name && r.app?.slug === "github-actions" && !["cancelled", "skipped"].includes(r.conclusion));
    if (!own.length) throw new NotYet(`check "${name}" has not run on this commit`);
    if (own.some((r) => r.status !== "completed")) throw new NotYet(`check "${name}" is still running`);
    const bad = own.find((r) => r.conclusion !== "success");
    if (bad) throw new NotYet(`check "${name}" ended with ${String(bad.conclusion).slice(0, 30)}`);
  }
}

/** The change of the file must have come in through a merge on GitHub by one of the approvers; a plain `git push` does not count. */
export function judgeApproval(commit, approvers) {
  if (commit?.commit?.verification?.verified !== true || commit?.committer?.login !== "web-flow") {
    throw new Error(`the change of ${FILE} was not merged on GitHub`);
  }
  if (!approvers.includes(commit?.author?.login)) throw new Error(`the change of ${FILE} was not merged by an approver`);
}

/** Every mention of the running release folder in a drop-in, replaced; the drop-in must name exactly one release. */
export function switchDropIn(text, prefix, suffix, next) {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const found = [...new Set([...text.matchAll(new RegExp(`${esc(prefix)}[A-Za-z0-9._-]+${esc(suffix)}(?=[/\\s"']|$)`, "g"))].map((m) => m[0]))];
  if (found.length !== 1) throw new Error(`the drop-in names ${found.length} release folders, expected one`);
  return { old: found[0], text: text.split(found[0]).join(next) };
}

/** Whether IMPEX is in the middle of something: a call without an end, or a task open (tasks go on by themselves after a restart). */
export function busyWith(logTail, openTasks, now) {
  let call = false;
  for (const line of logTail.split("\n")) {
    if (!line.includes('"call_')) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (e.event === "call_started") call = now - Date.parse(e.ts) < 3_600_000;
    if (e.event === "call_ended") call = false;
  }
  if (call) return "a call";
  return openTasks.trim() ? "a task" : "";
}

const tail = (file, bytes) => {
  let fd; try { fd = fs.openSync(file, "r"); } catch { return ""; }
  try {
    const { size } = fs.fstatSync(fd), n = Math.min(size, bytes), buf = Buffer.alloc(n);
    return buf.subarray(0, fs.readSync(fd, buf, 0, n, size - n)).toString("utf8");
  } finally { fs.closeSync(fd); }
};

export async function update(cfg, { now = () => Date.now(), get = fetch } = {}) {
  const stateFile = path.join(cfg.home, "state.json");
  const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : { handled: {}, since: {} };
  const save = () => writeWhole(stateFile, JSON.stringify(state, null, 1), 0o600);
  const status = { at: new Date(now()).toISOString(), targets: { ...(state.told ?? {}) } };
  const say = (target, commit, result, detail = "") => {
    status.targets[target] = { commit, result, detail: detail.slice(0, 300), at: new Date(now()).toISOString() };
    console.log(`${target} ${commit.slice(0, 8)} ${result}${detail ? `: ${detail}` : ""}`);
  };
  const git = (...args) => run("git", ["--git-dir", cfg.repo, ...args], { timeoutMs: 300_000 });
  const ctl = (...args) => run(cfg.systemctl ?? "systemctl", args, { timeoutMs: 200_000 });
  const api = async (p) => {
    let r;
    try { r = await get(API + p, { headers: { "user-agent": "server-updater", accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(30_000) }); }
    catch (e) { throw new NotYet(`GitHub did not answer (${e.name})`); }
    if (!r.ok) throw new NotYet(`GitHub answered ${r.status}`);
    return r.json();
  };

  const healthy = async (service, seconds) => {
    const end = now() + seconds * 1000;
    let last = "";
    do {
      last = "";
      for (const h of service.health) {
        try {
          const r = await get(h.url, { method: h.method ?? "GET", headers: h.headers, body: h.body, redirect: "manual", signal: AbortSignal.timeout(20_000) });
          await r.arrayBuffer();
          if (r.status !== h.status) last = `${h.name} answered ${r.status}, expected ${h.status}`;
        } catch (e) { last = `${h.name} did not answer (${e.cause?.code ?? e.name})`; }
        if (last) break;
      }
      if (!last) return "";
      await sleep(Math.min(cfg.pollMs ?? 3000, Math.max(0, end - now())));
    } while (now() < end);
    return last;
  };
  const show = async (unit) => Object.fromEntries((await ctl("show", unit, "-p", "ActiveState,MainPID")).trim().split("\n").map((l) => l.split(/=(.*)/s)));

  /** Puts back every drop-in that was changed, in the reverse order, and starts the old release. Data stays: the old release reads it. */
  const back = async (sw) => {
    for (const s of [...sw.services].reverse()) writeWhole(s.dropIn, fs.readFileSync(s.saved, "utf8"));
    await ctl("daemon-reload");
    const problems = [];
    for (const s of sw.services) {
      const service = cfg.targets[sw.target].services.find((x) => x.unit === s.unit);
      try {
        await ctl("restart", s.unit);
        const bad = await healthy(service, service.healthSeconds);
        if (bad) problems.push(`${s.unit}: ${bad}`);
        for (const u of service.after ?? []) await ctl("restart", u);
      } catch (e) { problems.push(e.message); }
    }
    delete state.switching; save();
    return problems.length ? `the old release was put back but is NOT healthy: ${problems.join("; ")}` : "the old release is back and healthy";
  };

  const finish = () => {
    state.told = status.targets; save();
    if (cfg.statusFile) writeWhole(cfg.statusFile, JSON.stringify(status, null, 1));
    return status;
  };

  // Cut off in the middle of a switch (power, a reboot): nobody saw the new release healthy, so the old one comes back first.
  if (state.switching) {
    const sw = state.switching, how = await back(sw);
    state.handled[sw.target] = sw.commit;
    say(sw.target, sw.commit, "failed", `cut off during the switch; ${how}`);
  }

  let live;
  try {
    // Without "+": a rewritten history of main is refused here and nothing is deployed.
    await git("fetch", "--quiet", "--no-tags", cfg.remote, "refs/heads/main:refs/heads/main");
    live = parseLive(await git("show", `main:${FILE}`), Object.keys(cfg.targets));
    status.problem = "";
  } catch (e) { status.problem = e.message.slice(0, 300); console.log(status.problem); return finish(); }

  for (const [name, target] of Object.entries(cfg.targets)) {
    const want = live[name];
    if (!want || state.handled[name] === want.commit) continue;
    const { commit } = want, done = (result, detail) => { state.handled[name] = commit; delete state.since[name]; say(name, commit, result, detail); };
    try {
      if (want.hands) { done("by hand", want.hands); continue; }
      const change = (await git("log", "-1", "--first-parent", "--format=%H", "main", "--", FILE)).trim();
      judgeApproval(await api(`/repos/${cfg.repository}/commits/${change}`), cfg.approvers);
      try { await git("merge-base", "--is-ancestor", commit, "main"); } catch { throw new Error("the commit is not part of main"); }
      judgeChecks((await api(`/repos/${cfg.repository}/commits/${commit}/check-runs?per_page=100`)).check_runs ?? [], cfg.checks);
      if (target.self) { await ownFiles(cfg, target, commit, git); done("live", "the updater itself"); state.unproven = true; continue; }
      if (target.data) {
        const busy = busyWith(tail(path.join(target.data.path, "log.jsonl"), 2_000_000), tail(path.join(target.data.path, "tasks-open.jsonl"), 100_000), now());
        const since = (state.since[name] ??= now());
        if (busy && now() - since < (busy === "a call" ? 7_200_000 : 1_800_000)) throw new NotYet(`waiting for ${busy} to end`);
      }
      const { bavail, bsize } = fs.statfsSync(path.dirname(target.services[0].prefix));
      if (bavail * bsize < (cfg.minFreeMb ?? 1500) * 1048576) throw new Error("not enough free disk space");
      done(...await replace(name, target, commit));
    } catch (e) {
      if (e instanceof NotYet) say(name, commit, "waiting", e.message);
      else done("refused", e.message);
    }
    save();
    // One heavy change a run: the server has under 1 GB.
    if (status.targets[name].result !== "waiting") break;
  }
  return finish();

  async function replace(name, target, commit) {
    const services = [];
    for (const s of target.services) {
      const text = fs.readFileSync(s.dropIn, "utf8");
      const { old } = switchDropIn(text, s.prefix, s.suffix ?? "", "");
      const dir = await release(s, commit, old);
      services.push({ unit: s.unit, dropIn: s.dropIn, old, dir, text: switchDropIn(text, s.prefix, s.suffix ?? "", dir).text });
    }
    if (services.every((s) => s.old === s.dir)) return ["live", "was running already"];
    const stamp = new Date(now()).toISOString().replace(/[-:]|\.\d+/g, "");
    const saved = path.join(cfg.home, "backups", `${name}-${commit.slice(0, 8)}-${stamp}`);
    fs.mkdirSync(saved, { recursive: true, mode: 0o700 });
    for (const s of services) { s.saved = path.join(saved, `${s.unit}.conf`); fs.copyFileSync(s.dropIn, s.saved); }
    for (const f of target.data?.keep ?? []) if (fs.existsSync(f)) fs.copyFileSync(f, path.join(saved, path.basename(f)));

    state.switching = { target: name, commit, services: services.map(({ unit, dropIn, saved: file }) => ({ unit, dropIn, saved: file })) };
    save();
    try {
      for (const s of services) {
        const service = target.services.find((x) => x.unit === s.unit);
        if (service.dataHere) {
          // Stopped while it is copied: a database copied under a running program can be torn.
          await ctl("stop", s.unit);
          const skip = new Set((target.data.skip ?? []).map((x) => path.join(target.data.path, x)));
          fs.cpSync(target.data.path, path.join(saved, "data"), { recursive: true, preserveTimestamps: true, verbatimSymlinks: true, filter: (f) => !skip.has(f) && !fs.lstatSync(f).isSocket() });
        }
        writeWhole(s.dropIn, s.text);
        await ctl("daemon-reload");
        await ctl("restart", s.unit);
        const bad = await healthy(service, service.healthSeconds);
        if (bad) throw new Error(`${s.unit}: ${bad}`);
        for (const u of service.after ?? []) await ctl("restart", u);
      }
      const before = await Promise.all(services.map((s) => show(s.unit)));
      await sleep((cfg.settleSeconds ?? 120) * 1000);
      for (const [i, s] of services.entries()) {
        const service = target.services.find((x) => x.unit === s.unit), after = await show(s.unit);
        if (after.ActiveState !== "active") throw new Error(`${s.unit} is ${after.ActiveState}`);
        if (after.MainPID !== before[i].MainPID) throw new Error(`${s.unit} started again by itself`);
        const bad = await healthy(service, 60);
        if (bad) throw new Error(`${s.unit} after ${cfg.settleSeconds ?? 120} s: ${bad}`);
      }
    } catch (e) { return ["failed", `${e.message}; ${await back(state.switching)}`]; }
    delete state.switching;
    // Only folders this program made, and never the running one or the one before it.
    for (const s of services) tidy(path.dirname(s.dir.slice(0, s.dir.length - (target.services.find((x) => x.unit === s.unit).suffix ?? "").length)), s, target);
    const backups = path.join(cfg.home, "backups");
    for (const old of fs.readdirSync(backups).filter((f) => f.startsWith(`${name}-`)).map((f) => [f, fs.statSync(path.join(backups, f)).mtimeMs]).sort((a, b) => b[1] - a[1]).slice(3)) {
      fs.rmSync(path.join(backups, old[0]), { recursive: true, force: true });
    }
    return ["live", `before: ${path.basename(services[0].old.replace(/\/owner$/, ""))}`];
  }

  function tidy(parent, s, target) {
    const { prefix, suffix = "" } = target.services.find((x) => x.unit === s.unit);
    for (const f of fs.readdirSync(parent)) {
      const root = path.join(parent, f), dir = root + suffix;
      if (root.startsWith(prefix) && dir !== s.dir && dir !== s.old && fs.existsSync(path.join(dir, ".impex-release"))) fs.rmSync(root, { recursive: true, force: true });
    }
  }

  /** The release folder of a commit: exactly its files, with the packages of the running release when the lock file is the same. */
  async function release(s, commit, old) {
    const mark = (d) => { try { return fs.readFileSync(path.join(d, ".impex-release"), "utf8").trim(); } catch { return ""; } };
    if (mark(old) === commit) return old;
    let root = `${s.prefix}${commit.slice(0, 8)}`;
    if (fs.existsSync(root) && mark(root + (s.suffix ?? "")) !== commit) root += "-u"; // a folder someone made by hand stays untouched
    const dir = root + (s.suffix ?? "");
    if (mark(dir) === commit) return dir;
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
    const tar = path.join(cfg.home, "release.tar");
    try {
      await git("archive", "--format=tar", "-o", tar, commit);
      await run("tar", ["-xf", tar, "-C", dir, "--no-same-owner"], { timeoutMs: 300_000 });
    } finally { fs.rmSync(tar, { force: true }); }
    const lock = (d) => { try { return fs.readFileSync(path.join(d, "package-lock.json"), "utf8"); } catch { return ""; } };
    if (lock(dir) && lock(dir) === lock(old)) await run("cp", ["-al", path.join(old, "node_modules"), path.join(dir, "node_modules")], { timeoutMs: 300_000 });
    else {
      // No package's own script runs here: this is root.
      await run("npm", ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: dir, timeoutMs: 900_000, env: { PATH: process.env.PATH, HOME: cfg.home, NODE_OPTIONS: "--max-old-space-size=256" } });
    }
    if (s.owner) await run("chown", ["-Rh", s.owner, root], { timeoutMs: 300_000 });
    fs.writeFileSync(path.join(dir, ".impex-release"), `${commit}\n`);
    return dir;
  }
}

/** The updater's own files. The new program must read its new configuration first; the launcher puts the old pair back if its first run fails. */
async function ownFiles(cfg, target, commit, git) {
  const next = target.files.map(({ from, to }) => ({ to, tmp: `${to}.next`, from }));
  for (const f of next) fs.writeFileSync(f.tmp, await git("show", `${commit}:${f.from}`), { mode: 0o644 });
  const [program, config] = next;
  try { await run(process.execPath, ["--input-type=module", "-e", fs.readFileSync(program.tmp, "utf8") + "\nreadConfig(process.env.CONFIG);"], { env: { CONFIG: config.tmp }, timeoutMs: 60_000 }); }
  catch (e) { for (const f of next) fs.rmSync(f.tmp, { force: true }); throw new Error(`the new updater does not start: ${e.message}`); }
  for (const f of next) if (fs.existsSync(f.to)) fs.copyFileSync(f.to, `${f.to}.prev`);
  fs.writeFileSync(path.join(cfg.home, "unproven"), "");
  for (const f of next) fs.renameSync(f.tmp, f.to);
}

export function readConfig(file) {
  const cfg = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const k of ["home", "repo", "remote", "repository", "approvers", "checks", "targets"]) if (!cfg[k]) throw new Error(`configuration without ${k}`);
  for (const [name, t] of Object.entries(cfg.targets)) {
    if (t.self ? !t.files?.length : !t.services?.every((s) => s.unit && s.dropIn && s.prefix && s.health?.length && s.healthSeconds)) throw new Error(`target ${name} is incomplete`);
  }
  return cfg;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const cfg = readConfig(process.argv[2]);
  await update(cfg);
  fs.rmSync(path.join(cfg.home, "unproven"), { force: true });
}
