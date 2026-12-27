// npm run live:verify [-- --quick] [--only id,id] [--url http://127.0.0.1:7700] [--limit-min 25] [--report]
//
// The live verification of a deploy (ADR-0288, docs/live-verification.md): run it on the owner's PC, with IMPEX running, after
// the deploy. It checks that the setup is right and then runs the three live acceptance tests of 2026-12-13 again against the
// RUNNING IMPEX on its real free models, and prints one pass/fail table. Exit code 1 when anything FAILED.
//
//   node-version   Node is 24.13 or newer
//   owner-emails   IMPEX_OWNER_EMAILS is set (E-131: "email me" needs it)
//   doctor         `npm run doctor` finds nothing broken
//   health         GET /health answers ok with at least one model provider
//   api            the token in .env is the running IMPEX's token; its autonomy and private routing
//   groq-private   the Groq key works and the running IMPEX counts Groq as a private route
//   live-research  acceptance test "research": cites the official schedule, no false contradiction
//   live-site      acceptance test 1 "one-shot website": builds, checks in a browser, keeps the wholesale form
//   live-notify    acceptance test 2 "proactive notification": a background goal ends and the owner is told the truth
//   live-goal      a long goal (ADR-0363): ten linked files over several work sessions. Only when it is named, it can take two hours
//                  (`--own --only live-goal` or `live-site`: in an IMPEX of its own, own-impex.ts, when the owner's takes orders only from him)
//
// What it changes: the notification test starts ONE small background goal on the running IMPEX (it writes one text file in
// IMPEX's workspace) and the owner's own channels get ONE notification. Nothing else is created, sent or paid; model calls
// are the free ones IMPEX already uses. `--quick` skips the three live tests (about a minute instead of up to an hour).
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { loadEnvFile } from "../src/config/env-file.ts";
import { loadStoredKeys } from "../src/config/keys.ts";
import { ConfigError, loadConfig, type Config } from "../src/config/index.ts";
import { isEntryPoint } from "../src/shared/entry.ts";
import {
  GOAL_TITLE, MIN_NODE, RESEARCH_REQUEST, SITE_REQUEST, apiFacts, ask, assessDoctor, assessNotification, assessResearch, assessSite, clip, currentLts,
  exitCode, fail, findFile, goalObjective, groqCheck, healthCheck, markdownTable, nodeCheck, ownerEmailsCheck, renderTable, scrub, skip,
  type Api, type ApiFacts, type DoctorRun, type GoalView, type NoteEntry, type Row, type Verdict,
} from "./live-verify-lib.ts";
import { startOwnImpex, type OwnImpex } from "./own-impex.ts";
import { assessCourse, COURSE_TITLE, courseObjective, foldersNamed, runLongGoal } from "./live-goal.ts";

export const CHECK_IDS = ["node-version", "owner-emails", "doctor", "health", "api", "groq-private", "live-research", "live-site", "live-notify", "live-goal"] as const;
type Id = (typeof CHECK_IDS)[number];

export interface Options { quick: boolean; only: Id[] | undefined; url: string | undefined; limitMin: number; report: boolean; own: boolean }

export function parseArgs(argv: string[]): Options {
  const at = (flag: string) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
  const onlyRaw = at("--only");
  const only = onlyRaw ? onlyRaw.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
  if (argv.includes("--only") && !only?.length) throw new Error(`--only needs at least one check. The checks are: ${CHECK_IDS.join(", ")}.`); // else nothing is checked and the exit code says success
  const unknown = only?.filter((s) => !(CHECK_IDS as readonly string[]).includes(s));
  if (unknown?.length) throw new Error(`Unknown check: ${unknown.join(", ")}. The checks are: ${CHECK_IDS.join(", ")}.`);
  for (const flag of ["--url", "--limit-min"]) {
    const value = at(flag);
    if (argv.includes(flag) && (!value || value.startsWith("--"))) throw new Error(`${flag} needs a value.`); // else the default is used without a word: this computer's copy, not the server's
  }
  const own = argv.includes("--own");
  if (own && (!["live-goal", "live-site"].includes(only?.join() ?? "") || argv.includes("--url") || argv.includes("--quick"))) throw new Error("--own goes only with --only live-goal or --only live-site, without --url and --quick: it starts an IMPEX of its own for that one test.");
  const limit = Number(at("--limit-min") ?? 25);
  if (!Number.isFinite(limit) || limit < 1 || limit > 120) throw new Error("--limit-min takes a number of minutes from 1 to 120.");
  return { quick: argv.includes("--quick"), only: only as Id[] | undefined, url: at("--url"), limitMin: limit, report: argv.includes("--report"), own };
}

