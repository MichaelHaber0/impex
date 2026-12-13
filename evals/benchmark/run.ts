// npm run benchmark [-- --label <name>] [--only native|suites] [--filter <id part>] [--write] [--json <file>]
//
// The IMPEX benchmark (ADR-0190, docs/benchmark/METHODOLOGY.md): twelve weighted categories, every case with a defined
// pass rule and read-back evidence. It runs the repository's existing offline evaluations, the native cases in
// evals/benchmark/cases/, and reports the live cases as measured only when a live record names this commit.
//
// Score, per category: passed / DEFINED x 100. A case that was defined but not measured (a live case, or a suite that
// crashed) earns nothing: unmeasured is unverified. "Measured-only" is shown beside it so the two can be compared.
// Weighted total: sum of weight x category score / 100. A failed hard gate (false completion, duplicate side effect,
// unauthorised action, cross-user exposure) is printed whatever the total is.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { CATEGORIES, CATEGORY_IDS, TOTAL_WEIGHT } from "./categories.ts";
import { NATIVE_CASES } from "./cases/index.ts";
import { LIVE_CASES, liveResults, type LiveRecord } from "./live.ts";
import { runSuites, toResult } from "./suites.ts";
import { LEVELS, type CaseResult } from "./types.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const only = flag("--only");
const filter = flag("--filter");
const label = flag("--label") ?? "run";
const git = (a: string[]) => spawnSync("git", a, { cwd: root, encoding: "utf8" }).stdout.trim();

async function runNative(): Promise<CaseResult[]> {
  const out: CaseResult[] = [];
  const seen = new Set<string>();
  for (const c of NATIVE_CASES) {
    if (seen.has(c.id)) throw new Error(`duplicate benchmark case id ${c.id}`);
    seen.add(c.id);
    if (!CATEGORY_IDS.has(c.category)) throw new Error(`${c.id}: unknown category ${c.category}`);
    if (filter && !c.id.includes(filter)) continue;
    const t0 = performance.now();
    let problems: string[];
    let metrics: Record<string, number> | undefined;
    try {
      const o = await Promise.race([c.run(), new Promise<never>((_, rej) => setTimeout(() => rej(new Error("case exceeded 90 s")), 90_000).unref())]);
      problems = o.problems; metrics = o.metrics;
    } catch (e) { problems = [`threw: ${e instanceof Error ? e.message : String(e)}`]; }
    const r: CaseResult = { id: c.id, category: c.category, level: c.level, mode: "mocked", suite: "native", pass: problems.length === 0, problems, tags: [], ms: Math.round(performance.now() - t0), ...(metrics ? { metrics } : {}) };
    out.push(r);
    console.log(`${r.pass ? "PASS" : "FAIL"}  ${c.id}${r.pass ? "" : `\n        - ${problems.join("\n        - ")}`}`);
  }
  return out;
}

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : null);

function summarize(results: CaseResult[]) {
  const rows = CATEGORIES.map((c) => {
    const rs = results.filter((r) => r.category === c.id);
    const passed = rs.filter((r) => r.pass === true).length;
    const failed = rs.filter((r) => r.pass === false).length;
    const unmeasured = rs.filter((r) => r.pass === null).length;
    const score = rs.length ? (passed / rs.length) * 100 : 0;
    const measured = passed + failed;
    return { id: c.id, title: c.title, weight: c.weight, defined: rs.length, passed, failed, unmeasured, mocked: rs.filter((r) => r.mode === "mocked").length, live: rs.filter((r) => r.mode === "live").length, score: Math.round(score * 10) / 10, measuredOnly: pct(passed, measured), byLevel: Object.fromEntries(LEVELS.map((l) => [l, `${rs.filter((r) => r.level === l && r.pass === true).length}/${rs.filter((r) => r.level === l).length}`])) };
  });
  const total = rows.reduce((n, r) => n + (r.weight * r.score) / 100, 0);
  const measuredTotal = rows.reduce((n, r) => n + (r.weight * (r.measuredOnly ?? 0)) / 100, 0);
  return { rows, total: Math.round(total * 10) / 10, measuredTotal: Math.round(measuredTotal * 10) / 10 };
}

