// The workspace tools the agent uses (ADR-0093). Built for ONE tenant: no input names a tenant or an absolute path,
// and a workspace id of another tenant is simply not found. Writes and sandboxed runs are `contained` (nothing outside
// the workspace changes), so they never ask; delivering a file to the chat is reversible too. "verified" progress is
// recorded only by the tools themselves, from evidence (a passing sandboxed run, a validated file).
import path from "node:path";
import { z } from "zod";
import { currentTaskOrigin } from "../brain/initiative.ts";
import { keptPrivate, showsKept } from "../models/private-data.ts";
import { officeWords } from "../shared/office-text.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool, ToolOutput } from "../tools/registry.ts";
import { extOf, makeDocx, makeHtml, makePdf, makePptx, makeXlsx, makeZip, readZip, validateFile } from "./artifacts.ts";
import { CapabilityRegistry, explainNoChoice } from "./capabilities.ts";
import { deliverFile } from "./deliver.ts";
import { cleanRelative, namesFolder } from "./paths.ts";
import type { RunResult, SandboxBackend } from "./sandbox.ts";
import { PROGRESS_STATES, type TenantWorkspaces, type Workspace, type WorkspaceStore } from "./store.ts";

export const WORKSPACE_GROUP = "workspace";
export const WORKSPACE_DESCRIPTION = "project workspaces: files, sandboxed JavaScript/TypeScript runs, Word, Excel, PowerPoint, PDF, CSV, HTML and ZIP downloads, restart-safe progress";

const OFFICE: ReadonlySet<string> = new Set(["docx", "xlsx", "pptx"]);
/** A paragraph of a document as lines short enough to be shown whole, cut between words. */
const inParts = (line: string): string[] => line.match(/.{1,1000}(?=\s|$)|.{1,1000}/gu)?.map((s) => s.trim()) ?? [""];

export interface WorkspaceToolOptions {
  store: WorkspaceStore;
  tenant: string;
  dataDir: string;
  backends: SandboxBackend[];
  registry?: CapabilityRegistry;
  /** Where delivered files are also copied so a chat channel (Telegram, WhatsApp) can attach them. Owner only. */
  outputsDir?: string;
}

/** So long after its last use a project's title still means the same work in a chat. */
const SAME_WORK_MS = 12 * 3_600_000;
const id = z.string().regex(/^w-[a-z0-9]{12}$/).describe("The workspace id from workspace_open.");
const rel = z.string().min(1).max(400).describe("A path inside the workspace, e.g. site/index.html.");
const worker = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/).optional().describe("Your worker name when several workers share this workspace (from workspace_claim).");
const tail = (s: string, n: number) => (s.length > n ? `[…${s.length - n} earlier characters]\n${s.slice(-n)}` : s);
/**
 * What a test run came to: the counts and the names of what failed. They lead the answer, because the output that follows
 * is cut at the front, and with a dozen failures that is where both of them stand (E-1438, live).
 */
function testVerdict(stdout: string, folder: string): { evidence: string; line: string } | undefined {
  const end = stdout.slice(Math.max(0, stdout.lastIndexOf("ℹ tests ")));
  const n = (what: string) => Number(new RegExp(`ℹ ${what} (\\d+)`).exec(end)?.[1] ?? NaN);
  const [all, pass, fail] = [n("tests"), n("pass"), n("fail")];
  if (![all, pass, fail].every(Number.isFinite)) return undefined;
  const listed = stdout.slice(Math.max(0, stdout.lastIndexOf("✖ failing tests:")));
  const names = [...new Set([...listed.matchAll(/^\s*✖ (.+?) \(\d[\d.]*ms\)/gm)].map((m) => m[1]!.replace(`${folder}${path.sep}`, "").slice(0, 100)))];
  const rest = ([["cancelled", "did not finish"], ["skipped", "skipped"]] as const).filter(([k]) => n(k) > 0).map(([k, say]) => `, ${n(k)} ${say}`).join("");
  const evidence = `${pass}/${all} tests pass, ${fail} fail`;
  const failed = fail && names.length ? `: ${names.slice(0, 8).join("; ")}${names.length > 8 ? `; and ${names.length - 8} more` : ""}` : "";
  return { evidence, line: ` ${pass} of ${all} tests pass, ${fail} fail${rest}${failed}.` };
}