/** `npm run doctor` as a child process, the way the owner would run it. */
export function runDoctor(root: string, timeoutMs = 180_000, args: string[] = ["src/cli/doctor.ts"]): Promise<DoctorRun> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: process.env });
    let out = "";
    child.stdout.on("data", (d: Buffer) => { out += d.toString("utf8"); });
    child.stderr.on("data", (d: Buffer) => { out += d.toString("utf8"); });
    const timer = setTimeout(() => {
      // Answers now: a program doctor started may hold its output open long after doctor itself is gone.
      child.kill("SIGKILL"); child.stdout.destroy(); child.stderr.destroy(); child.unref();
      resolve({ code: null, out, timedOut: true });
    }, timeoutMs);
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, out, timedOut: false }); });
    child.on("error", (e) => { clearTimeout(timer); resolve({ code: null, out: String(e.message) }); });
  });
}

async function fetchSchedule(): Promise<unknown> {
  try {
    const r = await fetch("https://raw.githubusercontent.com/nodejs/Release/main/schedule.json", { signal: AbortSignal.timeout(20_000) });
    return r.ok ? await r.json() : undefined;
  } catch { return undefined; }
}

/** The address as a saved report may show it: this computer's, never a server's (the report lands in the repository). */
export const shownBase = (base: string): string => (/^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(base) ? base : "another address (--url)");

/** The rows of a saved report without the server they were asked of: an error text repeats its name or number. */
export function withoutServer(text: string, base: string): string {
  if (shownBase(base) === base) return text;
  let host = "";
  try { host = new URL(base).hostname; } catch { /* not an address: only the text itself goes */ }
  return [base, host].filter(Boolean).reduce((t, x) => t.split(x).join("[server]"), text).replace(/\b(?!127\.)\d{1,3}(?:\.\d{1,3}){3}\b/g, "[address]");
}

/** What a test replaces: the clock of the notification wait, and where the official Node schedule comes from. */
export interface Deps { pollMs?: number; settleMs?: number; limitMs?: number; schedule?: () => Promise<unknown>; own?: (root: string) => Promise<OwnImpex>; log?: (line: string) => void }

