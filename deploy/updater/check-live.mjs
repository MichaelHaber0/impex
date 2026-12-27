// Asks before a merge what the server's updater asks after it (ADR-0409): would it take the commits that deploy/live.json names now?
// Runs in live.yml on GitHub's merge commit of a pull request, whose first parent is main, as in the real merge.
// It cannot know what main will be later: a pull request merged after main moved needs this check again (`main` is asked as it is then).
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { judgeRun, notHeld, parseLive } from "./impex-updater.mjs";

const FILE = "deploy/live.json";

/** The reasons why the server would refuse or wait; none when the pull request does not change live.json. */
export async function checkLive({ git, api, repository, pull, change = "HEAD", main = `${change}^1` }) {
  const read = async (at, file) => { try { return await git("show", `${at}:${file}`); } catch { return "{}"; } };
  const text = await read(change, FILE), was = await read(`${change}^1`, FILE);
  if (text === was) return [];
  if (text === "{}") return [`${FILE} is gone or empty (the server would do nothing any more)`];
  let before = {};
  try { before = JSON.parse(was); } catch { /* main holds a broken one, and this may be its repair */ }
  // The installed updater reads the file first, also when the change brings a new one: it must know every name.
  const cfg = JSON.parse(await git("show", `${before.updater?.commit ?? `${change}^1`}:deploy/updater/server.json`));
  let live;
  try { live = parseLive(text, Object.keys(cfg.targets)); } catch (e) { return [`${e.message} (the server would refuse the whole file)`]; }
  const bad = [], asked = new Map();
  if (!String((await api(`/repos/${repository}/pulls/${pull}`)).title).includes("[live]")) bad.push("the title of the pull request does not say [live]");
  for (const [name, want] of Object.entries(live)) {
    if (want.hands || want.commit === before[name]?.commit) continue;
    if (!asked.has(want.commit)) asked.set(want.commit, await why(want.commit));
    for (const w of asked.get(want.commit)) bad.push(`${name}: ${w}`);
  }
  return bad;

  async function why(commit) {
    const short = commit.slice(0, 8), out = [];
    try { await git("merge-base", "--is-ancestor", commit, change); } catch { return [`${short} is not part of this pull request or of main`]; }
    let pushed = false;
    for (const w of cfg.workflows) {
      const { workflow_runs: runs = [] } = await api(`/repos/${repository}/actions/workflows/${w.file}/runs?head_sha=${commit}&per_page=50`);
      try { if (judgeRun(runs, w, repository)?.event === "push" && w.always) pushed = true; } catch (e) { out.push(`${short}: ${e.message}`); }
    }
    if (pushed) return out;
    const missing = await notHeld(git, commit, main);
    // A way back: the server takes a commit again that was live there. From here only seen as "main named it before".
    const named = missing.length && (await git("log", "--first-parent", "--format=%H", `-S${commit}`, `${change}^1`, "--", FILE)).trim();
    if (missing.length && !named) out.push(`${short} does not hold main (${missing.length} files, first ${missing[0]}): merge main into it, wait for its checks, name the new commit`);
    return out;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_REPOSITORY: repository, PULL: pull, GITHUB_TOKEN: token } = process.env;
  const git = async (...a) => execFileSync("git", a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
  const api = async (p) => {
    const r = await fetch(`https://api.github.com${p}`, { headers: { accept: "application/vnd.github+json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`GitHub answered ${r.status} for ${p.split("?")[0]}`);
    return r.json();
  };
  const bad = await checkLive({ git, api, repository, pull, main: "origin/main" });
  for (const b of bad) console.log(`::error file=${FILE}::${b}`);
  if (bad.length) process.exitCode = 1; else console.log("The server would take this, if it is merged with a merge commit (not squashed, not rebased) before main moves.");
}
