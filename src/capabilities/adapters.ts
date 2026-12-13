// Capability acquisition (ADR-0251): when no registered tool, connection or alternative does a job, IMPEX may build a small
// adapter for it, and the adapter is kept only after it passed a review and a sandboxed test whose expected text is not in the code.
//
// What an adapter is: one Node.js module that reads its arguments from IMPEX_ARGS and prints its result. What stops it:
//   1. a static review (reviewAdapter): built-in modules from a short list only, no packages, no process or network modules,
//      no eval/require/dynamic import, no environment, every URL it names on a host the author declared, and no word of
//      getting around a sign-in, an access restriction or a CAPTCHA;
//   2. a sandbox when it runs, test or not: Node's permission model (no file writes, reads of its own folder only, no
//      child processes, no workers) with a minimal environment, and a fetch that only reaches the declared hosts, refuses
//      private and metadata addresses and follows no redirect to another host. A server's network fence (ADR-0091) is
//      still the hard boundary for sockets this wrapper cannot see; the review refuses the modules that open them;
//   3. a test run with the expected output, which must pass before it is registered;
//   4. registered restricted, forever: every run is a consequential call (it asks unless Michael granted `adapter_run`),
//      its output is third-party text, and the code is checked against its recorded hash before each run. Nothing in
//      this file, and no tool, promotes an adapter or gives it more rights.
// Not done here, on purpose: installing packages. A package an adapter needs is a request for Michael with its name; the
// installer, its license and its install scripts are his to approve.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { baseEnv } from "../mcp/client.ts";
import { jsonFile, objectOf, type JsonFile } from "../shared/json-store.ts";
import { runProcess, type PcExecResult } from "../tools/builtin/pc.ts";
import type { Tool } from "../tools/registry.ts";
import type { CapabilityEntry } from "./registry.ts";

export const ADAPTER_GROUP = "adapters";
export const ADAPTER_GROUP_DESCRIPTION = "build, test and run small sandboxed adapters for a capability no tool has";

const MAX_ADAPTERS = 30;
const MAX_CODE = 20_000;

// ------------------------------------------------------------------------------------------------- the static review

/** Built-in modules an adapter may import: text, numbers, encodings, hashing, streams. Not os, fs writes, processes or sockets. */
const ALLOWED_MODULES = new Set(["fs", "path", "url", "util", "crypto", "buffer", "string_decoder", "querystring", "zlib", "stream", "events", "assert", "timers", "timers/promises", "readline"]);