export async function main(argv: string[] = process.argv.slice(2), deps: Deps = {}): Promise<number> {
  const log = deps.log ?? ((line: string) => console.log(line));
  const root = path.resolve(import.meta.dirname, "..");
  process.chdir(root);
  let opts: Options;
  try { opts = parseArgs(argv); } catch (e) { console.error((e as Error).message); return 2; }
  loadEnvFile(path.resolve(".env"));
  loadStoredKeys();

  let config: Config | undefined;
  let configProblem = "";
  try { config = loadConfig(process.env); } catch (e) { configProblem = e instanceof ConfigError ? e.message : String(e); }
  let own: OwnImpex | undefined;
  if (opts.own) {
    log("... an IMPEX of its own starts: no account, no key, none of your data");
    try { own = await (deps.own ?? startOwnImpex)(root); } catch (e) { console.error((e as Error).message); return 1; }
  }
  const base = own?.api.base ?? (opts.url ?? `http://127.0.0.1:${config?.apiPort ?? 7700}`).replace(/\/+$/, "");
  const api: Api = own?.api ?? { base, token: config?.secrets.apiToken ?? process.env.IMPEX_API_TOKEN };
  const limitMs = deps.limitMs ?? opts.limitMin * 60_000;
  let facts: ApiFacts | undefined;
  const results = new Map<Id, Verdict>();
  const live = (id: Id): Verdict | undefined => {
    if (opts.quick) return skip("--quick: the live tests were not run");
    const up = results.get("health"), auth = results.get("api");
    if (up && up.result !== "PASS") return skip("IMPEX is not answering (see health)");
    if (auth && auth.result !== "PASS") return skip("the running IMPEX did not take the token (see api)");
    if (!up || !auth) return skip(`needs the health and api checks (run with --only health,api,${id})`);
    if (facts?.looksOnly) return skip("this IMPEX takes orders only from its own window and the phone, not from a script (ADR-0408). The long goal and the website can run in an IMPEX of its own instead: --own --only live-goal (or live-site). To run it here: IMPEX_WINDOW_CHECK=off in .env and restart IMPEX, afterwards take the line out and restart again");
    return undefined;
  };

  const checks: Record<Id, { name: string; run: () => Promise<Verdict> }> = {
    "node-version": { name: "node-version", run: async () => nodeCheck() },
    "owner-emails": { name: "owner-emails", run: async () => (configProblem ? fail(`.env cannot be read as settings: ${clip(configProblem, 160)}`) : ownerEmailsCheck(process.env.IMPEX_OWNER_EMAILS)) },
    "doctor": { name: "doctor", run: async () => assessDoctor(await runDoctor(root)) },
    "health": { name: "health", run: () => healthCheck(api) },
    "api": { name: "api", run: async () => { const r = await apiFacts(api); facts = r.facts; return r.verdict; } },
    "groq-private": { name: "groq-private", run: () => groqCheck({ key: config?.secrets.groqApiKey, model: config?.groq.model ?? "openai/gpt-oss-20b", facts }) },
    "live-research": {
      name: "live: research",
      run: async () => {
        const gate = live("live-research"); if (gate) return gate;
        const [reply, schedule] = await Promise.all([ask(api, RESEARCH_REQUEST, limitMs), (deps.schedule ?? fetchSchedule)()]);
        return assessResearch(reply, currentLts(schedule, new Date()));
      },
    },
    "live-site": {
      name: "live: one-shot website",
      run: async () => {
        const gate = live("live-site"); if (gate) return gate;
        const ms = Math.max(limitMs, deps.limitMs ? 0 : 30 * 60_000);
        try { return assessSite(await ask(api, SITE_REQUEST, ms)); }
        catch (e) {
          if ((e as Error).name !== "TimeoutError") throw e;
          return fail(`no answer within ${Math.round(ms / 60_000)} minutes. IMPEX keeps working on it: its record will be the newest one in data/tasks.jsonl`);
        }
      },
    },
    "live-notify": {
      name: "live: notification",
      run: async () => {
        const gate = live("live-notify"); if (gate) return gate;
        // The notification history and the goal's file are read from this computer's disk.
        if (shownBase(base) !== base) return skip("run it on the computer that runs IMPEX: the notification history and the file are read from its disk");
        if (!config) return fail("the settings could not be read, so the notification history cannot be found");
        const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
        const file = `impex-live-verify-${stamp}.txt`;
        const headers = { authorization: `Bearer ${api.token}`, "content-type": "application/json" };
        const added = await fetch(`${base}/v1/manage`, { method: "POST", headers, body: JSON.stringify({ kind: "goal", action: "add", title: `${GOAL_TITLE} ${stamp}`, prompt: goalObjective(file), sessions: 3, hours: 1 }), signal: AbortSignal.timeout(30_000) });
        const said = (await added.json().catch(() => ({}))) as { text?: string; error?: string };
        const id = /\[([^\]]+)\]/.exec(said.text ?? "")?.[1];
        if (added.status !== 200 || !id || /^Already a goal/.test(said.text ?? "")) return fail(`the goal was not started: ${clip(said.error ?? said.text ?? `HTTP ${added.status}`, 140)}`);
        // The goal works in its own sessions; wait until it is done, failed, cancelled or blocked (it then needs the owner), or the time is up.
        const deadline = Date.now() + limitMs;
        let goal: GoalView | undefined;
        // The running IMPEX says where it keeps things: on a server it runs in a release folder, not in this one (E-1024).
        let folders = { workspace: path.join(root, "workspace"), data: config.dataDir };
        while (Date.now() < deadline) {
          const o = await fetch(`${base}/v1/overview`, { headers, signal: AbortSignal.timeout(30_000) }).then((r) => r.json()).catch(() => undefined) as { goals?: GoalView[]; folders?: Partial<typeof folders> } | undefined;
          folders = { ...folders, ...(typeof o?.folders?.workspace === "string" ? { workspace: o.folders.workspace } : {}), ...(typeof o?.folders?.data === "string" ? { data: o.folders.data } : {}) };
          goal = o?.goals?.find((g) => g.id === id);
          if (goal && goal.status !== "active") break;
          await new Promise((r) => setTimeout(r, deps.pollMs ?? 10_000));
        }
        if (!goal || goal.status === "active") {
          // Its own test goal must not keep working, or notify him, after this run has given up on it.
          const stopped = await fetch(`${base}/v1/manage`, { method: "POST", headers, body: JSON.stringify({ kind: "goal", action: "cancel", id }), signal: AbortSignal.timeout(30_000) }).then((r) => r.ok, () => false);
          return fail(`the goal was ${goal ? "still working" : "not in IMPEX's list"} after ${opts.limitMin} minutes (${stopped ? "it was cancelled" : "it could not be cancelled: cancel it in the window"})`);
        }
        // The courier writes its history a moment after the goal ends.
        await new Promise((r) => setTimeout(r, deps.settleMs ?? 15_000));
        let entries: NoteEntry[] = [];
        try { entries = (JSON.parse(fs.readFileSync(path.join(folders.data, "notify-history.json"), "utf8")) as { entries?: NoteEntry[] }).entries ?? []; } catch { /* no history: reported below */ }
        const hit = findFile(file, [folders.data, folders.workspace, root]);
        const within = (dir: string) => { const r = path.relative(dir, hit!); return r && !r.startsWith("..") && !path.isAbsolute(r) ? r : undefined; };
        return assessNotification(goal, entries, { found: Boolean(hit), ...(hit ? { where: within(root) ?? within(path.dirname(folders.workspace)) ?? "outside the IMPEX folder" } : {}) });
      },
    },
    "live-goal": {
      name: "live: a long goal",
      run: async () => {
        const gate = live("live-goal"); if (gate) return gate;
        if (shownBase(base) !== base) return skip("run it on the computer that runs IMPEX: the files are read from its disk");
        if (!config && !own) return fail("the settings could not be read, so the files cannot be found");
        const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14), folder = `coffee-course-${stamp}`;
        const done = await runLongGoal(api, { title: `${COURSE_TITLE} ${stamp}`, prompt: courseObjective(folder), limitMs: Math.max(limitMs, deps.limitMs ? 0 : 60 * 60_000), ...(deps.pollMs ? { pollMs: deps.pollMs } : {}) });
        return done.problem ? fail(done.problem) : assessCourse(done.goal, foldersNamed(folder, own ? ["data", "workspace"].map((d) => path.join(own.folder, "app", d)) : [...(done.roots ?? []), ...(config ? [config.dataDir] : []), path.join(root, "workspace")]));
      },
    },
  };

  const wanted = opts.only ?? CHECK_IDS.filter((id) => id !== "live-goal"); // up to two hours of model calls: only when it is asked for
  // health and api come first whenever a live test is wanted (api alone for the Groq check), whatever --only says: they need those answers.
  const liveWanted = wanted.some((w) => w.startsWith("live-"));
  const order = CHECK_IDS.filter((id) => wanted.includes(id) || (liveWanted && id === "health") || ((liveWanted || wanted.includes("groq-private")) && id === "api"));
  const rows: Row[] = [];
  for (const id of order) {
    const started = Date.now();
    log(`... ${checks[id].name}`);
    let v: Verdict;
    try { v = await checks[id].run(); } catch (e) { v = fail(`the check threw: ${clip(e instanceof Error ? e.message : String(e), 160)}`); }
    results.set(id, v);
    rows.push({ id, name: checks[id].name, result: v.result, evidence: clip(scrub(v.evidence), 400), seconds: Math.round((Date.now() - started) / 1000) });
  }
  if (own) {
    await own.stop();
    log(`... that IMPEX is stopped; its files and its log stay in ${own.folder}`);
  }

  log(`\nIMPEX live verification, ${new Date().toISOString()}, Node ${process.versions.node} (minimum ${MIN_NODE}), IMPEX at ${base}\n`);
  log(renderTable(rows));
  if (rows.some((r) => r.result === "UNJUDGED")) log("\n????  means the code could not judge it alone: read the evidence and decide.");
  if (opts.report) {
    const file = path.join(root, "docs", "evals", `live-verify-${new Date().toISOString().slice(0, 10)}.md`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `# Live verification ${new Date().toISOString()}\n\nNode ${process.versions.node}, IMPEX at ${shownBase(base)}. Written by \`npm run live:verify -- --report\`; every row is something observed on this machine.\n\n${withoutServer(markdownTable(rows), base)}\n`);
    log(`\nReport: ${file}`);
  }
  return exitCode(rows);
}

if (isEntryPoint(import.meta.url)) process.exitCode = await main();
