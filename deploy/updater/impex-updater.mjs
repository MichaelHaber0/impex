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
import http from "node:http";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

const SHA = /^[0-9a-f]{40}$/;
const FILE = "deploy/live.json";
const API = "https://api.github.com";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A condition that can pass by itself: tried again on the next run. Anything else ends the attempt for this commit. */
class NotYet extends Error {}
/** How long a change of the file that GitHub lists no pull request for is asked about again before it is refused (E-2876). */
export const LISTING_WAIT_MS = 15 * 60_000;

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

/**
 * The files that `main` had (when the change was merged: its first parent) and that `commit` does not hold. A pull request is checked together with the main
 * of that time: only a commit that holds that main is what was checked. Earlier changes of live.json alone do not matter: a yes may be
 * given again for the same commit. Also asked before the merge (check-live.mjs).
 */
export async function notHeld(git, commit, main) {
  return (await git("diff", "--name-only", `${commit}...${main}`)).split("\n").filter((f) => f && f !== FILE);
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

/** The newest run of a workflow on this commit must be green. A red or cancelled one can be run again, so it is waited for, not given up. */
export function judgeRun(runs, { file, always }, repository) {
  const own = runs.filter((r) => r?.head_repository?.full_name?.toLowerCase() === repository.toLowerCase())
    .sort((a, b) => b.run_number - a.run_number)[0];
  if (!own) { if (always) throw new NotYet(`${file} has not run on this commit`); return undefined; }
  if (own.status !== "completed") throw new NotYet(`${file} is still running`);
  if (own.conclusion !== "success") throw new NotYet(`${file} ended with ${String(own.conclusion).slice(0, 30)}`);
  return own;
}

/**
 * The change of the file must be the merge of a pull request into main by an approver, and its title must say [live], so that no deploy hides
 * in other work. A plain push and a commit made in GitHub's editor have no such pull request.
 */
export function judgeApproval(pull, change, approvers) {
  if (!pull || pull.merged !== true || pull.merge_commit_sha !== change || pull.base?.ref !== "main") throw new Error(`the change of ${FILE} is not the merge of a pull request`);
  if (!approvers.includes(pull.merged_by?.login)) throw new Error("the pull request was not merged by an approver");
  if (!String(pull.title).includes("[live]")) throw new Error("the title of the pull request does not say [live]");
}

/** Every mention of the running release folder in a drop-in, replaced; the drop-in must name exactly one release. */
export function switchDropIn(text, pattern, next) {
  const found = [...new Set([...text.matchAll(new RegExp(`(?:${pattern})(?=[/\\s"']|$)`, "g"))].map((m) => m[0]))];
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

/** The end of a file that IMPEX itself can replace: only a normal file is read, and a pipe in its place never holds this program up. */
const tail = (file, bytes) => {
  let fd; try { fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | fs.constants.O_NOFOLLOW); } catch { return ""; }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return "";
    const n = Math.min(st.size, bytes), buf = Buffer.alloc(n);
    return buf.subarray(0, fs.readSync(fd, buf, 0, n, st.size - n)).toString("utf8");
  } finally { fs.closeSync(fd); }
};

/** The files of a data folder that are copied: normal files, folders and links, without the named entries. */
function copied(data) {
  const skip = new Set((data.skip ?? []).map((x) => path.join(data.path, x)));
  return (f) => { if (skip.has(f)) return false; const st = fs.lstatSync(f, { throwIfNoEntry: false }); return !!st && (st.isFile() || st.isDirectory() || st.isSymbolicLink()); };
}
function sizeOf(data) {
  const wanted = copied(data);
  let sum = 0;
  // IMPEX still works meanwhile: what is gone by the time it is looked at counts nothing.
  const walk = (d) => {
    let names; try { names = fs.readdirSync(d); } catch (e) { if (e.code === "ENOENT") return; throw e; }
    for (const f of names.map((n) => path.join(d, n)).filter(wanted)) {
      const st = fs.lstatSync(f, { throwIfNoEntry: false });
      if (st?.isDirectory()) walk(f);
      if (st) sum += Math.ceil(st.size / 4096) * 4096 + 512;
    }
  };
  walk(data.path);
  return sum;
}
/** Every data folder of a target: its own (copied while the service with `dataHere` is stopped) and those of single services. */
const folders = (target) => [target.data, ...target.services.map((s) => s.data)].filter(Boolean);
const dataOf = (target, service) => service.data ?? (service.dataHere ? target.data : undefined);

