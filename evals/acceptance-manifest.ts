// The owner's acceptance tests and the capability inventory as data (ADR-0260, ADR-0261): loading, and the rules that keep
// both honest. Used by `npm run acceptance` (evals/acceptance.ts) and by test/unit/acceptance.test.ts, so a stale or
// flattering entry fails `npm run check` instead of waiting for a person to notice.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NATIVE_CASES } from "./benchmark/cases/index.ts";
import { LIVE_CASES } from "./benchmark/live.ts";
import { CATEGORY_IDS } from "./benchmark/categories.ts";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const TEST_STATUSES = ["passing-mocked", "partial-mocked", "pending"] as const;
export const LIVE_STATES = ["not-run", "partial", "failed", "verified"] as const;
export type TestStatus = (typeof TEST_STATUSES)[number];

export interface AcceptanceTest {
  id: number; name: string; asks: string; status: TestStatus; live: (typeof LIVE_STATES)[number]; owner: string;
  /** Native benchmark case ids (evals/benchmark/cases): run by `npm run acceptance`. */
  cases: string[];
  /** npm scripts of the offline suites that cover part of it (run by `npm run check`). */
  suites: string[];
  /** Unit test files that cover part of it (run by `npm test`). */
  units: string[];
  /** Live benchmark case ids (evals/benchmark/live.ts): read from docs/benchmark/live-results.json, never run here. */
  liveCases: string[];
  /** What no check covers. Never empty: a test with no honest limit has not been read closely. */
  gaps: string[];
}

export const CAPABILITY_STATUSES = ["fully-tested", "partially-verified", "experimental", "blocked", "planned"] as const;
export type CapabilityStatus = (typeof CAPABILITY_STATUSES)[number];

export interface Capability {
  id: string; area: string; name: string; status: CapabilityStatus;
  /** Source files or folders that implement it (must exist; must be empty for `planned`). */
  paths: string[];
  /** Checks that pass today: native benchmark case ids, npm scripts of offline suites, unit test files. */
  checks: { cases?: string[]; suites?: string[]; units?: string[]; live?: string[] };
  /** fully-tested only: what was seen working for real, with its date. */
  liveEvidence?: string;
  /** Open issue ids that limit it (E-nn rows of docs/engineering/ISSUES.md). */
  issues?: string[];
  /** blocked only: what it waits for. */
  blockedOn?: string;
  /** What is not verified or not built. Required for everything except fully-tested. */
  gaps?: string;
  /** Which thread or area builds or owns it when it is not done. */
  owner?: string;
}

const read = <T>(file: string): T => JSON.parse(fs.readFileSync(path.join(root, file), "utf8")) as T;
export const loadTests = (): AcceptanceTest[] => read<{ tests: AcceptanceTest[] }>("docs/acceptance/tests.json").tests;
export const loadCapabilities = (): { capabilities: Capability[]; updated: string; commit: string } => read("docs/capabilities.json");

const caseIds = new Set([...NATIVE_CASES.map((c) => c.id), ...LIVE_CASES.map((c) => c.id)]);
const scripts = (): Record<string, string> => (read<{ scripts: Record<string, string> }>("package.json")).scripts;
const exists = (p: string): boolean => fs.existsSync(path.join(root, p));

/** What was recorded for a live case. `passedOn`: the days (YYYY-MM-DD) it passed. */
export interface LiveOutcome { pass: boolean; passedOn?: string[] }
/** One good run on a pool of free models that refuses most calls is a sample, not a rate (E-1021). */
const VERIFIED_DAYS = 3;
const daysPassed = (o: LiveOutcome | undefined): number => new Set((o?.passedOn ?? []).filter((d) => /^20\d\d-\d\d-\d\d$/.test(d))).size;

/** The recorded live outcome of a live case: the record only counts for what it names. */
export function liveRecord(): Record<string, LiveOutcome> {
  const f = path.join(root, "docs/benchmark/live-results.json");
  return fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, "utf8")) as { cases: Record<string, LiveOutcome> }).cases : {};
}

function checkRefs(label: string, c: { cases?: string[]; suites?: string[]; units?: string[]; live?: string[] }, out: string[]): void {
  for (const id of c.cases ?? []) if (!NATIVE_CASES.some((n) => n.id === id)) out.push(`${label}: no benchmark case "${id}"`);
  for (const id of c.live ?? []) if (!LIVE_CASES.some((n) => n.id === id)) out.push(`${label}: no live case "${id}"`);
  for (const s of c.suites ?? []) if (!(s in scripts())) out.push(`${label}: no npm script "${s}"`);
  for (const u of c.units ?? []) if (!exists(u)) out.push(`${label}: no file ${u}`);
}

