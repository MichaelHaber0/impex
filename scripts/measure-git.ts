// E-132: how long one small git round trip takes on THIS machine, with the user's own git settings and without them.
//   node scripts/measure-git.ts
// Builds a throwaway repository in the temp folder (init, commit, clone, push, pull) three times each way and prints the
// median seconds, then the settings that are in effect (names and values of git's own config, no credentials).
// On the owner's PC three git-heavy executive tests took 52-58 s each against 3.5-5.3 s on CI (E-132): if "with your
// settings" is many times slower than "without", the cause is a git setting (the list shows which); if both are slow, it is
// the disk or a scanner on the temp folder, and the fix is a scan exclusion or another temp folder (set TEMP).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function trip(env: NodeJS.ProcessEnv): number {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-git-measure-"));
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env, stdio: "pipe", encoding: "utf8" });
  const started = performance.now();
  try {
    const origin = path.join(dir, "origin.git"), work = path.join(dir, "work"), clone = path.join(dir, "clone");
    git(dir, "init", "--quiet", "--bare", "-b", "main", origin);
    git(dir, "clone", "--quiet", origin, work);
    fs.writeFileSync(path.join(work, "a.txt"), "1");
    git(work, "add", "a.txt");
    git(work, "commit", "--quiet", "-m", "one");
    git(work, "push", "--quiet", "origin", "HEAD:main");
    git(dir, "clone", "--quiet", origin, clone);
    fs.writeFileSync(path.join(work, "a.txt"), "2");
    git(work, "commit", "--quiet", "-am", "two");
    git(work, "push", "--quiet", "origin", "HEAD:main");
    git(clone, "pull", "--ff-only", "--quiet");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return (performance.now() - started) / 1000;
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const author = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid", GIT_TERMINAL_PROMPT: "0" };
const home = fs.mkdtempSync(path.join(os.tmpdir(), "impex-git-home-"));
const clean = { ...process.env, ...author, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, ".config"), GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(home, ".gitconfig") };

const mine = [1, 2, 3].map(() => trip({ ...process.env, ...author }));
const without = [1, 2, 3].map(() => trip(clean));
fs.rmSync(home, { recursive: true, force: true });
console.log(`git ${execFileSync("git", ["--version"], { encoding: "utf8" }).trim()} on ${process.platform}, temp folder ${os.tmpdir()}`);
console.log(`with your git settings:    ${median(mine).toFixed(1)} s (runs: ${mine.map((x) => x.toFixed(1)).join(", ")})`);
console.log(`without them (isolated):   ${median(without).toFixed(1)} s (runs: ${without.map((x) => x.toFixed(1)).join(", ")})`);
console.log(median(mine) > 3 * median(without) && median(mine) - median(without) > 2 ? "=> a git setting of yours slows git down; see the list below." : "=> your git settings are not the cause.");
try {
  const rows = execFileSync("git", ["config", "--show-scope", "--show-origin", "--list"], { encoding: "utf8", cwd: os.tmpdir() }).split(/\r?\n/)
    .filter((l) => /^(global|system)\b/.test(l) && /fsmonitor|untrackedcache|gc\.|maintenance|fscache|credential\.helper|core\.(preloadindex|autocrlf|symlinks)|safecrlf|protocol|hooksPath|trace2|index\./i.test(l) && !/\b(token|password|secret)\b/i.test(l))
    // A credential helper or protocol line can carry a key or a URL with a login: name and scope only, never the value.
    .map((l) => (/\b(credential|protocol)\./i.test(l) ? l.replace(/=.*$/, "=<value hidden>") : l));
  console.log(rows.length ? `Settings that can matter:\n  ${rows.join("\n  ")}` : "No git setting of the usual suspects is set.");
} catch { console.log("Could not read git's settings."); }