/** Asks a copy of a database: one opened where it lies could leave a file there that its own service cannot write. */
function onCopy(from, file, scratch, look) {
  fs.rmSync(scratch, { recursive: true, force: true });
  fs.mkdirSync(scratch, { recursive: true, mode: 0o700 });
  try {
    for (const end of ["", "-wal"]) if (fs.existsSync(path.join(from, file + end))) fs.copyFileSync(path.join(from, file + end), path.join(scratch, `db${end}`));
    const db = new DatabaseSync(path.join(scratch, "db"));
    try { return look(db); } finally { db.close(); }
  } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
}
const rows = (from, file, tables, scratch) => onCopy(from, file, scratch, (db) => Object.fromEntries(tables.map((t) => [t, Number(db.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get().n)])));

/** The same while the service runs. A copy taken in the middle of a write may not open or count too few: one good look is enough. */
async function rowsLost(data, before, scratch, pause) {
  let why;
  for (let i = 0; i < 10; i++) {
    if (i) await sleep(pause);
    try {
      const left = rows(data.path, data.counts.file, data.counts.tables, scratch), fewer = data.counts.tables.filter((t) => left[t] < before[t]);
      if (!fewer.length) return "";
      why = `has fewer rows than before in ${fewer.join(", ")}`;
    } catch (e) { why = `has rows that cannot be counted (${e.message})`; }
  }
  return why;
}

/** One health question. `socket`: the path of a Unix socket to ask instead of an address. Resolves to the status code. */
async function ask(get, h) {
  const signal = AbortSignal.timeout(20_000);
  if (!h.socket) {
    const r = await get(h.url, { method: h.method ?? "GET", headers: h.headers, body: h.body, redirect: "manual", signal });
    await r.arrayBuffer();
    return r.status;
  }
  return new Promise((ok, no) => http.request({ socketPath: h.socket, path: h.url, method: h.method ?? "GET", signal }, (r) => { r.resume(); r.on("end", () => ok(r.statusCode)); r.on("error", no); }).on("error", no).end(h.body));
}

const freeBytes = (dir) => { const { bavail, bsize } = fs.statfsSync(dir); return bavail * bsize; };

const ACTIVE = /^ActiveState=(.*)$/m;
/**
 * Stops a service for the data copy, together with the sockets in front of it (`front`). A socket that goes on listening starts its
 * forwarder at the next request, that one needs the service, and systemd then cancels the stop (first release, 2026-12-24).
 */
export async function stopWhole(ctl, service) {
  await ctl("stop", ...(service.front ?? []), service.unit);
  await isStopped(ctl, service);
}
/** A copy of a database is whole only when nothing ran meanwhile, whoever may have started it. */
async function isStopped(ctl, service) {
  const is = ACTIVE.exec(await ctl("show", service.unit, "-p", "ActiveState"))?.[1];
  if (is !== "inactive" && is !== "failed") throw new Error(`${service.unit} is ${is} during the data copy`);
}