export function validateTests(tests: AcceptanceTest[], rec: Record<string, LiveOutcome> = liveRecord()): string[] {
  const out: string[] = [];
  if (tests.length !== 15 || tests.some((t, i) => t.id !== i + 1)) out.push("the manifest must hold the owner's 15 tests, numbered 1 to 15 in order");
  for (const t of tests) {
    const l = `test ${t.id} (${t.name})`;
    if (!TEST_STATUSES.includes(t.status)) out.push(`${l}: unknown status "${t.status}"`);
    if (!LIVE_STATES.includes(t.live)) out.push(`${l}: unknown live state "${t.live}"`);
    if (!t.asks || !t.owner) out.push(`${l}: asks and owner are required`);
    if (!t.gaps?.length) out.push(`${l}: gaps must say what no check covers`);
    checkRefs(l, { cases: t.cases, suites: t.suites, units: t.units, live: t.liveCases }, out);
    const checks = t.cases.length + t.suites.length + t.units.length;
    if (t.status === "pending" && t.cases.length) out.push(`${l}: pending but has benchmark cases; say what they cover and mark it partial-mocked`);
    if (t.status !== "pending" && !checks) out.push(`${l}: ${t.status} but no check is named`);
    if (t.status === "passing-mocked" && !t.cases.length) out.push(`${l}: passing-mocked needs at least one benchmark case that runs under npm run acceptance`);
    const done = t.liveCases.map((id) => rec[id]);
    if (t.live === "verified" && (!t.liveCases.length || done.some((d) => !d?.pass))) out.push(`${l}: live is "verified" but not every live case has a recorded pass`);
    else if (t.live === "verified" && done.some((d) => daysPassed(d) < VERIFIED_DAYS)) out.push(`${l}: live is "verified", but that needs every live case to have passed on three different days (\`passedOn\`); until then it is "partial"`);
    if (t.live === "failed" && !done.some((d) => d && !d.pass)) out.push(`${l}: live is "failed" but no live case has a recorded failure`);
    if (t.live === "not-run" && done.some((d) => d?.pass)) out.push(`${l}: live is "not-run" but a live case has a recorded pass; say "partial" or "verified"`);
  }
  return out;
}

export function validateCapabilities(caps: Capability[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const issuesFile = fs.readFileSync(path.join(root, "docs/engineering/ISSUES.md"), "utf8") + fs.readFileSync(path.join(root, "docs/engineering/ISSUES-closed.md"), "utf8");
  for (const c of caps) {
    const l = `capability ${c.id}`;
    if (seen.has(c.id)) out.push(`${l}: duplicate id`);
    seen.add(c.id);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(c.id)) out.push(`${l}: id must be kebab-case`);
    if (!CAPABILITY_STATUSES.includes(c.status)) out.push(`${l}: unknown status "${c.status}"`);
    if (!c.area || !c.name) out.push(`${l}: area and name are required`);
    for (const p of c.paths) if (!exists(p)) out.push(`${l}: path ${p} does not exist`);
    checkRefs(l, c.checks, out);
    for (const e of c.issues ?? []) if (!new RegExp(`\\b${e}\\b`).test(issuesFile)) out.push(`${l}: issue ${e} is in neither ISSUES.md nor ISSUES-closed.md`);
    const checks = (c.checks.cases?.length ?? 0) + (c.checks.suites?.length ?? 0) + (c.checks.units?.length ?? 0);
    if (c.status === "fully-tested") {
      if (!checks) out.push(`${l}: fully-tested needs a passing mocked check`);
      if (!c.liveEvidence) out.push(`${l}: fully-tested needs liveEvidence (what was seen working for real, and when)`);
      else {
        if (!/\b20\d\d-\d\d-\d\d\b/.test(c.liveEvidence)) out.push(`${l}: liveEvidence needs the date it was seen working (YYYY-MM-DD)`);
        const cited = [...c.liveEvidence.matchAll(/\b(docs\/[\w./-]+\.(?:md|json))/g)].map((m) => m[1]!);
        if (!cited.length) out.push(`${l}: liveEvidence must cite the record under docs/ that shows it`);
        for (const f of cited) if (!exists(f)) out.push(`${l}: liveEvidence cites ${f}, which does not exist`);
      }
      if (!c.paths.length) out.push(`${l}: fully-tested needs code paths`);
    }
    if (c.status === "partially-verified" && (!checks || !c.gaps)) out.push(`${l}: partially-verified needs a check and the gaps`);
    if (c.status === "experimental" && !c.gaps) out.push(`${l}: experimental needs the gaps`);
    if (c.status === "blocked" && !c.blockedOn) out.push(`${l}: blocked needs blockedOn`);
    if (c.status === "planned" && (c.paths.length || checks)) out.push(`${l}: planned means not built: no paths and no passing checks`);
    if ((c.status === "planned" || c.status === "blocked") && !c.owner && !c.blockedOn) out.push(`${l}: say who builds it or what blocks it`);
    if (c.status !== "fully-tested" && c.status !== "planned" && !c.gaps) out.push(`${l}: gaps are required below fully-tested`);
  }
  return out;
}

export { CATEGORY_IDS };
