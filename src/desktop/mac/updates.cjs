// The files of an IMPEX installed on a Mac (ADR-0445) or on Linux (ADR-0500) and how they change: what src/desktop/app/Updates.cs does on Windows (ADR-0412), with
// the same journal, so an update that is cut off ends in the old or the new version. No Electron in here: the tests run it on any system.
// The person's own files (.env, data, workspace) lie beside the program's in `app` and are never in a package.
"use strict";
const { execFileSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { check, NotFromImpex } = require("./attestation.cjs");

const THEIRS = [".env", "data", "workspace"];
const LARGEST_SAVED = 512 * 1024 * 1024;
/** Raised when a release needs a newer IMPEX.app than the ones people have: the app cannot replace itself. */
const SHELL = 1;

class Stopped extends Error {}
class TooOld extends Error {}

/** Whether version `a` comes after `b`. */
function newer(a, b) {
  if (!b) return true;
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  const at = x.findIndex((n, i) => n !== y[i]);
  return at >= 0 && x[at] > y[at];
}

const exists = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return undefined; } }; // damaged: everything is fetched again

/** `home`: the folder it is installed in. `kind`: "mac" or "linux", each with a manifest of its own in the same release. `step` runs before
 *  every change of a file (the test cuts the power there). */
function createUpdates({ home, trust, kind = "mac", arch = process.arch, fetch = globalThis.fetch, step = () => {} }) {
  if (kind !== "mac" && kind !== "linux") throw new Error(`no such kind of app: ${kind}`);
  const at = (...p) => path.join(home, ...p);
  const [app, next, old, saved] = ["app", "next", "old", "saved"].map((n) => at(n));
  const stateFile = at("state.json"), changeFile = at("change.json");

  const move = (from, to) => { step(); fs.renameSync(from, to); };
  const remove = (p) => { step(); fs.rmSync(p, { recursive: true, force: true }); };
  /** Whole or not at all, also when the power goes. */
  function writeJson(file, value) {
    step();
    const fd = fs.openSync(`${file}.new`, "w", 0o600);
    try { fs.writeFileSync(fd, JSON.stringify(value)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(`${file}.new`, file);
  }
  /** What is left over is only space: it goes now or next time. */
  const tidy = () => { for (const d of [next, old, saved]) remove(d); };
  const state = () => { const s = readJson(stateFile); return typeof s?.version === "string" && Array.isArray(s.parts) ? s : undefined; };

  async function get(url, ms) {
    const answer = await fetch(url, { signal: AbortSignal.timeout(ms) });
    if (!answer.ok) throw new Error(`${new URL(url).pathname.split("/").at(-1)}: ${answer.status}`);
    return Buffer.from(await answer.arrayBuffer());
  }

  /** The newest release, proven to be IMPEX's: `{ version, parts }` for this Mac. */
  async function newest(ms) {
    for (let again = 1; ; again--) {
      const manifest = await get(`${trust.feed}/manifest-${kind}.json`, ms);
      const proof = (await get(`${trust.feed}/manifest-${kind}.sigstore.json`, ms)).toString("utf8");
      try { check(manifest, proof, trust); } catch (e) { if (again > 0) continue; throw e; } // a release that came out between the two downloads
      const r = JSON.parse(manifest.toString("utf8"));
      if (r.product !== `impex-${kind}` || !/^\d+\.\d+\.\d+$/.test(r.version)) throw new NotFromImpex("it is another product");
      const parts = r.parts[arch];
      if (!parts) throw new Error(`There is no IMPEX for this computer's chip (${arch}).`);
      for (const p of parts) {
        if (!/^[a-z]+$/.test(p.name)) throw new NotFromImpex(`a package is called ${p.name}`);
        for (const e of p.entries) if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(e) || THEIRS.includes(e.toLowerCase())) throw new NotFromImpex(`it would change ${e}`);
      }
      if (r.shell > SHELL) throw new TooOld("The newest IMPEX needs a new IMPEX app: download it again from the website. Your chats and settings stay.");
      return { version: r.version, parts };
    }
  }

  const wanted = (r) => { const has = state()?.parts ?? []; return r.parts.filter((p) => !has.some((q) => q.name === p.name && q.key === p.key && q.entries.every((e) => exists(path.join(app, e))))); };

  async function download(p, file, progress, stopped) {
    const silence = new AbortController();
    let late;
    const heard = () => { clearTimeout(late); late = setTimeout(() => silence.abort(new Error("The download stands still.")), 30_000); };
    const hash = crypto.createHash("sha256");
    const fd = fs.openSync(file, "w", 0o600);
    try {
      heard();
      const answer = await fetch(p.url, { signal: silence.signal });
      if (!answer.ok) throw new Error(`The package ${p.name} is not there (${answer.status}).`);
      let n = 0;
      for await (const block of answer.body) {
        if (stopped()) throw new Stopped("Stopped.");
        heard();
        n += block.length;
        if (n > p.size) throw new NotFromImpex("a package is larger than it should be");
        hash.update(block);
        fs.writeSync(fd, block);
        progress(n);
      }
    } finally { clearTimeout(late); fs.closeSync(fd); }
    if (hash.digest("hex") !== p.sha256) throw new NotFromImpex("a package was changed on the way");
  }

  /** Puts the packages that differ into `next`, checked. Says how far it is, 0 to 100. */
  async function fetchParts(r, progress = () => {}, stopped = () => false) {
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    remove(next);
    const get = wanted(r), total = Math.max(1, get.reduce((n, p) => n + p.size, 0)), pack = at("package.tar.gz");
    let done = 0;
    try {
      for (const p of get) {
        await download(p, pack, (n) => progress(Math.floor((100 * (done + n)) / total)), stopped);
        done += p.size;
        const to = path.join(next, p.name);
        fs.mkdirSync(to, { recursive: true });
        execFileSync("tar", ["-xzf", pack, "-C", to], { stdio: ["ignore", "ignore", "pipe"] });
        if (fs.readdirSync(to).sort().join("\n") !== [...p.entries].sort().join("\n")) throw new Error(`The package ${p.name} does not hold what it should.`);
      }
    } catch (e) { remove(next); throw e; } finally { fs.rmSync(pack, { force: true }); }
  }

  // ---- the person's records, as they were before a new version touched them ----

  /** The settings and the files directly in `data` (its folders hold pictures, backups and the like, which a start does not rewrite). */
  const records = () => {
    const data = path.join(app, "data");
    const files = exists(data) ? fs.readdirSync(data).map((f) => path.join("data", f)) : [];
    return [".env", ...files].filter((f) => { try { return fs.lstatSync(path.join(app, f)).isFile(); } catch { return false; } });
  };
  function saveData() {
    const files = records();
    if (files.reduce((n, f) => n + fs.statSync(path.join(app, f)).size, 0) > LARGEST_SAVED) return false;
    fs.mkdirSync(path.join(saved, "data"), { recursive: true, mode: 0o700 });
    for (const f of files) { step(); fs.copyFileSync(path.join(app, f), path.join(saved, f)); } // with their rights
    return true;
  }
  function restoreData() {
    // A log beside a database belongs to the database as the new version left it.
    for (const f of records()) if (/-(wal|shm|journal)$/.test(f)) remove(path.join(app, f));
    for (const f of [".env", ...fs.readdirSync(path.join(saved, "data")).map((n) => path.join("data", n))]) if (exists(path.join(saved, f))) { step(); fs.copyFileSync(path.join(saved, f), path.join(app, f)); }
  }

  /** Puts what was fetched in place of what is there. IMPEX must not be running. Until `keep`, `takeBack` undoes it, also after a power cut. */
  function apply(r) {
    remove(old);
    remove(saved);
    fs.mkdirSync(app, { recursive: true, mode: 0o700 });
    fs.mkdirSync(old, { recursive: true });
    const now = state(), get = wanted(r);
    const change = {
      version: r.version,
      before: (now?.parts ?? []).filter((p) => get.some((w) => w.name === p.name)).flatMap((p) => p.entries),
      after: get.flatMap((p) => p.entries),
      data: now !== undefined && saveData(),
    };
    writeJson(changeFile, change);
    for (const e of new Set([...change.before, ...change.after])) if (exists(path.join(app, e))) move(path.join(app, e), path.join(old, e)); // also what an install that was cut off left behind
    for (const p of get) for (const e of p.entries) move(path.join(next, p.name, e), path.join(app, e));
  }

  /** The new version works: it is the installed one from now on. */
  function keep(r) {
    writeJson(stateFile, { version: r.version, parts: r.parts });
    remove(changeFile);
    tidy();
  }

  /** Puts the old version back if a change is unfinished. True when there was one. `bad`: the version that is not to be tried again. */
  function takeBack(bad) {
    const c = readJson(changeFile);
    if (!c) return false;
    const now = state();
    if (now?.version === c.version) { remove(changeFile); tidy(); return false; } // it was kept, only this file was still there
    for (const e of new Set([...c.before, ...c.after])) {
      const was = path.join(old, e), is = path.join(app, e);
      if (exists(was)) { remove(is); move(was, is); } else if (!c.before.includes(e)) remove(is); // else it was not moved yet
    }
    if (c.data) restoreData();
    if (now && bad) writeJson(stateFile, { ...now, bad });
    remove(changeFile);
    tidy();
    return true;
  }

  return { app, state, newest, fetch: fetchParts, apply, keep, takeBack, unfinished: () => exists(changeFile) };
}

module.exports = { createUpdates, newer, SHELL, Stopped, TooOld };
