// T3 Code inside IMPEX (ADR-0491): which release of T3 Code IMPEX fetches, and how it gets onto this computer.
// T3 Code (github.com/pingdotgg/t3code, MIT) is the work of T3 Tools Inc.; IMPEX is not affiliated with it. IMPEX ships none of it: on the
// first use it downloads T3 Code's own unchanged release from T3 Code's own GitHub releases.
//   - One version is named here, with the SHA-256 of each of its archives. What does not have these bytes is never unpacked or run:
//     the release's own SHA256SUMS lies beside the archive, so whoever could swap the one could swap the other.
//   - A newer T3 Code comes with a newer IMPEX: change `version` and the five lines below it, from that release's SHA256SUMS.
// No Electron in here: the tests and scripts/check-t3code.ts read it too.
"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const RELEASE = Object.freeze({
  version: "0.1.18",
  base: "https://github.com/pingdotgg/t3code/releases/download",
  archives: Object.freeze({
    "darwin-arm64": { ext: "tar.gz", bytes: 163_611_226, sha256: "87f84d2fcce6ddc3bada3373bb32fac216892310a6b7e8891f6f2cbe4090f26d" },
    "linux-arm64": { ext: "tar.gz", bytes: 181_999_740, sha256: "2ca70437fa3e5ab01db0c9f97a8d4a8e9cd5f774815522816536f1ba6ed09bb5" },
    "linux-x64": { ext: "tar.gz", bytes: 197_752_910, sha256: "f0e117ca1fd9319a6161db432f99db7f51ef26d59e1efdb5dd3001eab97f75b2" },
    "win32-arm64": { ext: "zip", bytes: 169_243_865, sha256: "693bcf25cdf7d3f2ca878502598c78e4ce07a031e600dcc65b7628e1868a39db" },
    "win32-x64": { ext: "zip", bytes: 197_721_282, sha256: "beb0551cc980ea54c04901d3f4266510efa307d27b03fd7f8048a7a41784d26e" },
  }),
});

/** The archive for this kind of computer, or undefined: T3 Code has none for a Mac with an Intel chip. */
function archiveOf(platform = process.platform, arch = process.arch, release = RELEASE) {
  const entry = release.archives[`${platform}-${arch}`];
  if (!entry) return undefined;
  const file = `t3-${release.version}-${platform}-${arch}.${entry.ext}`;
  return { file, url: `${release.base}/v${release.version}/${file}`, bytes: entry.bytes, sha256: entry.sha256 };
}

const versionsDir = (home) => path.join(home, "runtime", "versions"); // where T3 Code's own launcher keeps them
const versionDir = (home, release = RELEASE) => path.join(versionsDir(home), release.version);
const executableIn = (dir, platform = process.platform) => path.join(dir, platform === "win32" ? "t3.exe" : "t3");

/** The program of the named version when it is completely there, else "". */
function installed(home, platform = process.platform, release = RELEASE) {
  const dir = versionDir(home, release);
  try {
    const exe = executableIn(dir, platform);
    return fs.readFileSync(path.join(dir, ".install-complete"), "utf8").trim() === release.version && fs.statSync(exe).isFile() ? exe : "";
  } catch {
    return "";
  }
}

/** Writes the answer's body to `file`, never more than `most` bytes; resolves to its SHA-256. `progress(bytes)` while it runs. */
async function save(body, file, most, progress = () => {}) {
  const hash = crypto.createHash("sha256");
  const out = fs.openSync(file, "w");
  let got = 0;
  try {
    for await (const chunk of body) {
      got += chunk.byteLength;
      if (got > most) throw new Error("The download is larger than T3 Code's release.");
      hash.update(chunk);
      fs.writeSync(out, chunk);
      progress(got);
    }
  } finally {
    fs.closeSync(out);
  }
  return hash.digest("hex");
}

/** Windows' own tar reads a zip; one of Git for Windows on the PATH does not. */
function unpack(file, into, platform = process.platform, env = process.env) {
  const tar = platform === "win32" ? path.join(env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar";
  const done = spawnSync(tar, ["-xf", file, "-C", into, "--strip-components=1"], { stdio: "ignore", windowsHide: true });
  if (done.status !== 0) throw new Error("T3 Code's download could not be unpacked.");
}

/** Does the unpacked program start and name the version that was asked for? */
function answers(exe, version) {
  const said = spawnSync(exe, ["--version"], { encoding: "utf8", timeout: 60_000, windowsHide: true, killSignal: "SIGKILL" });
  return said.status === 0 && `${said.stdout}`.includes(version);
}

/**
 * Makes sure the named T3 Code is on this computer and resolves to its program. The download is checked against the SHA-256 written above
 * before anything of it is unpacked; a half-made folder is never taken for an installed one; older versions are removed afterwards.
 * Throws with words a person can read.
 */
async function install({ home, platform = process.platform, arch = process.arch, release = RELEASE, fetch = globalThis.fetch, extract = unpack, validate = answers, progress = () => {} }) {
  const ready = installed(home, platform, release);
  if (ready) return ready;
  const archive = archiveOf(platform, arch, release);
  if (!archive) throw new Error(platform === "darwin" ? "T3 Code has no version for a Mac with an Intel chip." : "T3 Code has no version for this kind of computer.");
  const dir = versionDir(home, release);
  fs.mkdirSync(versionsDir(home), { recursive: true });
  const staging = fs.mkdtempSync(`${dir}.staging-`);
  try {
    const file = path.join(staging, archive.file);
    let answer;
    try { answer = await fetch(archive.url, { redirect: "follow" }); } catch { throw new Error("T3 Code could not be downloaded. Check the internet connection."); }
    if (!answer.ok || !answer.body) throw new Error(`T3 Code could not be downloaded (GitHub answered ${answer.status}).`);
    let sum;
    try { sum = await save(answer.body, file, archive.bytes, (got) => progress(got, archive.bytes)); }
    catch (error) { throw new Error(/larger/.test(error.message) ? error.message : "T3 Code's download broke off. Check the internet connection and the free space on the disk."); }
    if (sum !== archive.sha256) throw new Error("The download is not T3 Code's release (its checksum is wrong). Nothing of it was used.");
    extract(file, staging, platform);
    fs.rmSync(file, { force: true });
    if (!validate(executableIn(staging, platform), release.version)) throw new Error("The downloaded T3 Code does not start on this computer.");
    fs.writeFileSync(path.join(staging, ".install-complete"), `${release.version}\n`);
    fs.rmSync(dir, { recursive: true, force: true }); // a half-made one
    fs.renameSync(staging, dir);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
  tidy(home, release);
  return executableIn(dir, platform);
}

/** Older versions and what a cut-off install left: each is half a gigabyte. */
function tidy(home, release = RELEASE) {
  try {
    for (const name of fs.readdirSync(versionsDir(home))) {
      if (name !== release.version) fs.rmSync(path.join(versionsDir(home), name), { recursive: true, force: true });
    }
  } catch { /* nothing there */ }
}

module.exports = { RELEASE, archiveOf, versionDir, executableIn, installed, install, save };