/** What a summary tells of a project's progress: the last three entries of each state, and its last three checkpoints. */
function told(ws: Workspace) {
  const p = ws.progress();
  return { steps: ["planned", "verified", "completed", "blocked", "failed"].map((state) => ({ state, last: p.filter((e) => e.state === state).slice(-3) })), checkpoints: ws.checkpoints().slice(-3), made: p[0] };
}

/** Something a summary shows was written after outside text (E-1701). A project's title and objective are as old as its first entry. */
const tellsOutside = (ws: Workspace): boolean => { const t = told(ws); return [t.made, ...t.steps.flatMap((s) => s.last), ...t.checkpoints].some((e) => e?.outside); };

function summary(ws: Workspace): string {
  const m = ws.meta;
  const { steps, checkpoints } = told(ws);
  showsKept(m, ...steps.flatMap((s) => s.last), ...checkpoints);
  const files = ws.list();
  const lines = [
    `Workspace ${m.id}: "${m.title}" (${m.status})`,
    `Objective: ${m.objective}`,
    `Files: ${files.length}${files.length ? ` (${files.slice(0, 25).map((f) => f.path).join(", ")}${files.length > 25 ? ", …" : ""})` : ""}`,
  ];
  for (const { state, last } of steps) {
    if (last.length) lines.push(`${state[0]!.toUpperCase()}${state.slice(1)}:`, ...last.map((e) => `  - ${e.text}${e.evidence ? ` [evidence: ${e.evidence}]` : ""}`));
  }
  if (checkpoints.length) lines.push(`Checkpoints: ${checkpoints.map((c) => `${c.id} (${c.label})`).join(", ")}`);
  return lines.join("\n");
}