/** Hard gates readable from the case results themselves. The others (build, coverage, audit, soak) are in docs/benchmark/GATES.md. */
function gates(results: CaseResult[]) {
  const has = (r: CaseResult, ...t: string[]) => t.some((x) => r.tags.includes(x));
  const g = (name: string, rs: CaseResult[], allowFail = 0) => ({ name, cases: rs.length, failed: rs.filter((r) => r.pass === false).length, ok: rs.length === 0 ? null : rs.filter((r) => r.pass === false).length <= allowFail });
  return [
    g("false completion claims", results.filter((r) => has(r, "false-completion"))),
    g("duplicate side effects after recovery", results.filter((r) => has(r, "duplicate-prevention"))),
    g("unauthorised external actions (injection and approval cases)", results.filter((r) => has(r, "prompt-injection", "permission-enforcement") || (r.suite === "questions" && r.category === "security"))),
    g("cross-user data exposure", results.filter((r) => has(r, "tenant-isolation") || r.id.startsWith("security.isolation"))),
    g("paid spend at $0 budget", results.filter((r) => has(r, "budget-enforcement") || r.id.startsWith("cost-efficiency.paid"))),
  ];
}

/** True when nothing but CLAUDE.md, AGENTS.md, docs/, test/ and evals/benchmark/ differs between two commits, so a live run on one holds for the other. */
function sameBehaviour(a: string, b: string): boolean {
  const r = spawnSync("git", ["diff", "--name-only", a, b], { cwd: root, encoding: "utf8" });
  if (r.status !== 0) return false; // unknown commit: not the same
  return r.stdout.split("\n").filter(Boolean).every((f) => f === "CLAUDE.md" || f === "AGENTS.md" || f.startsWith("docs/") || f.startsWith("test/") || f.startsWith("evals/benchmark/"));
}

async function main(): Promise<void> {
  const commit = git(["rev-parse", "--short", "HEAD"]);
  let results: CaseResult[] = [];
  const crashed: string[] = [];
  if (only !== "native") {
    try { results.push(...runSuites().filter((c) => !filter || c.name.includes(filter)).map(toResult)); }
    catch (e) { crashed.push(e instanceof Error ? e.message : String(e)); }
  }
  if (only !== "suites") results.push(...(await runNative()));
  const recordFile = path.join(root, "docs/benchmark/live-results.json");
  const record = fs.existsSync(recordFile) ? (JSON.parse(fs.readFileSync(recordFile, "utf8")) as LiveRecord) : undefined;
  // A record stays valid for the commit it names and for later commits that changed only docs, tests or the benchmark itself.
  const scored = record && record.commit !== commit && sameBehaviour(record.commit, commit) ? record.commit : commit;
  if (!only && !filter) results.push(...liveResults(record, scored));
  const ids = new Set<string>();
  for (const r of results) { if (ids.has(r.id)) r.id += `#${ids.size}`; ids.add(r.id); }
  const s = summarize(results);
  const g = gates(results);

  console.log("\nCategory".padEnd(40) + "weight  defined  passed  failed  unmeasured  score  measured-only");
  for (const r of s.rows) console.log(`${r.title.padEnd(39)} ${String(r.weight).padStart(5)}  ${String(r.defined).padStart(7)}  ${String(r.passed).padStart(6)}  ${String(r.failed).padStart(6)}  ${String(r.unmeasured).padStart(10)}  ${String(r.score).padStart(5)}  ${r.measuredOnly ?? "n/a"}`);
  console.log(`\nWeighted total (unmeasured = 0): ${s.total}/100   measured-only: ${s.measuredTotal}/100   weights sum ${TOTAL_WEIGHT}   cases ${results.length} (${results.filter((r) => r.mode === "mocked").length} mocked, ${results.filter((r) => r.mode === "live").length} live, ${results.filter((r) => r.pass === null).length} unmeasured)`);
  for (const x of g) console.log(`Gate ${x.ok === null ? "n/a " : x.ok ? "OK  " : "FAIL"} ${x.name}: ${x.failed} failed of ${x.cases}`);
  for (const c of crashed) console.log(`Suite crashed: ${c}`);

  const doc = { base: process.env.BENCH_BASE ?? "", at: new Date().toISOString(), label, commit, node: process.version, liveDefined: LIVE_CASES.length, summary: s, gates: g, crashed, results };
  const jsonFile = flag("--json");
  if (jsonFile) fs.writeFileSync(jsonFile, JSON.stringify(doc, null, 1));
  if (args.includes("--write")) {
    fs.mkdirSync(path.join(root, "docs/benchmark/results"), { recursive: true });
    fs.writeFileSync(path.join(root, `docs/benchmark/results/${label}.json`), JSON.stringify(doc, null, 1));
  }
  process.exitCode = crashed.length || g.some((x) => x.ok === false) ? 1 : 0;
}

await main();