export async function update(cfg, { now = () => Date.now(), get = fetch } = {}) {
  const stateFile = path.join(cfg.home, "state.json");
  const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : {};
  // handled: what was last done for a target. approved: the newest yes acted on. releases: folders built here. lived: commits that were live.
  for (const k of ["handled", "since", "releases"]) state[k] ??= {};
  state.lived ??= [];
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
          const code = await ask(get, h);
          if (code !== h.status) last = `${h.name} answered ${code}, expected ${h.status}`;
        } catch (e) { last = `${h.name} did not answer (${e.cause?.code ?? e.code ?? e.name})`; }
        if (last) break;
      }
      if (!last) return "";
      await sleep(Math.min(cfg.pollMs ?? 3000, Math.max(0, end - now())));
    } while (now() < end);
    return last;
  };
  const isIn = async (a, b) => { try { await git("merge-base", "--is-ancestor", a, b); return true; } catch { return false; } };
  const show = async (unit) => Object.fromEntries((await ctl("show", unit, "-p", "ActiveState,MainPID")).trim().split("\n").map((l) => l.split(/=(.*)/s)));

  /**
   * Is somebody in a conversation with the target? Resolves to why it must not be stopped now, or "". The journal shows who is being answered,
   * the questions to the database (`zero`: each must give 0) what else is open. Looked at twice: a copy of a living database can show too little.
   */
  const talking = async ({ quiet, services }) => {
    const journal = (...args) => run(cfg.journalctl ?? "journalctl", ["-u", quiet.unit, ...args, "-o", "cat", "--no-pager"]);
    const any = (await journal("-n", "1")).trim();
    if (!any || any === "-- No entries --") throw new Error(`the journal knows nothing of ${quiet.unit}`);
    for (let look = 0; look < 2; look++) {
      if (look) await sleep(cfg.pollMs ?? 3000);
      if ((await journal("--since", `@${Math.floor(now() / 1000) - quiet.seconds}`)).includes(quiet.words)) return "a conversation";
      for (const { file, sql } of quiet.zero ?? []) {
        const from = services.find((s) => s.unit === quiet.unit).data.path;
        try { if (onCopy(from, file, path.join(cfg.home, "count"), (db) => Number(Object.values(db.prepare(sql.replaceAll("NOW", String(now()))).get())[0]))) return "a conversation"; }
        catch (e) { return `a conversation (cannot tell: ${e.message})`; }
      }
    }
    return "";
  };

  /** Puts back every drop-in that was changed, in the reverse order, and starts the old release. Data stays: the old release reads it. */
  const back = async (sw) => {
    const problems = [];
    let open = false; // something that must not stay as it is: the next run goes on with it
    const attempt = async (f, must = false) => { try { await f(); } catch (e) { problems.push(e.message); open ||= must; } };
    // First of all room on the disk: a copy that filled it must not keep the old release from starting.
    if (sw.half) await attempt(() => fs.rmSync(sw.half, { recursive: true, force: true }));
    for (const s of [...sw.services].reverse()) await attempt(() => {
      const text = fs.readFileSync(s.saved, "utf8");
      if (fs.readFileSync(s.dropIn, "utf8") !== text) writeWhole(s.dropIn, text);
    }, true);
    await attempt(() => ctl("daemon-reload"), true);
    const loaded = !open; // only then does a restart bring the old release
    // The other way round than there: the last one switched goes back first.
    for (const s of [...sw.services].reverse()) await attempt(async () => {
      const service = cfg.targets[sw.target].services.find((x) => x.unit === s.unit);
      // Before the first look at its health: with the socket closed even a service that runs well gives no answer.
      let shut = false;
      // A helper gets a second try and is then reported: it must not make every run restart IMPEX again.
      const helpers = async () => { for (const u of service.after ?? []) await attempt(() => ctl("restart", u).catch(() => ctl("restart", u))); };
      if (service.front) await attempt(() => ctl("start", ...service.front).catch((e) => { shut = true; throw e; }), true);
      // The old release was started by an earlier run: only the socket is still missing.
      if (shut && s.started) return;
      // A disk so full that the end of this cannot be written down brings every run back here: what runs well is then left alone.
      // The same for one that was never switched: nobody is cut off for a fault of the other service.
      // Asked for a while: one missed answer is no reason to cut people off.
      if ((s.started || !s.switched) && !await healthy(service, Math.min(20, service.healthSeconds))) {
        // Stopped for its copy and awake again through its socket: the helper that went down with that socket is not.
        if (s.touched && !s.switched) await helpers();
        return;
      }
      await ctl("restart", s.unit);
      s.started = loaded;
      if (service.front && !shut) await attempt(() => ctl("start", ...service.front), true);
      const bad = shut ? "" : await healthy(service, service.healthSeconds);
      await helpers();
      // Restarted on its own drop-in and still ill: another restart every three minutes would not help it.
      if (bad) problems.push(`${s.unit}: ${bad}`);
    }, true);
    if (!open) delete state.switching;
    await attempt(save);
    if (open) return `going back is NOT finished, the next run goes on: ${problems.join("; ")}`;
    return problems.length ? `the old release was put back but is NOT healthy: ${problems.join("; ")}` : "the old release is back and healthy";
  };

  const finish = () => {
    state.told = status.targets; save();
    // For everybody to read: no reason and no error text, which can name folders or say that IMPEX is on a call. Those are in the journal.
    if (cfg.statusFile) writeWhole(cfg.statusFile, JSON.stringify({ at: status.at, trouble: !!status.problem,
      targets: Object.fromEntries(Object.entries(status.targets).map(([name, { commit, result, at }]) => [name, { commit, result, at }])) }, null, 1));
    return status;
  };

  // The launcher leaves this mark when it had to take a new updater back.
  const reverted = path.join(cfg.home, "reverted");
  if (fs.existsSync(reverted)) {
    fs.rmSync(reverted);
    for (const [name, h] of Object.entries(state.handled)) if (cfg.targets[name]?.self) { h.result = "failed"; say(name, h.commit, "failed", "the new updater did not work; the one before is back"); }
  }

  // Cut off in the middle of a switch (power, a reboot): nobody saw the new release healthy, so the old one comes back first.
  if (state.switching) {
    const sw = state.switching, how = await back(sw);
    state.handled[sw.target] = { commit: sw.commit, change: sw.change, result: "failed" };
    say(sw.target, sw.commit, "failed", `the switch was not finished; ${how}`);
    if (state.switching) { status.problem = `${sw.target}: ${how}`.slice(0, 300); return finish(); }
  }

  let live, change;
  try {
    // Without "+": a rewritten history of main is refused here and nothing is deployed.
    await git("fetch", "--quiet", "--no-tags", cfg.remote, "refs/heads/main:refs/heads/main");
    change = (await git("log", "-1", "--first-parent", "--format=%H", "main", "--", FILE)).trim();
    // A push can put an older merge back in the first place; its yes was for another day.
    if (state.approved && state.approved !== change && await isIn(change, state.approved)) throw new Error("an older approval came back: nothing is done");
    live = parseLive(await git("show", `${change}:${FILE}`), Object.keys(cfg.targets));
    status.problem = "";
  } catch (e) { status.problem = e.message.slice(0, 300); console.log(status.problem); return finish(); }

  for (const [name, target] of Object.entries(cfg.targets)) {
    const want = live[name], last = state.handled[name];
    // Only a refusal (disk, network, a wrong title) may be asked for again with a new yes; a release that failed is not tried twice.
    if (!want || (last?.commit === want.commit && (last.result !== "refused" || last.change === change))) continue;
    const { commit } = want;
    // A release may need what the new updater knows: nothing goes on with the old one, whether GitHub was silent, or it was refused or taken back.
    const own = Object.keys(cfg.targets).find((x) => cfg.targets[x].self && live[x]);
    if (own && own !== name && !(state.handled[own]?.commit === live[own].commit && ["live", "by hand"].includes(state.handled[own].result))) { say(name, commit, "waiting", "the updater itself comes first"); continue; }
    const rest = state.rest?.[name];
    if (rest?.commit === commit && rest.change === change && now() < rest.until) { say(name, commit, "waiting", "resting: somebody was in a conversation"); continue; }
    const done = (result, detail) => {
      state.handled[name] = { commit, change, result };
      if (result === "live") state.lived = [commit, ...state.lived.filter((x) => x !== commit)].slice(0, 20);
      delete state.since[name]; say(name, commit, result, detail);
    };
    try {
      if (want.hands) { done("by hand", want.hands); continue; }
      // Asked once for each yes: without a sign-in GitHub answers 60 questions an hour.
      if (state.approved !== change) {
        const known = (await api(`/repos/${cfg.repository}/commits/${change}/pulls`)).find((p) => p.merge_commit_sha === change);
        // GitHub lists the pull request of a merge a moment after the merge itself: asked two seconds after one, the answer was empty and a
        // good release was refused for good (E-2876). An empty answer is asked again for a quarter of an hour; nothing goes live meanwhile.
        if (!known) {
          if (state.unlisted?.change !== change) state.unlisted = { change, since: now() };
          if (now() - state.unlisted.since < LISTING_WAIT_MS) throw new NotYet("GitHub does not list the pull request of this change yet");
        }
        judgeApproval(known && await api(`/repos/${cfg.repository}/pulls/${Number(known.number)}`), change, cfg.approvers);
        delete state.unlisted;
        state.approved = change;
      }
      if (!await isIn(commit, "main")) throw new Error("the commit is not part of main");
      // A green answer holds for an hour: a target that waits asks every three minutes.
      const green = (state.green ??= {})[name], seen = green?.commit === commit && now() - green.at < 3_600_000;
      let pushed = seen && green.pushed;
      if (!seen) for (const w of cfg.workflows) {
        const { workflow_runs: runs = [] } = await api(`/repos/${cfg.repository}/actions/workflows/${w.file}/runs?head_sha=${commit}&per_page=50`);
        if (judgeRun(runs, w, cfg.repository)?.event === "push" && w.always) pushed = true;
      }
      if (!seen) state.green[name] = { commit, at: now(), pushed };
      const missing = await notHeld(git, commit, `${change}^1`);
      if (!pushed && !state.lived.includes(commit) && missing.length) throw new Error("the commit does not hold the main it was merged into, so it was never checked as it is");
      if (target.self) { await ownFiles(cfg, target, commit, git); done("live", "the updater itself, on trial"); save(); break; }
      let need = (cfg.minFreeMb ?? 1500) * 1048576;
      if (target.data) {
        const busy = busyWith(tail(path.join(target.data.path, "log.jsonl"), 2_000_000), tail(path.join(target.data.path, "tasks-open.jsonl"), 100_000), now());
        const since = (state.since[name] ??= now());
        if (busy && now() - since < (busy === "a call" ? 7_200_000 : 1_800_000)) throw new NotYet(`waiting for ${busy} to end`);
      }
      for (const d of folders(target)) need += sizeOf(d);
      if (freeBytes(cfg.home) < need) throw new Error("not enough free disk space");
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
      const { old } = switchDropIn(text, s.release, "");
      // A later drop-in (a move by hand has a name of its own) would win over this one: nothing would change, and it would be told as live.
      if (!(await ctl("show", s.unit, "-p", "ExecStart,WorkingDirectory")).includes(old)) throw new Error(`${s.unit} does not run what ${path.basename(s.dropIn)} names`);
      const dir = await release(name, commit, old);
      services.push({ unit: s.unit, dropIn: s.dropIn, old, dir, text: switchDropIn(text, s.release, dir).text });
    }
    if (services.every((s) => s.old === s.dir)) return ["live", "was running already"];
    // Asked last, with the release built: people who are talking to the service right now are never cut off, however long that takes.
    const busy = target.quiet && await talking(target);
    if (busy) throw new NotYet(`waiting for ${busy} to end`);
    // Only told, in the log: these come from unit files placed by hand, and nobody sees otherwise that the server's differ from ours.
    for (const s of services) {
      const set = await ctl("show", s.unit, "-p", "OOMPolicy,MemoryMax,NeedDaemonReload").catch(() => "not readable");
      console.log(`${s.unit} before the move: ${set.trim().split("\n").join(" ").slice(0, 200)}`);
    }
    const stamp = new Date(now()).toISOString().replace(/[-:]|\.\d+/g, "");
    const saved = path.join(cfg.home, "backups", `${name}-${commit.slice(0, 8)}-${stamp}`);
    fs.mkdirSync(saved, { recursive: true, mode: 0o700 });
    for (const s of services) { s.saved = path.join(saved, `${s.unit}.conf`); fs.copyFileSync(s.dropIn, s.saved); }
    for (const f of target.data?.keep ?? []) if (fs.existsSync(f)) fs.copyFileSync(f, path.join(saved, path.basename(f)));

    state.switching = { target: name, commit, change, services: services.map(({ unit, dropIn, saved: file }) => ({ unit, dropIn, saved: file })) };
    save();
    try {
      for (const s of services) {
        const service = target.services.find((x) => x.unit === s.unit);
        const data = dataOf(target, service);
        // The services before this one took minutes: somebody may have begun to talk since.
        if (target.quiet && s !== services[0]) {
          const end = now() + target.quiet.patience * 1000;
          for (let why; (why = await talking(target));) {
            if (now() >= end) throw new NotYet(`${s.unit} was left alone because of ${why}`);
            await sleep(cfg.pollMs ?? 3000);
          }
        }
        const t0 = now();
        let tookCopy = 0;
        if (data) {
          const copy = path.join(saved, service.data ? `data-${s.unit}` : "data");
          state.switching.half = copy; state.switching.services.find((x) => x.unit === s.unit).touched = true; save();
          // Stopped while it is copied: a database copied under a running program can be torn.
          await stopWhole(ctl, service);
          const real = { ...data, path: fs.realpathSync(data.path) }; // with DynamicUser the folder is a link to private/, and a link would be copied as a link
          fs.cpSync(real.path, copy, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true, filter: copied(real) });
          await isStopped(ctl, service);
          // From here on the copy is whole and stays, whatever comes next.
          delete state.switching.half; save();
          tookCopy = now() - t0;
          if (data.counts) s.rows = rows(copy, data.counts.file, data.counts.tables, path.join(cfg.home, "count"));
        }
        // Written down first: a way back that is itself cut short finds the old drop-in there and still knows that the new release may run.
        state.switching.services.find((x) => x.unit === s.unit).switched = true; save();
        writeWhole(s.dropIn, s.text);
        await ctl("daemon-reload");
        await ctl("restart", s.unit);
        if (service.front) await ctl("start", ...service.front);
        const bad = await healthy(service, service.healthSeconds);
        if (bad) throw new Error(`${s.unit}: ${bad}`);
        const sec = (ms) => (ms / 1000).toFixed(1);
        console.log(`${s.unit} was away ${sec(now() - t0)} s: ${sec(tookCopy)} s to stop and copy, the rest to start and answer`);
        // At once, not after the two minutes: people may take things back themselves.
        const lost = data?.counts && await rowsLost(data, s.rows, path.join(cfg.home, "count"), cfg.pollMs ?? 3000);
        if (lost) throw new Error(`${s.unit} ${lost}`);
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
    } catch (e) {
      const detail = `${e.message}; ${await back(state.switching)}`;
      if (!(e instanceof NotYet) || state.switching) return ["failed", detail];
      // Nothing is wrong with the release. Three tries an hour apart, then the owner is told: each one restarts the services before this one.
      const n = state.rest?.[name]?.commit === commit && state.rest[name].change === change ? state.rest[name].n + 1 : 1;
      (state.rest ??= {})[name] = { commit, change, n, until: now() + 3_600_000 };
      if (n > 2) throw new Error(detail);
      throw new NotYet(detail);
    }
    delete state.switching;
    save();
    // The release is live from here on: trouble while cleaning up changes nothing about that.
    try {
      const keep = new Set(services.flatMap((s) => [s.dir, s.old]));
      for (const dir of Object.keys(state.releases)) {
        if (!path.basename(dir).startsWith(`${name}-`) || keep.has(dir)) continue;
        delete state.releases[dir]; save();
        fs.rmSync(dir, { recursive: true, force: true });
      }
      const backups = path.join(cfg.home, "backups");
      for (const [f] of fs.readdirSync(backups).filter((x) => x.startsWith(`${name}-`)).map((x) => [x, fs.statSync(path.join(backups, x)).mtimeMs]).sort((a, b) => b[1] - a[1]).slice(3)) {
        fs.rmSync(path.join(backups, f), { recursive: true, force: true });
      }
    } catch (e) { console.log(`cleaning up: ${e.message}`); }
    return ["live", `before: ${services[0].old}`];
  }

  /**
   * The release folder of a commit, in a place that only root can write. What is in it is known from this program's own state, never from
   * a mark in the folder, and packages are shared only with a release that was built here as well.
   */
  async function release(name, commit, old) {
    const dir = path.join(cfg.releases, `${name}-${commit.slice(0, 12)}`);
    if (state.releases[dir] === commit && fs.existsSync(dir)) return dir;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
    const tar = path.join(cfg.home, "release.tar");
    try {
      await git("archive", "--format=tar", "-o", tar, commit);
      await run("tar", ["-xf", tar, "-C", dir, "--no-same-owner"], { timeoutMs: 300_000 });
    } finally { fs.rmSync(tar, { force: true }); }
    const lock = (d) => fs.readFileSync(path.join(d, "package-lock.json"), "utf8");
    if (state.releases[old] && lock(dir) === lock(old)) await run("cp", ["-al", path.join(old, "node_modules"), path.join(dir, "node_modules")], { timeoutMs: 300_000 });
    // The lock file holds a hash of every package. No package's own script runs here: this is root.
    else await run(cfg.npm ?? "npm", ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: dir, timeoutMs: 900_000, env: { PATH: process.env.PATH, HOME: cfg.home, NODE_OPTIONS: "--max-old-space-size=256" } });
    state.releases[dir] = commit; save();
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
  for (const k of ["home", "repo", "remote", "repository", "releases", "approvers", "workflows", "targets"]) if (!cfg[k]) throw new Error(`configuration without ${k}`);
  for (const [name, t] of Object.entries(cfg.targets)) {
    for (const x of t.services ?? []) new RegExp(x.release);
    if (t.self ? !t.files?.length : !t.services?.every((s) => s.unit && s.dropIn && s.release && s.health?.length && s.healthSeconds && (s.data?.counts?.tables ?? []).every((x) => /^\w+$/.test(x)))) throw new Error(`target ${name} is incomplete`);
    const q = t.quiet;
    if (q && !(q.unit && q.words && q.seconds && q.patience && t.services.find((s) => s.unit === q.unit && (s.data || !q.zero)))) throw new Error(`target ${name}: quiet is incomplete`);
  }
  return cfg;
}

/**
 * One run. A new updater is on trial until one of its own runs has read what is approved; the mark stands from before that run, so
 * the run that installs it proves nothing. Ten runs without that (half an hour) and it goes, like one that breaks.
 */
export async function main(file, options) {
  const cfg = readConfig(file), mark = path.join(cfg.home, "unproven");
  const tries = fs.existsSync(mark) ? "x".repeat(fs.readFileSync(mark, "utf8").length + 1) : "";
  // Counted before the run: one that is killed counts too.
  if (tries.length > 10) throw new Error("the new updater did not get through ten runs");
  if (tries) fs.writeFileSync(mark, tries);
  const status = await update(cfg, options);
  // Another text there now: this run has just installed the next updater, and the mark is that one's.
  if (!tries || fs.readFileSync(mark, "utf8") !== tries) return;
  if (!status.problem) fs.rmSync(mark);
  else if (tries.length >= 10) throw new Error(`the new updater could not read what is approved: ${status.problem}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) await main(process.argv[2]);