const FORBIDDEN: Array<{ re: RegExp; why: string }> = [
  { re: /\brequire\s*\(/, why: "require() loads any module; use a plain import of an allowed built-in" },
  { re: /\bimport\s*\(/, why: "a dynamic import can load any module" },
  { re: /\bimport\b(?!\s*(?:[{*'"]|[\w$]+\s*(?:,|from\b)|\.meta\b))/, why: "an import in a form the review cannot read" },
  { re: /\beval\s*\(|\bnew\s+Function\b|(?<![\w.])Function\s*\(/, why: "eval and Function run text as code" },
  { re: /\bprocess\s*(?:\.|\[)\s*(?:binding|dlopen|kill|chdir|setuid|setgid|_linkedBinding|mainModule|execPath|execArgv|argv0|ppid|report|permission)\b/, why: "it reaches the machine through process" },
  { re: /\bglobalThis\b|\bglobal\b|\bReflect\b|\bgetBuiltinModule\b|__proto__|\.\s*constructor\b|\[\s*['"`]constructor['"`]\s*\]/, why: "it reaches for the global object, the module loader or a constructor, which is how code gets around a review" },
  { re: /\b(?:WebSocket|EventSource|XMLHttpRequest|Worker|SharedWorker|BroadcastChannel|MessageChannel)\b/, why: "this opens a connection or a thread the host allow-list cannot see" },
  { re: /\bcaptcha|recaptcha|hcaptcha|2captcha|anticaptcha|capsolver|stealth[-_ ]?plugin|bypass(?:ing)?\s+(?:the\s+)?(?:login|sign-?in|auth\w*|paywall|rate[-\s]?limit|robots|security)|(?:fake|spoof|forge)\w*\s+(?:token|session|cookie|user[-\s]?agent|header)|credential\s+stuffing|brute[-\s]?force/i, why: "it works around a sign-in, an access restriction or a CAPTCHA, which IMPEX never does" },
];

/** The only parts of `process` an adapter may name. Anything else, including an alias such as `const p = process`, is refused. */
const PROCESS_OK = /\bprocess\s*\.\s*(?:env\s*\.\s*IMPEX_ARGS|stdout\s*\.\s*write|stderr\s*\.\s*write|exitCode|exit|argv)\b/g;
/** Comments cannot hide code from the review: they are removed before it reads anything. Strings are kept (URLs live there). */
const stripComments = (code: string): string => code.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:\\'"`])\/\/[^\n]*/g, "$1");
const IMPORT_SPECIFIER = /(?:^|[\s;}])(?:import|export)\s*(?:[^'";(]*?\s*from\s*)?['"]([^'"]+)['"]/g;
const URL_LITERAL = /\bhttps?:\/\/([^\s/'"`\\)>\]}?#:]+)/gi;
const HOST = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const INTERNAL_HOST = /(?:^|\.)(?:localhost|local|internal|intranet|lan|home|corp|localdomain)$/;

/** A host an adapter may declare: a public-looking name, never an address, never a local or internal one. */
export function hostProblem(host: string): string | undefined {
  const h = host.trim().toLowerCase();
  if (!HOST.test(h)) return `"${host}" is not a plain host name (no addresses, ports, schemes or wildcards)`;
  if (INTERNAL_HOST.test(h)) return `"${host}" is a local or internal name`;
  return undefined;
}

export interface Review { passed: boolean; findings: string[] }

/** The review an adapter must pass before it is tested. Deterministic: the same code always gets the same findings. */
export function reviewAdapter(source: string, hosts: readonly string[]): Review {
  const findings: string[] = [];
  const code = stripComments(source);
  if (source.length > MAX_CODE) findings.push(`the code is ${source.length} characters; an adapter is at most ${MAX_CODE}`);
  for (const h of hosts) { const p = hostProblem(h); if (p) findings.push(p); }
  // The CAPTCHA rule reads the source as written, comments included: what the code says it is for matters too.
  for (const f of FORBIDDEN) if (f.re.test(f.why.includes("CAPTCHA") ? source : code)) findings.push(f.why);
  if (/\bprocess\b/.test(code.replace(PROCESS_OK, " "))) findings.push("it uses process other than process.env.IMPEX_ARGS, process.stdout.write, process.exitCode, process.exit or process.argv (no aliases, no destructuring)");
  const imports = [...code.matchAll(IMPORT_SPECIFIER)].map((m) => m[1]!);
  for (const spec of imports) {
    const name = spec.startsWith("node:") ? spec.slice(5) : undefined;
    if (name === undefined) findings.push(`import "${spec}": packages and files are not allowed (only node: built-ins; a package it needs is a request for Michael)`);
    else if (!ALLOWED_MODULES.has(name)) findings.push(`import "${spec}": this built-in can reach processes, sockets or the machine; allowed: ${[...ALLOWED_MODULES].join(", ")}`);
  }
  const declared = new Set(hosts.map((h) => h.trim().toLowerCase()));
  for (const m of code.matchAll(URL_LITERAL)) {
    const h = m[1]!.toLowerCase();
    if (!declared.has(h)) findings.push(`it names ${h}, which is not among its declared hosts (${[...declared].join(", ") || "none"})`);
  }
  if (!/process\.env\.IMPEX_ARGS\b/.test(code)) findings.push("it never reads process.env.IMPEX_ARGS, so it cannot take arguments");
  return { passed: findings.length === 0, findings: [...new Set(findings)] };
}

// ------------------------------------------------------------------------------------------------ the sandbox runner

/**
 * Runs before the adapter in the same process (`--import`): replaces fetch with one that reaches only the declared hosts
 * and public addresses, and removes the other ways to open a connection. Plain JavaScript on purpose: it is written to
 * the adapter's folder and read with the permission model on.
 */
export const SANDBOX_PRELUDE = `import dns from "node:dns";
const allowed = new Set((process.env.IMPEX_ALLOWED_HOSTS || "").split(",").filter(Boolean));
const lookup = dns.promises.lookup.bind(dns.promises);
const real = globalThis.fetch;
const argsJson = process.env.IMPEX_ARGS;
// The adapter sees its arguments and nothing else of the environment, and cannot fetch other built-ins through process.
process.env = Object.freeze({ IMPEX_ARGS: argsJson });
for (const k of ["getBuiltinModule", "binding", "_linkedBinding", "dlopen", "kill", "reallyExit", "_kill", "abort", "chdir", "setuid", "setgid", "mainModule", "report"]) { try { Object.defineProperty(process, k, { value: undefined, configurable: false, writable: false }); } catch {} }
const publicIp = (ip) => {
  if (/^\\d+\\.\\d+\\.\\d+\\.\\d+$/.test(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return !(a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19)) || a >= 224);
  }
  const s = ip.toLowerCase();
  return /^[23]/.test(s) && !s.startsWith("2001:db8") && !s.startsWith("2002:") && !s.startsWith("3fff:");
};
async function checked(raw) {
  const u = new URL(raw);
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("only http and https are allowed: " + u.protocol);
  const host = u.hostname.toLowerCase();
  if (!allowed.has(host)) throw new Error("host not declared by this adapter: " + host);
  const addrs = await lookup(host, { all: true, verbatim: true });
  if (!addrs.length || !addrs.every((a) => publicIp(a.address))) throw new Error("host resolves to a private or reserved address: " + host);
  return u;
}
globalThis.fetch = async (input, init) => {
  if (typeof input !== "string" && !(input instanceof URL)) throw new Error("fetch takes a URL string here, not a Request object");
  let url = typeof input === "string" ? input : input.href;
  let opts = { ...(init || {}), redirect: "manual" };
  for (let hop = 0; hop < 4; hop++) {
    const u = await checked(url);
    const res = await real(u, opts);
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      url = new URL(res.headers.get("location"), u).href;
      const m = String(opts.method || "GET").toUpperCase();
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && m === "POST")) { const { body, ...rest } = opts; opts = { ...rest, method: "GET" }; }
      continue;
    }
    return res;
  }
  throw new Error("too many redirects");
};
for (const k of ["WebSocket", "EventSource", "XMLHttpRequest", "Worker", "SharedWorker", "BroadcastChannel", "MessageChannel"]) { try { delete globalThis[k]; } catch {} }
`;

export interface RunOptions { dir: string; /** The prelude file (SANDBOX_PRELUDE), written once beside the adapters. */ prelude: string; hosts: readonly string[]; timeoutMs: number; signal: AbortSignal }
export type AdapterRunner = (file: string, argsJson: string, o: RunOptions) => Promise<PcExecResult>;

/** The real runner: Node's permission model, a minimal environment, the prelude, the adapter. */
export const runSandboxed: AdapterRunner = (file, argsJson, o) => {
  const prelude = o.prelude;
  const env = { ...baseEnv(), IMPEX_ARGS: argsJson, IMPEX_ALLOWED_HOSTS: o.hosts.join(",") };
  // --import takes a URL: a bare Windows path (C:\...) is read as a scheme and the adapter never starts.
  // No file writes, no child processes, no workers, no addons (everything the permission model denies without a flag); reads only of this adapter and the prelude.
  return runProcess(process.execPath, ["--permission", `--allow-fs-read=${o.dir}`, `--allow-fs-read=${prelude}`, "--import", pathToFileURL(prelude).href, file], { signal: o.signal, timeoutMs: o.timeoutMs, cwd: o.dir, env });
};

// ------------------------------------------------------------------------------------------------------ the store

const Record_ = z.object({
  name: z.string(),
  purpose: z.string(),
  hosts: z.array(z.string()),
  state: z.enum(["registered", "revoked"]),
  sha256: z.string(),
  createdAt: z.string(),
  review: z.object({ passed: z.boolean(), findings: z.array(z.string()) }),
  test: z.object({ at: z.string(), expect: z.string(), evidence: z.string() }),
  /** Packages the author said it would need: a request, never installed. */
  wants: z.array(z.string()).default([]),
  runs: z.number().default(0),
  fails: z.number().default(0),
  lastRunAt: z.string().optional(),
}).strip();
export type AdapterRecord = z.infer<typeof Record_>;
const Index = z.object({ version: z.literal(1).default(1), adapters: z.array(z.unknown()).default([]) }).strip();

export interface AdapterStore {
  list(): AdapterRecord[];
  get(name: string): AdapterRecord | undefined;
  build(spec: BuildSpec, o: { signal: AbortSignal }): Promise<BuildResult>;
  run(name: string, args: Record<string, unknown>, o: { signal: AbortSignal; timeoutMs?: number }): Promise<PcExecResult>;
  revoke(name: string): boolean;
  /** The registered adapters as capability entries, for the registry search. */
  entries(): CapabilityEntry[];
}

export interface BuildSpec { name: string; purpose: string; hosts: string[]; code: string; testArgs: Record<string, unknown>; expect: string; wants?: string[] }
export type BuildResult =
  | { ok: true; record: AdapterRecord; replaced: boolean }
  | { ok: false; stage: "review" | "test" | "limit"; findings: string[] };

const NAME = /^[a-z0-9][a-z0-9_]{1,39}$/;
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

export function createAdapterStore(o: { dir: string; runner?: AdapterRunner; now?: () => number; warn?: (detail: string) => void }): AdapterStore {
  const runner = o.runner ?? runSandboxed;
  const now = o.now ?? Date.now;
  const root = path.resolve(o.dir);
  const filesDir = path.join(root, "files");
  type Saved = { version: 1; adapters: AdapterRecord[] };
  const index: JsonFile<Saved> = jsonFile<Saved>(path.join(root, "index.json"), {
    parse: (data) => ({ version: 1 as const, adapters: Index.parse(objectOf(data)).adapters.flatMap((a) => { const p = Record_.safeParse(a); return p.success ? [p.data] : []; }) }),
    empty: () => ({ version: 1 as const, adapters: [] }),
    indent: 2,
    holds: "adapters",
    ...(o.warn ? { warn: o.warn } : {}),
    now,
  });
  // The store keeps the list in memory and writes the whole file on every change.
  let items = index.read().adapters;
  const save = () => index.write({ version: 1, adapters: items });
  const adapterDir = (name: string) => path.join(filesDir, name);
  const mainFile = (name: string) => path.join(adapterDir(name), "main.mjs");
  const prelude = path.join(root, "_sandbox.mjs");
  const ensurePrelude = () => {
    fs.mkdirSync(root, { recursive: true });
    if (!fs.existsSync(prelude) || fs.readFileSync(prelude, "utf8") !== SANDBOX_PRELUDE) fs.writeFileSync(prelude, SANDBOX_PRELUDE, "utf8");
  };

  const runIn = (name: string, hosts: readonly string[], args: unknown, timeoutMs: number, signal: AbortSignal) => {
    ensurePrelude();
    return runner(mainFile(name), JSON.stringify(args), { dir: adapterDir(name), prelude, hosts, timeoutMs, signal });
  };

  return {
    list: () => items.map((a) => ({ ...a })),
    get: (name) => items.find((a) => a.name === name),
    async build(spec, ctx) {
      if (!NAME.test(spec.name)) return { ok: false, stage: "review", findings: ["the name is lowercase letters, digits and underscores, 2-40 characters"] };
      const existing = items.find((a) => a.name === spec.name);
      if (!existing && items.length >= MAX_ADAPTERS) return { ok: false, stage: "limit", findings: [`there are already ${MAX_ADAPTERS} adapters; revoke one first`] };
      const hosts = [...new Set(spec.hosts.map((h) => h.trim().toLowerCase()))];
      const review = reviewAdapter(spec.code, hosts);
      if (!review.passed) return { ok: false, stage: "review", findings: review.findings };
      if (spec.code.includes(spec.expect)) return { ok: false, stage: "review", findings: ["the expected test output is written into the code itself, so the test would prove nothing: the code must compute it from its arguments"] };
      // The candidate lives in its own folder until the test passes; the registered code is replaced only then.
      const candidate = `${spec.name}.candidate`;
      const candidateDir = adapterDir(candidate);
      fs.mkdirSync(candidateDir, { recursive: true });
      fs.writeFileSync(path.join(candidateDir, "main.mjs"), spec.code, "utf8");
      try {
        let r: PcExecResult;
        try { r = await runIn(candidate, hosts, spec.testArgs, 60_000, ctx.signal); } catch (e) { return { ok: false, stage: "test", findings: [`the test run could not finish: ${e instanceof Error ? e.message : String(e)}`] }; }
        const out = `${r.stdout}\n${r.stderr}`;
        if (r.code !== 0 || !out.includes(spec.expect)) {
          return { ok: false, stage: "test", findings: [`the test run did not pass (wanted exit code 0 and output containing "${spec.expect}"; got exit code ${r.code}): ${out.trim().slice(0, 600)}`] };
        }
        fs.mkdirSync(adapterDir(spec.name), { recursive: true });
        fs.writeFileSync(mainFile(spec.name), spec.code, "utf8");
        const record: AdapterRecord = {
          name: spec.name, purpose: spec.purpose.trim(), hosts, state: "registered", sha256: sha(spec.code), createdAt: new Date(now()).toISOString(),
          review: { passed: true, findings: [] }, test: { at: new Date(now()).toISOString(), expect: spec.expect, evidence: r.stdout.trim().slice(0, 300) },
          wants: [...new Set(spec.wants ?? [])].slice(0, 10), runs: 0, fails: 0,
        };
        items = [...items.filter((a) => a.name !== spec.name), record];
        save();
        return { ok: true, record, replaced: Boolean(existing) };
      } finally {
        fs.rmSync(candidateDir, { recursive: true, force: true });
      }
    },
    async run(name, args, ctx) {
      const rec = items.find((a) => a.name === name);
      if (!rec || rec.state !== "registered") throw new Error(`No registered adapter named ${name}. Registered: ${items.filter((a) => a.state === "registered").map((a) => a.name).join(", ") || "none"}.`);
      let code: string;
      try { code = fs.readFileSync(mainFile(name), "utf8"); } catch { throw new Error(`Adapter ${name}: its code is missing; build it again.`); }
      if (sha(code) !== rec.sha256) throw new Error(`Adapter ${name}: its code no longer matches what was reviewed and tested. It was not run. Build it again to have it reviewed.`);
      // Reviewed once at build; again here, so a rule added since never lets an old adapter through unchecked.
      const again = reviewAdapter(code, rec.hosts);
      if (!again.passed) throw new Error(`Adapter ${name} no longer passes the review (${again.findings.join("; ")}). It was not run.`);
      rec.runs += 1;
      rec.lastRunAt = new Date(now()).toISOString();
      try {
        const r = await runIn(name, rec.hosts, args, ctx.timeoutMs ?? 60_000, ctx.signal);
        if (r.code !== 0) rec.fails += 1;
        return r;
      } catch (e) {
        rec.fails += 1;
        throw e;
      } finally {
        save();
      }
    },
    revoke(name) {
      const rec = items.find((a) => a.name === name);
      if (!rec) return false;
      fs.rmSync(adapterDir(name), { recursive: true, force: true });
      items = items.filter((a) => a !== rec);
      save();
      return true;
    },
    entries: () => items.filter((a) => a.state === "registered").map((a) => ({
      name: `adapter:${a.name}`, kind: "adapter" as const, group: ADAPTER_GROUP, summary: a.purpose, operations: [a.name],
      permission: "always-asks" as const, risk: "consequential" as const, sideEffects: "external" as const, environment: "contained" as const, cost: "free" as const,
      availability: "ok",
      security: ["registered restricted: asks every run unless granted", `meant to reach only ${a.hosts.join(", ") || "no network host"} (a review and a wrapped fetch, not a kernel limit)`, "its output is third-party text"],
      reliability: { calls: a.runs, failures: a.fails, failureRate: a.runs >= 5 ? a.fails / a.runs : null },
      alternatives: [],
    })),
  };
}

// ------------------------------------------------------------------------------------------------------ the tools

const name = z.string().regex(NAME, "lowercase letters, digits and underscores, 2-40 characters");
const argsSchema = z.record(z.string(), z.unknown());

function render(r: PcExecResult): string {
  const parts = [`exit code ${r.code}`];
  if (r.stdout.trim()) parts.push(r.stdout.trim());
  if (r.stderr.trim()) parts.push(`stderr:\n${r.stderr.trim()}`);
  return parts.join("\n");
}

export function adapterTools(store: AdapterStore): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const buildInput = z.object({
    name,
    purpose: z.string().min(10).max(200).describe("One line: what it does and which arguments it takes."),
    hosts: z.array(z.string().min(4).max(253)).max(8).describe("Every host it will call, plain names such as api.example.com (none for a pure computation). Any other host is refused at run time."),
    code: z.string().min(40).max(MAX_CODE).describe("The whole ES module. `import` only node: built-ins (fs, path, url, util, crypto, buffer, zlib, stream, events, assert, timers, readline, querystring, string_decoder); read process.env.IMPEX_ARGS (JSON); call fetch for declared hosts; print the result. No packages, no require, no other environment."),
    test_args: argsSchema.describe("Arguments for the test run made before it is registered."),
    expect: z.string().min(1).max(300).describe("Text the test run's output must contain."),
    wants: z.array(z.string().max(80)).max(10).optional().describe("Packages you would have liked to use: a request for Michael, never installed."),
  }).strict();
  const build: Tool<z.infer<typeof buildInput>> = {
    name: "adapter_build",
    description:
      "Build a reusable adapter for a capability no tool has (after capabilities `about` found none): a small Node.js module, reviewed against fixed rules, test-run in a sandbox with the arguments and expected text you give, and registered restricted if it passes: every run asks Michael, and nothing promotes it. " +
      "Prefer an official API; never work around a sign-in or a CAPTCHA. Using an existing name replaces that adapter. A refusal lists exactly what to fix.",
    risk: "reversible",
    // The test run may call the hosts it declares: that is an outside call.
    riskFor: () => "consequential", // building runs the code, in a sandbox that is a wrapper and a review, not a kernel boundary (E-762): always ask
    noReplay: true,
    group: ADAPTER_GROUP,
    untrustedOutput: true,
    input: buildInput,
    async run(i, ctx) {
      const r = await store.build({ name: i.name, purpose: i.purpose, hosts: i.hosts, code: i.code, testArgs: i.test_args, expect: i.expect, ...(i.wants ? { wants: i.wants } : {}) }, { signal: ctx.signal });
      if (!r.ok) {
        const where = r.stage === "review" ? "failed the review" : r.stage === "test" ? "failed its test" : "was not built";
        // A failed build is a result the model must act on, not a success.
        return { text: `Adapter ${i.name} ${where}. Nothing was registered.\n${r.findings.map((f) => `- ${f}`).join("\n")}`, failed: true };
      }
      const wants = r.record.wants.length ? ` It would like these packages, which were NOT installed (Michael decides): ${r.record.wants.join(", ")}.` : "";
      return `${r.replaced ? "Replaced" : "Registered"} adapter ${i.name}: it passed the review and its test (output: ${r.record.test.evidence || "(empty)"}). It is restricted: reaches only ${r.record.hosts.join(", ") || "no network host"}, every run asks Michael. Run it with adapter_run.${wants}`;
    },
  };
  const runInput = z.object({ name, args: argsSchema.optional(), timeout_s: z.number().int().min(1).max(120).optional() }).strict();
  const run: Tool<z.infer<typeof runInput>> = {
    name: "adapter_run",
    description: "Run a registered adapter (see adapter_list) in its sandbox with a JSON object of arguments. Michael is asked unless he granted adapter_run.",
    risk: "consequential",
    noReplay: true,
    group: ADAPTER_GROUP,
    untrustedOutput: true,
    input: runInput,
    async run(i, ctx) {
      const r = await store.run(i.name, i.args ?? {}, { signal: ctx.signal, ...(i.timeout_s ? { timeoutMs: i.timeout_s * 1000 } : {}) });
      return { text: render(r), ...(r.code !== 0 ? { failed: true } : {}) };
    },
  };
  const list: Tool<Record<string, never>> = {
    name: "adapter_list",
    description: "The adapters built so far: what each does, the hosts it may reach, how it was reviewed and tested, and how often it worked.",
    risk: "read_only",
    group: ADAPTER_GROUP,
    input: z.object({}).strict() as z.ZodType<Record<string, never>>,
    async run() {
      const a = store.list();
      if (!a.length) return "No adapters yet. adapter_build makes one when capabilities finds nothing that fits.";
      return a.map((x) => `- ${x.name}: ${x.purpose} [${x.state}; hosts: ${x.hosts.join(", ") || "none"}; tested ${x.test.at.slice(0, 10)}; ${x.runs} runs, ${x.fails} failed${x.wants.length ? `; wants packages: ${x.wants.join(", ")}` : ""}]`).join("\n");
    },
  };
  const revokeInput = z.object({ name }).strict();
  const revoke: Tool<z.infer<typeof revokeInput>> = {
    name: "adapter_revoke",
    description: "Remove an adapter that is wrong, unsafe or no longer needed. Its code is deleted.",
    risk: "reversible",
    group: ADAPTER_GROUP,
    input: revokeInput,
    async run(i) {
      if (!store.revoke(i.name)) throw new Error(`No adapter named ${i.name}.`);
      return `Removed adapter ${i.name}.`;
    },
  };
  return [build, run, list, revoke];
}
