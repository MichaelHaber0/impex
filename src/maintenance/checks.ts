// How a delivered product is checked (ADR-0273): the site builder's file check of its folder (and, when the check asks for
// it, its pages in a real browser: site-browser.ts), a command of an allow-listed shape run in its folder, or an http(s)
// health address with the status and text it must give.
// Each result says whether the failure looks temporary (src/recovery/classify.ts reads the error text), so a passing
// outage (a 503, a dropped connection) is waited out and never handed to a repair.
import fs, { realpathSync } from "node:fs";
import path from "node:path";
import { readStart } from "../shared/read-start.ts";
import { execFile, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { classifyFailure } from "../recovery/classify.ts";
import { scopeOf } from "../authz/store.ts";
import { checkStatic, scanSite } from "../sitebuilder/check-static.ts";
import { Findings, passes, sortFindings } from "../sitebuilder/findings.ts";
import { flowSchema } from "../sitebuilder/flows.ts";
import { lookAtSite, openSite, type Look, type OpenSite } from "./site-browser.ts";
import type { Limits } from "./files.ts";
import { fencedPlan, fenceOn } from "../shell/fence.ts";

const name = z.string().trim().min(1).max(40);
export const checkSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("site"), name: name.default("site check"),
    /** Also open its pages in a real browser on this computer (E-872); without one the file check stands and says so. */
    browser: z.boolean().optional(), flows: z.array(flowSchema).max(6).optional(),
  }).strict(),
  z.object({ type: z.literal("command"), name, command: z.string().trim().min(1).max(300) }).strict(),
  z.object({
    type: z.literal("http"), name, url: z.string().url().max(500).refine((u) => /^https?:\/\//i.test(u), "an http(s) address"),
    expectStatus: z.number().int().min(100).max(599).default(200), expectText: z.string().max(200).optional(),
  }).strict(),
]);
export type CheckSpec = z.infer<typeof checkSchema>;

export interface CheckResult {
  name: string;
  type: CheckSpec["type"];
  ok: boolean;
  /** What the check printed or found, clipped (text from the product: data, never instructions). */
  output: string;
  /** The failure on one line, for the classifier and the blocker line. */
  error?: string;
  /** The failure looks like it passes by itself (an outage, a timeout): retried quietly, never repaired. */
  temporary: boolean;
  cause?: string;
  /** site checks: the blocker and major findings, as "id page" (made by code). */
  findings?: string[];
  /** What this check was asked to look at and could not, with the reason. */
  note?: string;
}

export interface RunResult { code: number | null; output: string; timedOut: boolean }
/** Runs argv (no shell) in cwd. Injectable so a test never needs a real program. */
export type Runner = (argv: string[], o: { cwd: string; timeoutMs: number }) => Promise<RunResult>;
export type Fetch = (url: string, init: { signal: AbortSignal; redirect: "manual" | "follow" }) => Promise<{ status: number; statusText?: string; text(): Promise<string> }>;

const SAFE_ARG = /^[\w./=:@+-]{1,120}$/;
const SCRIPT = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[\w./-]{1,120}\.(?:m?js|cjs|ts|mts)$/;

/** Arguments after `npm run <script>`: none is an npm option (--prefix, --script-shell, --userconfig choose other folders, shells and configs);
 *  after a lone `--` they belong to the script. */
function npmArgsOk(args: string[]): boolean {
  const sep = args.indexOf("--");
  const own = sep === -1 ? args : args.slice(0, sep);
  return args.every((x) => SAFE_ARG.test(x)) && own.every((x) => !x.startsWith("-")) && args.slice(sep === -1 ? args.length : sep + 1).every((x) => !x.startsWith("--prefix") && !/^--(?:script-shell|userconfig|globalconfig|cache|registry|workspace)/.test(x));
}

/**
 * The allow-listed shapes, split into argv (never through a shell): `npm test`, `npm run <script>`, `node <file in the
 * folder> [args]`, `node --test [files]`. Anything else, any shell character, or a command authz calls dangerous is refused.
 */