export function workspaceTools(o: WorkspaceToolOptions): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const mine: TenantWorkspaces = o.store.forTenant(o.tenant);
  const registry = o.registry ?? new CapabilityRegistry();
  for (const b of o.backends) registry.add({ id: b.id, kind: "execution", cost: b.cost, does: "runs JavaScript/TypeScript in the workspace", status: () => b.status() });
  const get = (wid: string): Workspace => {
    const ws = mine.get(wid);
    if (!ws) throw new Error(`No workspace ${wid} here. Use workspace_open to find or create one.`);
    if (ws.meta.status === "archived") mine.reopen(wid);
    return ws;
  };
  const untrustedFile = (i: { workspace: string; path?: string }) => {
    try {
      const ws = mine.get(i.workspace);
      if (!ws) return false;
      return i.path ? ws.isUntrusted(i.path) : ws.untrusted().size > 0;
    } catch { return true; }
  };

  const open: Tool<{ id?: string | undefined; find?: string | undefined; title?: string | undefined; objective?: string | undefined }> = {
    name: "workspace_open",
    description: "Open a project workspace: by id, by words of its title or objective (\"the bakery website\"), or create one with a title and objective. With no input, lists the workspaces. Returns its files and verified progress so work continues where it stopped. When several match, it lists them and opens none: ask which.",
    risk: "reversible",
    contained: true,
    group: WORKSPACE_GROUP,
    input: z.object({
      id: id.optional(),
      find: z.string().max(300).optional().describe("Words that name an existing project."),
      title: z.string().max(120).optional().describe("Title for a new workspace."),
      objective: z.string().max(2000).optional().describe("What the new workspace is for."),
    }).strict(),
    // The notes in a project are IMPEX's own words, also when a page it had just read put them there (E-1701).
    untrustedOutput: true,
    untrustedFor: (i) => {
      if (i.id) { const ws = mine.get(i.id); return ws !== undefined && tellsOutside(ws); }
      const hits = i.find ? mine.find(i.find) : [];
      if (hits.length === 1) return tellsOutside(mine.get(hits[0]!.id)!);
      if (i.title && mine.titled(i.title).some((m) => tellsOutside(mine.get(m.id)!))) return true; // it may be that one that is opened
      return (i.find || i.title ? hits : mine.list()).some((m) => mine.get(m.id)?.progress()[0]?.outside);
    },
    async run(i, ctx) {
      if (i.id) return summary(get(i.id));
      if (i.find) {
        const hits = mine.find(i.find);
        if (hits.length === 1) { const ws = get(hits[0]!.id); ws.touch(); return summary(ws); }
        showsKept(...hits);
        if (hits.length > 1) return `Several workspaces match "${i.find}"; none was opened. Ask Michael which one:\n${hits.map((h) => `- ${h.id}: ${h.title} (last used ${new Date(h.lastUsedAt).toISOString().slice(0, 10)})`).join("\n")}`;
        if (!i.title) return `No workspace matches "${i.find}". Create one with a title and objective if this is new work.`;
      }
      if (i.title) {
        // A model that takes over from another one creates the project it already has, and the work is split in two (E-1995). A goal is one piece of
        // work however long it lasts; in a chat the same words a day later are new work.
        const since = currentTaskOrigin()?.unattended ? 0 : ctx.now() - SAME_WORK_MS;
        const twin = ctx.sessionId ? mine.titled(i.title).find((m) => m.lastUsedAt >= since && mine.get(m.id)!.progress()[0]?.session === ctx.sessionId) : undefined;
        if (twin) {
          const ws = get(twin.id);
          ws.touch();
          return `This conversation already has a project for this, so it is open again and no second one was made (different work needs a title that says what is different).\n${summary(ws)}`;
        }
        const ws = mine.create({ title: i.title, ...(i.objective ? { objective: i.objective } : {}), ...keptPrivate(i.title, i.objective ?? i.title) });
        ws.record("planned", i.objective ?? i.title, { by: "model", outside: ctx.tainted, session: ctx.sessionId });
        return `Created workspace ${ws.id}: "${ws.meta.title}". It is empty; write files with workspace_write.`;
      }
      const all = mine.list();
      showsKept(...all);
      return all.length ? `Workspaces:\n${all.map((m) => `- ${m.id}: ${m.title} (last used ${new Date(m.lastUsedAt).toISOString().slice(0, 10)})`).join("\n")}` : "No workspaces yet.";
    },
  };

  const files: Tool<{ workspace: string; prefix?: string | undefined }> = {
    name: "workspace_files",
    description: "List a workspace's files with sizes, optionally under a folder.",
    risk: "read_only",
    group: WORKSPACE_GROUP,
    input: z.object({ workspace: id, prefix: z.string().max(400).optional() }).strict(),
    async run(i) {
      const list = get(i.workspace).list(i.prefix);
      return list.length ? list.slice(0, 300).map((f) => `${f.path} (${f.bytes} B)`).join("\n") + (list.length > 300 ? `\n[${list.length - 300} more]` : "") : "No files.";
    },
  };

  const read: Tool<{ workspace: string; path: string; start_line?: number | undefined; end_line?: number | undefined }> = {
    name: "workspace_read",
    description: "Read a text file of a workspace with line numbers (use line ranges for long files). Of a docx, xlsx or pptx it gives the text and the number of words; a pdf, zip or image is described and checked.",
    risk: "read_only",
    untrustedOutput: true,
    untrustedFor: (i) => untrustedFile(i),
    group: WORKSPACE_GROUP,
    input: z.object({ workspace: id, path: rel, start_line: z.number().int().positive().optional(), end_line: z.number().int().positive().optional() }).strict(),
    async run(i) {
      const ws = get(i.workspace);
      const bytes = ws.read(i.path);
      const ext = extOf(i.path);
      let lines: string[], about = "";
      if (["docx", "xlsx", "pptx", "pdf", "zip", "png", "jpg", "jpeg"].includes(ext)) {
        const v = validateFile(i.path, bytes), is = `${bytes.length} bytes, ${v.ok ? "valid" : "INVALID"} ${v.kind}: ${v.detail}`;
        const only = (more = "") => `${ws.rel(i.path)}: ${is}${more}`;
        if (!v.ok) return only();
        if (ext === "pdf") return only(". Its words cannot be read here: read the file it was made from.");
        if (ext === "zip") return only(`\n${[...readZip(bytes).keys()].slice(0, 200).join("\n")}`);
        // A plan of one page passed for the three it had to have, because nobody could read a Word file here (E-1999).
        const text = OFFICE.has(ext) ? officeWords(bytes).replace(/^== word\/document\.xml\n/, "").trim() : "";
        if (!text) return only();
        lines = text.split("\n").flatMap(inParts);
        about = `, ${text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length} words, ${is}`;
      } else lines = bytes.toString("utf8").split(/\r?\n/);
      const start = i.start_line ?? 1;
      if (start > lines.length) return `${ws.rel(i.path)} has ${lines.length} line${lines.length === 1 ? "" : "s"}, all of them before line ${start}. The file is complete.`;
      const end = Math.min(Math.max(start, i.end_line ?? start + 199), start + 399, lines.length);
      let out = "";
      for (let n = start; n <= end; n++) {
        const row = `${n}| ${lines[n - 1]!.slice(0, 2000)}\n`;
        if (out.length + row.length > 18_000) break;
        out += row;
      }
      return `${ws.rel(i.path)} (lines ${start}–${Math.min(end, lines.length)} of ${lines.length}${about})\n${out}`;
    },
  };

  const by = (w: string | undefined) => (w ? { worker: w } : {});
  const write: Tool<{ workspace: string; path: string; content: string; worker?: string | undefined }> = {
    name: "workspace_write",
    description: "Create or replace a whole text file in a workspace (source code, HTML, CSS, JSON, Markdown, data). Folders are made as needed.",
    risk: "reversible",
    contained: true,
    group: WORKSPACE_GROUP,
    input: z.object({ workspace: id, path: rel, content: z.string().max(1_000_000), worker }).strict(),
    async run(i, ctx) {
      const ws = get(i.workspace);
      if (namesFolder(i.path) && !i.content) return `Made the empty folder ${ws.makeFolder(i.path)}/ (workspace_files lists files only). Files go straight in: their folders are made as needed.`;
      const r = ws.write(i.path, i.content, by(i.worker));
      ws.noteWritten(r.path, ctx.tainted);
      return `${r.created ? "Created" : "Replaced"} ${r.path} (${r.bytes} bytes).`;
    },
  };

  const edit: Tool<{ workspace: string; path: string; find: string; replace: string; all?: boolean | undefined; worker?: string | undefined }> = {
    name: "workspace_edit",
    description: "Change a workspace file by exact replacement: `find` must occur exactly once (give enough surrounding text) unless `all` is set.",
    risk: "reversible",
    contained: true,
    group: WORKSPACE_GROUP,
    input: z.object({ workspace: id, path: rel, find: z.string().min(1).max(100_000), replace: z.string().max(200_000), all: z.boolean().optional(), worker }).strict(),
    // One that puts in what it takes out changes nothing, so it backs no claim of a change (E-1958).
    riskFor: (i) => (i.find === i.replace ? "read_only" : "reversible"),
    async run(i, ctx) {
      const ws = get(i.workspace);
      const r = ws.edit(i.path, i.find, i.replace, { all: i.all ?? false, ...by(i.worker) });
      if (i.find === i.replace) return `Nothing was changed in ${r.path}: \`find\` and \`replace\` are the same text. Give in \`replace\` what it should become.`;
      if (ctx.tainted) ws.noteWritten(r.path, true);
      return r.replaced ? `Edited ${r.path}: ${r.replaced} replacement${r.replaced === 1 ? "" : "s"}.` : `Nothing to change in ${r.path}: the text to replace is not there, and the new text is there already.`;
    },
  };

  const remove: Tool<{ workspace: string; path: string; to?: string | undefined; worker?: string | undefined }> = {
    name: "workspace_move",
    description: "Move or rename a workspace file (give `to`), or delete it (leave `to` out). A checkpoint can bring it back.",
    risk: "reversible",
    contained: true,
    group: WORKSPACE_GROUP,
    input: z.object({ workspace: id, path: rel, to: rel.optional(), worker }).strict(),
    async run(i) {
      const ws = get(i.workspace);
      const from = i.to ? ws.rel(i.path) : cleanRelative(i.path), to = i.to ? ws.move(i.path, i.to, by(i.worker)) : undefined;
      if (to !== undefined) return to === from ? `${from} is there already: the workspace's id in front of a path means the workspace itself.` : `Moved ${from} to ${to}.`;
      ws.remove(i.path, by(i.worker));
      return `Deleted ${from}.`;
    },
  };

  const run: Tool<{ workspace: string; kind: "node" | "test"; cwd?: string | undefined; entry?: string | undefined; files?: string[] | undefined; args?: string[] | undefined; stdin?: string | undefined; timeout_s?: number | undefined; memory_mb?: number | undefined }> = {
    name: "workspace_run",
    description: "Run a JavaScript or TypeScript file of a workspace (`node`, with `entry`), or its tests (`test`: Node's test runner on *.test.ts/*.test.js, or `files`), in a sandbox: workspace files only, no network, no other programs. A program kept in a folder: give the folder as `cwd`, so that the commands of its README run as written. Use \"type\": \"module\" in package.json for import syntax in .ts/.js. The result is the real exit code and output; tests that pass are recorded as verified.",
    risk: "reversible",
    contained: true,
    untrustedOutput: true,
    untrustedFor: (i) => untrustedFile({ workspace: i.workspace }),
    group: WORKSPACE_GROUP,
    input: z.object({
      workspace: id,
      kind: z.enum(["node", "test"]),
      cwd: z.string().max(400).optional(),
      entry: rel.optional(),
      files: z.array(rel).max(50).optional(),
      args: z.array(z.string().max(1000)).max(32).optional(),
      stdin: z.string().max(100_000).optional(),
      timeout_s: z.number().int().min(1).max(600).optional(),
      memory_mb: z.number().int().min(32).max(1024).optional(),
    }).strict(),
    async run(i, ctx): Promise<ToolOutput> {
      const ws = get(i.workspace);
      const choice = registry.choose("execution");
      const backend = choice.chosen ? o.backends.find((b) => b.id === choice.chosen!.id) : undefined;
      if (!backend) return { text: explainNoChoice("execution", choice), failed: true };
      const what = `${i.kind === "test" ? `tests ${i.files?.join(", ") || "(all)"}` : `node ${i.entry ?? "?"}`}${i.cwd ? ` from the folder ${i.cwd}` : ""}`;
      let r: RunResult;
      try {
        r = await backend.run(ws, {
          kind: i.kind, ...(i.cwd ? { cwd: i.cwd } : {}), ...(i.entry ? { entry: i.entry } : {}), ...(i.files ? { files: i.files } : {}), ...(i.args ? { args: i.args } : {}), ...(i.stdin !== undefined ? { stdin: i.stdin } : {}),
          limits: { ...(i.timeout_s ? { timeoutMs: i.timeout_s * 1000 } : {}), ...(i.memory_mb ? { memoryMb: i.memory_mb } : {}) },
        }, ctx.signal);
      } catch (e) {
        ws.record("failed", `${what}: could not run`, { evidence: (e as Error).message });
        throw e;
      }
      if (r.changed.length && (ctx.tainted || ws.untrusted().size)) ws.markUntrusted(r.changed); // the program could read what came from outside
      const stop = r.stopped ? ` Stopped: ${r.stopped === "disk" ? `the workspace went over its disk quota${r.rolledBack ? " (files put back as before the run)" : ""}` : r.stopped === "memory" ? "memory limit" : r.stopped === "timeout" ? "time limit" : r.stopped === "output" ? "too much output" : "cancelled"}.` : "";
      const verdict = i.kind === "test" ? testVerdict(r.stdout, ws.filesDir) : undefined;
      const head = `Ran ${what} in the ${r.backend} sandbox: exit ${r.exitCode ?? "none"} in ${(r.durationMs / 1000).toFixed(1)} s.${verdict?.line ?? ""}${stop}${r.changed.length ? ` Changed: ${r.changed.slice(0, 20).join(", ")}${r.changed.length > 20 ? ", …" : ""}.` : ""}`;
      // Node's own words name a switch that nobody here can pass, and not the reason: the path is outside the project (E-1561).
      const outside = /Use --allow-fs-(?:read|write) to manage permissions/.test(`${r.stdout}\n${r.stderr}`)
        ? "The program asked for a file outside this workspace, which the sandbox never opens; no switch changes that. Give it a path relative to the workspace's own folder, where a program starts without `cwd` (for example data/test.json), not /tmp. os.tmpdir() is inside it too and is emptied after each run." : "";
      const evidence = `${verdict?.evidence ?? `exit ${r.exitCode}`} (${r.backend})`;
      if (i.kind === "test" && r.ok) ws.record("verified", `Tests pass: ${what}`, { evidence });
      else ws.record(r.ok ? "completed" : "failed", `${what}`, { evidence: `${evidence}${r.stopped ? `, stopped: ${r.stopped}` : ""}` });
      return {
        text: [head, r.stdout && `stdout:\n${tail(r.stdout, 6000)}`, r.stderr && `stderr:\n${tail(r.stderr, 4000)}`, outside].filter(Boolean).join("\n\n"),
        failed: !r.ok,
      };
    },
  };

  const tableInput = z.object({ columns: z.array(z.string().max(200)).min(1).max(200), rows: z.array(z.array(z.union([z.string().max(10_000), z.number(), z.null()])).max(200)).max(100_000) }).strict();
  const make: Tool<{ workspace: string; path: string; markdown?: string | undefined; title?: string | undefined; table?: z.infer<typeof tableInput> | undefined; slides?: Array<{ title: string; bullets?: string[] | undefined }> | undefined; files?: string[] | undefined }> = {
    name: "workspace_make",
    description: "Make a real file in a workspace and check it opens: .docx, .pdf or .html from `markdown`; .xlsx or .csv from `table` {columns, rows}; .pptx from `slides` [{title, bullets}]; .zip from workspace `files`. The result says whether the file is valid.",
    risk: "reversible",
    contained: true,
    group: WORKSPACE_GROUP,
    input: z.object({
      workspace: id,
      path: rel,
      markdown: z.string().max(400_000).optional(),
      title: z.string().max(200).optional(),
      table: tableInput.optional(),
      slides: z.array(z.object({ title: z.string().max(300), bullets: z.array(z.string().max(600)).max(20).optional() }).strict()).min(1).max(100).optional(),
      files: z.array(rel).max(2000).optional(),
    }).strict(),
    async run(i, ctx): Promise<ToolOutput> {
      const ws = get(i.workspace);
      const ext = extOf(i.path);
      const need = (v: unknown, what: string) => { if (v === undefined) throw new NotAttempted(`A .${ext} file is made from ${what}.`); };
      let bytes: Buffer;
      if (ext === "docx" || ext === "pdf" || ext === "html") {
        need(i.markdown, "`markdown`");
        bytes = ext === "docx" ? makeDocx(i.markdown!, i.title) : ext === "pdf" ? makePdf(i.markdown!, i.title) : Buffer.from(makeHtml(i.markdown!, i.title));
      } else if (ext === "xlsx" || ext === "csv") {
        need(i.table, "`table`");
        const t = i.table!;
        if (t.rows.some((r) => r.length !== t.columns.length)) throw new NotAttempted("Every row needs one value per column.");
        if (ext === "xlsx") bytes = makeXlsx({ columns: t.columns, rows: t.rows }, i.title);
        else {
          const cell = (v: string | number | null) => { const s = v === null ? "" : String(v); const safe = /^[\s﻿]*[=+\-@]/.test(s) && typeof v !== "number" ? `'${s}` : s; return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; };
          bytes = Buffer.from([t.columns, ...t.rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n");
        }
      } else if (ext === "pptx") {
        need(i.slides, "`slides`");
        bytes = makePptx(i.slides!.map((s) => ({ title: s.title, ...(s.bullets ? { bullets: s.bullets } : {}) })), i.title);
      } else if (ext === "zip") {
        need(i.files, "`files` of the workspace");
        bytes = makeZip(i.files!.map((f) => [f, ws.read(f)]));
      } else throw new NotAttempted("workspace_make makes .docx, .pdf, .html, .xlsx, .csv, .pptx or .zip; write other files with workspace_write.");
      const v = validateFile(i.path, bytes);
      if (!v.ok) return { text: `Did not save ${i.path}: the made file failed its check (${v.detail}).`, failed: true };
      const w = ws.write(i.path, bytes);
      ws.noteWritten(w.path, ctx.tainted || i.files?.some((f) => ws.isUntrusted(f)));
      return { text: `Made ${w.path} (${w.bytes} bytes). Check: ${v.detail}.` };
    },
  };

  const extract: Tool<{ workspace: string; path: string; to?: string | undefined }> = {
    name: "workspace_unzip",
    description: "Extract a .zip of the workspace into a folder of it. Archives with paths out of the folder, links, encryption or a suspicious size are refused. Extracted files count as outside text.",
    risk: "reversible",
    contained: true,
    group: WORKSPACE_GROUP,
    input: z.object({ workspace: id, path: rel, to: rel.optional() }).strict(),
    async run(i) {
      const ws = get(i.workspace);
      const dest = i.to ? ws.rel(i.to) : ws.rel(i.path).replace(/\.zip$/i, "");
      const entries = readZip(ws.read(i.path), { maxBytes: Math.max(0, ws.quotas.workspaceBytes - ws.usage().bytes) });
      for (const [name] of entries) if (ws.exists(`${dest}/${name}`)) throw new Error(`${dest}/${name} already exists; extract to another folder.`);
      for (const [name, data] of entries) ws.write(`${dest}/${name}`, data);
      ws.markUntrusted([dest]);
      return `Extracted ${entries.size} files into ${dest}/.`;
    },
  };

  // write_document and data_table write outside the project workspaces: their file has nothing here to be delivered from (E-1605).
  const NOT_HERE = "A file from write_document or data_table is in no workspace and needs no delivery: give its path in your answer.";
  const deliver: Tool<{ workspace: string; path: string }> = {
    name: "workspace_deliver",
    description: "Hand a finished workspace file to Michael: it is checked (Office files, PDF, CSV, JSON, HTML, ZIP), stored as a private download and attached in chat. Include the exact Markdown link from the result in the answer.",
    risk: "reversible",
    // Nothing leaves this computer: the file becomes a download only Michael's tenant can fetch, served as an attachment
    // with nosniff (never rendered in IMPEX's origin), so handing over a report after browsing does not ask.
    contained: true,
    group: WORKSPACE_GROUP,
    input: z.object({ workspace: z.string({ error: `the workspace the file is in. ${NOT_HERE}` }).pipe(id).describe("The workspace id from workspace_open."), path: rel }).strict(),
    async run(i): Promise<ToolOutput> {
      const ws = get(i.workspace);
      const clean = /^\s*(?:[/\\~]|[a-z]:)/i.test(i.path) ? "" : ws.rel(i.path);
      if (!clean || !ws.exists(clean)) throw new NotAttempted(`No file ${i.path.trim()} in this workspace. ${NOT_HERE}`);
      const bytes = ws.read(clean);
      const v = validateFile(clean, bytes);
      if (!v.ok) {
        ws.record("failed", `deliver ${clean}`, { evidence: v.detail });
        return { text: `Not delivered: ${clean} failed its check (${v.detail}). Fix it first.`, failed: true };
      }
      const h = deliverFile({ dataDir: o.dataDir, outputsDir: o.outputsDir, tenant: mine.tenant }, ws, clean, bytes, v.detail);
      return {
        text: `[${h.name}](${h.link}) — ${v.detail}, ${bytes.length} bytes.${h.saved ? `\nAlso saved at ${h.saved}` : ""}`,
        artifact: { name: h.name, path: h.link },
      };
    },
  };

  const progress: Tool<{ workspace: string; state: "planned" | "attempted" | "completed" | "failed" | "blocked"; text: string }> = {
    name: "workspace_progress",
    description: "Record where the work stands so it can be resumed after a restart: planned steps, attempted, completed, failed or blocked (what is needed). Verified is recorded by the tools themselves when a run passes or a file checks out.",
    risk: "reversible",
    contained: true,
    group: WORKSPACE_GROUP,
    input: z.object({ workspace: id, state: z.enum(PROGRESS_STATES.filter((s) => s !== "verified") as ["planned", "attempted", "completed", "failed", "blocked"]), text: z.string().min(1).max(600) }).strict(),
    async run(i, ctx) {
      get(i.workspace).record(i.state, i.text, { by: "model", outside: ctx.tainted });
      return `Recorded: ${i.state}.`;
    },
  };

  const checkpoint: Tool<{ workspace: string; action: "save" | "restore" | "changes"; id?: string | undefined; label?: string | undefined }> = {
    name: "workspace_checkpoint",
    description: "Save a checkpoint of a workspace's files before a risky change, list what changed since one, or restore one (undo).",
    risk: "reversible",
    contained: true,
    group: WORKSPACE_GROUP,
    input: z.object({ workspace: id, action: z.enum(["save", "restore", "changes"]), id: z.string().max(60).optional(), label: z.string().max(200).optional() }).strict(),
    async run(i, ctx) {
      const ws = get(i.workspace);
      if (i.action === "save") return `Saved checkpoint ${ws.checkpoint(i.label, ctx.tainted)}.`;
      const cp = i.id ?? ws.checkpoints().at(-1)?.id;
      if (!cp) return "No checkpoints yet.";
      if (i.action === "restore") { ws.restore(cp); ws.record("attempted", `Restored checkpoint ${cp}`, { by: "tool" }); return `Restored ${cp}.`; }
      const c = ws.changesSince(cp);
      return `Since ${cp}: added ${c.added.join(", ") || "none"}; changed ${c.changed.join(", ") || "none"}; removed ${c.removed.join(", ") || "none"}.`;
    },
  };

  const status: Tool<Record<string, never>> = {
    name: "workspace_capabilities",
    description: "What IMPEX can use right now (sandbox, browser, container, and each connected service), from a real check: available, unavailable, unauthorized, unsupported or failed, and why.",
    risk: "read_only",
    group: WORKSPACE_GROUP,
    input: z.object({}).strict(),
    async run() { return registry.report() || "No backends registered."; },
  };

  const claim: Tool<{ workspace: string; worker: string; paths?: string[] | undefined; release?: boolean | undefined }> = {
    name: "workspace_claim",
    description: "For several workers on one workspace: claim the files you will write (others cannot write them until you release), or release all your claims when done. Pass the same worker name to workspace_write, workspace_edit and workspace_move.",
    risk: "reversible",
    contained: true,
    group: WORKSPACE_GROUP,
    input: z.object({ workspace: id, worker: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/), paths: z.array(rel).max(200).optional(), release: z.boolean().optional() }).strict(),
    async run(i) {
      const ws = get(i.workspace);
      if (i.release) { ws.release(i.worker); return `Released every claim of ${i.worker}.`; }
      if (!i.paths?.length) throw new Error("Give the paths to claim, or release: true.");
      ws.claim(i.worker, i.paths);
      return `${i.worker} claimed ${i.paths.map((p) => ws.rel(p)).join(", ")}.`;
    },
  };

  return [open, files, read, write, edit, remove, run, make, extract, deliver, progress, checkpoint, status, claim];
}