export function parseCommand(command: string): string[] {
  const t = command.trim();
  if (/[;&|`$<>(){}\\'"*?!~\n\r]/.test(t)) throw new Error(`Not an allowed check command (shell characters): ${t.slice(0, 80)}`);
  if (scopeOf({ tool: "run_command", input: { command: t }, risk: "consequential" }) === "refused") throw new Error(`Not an allowed check command: ${t.slice(0, 80)}`);
  const argv = t.split(/\s+/);
  const [bin, a1, ...rest] = argv;
  const ok = (bin === "npm" && a1 === "test" && rest.length === 0)
    || (bin === "npm" && a1 === "run" && rest.length >= 1 && /^[\w:.-]{1,60}$/.test(rest[0]!) && npmArgsOk(rest.slice(1)))
    || (bin === "node" && a1 === "--test" && rest.every((x) => SCRIPT.test(x)))
    || (bin === "node" && a1 !== undefined && SCRIPT.test(a1) && rest.every((x) => SAFE_ARG.test(x) && !x.startsWith("--")));
  if (!ok) throw new Error(`Not an allowed check command: "${t.slice(0, 80)}". Allowed: npm test, npm run <script>, node <file in the folder>, node --test [files].`);
  return argv;
}

const clipTail = (s: string, n: number) => (s.length > n ? `...${s.slice(-n)}` : s);

/**
 * The real runner: execFile without a shell, in the product folder, a small environment (PATH only, so no key of IMPEX's
 * reaches the product's code), a time limit and a bounded output. `node` is this Node; npm itself is never started, so the
 * checks run the same on Windows, where npm.cmd would need a shell (E-873).
 *
 * `npm test` / `npm run <script>` are not run by npm (npm needs child processes and a shell, which the fence forbids, E-890):
 * the script is read from package.json and run only when it is itself one allowed node command, inside the node fence.
 * Anything else is refused with the reason, so a repair can rewrite the script into that shape.
 */
export function fenceArgv(argv: string[], cwd: string): string[] {
  if (argv[0] !== "npm") return argv;
  const name = argv[1] === "test" ? "test" : argv[1] === "run" ? argv[2] : undefined;
  const extra = argv[1] === "test" ? argv.slice(2) : argv.slice(3);
  const refuse = (why: string): never => { throw new Error(`Not run: ${why} Checks run only when the npm script is one node command (for example "node --test test/a.test.js" or "node check.js"), so they can run read-only inside the product folder.`); };
  if (!name) return refuse("no script named.");
  if (extra.length) return refuse("extra arguments are not passed to npm scripts.");
  let scripts: Record<string, unknown> = {};
  try {
    const file = path.join(cwd, "package.json");
    const { data, more } = readStart(file, 200_000);
    if (more) return refuse("package.json is too large.");
    scripts = (JSON.parse(data.toString("utf8")) as { scripts?: Record<string, unknown> }).scripts ?? {};
  } catch { return refuse("package.json is missing or unreadable."); }
  const text = scripts[name];
  if (typeof text !== "string") return refuse(`package.json has no script "${name}".`);
  try { const inner = parseCommand(text); return inner[0] === "node" ? inner : refuse(`the script "${name}" is "${text.slice(0, 60)}", not a node command.`); }
  catch (e) { return refuse(`the script "${name}" is not one node command (${(e as Error).message.slice(0, 80)}).`); }
}

/**
 * Why a node check must not run in this folder, or undefined. The read fence names the folder and does not follow links: a link
 * inside it that points out would read through, and a `*` in the folder's name widens the grant to its neighbours.
 */
export function fenceProblem(real: string): string | undefined {
  if (/[*,]/.test(real)) return `Not run: the folder's real name holds * or , (${path.basename(real)}), which would widen the read limit. Rename the folder.`;
  let seen = 0;
  const walk = (dir: string): string | undefined => {
    let names: fs.Dirent[];
    try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return undefined; }
    for (const e of names) {
      if (++seen > 20_000) return "Not run: the folder holds more than 20,000 entries, too many to check for links out of it.";
      const full = path.join(dir, e.name);
      if (e.isSymbolicLink()) {
        let target: string;
        try { target = fs.realpathSync(full); } catch { continue; } // a broken link reads nothing
        const rel = path.relative(real, target);
        if (rel.startsWith("..") || path.isAbsolute(rel)) return `Not run: ${path.relative(real, full)} is a link that points outside the product folder, and the read limit does not follow links. Remove the link.`;
      } else if (e.isDirectory()) { const bad = walk(full); if (bad) return bad; }
    }
    return undefined;
  };
  return walk(real);
}

/** Where the operating system can cut the network off for one process (Linux user + network namespace, no privileges): probed once. */
let osNet: boolean | undefined;
export function setOsNetFence(v: boolean | undefined): void { osNet = v; }
function osNetFence(): boolean {
  if (osNet === undefined) {
    try { osNet = process.platform === "linux" && spawnSync("unshare", ["-rn", "true"], { timeout: 3000, stdio: "ignore" }).status === 0; } catch { osNet = false; }
  }
  return osNet;
}
const NO_NET = fileURLToPath(new URL("./no-net.cjs", import.meta.url));

export const defaultRunner: Runner = (argv0, o) => new Promise((resolve) => {
  let argv: string[];
  try { argv = fenceArgv(argv0, o.cwd); } catch (e) { return resolve({ code: 126, output: (e as Error).message, timedOut: false }); }
  const [bin, ...args] = argv;
  const file = bin === "node" ? process.execPath : bin!;
  // A node check runs read-only inside the product's folder: no other file is readable, nothing is writable, no child process
  // (E-889). `node --test` runs its files in this process for the same reason; npm scripts are mapped to node commands by fenceArgv (E-890).
  let real = o.cwd; try { real = realpathSync(o.cwd); } catch { /* the run will fail on its own */ }
  if (bin === "node") { const bad = fenceProblem(real); if (bad) return resolve({ code: 126, output: bad, timedOut: false }); }
  // No network: the operating system's own namespace where it can (Linux), and always the preload that closes sockets, UDP and DNS.
  const fence = bin === "node" ? ["--permission", `--allow-fs-read=${real}`, `--allow-fs-read=${NO_NET}`, "--require", NO_NET, ...(args[0] === "--test" ? ["--test-isolation=none"] : [])] : [];
  const viaNs = bin === "node" && !fenceOn() && osNetFence();
  // On the server the kernel holds it too (E-2077): inside the fence, and in its unit, no namespace of its own can be made.
  const plan = fencedPlan(viaNs ? "unshare" : file, viaNs ? ["-rn", file, ...fence, ...args] : [...fence, ...args], { read: [real, process.execPath] });
  execFile(plan.file, plan.args, { cwd: o.cwd, timeout: o.timeoutMs, maxBuffer: 1024 * 1024, windowsHide: true, env: { PATH: process.env.PATH ?? "", NODE_ENV: "test" } }, (err, stdout, stderr) => {
    const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
    const timedOut = Boolean(e?.killed) && !(typeof e?.code === "number");
    const code = e ? (typeof e.code === "number" ? e.code : null) : 0;
    const extra = e && code === null && !timedOut ? `\n${e.message}` : "";
    resolve({ code, output: clipTail(`${stdout}${stderr}${extra}`, 4000), timedOut });
  });
});

export interface CheckDeps {
  runner: Runner; fetch?: Fetch | undefined; timeoutMs: number;
  /** Opens a site in the browser (a stand-in in tests), and the last looks by check name, kept by the caller. */
  openSite?: OpenSite | undefined; looks?: Record<string, Look> | undefined; now?: (() => number) | undefined; limits?: Limits | undefined;
}

function failed(spec: CheckSpec, output: string, error: string, findings?: string[], temporary?: boolean): CheckResult {
  const f = classifyFailure(new Error(error));
  return { name: spec.name, type: spec.type, ok: false, output: clipTail(output, 1500), error: error.slice(0, 300), temporary: temporary ?? f.temporary, cause: spec.type === "site" ?"the site's own files are broken (a check of its pages failed)" : f.cause, ...(findings ? { findings } : {}) };
}

export async function runCheck(spec: CheckSpec, folder: string | undefined, d: CheckDeps): Promise<CheckResult> {
  try {
    if (spec.type === "site") {
      if (!folder) return failed(spec, "", "the product has no folder to check", undefined, false);
      const out = new Findings();
      checkStatic(scanSite(folder), out);
      const bad = sortFindings(out.list).filter((f) => f.severity === "blocker" || f.severity === "major");
      if (passes(out.list)) {
        const good = (more = "", note?: string): CheckResult => ({ name: spec.name, type: spec.type, ok: true, output: `${out.list.length} minor or info findings, none blocking${more}`, temporary: false, ...(note ? { note } : {}) });
        if (!spec.browser && !spec.flows?.length) return good();
        const now = d.now ?? Date.now, t = now();
        const look = await lookAtSite(folder, spec.flows ?? [], d.looks?.[spec.name], { open: d.openSite ?? openSite, now, limits: d.limits });
        if (d.looks) d.looks[spec.name] = look;
        if (look.skipped) return good("", `not opened in a browser: ${look.skipped}`);
        const when = Date.parse(look.at) < t ? ` at ${look.at}; the files are the same since` : "";
        if (!look.broken.length) return good(`; opened in a real browser${when}`);
        return failed(spec, look.broken.slice(0, 12).map((b) => b[1]).join("\n"), look.broken[0]![1], look.broken.map((b) => b[0]), false);
      }
      const lines = bad.slice(0, 12).map((f) => `[${f.severity}] ${f.id}${f.page ? ` ${f.page}` : ""}: ${f.message}`);
      return failed(spec, lines.join("\n"), lines[0] ?? "site check failed", bad.slice(0, 20).map((f) => `${f.id}${f.page ? ` ${f.page}` : ""}`), false);
    }
    if (spec.type === "command") {
      if (!folder) return failed(spec, "", "the product has no folder to run the command in", undefined, false);
      const argv = parseCommand(spec.command);
      const r = await d.runner(argv, { cwd: folder, timeoutMs: d.timeoutMs });
      if (r.timedOut) return failed(spec, r.output, `${spec.command} timed out after ${Math.round(d.timeoutMs / 1000)} s`);
      if (r.code === 0) return { name: spec.name, type: spec.type, ok: true, output: clipTail(r.output, 600), temporary: false };
      return failed(spec, r.output, `${spec.command} failed with exit code ${r.code ?? "none"}`, undefined, false);
    }
    const fetchFn = d.fetch ?? (globalThis.fetch as unknown as Fetch);
    const res = await fetchFn(spec.url, { signal: AbortSignal.timeout(d.timeoutMs), redirect: "manual" });
    const body = (await res.text().catch(() => "")).slice(0, 20_000);
    if (res.status !== spec.expectStatus) return failed(spec, body.slice(0, 600), `HTTP ${res.status} (expected ${spec.expectStatus})`);
    if (spec.expectText && !body.includes(spec.expectText)) return failed(spec, body.slice(0, 600), `the page did not contain the expected text`, undefined, false);
    return { name: spec.name, type: spec.type, ok: true, output: `HTTP ${res.status}`, temporary: false };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/^Not an allowed check command/.test(msg)) return failed(spec, "", msg, undefined, false);
    const cause = (e as { cause?: { code?: string } } | undefined)?.cause?.code;
    return failed(spec, "", `${msg}${cause ? ` (${cause})` : ""}`);
  }
}
