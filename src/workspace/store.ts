// Workspaces (ADR-0093): one folder per project, owned by one tenant, under data/workspaces/<tenant>/<id>/.
//   files/          the work itself (what the tools and the sandbox see)
//   checkpoints/    copies of files/ taken before risky steps, restorable
//   meta.json       title, objective, status, times
//   private         there when the title and objective come from his private data
//   progress.jsonl  what was planned, attempted, completed, verified, failed or blocked, with evidence
// A tenant's store object only ever opens that tenant's folder; nothing in it takes a tenant or an absolute path from
// its caller after construction. Quotas are checked before a write and after a sandbox run.
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { keptPrivate } from "../models/private-data.ts";
import { copyMarks, dropMarks } from "../models/private-files.ts";
import { renameRetry } from "../shared/fs-retry.ts";
import { cleanRelative, namesFolder, resolveInside, scanFiles, WorkspacePathError } from "./paths.ts";

export interface WorkspaceQuotas {
  /** Bytes of files/ in one workspace. */
  workspaceBytes: number;
  workspaceFiles: number;
  /** Bytes of all of one tenant's workspaces together, checkpoints included. */
  tenantBytes: number;
  tenantWorkspaces: number;
  checkpoints: number;
  /** Days without use before a workspace is archived, and days an archived one is kept. */
  idleDays: number;
  retentionDays: number;
}

export const DEFAULT_QUOTAS: WorkspaceQuotas = {
  workspaceBytes: 64 * 1024 * 1024,
  workspaceFiles: 5000,
  tenantBytes: 512 * 1024 * 1024,
  tenantWorkspaces: 40,
  checkpoints: 8,
  idleDays: 30,
  retentionDays: 90,
};

export const PROGRESS_STATES = ["planned", "attempted", "completed", "verified", "failed", "blocked"] as const;
export type ProgressState = (typeof PROGRESS_STATES)[number];
/** `private`: it may repeat his private business data (E-1498). What a tool records of itself is made of file names and counts and is not. */
/** `outside`: written by a task that had read outside text, so it may repeat what that said (E-1701). `session`: the conversation that made the project, in its first entry (E-1995). */
export interface ProgressEntry { at: number; state: ProgressState; text: string; evidence?: string; by?: "tool" | "model"; outside?: boolean; private?: true; session?: string }
export interface Checkpoint { id: string; label: string; at: number; outside?: boolean; private?: true }

const metaSchema = z.object({
  id: z.string(),
  tenant: z.string(),
  title: z.string(),
  objective: z.string(),
  status: z.enum(["active", "archived"]),
  createdAt: z.number(),
  lastUsedAt: z.number(),
  archivedAt: z.number().optional(),
  /** Set when a run or write found the workspace over its quota; writes stay refused until it is back under. */
  overQuota: z.boolean().optional(),
}).strict();
type StoredMeta = z.infer<typeof metaSchema>;
/**
 * `private`: its title and objective were written while his private business data was held (E-1498). The mark is an empty file
 * beside meta.json, not a field in it: a version of IMPEX that does not know the field refuses the whole file, and after a deploy
 * is taken back the project could not be opened any more.
 */
export type WorkspaceMeta = StoredMeta & { private?: true };
const PRIVATE_MARK = "private";

/** So many characters of a new text say that an edit was made. */
const TELLS = 30;
export class QuotaError extends Error {}
export class ClaimError extends Error {}

const TENANT = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const ID = /^w-[a-z0-9]{12}$/;
/** What can be the id of a workspace, or nothing: a name a model made up ("w-coffee-roaster") is none. */
export const workspaceId = (v: unknown): string | undefined => (typeof v === "string" && ID.test(v.trim()) ? v.trim() : undefined);
/** A copy of a project to try things in (`copyOf`): the tools open it by its id like any other; no list, search or clean-up by age knows it. */
const COPY = /^w-copy[a-z0-9]{8}$/;
const newId = (length: number) => randomBytes(9).toString("base64url").toLowerCase().replace(/[^a-z0-9]/g, "0").slice(0, length);

/** A folder-safe name for a tenant id: kept when it is already one, otherwise a stable hash (no id text on disk). */
export function tenantKey(id: string): string {
  if (TENANT.test(id)) return id;
  return "t-" + createHash("sha256").update(id).digest("hex").slice(0, 24);
}

const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)));
const STOP = new Set(["the", "and", "for", "with", "that", "this", "continue", "keep", "working", "work", "building", "build", "make", "making", "my", "our", "please", "again", "project", "finish", "resume", "going"]);

function writeAtomic(file: string, data: string | Buffer): void {
  const tmp = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, data, { mode: 0o600 });
  try {
    renameRetry(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

function dirBytes(dir: string): number {
  return scanFiles(dir).bytes;
}

/** Claims are per workspace folder and shared by every object that opens it in this process. */
const CLAIMS = new Map<string, Map<string, string>>(); // dir -> path -> worker

export class Workspace {
  readonly dir: string;
  readonly filesDir: string;
  private readonly owner: TenantWorkspaces;

  constructor(owner: TenantWorkspaces, dir: string) {
    this.owner = owner;
    this.dir = dir;
    this.filesDir = path.join(dir, "files");
  }

  private get claims(): Map<string, string> {
    let m = CLAIMS.get(this.dir);
    if (!m) CLAIMS.set(this.dir, (m = new Map()));
    return m;
  }

  private stored(): StoredMeta {
    return metaSchema.parse(JSON.parse(fs.readFileSync(path.join(this.dir, "meta.json"), "utf8")));
  }
  get meta(): WorkspaceMeta {
    return { ...this.stored(), ...(fs.existsSync(path.join(this.dir, PRIVATE_MARK)) ? { private: true as const } : {}) };
  }
  /** The folder name: fixed for the object's life, readable even after the workspace was deleted. */
  get id(): string { return path.basename(this.dir); }
  get quotas(): WorkspaceQuotas { return this.owner.quotas; }

  saveMeta(change: Partial<StoredMeta>): StoredMeta {
    const next = metaSchema.parse({ ...this.stored(), ...change });
    writeAtomic(path.join(this.dir, "meta.json"), JSON.stringify(next, null, 2));
    return next;
  }

  touch(): void { this.saveMeta({ lastUsedAt: this.owner.now() }); }

  /**
   * A path as a tool was given it, as it is kept here. Weak models put the workspace's own id in front of it, the way IMPEX names a
   * file to the owner ("w-.../notes/a.md"). Read as a folder, that made a second project inside the first (E-1705). A folder of that
   * name that is really there keeps its path.
   */
  rel(input: string): string {
    const own = `${this.meta.id}/`;
    let clean = cleanRelative(input);
    while (`${clean}/`.startsWith(own) && !fs.lstatSync(path.join(this.filesDir, ...clean.split("/")), { throwIfNoEntry: false })) {
      if (clean === this.meta.id) throw new WorkspacePathError(`${clean} is this workspace itself. Give the path of a file or folder in it, for example notes/a.md.`);
      clean = clean.slice(own.length);
    }
    return clean;
  }

  /** Absolute path of a workspace file (checked: inside, no links). */
  resolve(rel: string): string { return resolveInside(this.filesDir, this.rel(rel)); }

  usage(): { files: number; bytes: number } {
    const s = scanFiles(this.filesDir);
    return { files: s.files.length, bytes: s.bytes };
  }

  list(prefix = ""): Array<{ path: string; bytes: number }> {
    const p = !prefix || (cleanRelative(prefix) === this.meta.id && !fs.existsSync(path.join(this.filesDir, this.meta.id))) ? "" : this.rel(prefix);
    return scanFiles(this.filesDir).files
      .filter(([f]) => !p || f === p || f.startsWith(`${p}/`))
      .map(([f, bytes]) => ({ path: f, bytes }));
  }

  read(rel: string): Buffer {
    const file = this.resolve(rel);
    const info = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!info?.isFile()) throw new WorkspacePathError(`No file ${this.rel(rel)} in this workspace.`);
    return fs.readFileSync(file);
  }

  exists(rel: string): boolean {
    return Boolean(fs.lstatSync(this.resolve(rel), { throwIfNoEntry: false })?.isFile());
  }

  /** Workers that write in parallel claim their files first; a file claimed by another worker cannot be written. */
  claim(worker: string, paths: string[]): void {
    const clean = paths.map((p) => this.rel(p));
    const taken = clean.filter((p) => this.claims.has(p) && this.claims.get(p) !== worker);
    if (taken.length) throw new ClaimError(`Already claimed by another worker: ${taken.join(", ")}.`);
    for (const p of clean) this.claims.set(p, worker);
  }
  release(worker: string): void {
    for (const [p, w] of this.claims) if (w === worker) this.claims.delete(p);
  }
  private checkClaim(rel: string, worker?: string): void {
    const holder = this.claims.get(rel);
    if (holder !== undefined && holder !== worker) throw new ClaimError(`${rel} is claimed by worker ${holder}.`);
  }

  /** An empty folder, for a path the caller wrote as one ("notes/"). Writing a file makes its folders by itself. */
  makeFolder(rel: string): string {
    const clean = this.rel(rel);
    const dir = this.resolve(clean);
    if (fs.lstatSync(dir, { throwIfNoEntry: false })?.isFile()) throw new WorkspacePathError(`"${clean}" is a file, not a folder. Delete it (workspace_move without "to") or use another folder name.`);
    fs.mkdirSync(dir, { recursive: true });
    this.resolve(clean); // recheck nothing was swapped for a link
    this.touch();
    return clean;
  }

  write(rel: string, content: string | Buffer, o: { worker?: string } = {}): { path: string; bytes: number; created: boolean } {
    const clean = this.rel(rel);
    if (namesFolder(rel)) throw new WorkspacePathError(`"${clean}/" names a folder: give the file a name too, for example ${clean}/notes.md. Nothing was written.`);
    this.checkClaim(clean, o.worker);
    const file = this.resolve(clean);
    const data = typeof content === "string" ? Buffer.from(content, "utf8") : content;
    const before = fs.lstatSync(file, { throwIfNoEntry: false });
    if (before && !before.isFile()) throw new WorkspacePathError(`${clean} is a folder.`);
    const q = this.owner.quotas;
    const use = this.usage();
    const nextBytes = use.bytes - (before?.size ?? 0) + data.length;
    if (nextBytes > q.workspaceBytes) throw new QuotaError(`This workspace would exceed its ${Math.round(q.workspaceBytes / 1048576)} MB limit.`);
    if (!before && use.files + 1 > q.workspaceFiles) throw new QuotaError(`This workspace is at its ${q.workspaceFiles}-file limit.`);
    this.owner.checkTenantRoom(data.length - (before?.size ?? 0));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.resolve(clean); // the folders just made are real folders; recheck nothing was swapped for a link
    writeAtomic(file, data);
    this.touch();
    return { path: clean, bytes: data.length, created: !before };
  }

  /** Replace exactly one occurrence of `find` (or every one with `all`). `replaced: 0`: the new text is there already, from before or because it is the old one. */
  edit(rel: string, find: string, replace: string, o: { all?: boolean; worker?: string } = {}): { path: string; replaced: number } {
    if (!find) throw new Error("Say what text to replace.");
    const text = this.read(rel).toString("utf8");
    const count = text.split(find).length - 1;
    if (count === 0) {
      // Asked for again after a restart, when the conversation had lost sight of it (E-1791). A few words could be there by chance.
      if (replace.trim().length >= TELLS && text.includes(replace)) return { path: this.rel(rel), replaced: 0 };
      throw new Error(`The text to replace was not found in ${this.rel(rel)}.`);
    }
    if (count > 1 && !o.all) throw new Error(`The text to replace occurs ${count} times in ${this.rel(rel)}; give more context or set all.`);
    if (find === replace) return { path: this.rel(rel), replaced: 0 };
    const next = o.all ? text.split(find).join(replace) : text.replace(find, () => replace);
    this.write(rel, next, o.worker !== undefined ? { worker: o.worker } : {});
    return { path: this.rel(rel), replaced: o.all ? count : 1 };
  }

  remove(rel: string, o: { worker?: string } = {}): void {
    const clean = this.rel(rel);
    // It speaks of a copy that is not there; what it would delete is the only one.
    if (clean !== cleanRelative(rel)) throw new WorkspacePathError(`There is no folder ${this.meta.id} in this workspace: that id in front of a path means the workspace itself. To delete ${clean}, give that path. Nothing was deleted.`);
    this.checkClaim(clean, o.worker);
    const file = this.resolve(clean);
    const info = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!info) throw new WorkspacePathError(`No ${clean} in this workspace.`);
    fs.rmSync(file, { recursive: info.isDirectory() });
    this.touch();
  }

  /** Returns where it went. "archive/" means into that folder, except for a folder moved to a new name ("drafts/" to "final/"). */
  move(from: string, to: string, o: { worker?: string } = {}): string {
    const a = this.rel(from);
    const src = this.resolve(a);
    const info = fs.lstatSync(src, { throwIfNoEntry: false });
    const named = this.rel(to);
    const into = namesFolder(to) && !(info?.isDirectory() && !fs.lstatSync(this.resolve(named), { throwIfNoEntry: false }));
    const b = into ? `${named}/${a.split("/").at(-1)!}` : named;
    this.checkClaim(a, o.worker);
    this.checkClaim(b, o.worker);
    const dst = this.resolve(b);
    if (!info) throw new WorkspacePathError(`No ${a} in this workspace.`);
    if (a === b) return b; // where it is already, named in two ways
    if (fs.lstatSync(dst, { throwIfNoEntry: false })) throw new WorkspacePathError(`${b} already exists.`);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    renameRetry(src, dst);
    // What came from outside still does under its new name (E-1518).
    const outside = this.isUntrusted(a) ? [b] : [...this.untrusted()].filter((p) => p.startsWith(`${a}/`)).map((p) => b + p.slice(a.length));
    if (outside.length) this.markUntrusted(outside);
    this.touch();
    return b;
  }

  // ------------------------------------------------------------------ provenance
  /** Files that came from outside (a download, an upload, an extracted archive, a page, what a task wrote after reading one): reading them taints a task. */
  untrusted(): Set<string> {
    try { return new Set(JSON.parse(fs.readFileSync(path.join(this.dir, "untrusted.json"), "utf8")) as string[]); }
    catch { return new Set(); }
  }
  markUntrusted(paths: string[]): void {
    const set = this.untrusted();
    for (const p of paths) set.add(this.rel(p));
    writeAtomic(path.join(this.dir, "untrusted.json"), JSON.stringify([...set].sort()));
  }
  /** A tool wrote the whole file: marked when it may hold outside text, unmarked when a clean task wrote it anew (E-1518, as E-1290 for documents). */
  noteWritten(rel: string, outside: boolean | undefined): void {
    const clean = this.rel(rel);
    if (outside) { if (!this.isUntrusted(clean)) this.markUntrusted([clean]); return; }
    const set = this.untrusted();
    if (set.delete(clean)) writeAtomic(path.join(this.dir, "untrusted.json"), JSON.stringify([...set].sort()));
  }
  isUntrusted(rel: string): boolean {
    const set = this.untrusted();
    const clean = this.rel(rel);
    return [...set].some((p) => p === clean || clean.startsWith(`${p}/`));
  }

  // ------------------------------------------------------------------ checkpoints
  checkpoints(): Checkpoint[] {
    const dir = path.join(this.dir, "checkpoints");
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir)
      .filter((n) => /^c-\d+-[a-z0-9]+$/.test(n))
      .map((n) => {
        try { return { id: n, ...(JSON.parse(fs.readFileSync(path.join(dir, n, "checkpoint.json"), "utf8")) as Omit<Checkpoint, "id">) }; }
        catch { return undefined; }
      })
      .filter((c): c is Checkpoint => Boolean(c))
      .sort((x, y) => x.at - y.at || (x.id < y.id ? -1 : 1));
  }

  checkpoint(label = "", outside = false): string {
    const id = `c-${this.owner.now()}-${randomBytes(3).toString("hex")}`;
    const dir = path.join(this.dir, "checkpoints", id);
    const bytes = this.usage().bytes;
    this.owner.checkTenantRoom(bytes);
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(this.filesDir)) fs.cpSync(this.filesDir, path.join(dir, "files"), { recursive: true, verbatimSymlinks: true });
    else fs.mkdirSync(path.join(dir, "files"));
    fs.writeFileSync(path.join(dir, "checkpoint.json"), JSON.stringify({ label: (label || "checkpoint").slice(0, 200), at: this.owner.now(), untrusted: [...this.untrusted()], ...(outside ? { outside } : {}), ...(label ? keptPrivate(label) : {}) }));
    const all = this.checkpoints();
    for (const old of all.slice(0, Math.max(0, all.length - this.owner.quotas.checkpoints))) {
      fs.rmSync(path.join(this.dir, "checkpoints", old.id), { recursive: true, force: true });
    }
    return id;
  }

  restore(id: string): void {
    if (!/^c-\d+-[a-z0-9]+$/.test(id)) throw new Error("No such checkpoint.");
    const src = path.join(this.dir, "checkpoints", id, "files");
    if (!fs.existsSync(src)) throw new Error("No such checkpoint.");
    fs.rmSync(this.filesDir, { recursive: true, force: true });
    fs.cpSync(src, this.filesDir, { recursive: true, verbatimSymlinks: true });
    try { this.markUntrusted((JSON.parse(fs.readFileSync(path.join(path.dirname(src), "checkpoint.json"), "utf8")) as { untrusted?: string[] }).untrusted ?? []); } catch { /* an old checkpoint: the marks stay as they are */ }
    this.touch();
  }

  /** Files added, changed or removed since a checkpoint. */
  changesSince(id: string): { added: string[]; changed: string[]; removed: string[] } {
    const base = path.join(this.dir, "checkpoints", id, "files");
    if (!/^c-\d+-[a-z0-9]+$/.test(id) || !fs.existsSync(base)) throw new Error("No such checkpoint.");
    const then = new Map(scanFiles(base).files);
    const now = new Map(scanFiles(this.filesDir).files);
    const added: string[] = [], changed: string[] = [], removed: string[] = [];
    for (const [f] of now) {
      if (!then.has(f)) added.push(f);
      else if (!fs.readFileSync(path.join(base, f)).equals(fs.readFileSync(path.join(this.filesDir, f)))) changed.push(f);
    }
    for (const [f] of then) if (!now.has(f)) removed.push(f);
    return { added, changed, removed };
  }

  // ------------------------------------------------------------------ progress
  record(state: ProgressState, text: string, o: Pick<ProgressEntry, "evidence" | "by" | "outside" | "private" | "session"> = {}): ProgressEntry {
    const entry: ProgressEntry = { at: this.owner.now(), state, text: text.slice(0, 600), ...(o.evidence ? { evidence: o.evidence.slice(0, 600) } : {}), by: o.by ?? "tool", ...(o.outside ? { outside: true } : {}), ...(o.private ? { private: true } : o.by === "model" ? keptPrivate(text) : {}), ...(o.session ? { session: o.session } : {}) };
    fs.appendFileSync(path.join(this.dir, "progress.jsonl"), JSON.stringify(entry) + "\n");
    this.touch();
    return entry;
  }

  progress(): ProgressEntry[] {
    const file = path.join(this.dir, "progress.jsonl");
    if (!fs.existsSync(file)) return [];
    const out: ProgressEntry[] = [];
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try { out.push(JSON.parse(line) as ProgressEntry); } catch { /* a torn last line after a crash is skipped */ }
    }
    return out;
  }
}

export class TenantWorkspaces {
  readonly tenant: string;
  readonly root: string;
  readonly quotas: WorkspaceQuotas;
  readonly now: () => number;

  constructor(o: { root: string; tenant: string; quotas: WorkspaceQuotas; now: () => number }) {
    this.tenant = tenantKey(o.tenant);
    this.root = path.join(o.root, this.tenant);
    this.quotas = o.quotas;
    this.now = o.now;
  }

  private ids(): string[] {
    if (!fs.existsSync(this.root)) return [];
    return fs.readdirSync(this.root).filter((n) => ID.test(n) && !COPY.test(n) && fs.existsSync(path.join(this.root, n, "meta.json")));
  }

  usedBytes(): number { return fs.existsSync(this.root) ? dirBytes(this.root) : 0; }

  checkTenantRoom(extra: number): void {
    if (extra > 0 && this.usedBytes() + extra > this.quotas.tenantBytes) {
      throw new QuotaError(`Your workspaces together would exceed their ${Math.round(this.quotas.tenantBytes / 1048576)} MB limit; archive or delete one first.`);
    }
  }

  create(o: { title: string; objective?: string; private?: true }): Workspace {
    const title = o.title.trim().slice(0, 120);
    if (!title) throw new Error("Give the workspace a title.");
    const active = this.list().length;
    if (active >= this.quotas.tenantWorkspaces) throw new QuotaError(`You have ${active} workspaces, the limit; archive or delete one first.`);
    const id = `w-${newId(12)}`;
    const dir = path.join(this.root, id);
    fs.mkdirSync(path.join(dir, "files"), { recursive: true, mode: 0o700 });
    const now = this.now();
    const meta: StoredMeta = { id, tenant: this.tenant, title, objective: (o.objective ?? title).slice(0, 2000), status: "active", createdAt: now, lastUsedAt: now };
    if (o.private) fs.writeFileSync(path.join(dir, PRIVATE_MARK), "");
    writeAtomic(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2));
    return new Workspace(this, dir);
  }

  /** A copy of a project's files, so that trying them out changes nothing in it. What came from outside stays marked in it. */
  copyOf(ws: Workspace): Workspace {
    const { bytes } = ws.usage();
    this.checkTenantRoom(bytes);
    const id = `w-copy${newId(8)}`;
    const dir = path.join(this.root, id);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.cpSync(ws.filesDir, path.join(dir, "files"), { recursive: true, verbatimSymlinks: true });
    const outside = [...ws.untrusted()];
    if (outside.length) writeAtomic(path.join(dir, "untrusted.json"), JSON.stringify(outside));
    const { title, objective, private: isPrivate } = ws.meta;
    if (isPrivate) fs.writeFileSync(path.join(dir, PRIVATE_MARK), "");
    copyMarks(ws.meta.id, id);
    const now = this.now();
    const meta: StoredMeta = { id, tenant: this.tenant, title: `Copy of ${title}`.slice(0, 120), objective, status: "active", createdAt: now, lastUsedAt: now };
    writeAtomic(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2)); // last: without it the folder is no workspace
    return new Workspace(this, dir);
  }

  /** Delete every copy but these. One whose files are still in use (Windows) goes the next time. */
  dropCopies(keep: readonly string[] = []): void {
    if (!fs.existsSync(this.root)) return;
    for (const id of fs.readdirSync(this.root).filter((n) => COPY.test(n) && !keep.includes(n))) {
      try { fs.rmSync(path.join(this.root, id), { recursive: true, force: true, maxRetries: 2 }); dropMarks(id); } catch { /* the next time */ }
    }
  }

  /** A workspace of this tenant, or undefined (an id of another tenant is simply not found). */
  get(id: string): Workspace | undefined {
    if (!ID.test(id)) return undefined;
    const dir = path.join(this.root, id);
    if (!fs.existsSync(path.join(dir, "meta.json"))) return undefined;
    const ws = new Workspace(this, dir);
    return ws.meta.tenant === this.tenant ? ws : undefined;
  }

  list(o: { archived?: boolean } = {}): WorkspaceMeta[] {
    return this.ids()
      .map((id) => this.get(id)?.meta)
      .filter((m): m is WorkspaceMeta => Boolean(m) && (o.archived ? true : m!.status === "active"))
      .sort((a, b) => b.lastUsedAt - a.lastUsedAt);
  }

  /** Workspaces whose title or objective share words with `query`, best first. Never picks one by itself. */
  find(query: string): WorkspaceMeta[] {
    const q = words(query);
    if (!q.size) return [];
    const scored = this.list({ archived: true }).map((m) => {
      const w = words(`${m.title} ${m.objective}`);
      let hit = 0;
      for (const x of q) if (w.has(x) || [...w].some((y) => y.startsWith(x) || x.startsWith(y))) hit++;
      return { m, score: hit / q.size };
    }).filter((s) => s.score > 0);
    if (!scored.length) return [];
    const best = Math.max(...scored.map((s) => s.score));
    return scored.filter((s) => s.score >= best - 1e-9).sort((a, b) => b.m.lastUsedAt - a.m.lastUsedAt).map((s) => s.m);
  }

  /** Workspaces in use whose title says the same in other words: "invoicing-comparison" is "Invoicing Comparison Project", "Week 3 report" is not "Week 4 report". */
  titled(title: string): WorkspaceMeta[] {
    const told = (s: string) => new Set(s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => (w.length > 2 || /\d/.test(w)) && !STOP.has(w)));
    const a = told(title);
    return this.list().filter((m) => {
      const b = told(m.title), both = [...a].filter((w) => b.has(w)).length;
      return a.size && b.size ? both / (a.size + b.size - both) >= 0.8 : m.title.trim() === title.trim();
    });
  }

  archive(id: string): void {
    const ws = this.get(id);
    if (!ws) throw new Error("No such workspace.");
    ws.saveMeta({ status: "archived", archivedAt: this.now() });
  }

  reopen(id: string): Workspace {
    const ws = this.get(id);
    if (!ws) throw new Error("No such workspace.");
    ws.saveMeta({ status: "active", lastUsedAt: this.now() });
    return ws;
  }

  remove(id: string): void {
    const ws = this.get(id);
    if (!ws) throw new Error("No such workspace.");
    fs.rmSync(ws.dir, { recursive: true, force: true });
  }

  /** Archive idle workspaces, delete archived ones past retention. Returns what it did. */
  expire(): { archived: string[]; deleted: string[] } {
    const now = this.now();
    const archived: string[] = [], deleted: string[] = [];
    for (const m of this.list({ archived: true })) {
      if (m.status === "active" && now - m.lastUsedAt > this.quotas.idleDays * 86_400_000) { this.archive(m.id); archived.push(m.id); }
      else if (m.status === "archived" && now - (m.archivedAt ?? m.lastUsedAt) > this.quotas.retentionDays * 86_400_000) { this.remove(m.id); deleted.push(m.id); }
    }
    return { archived, deleted };
  }
}

export class WorkspaceStore {
  readonly root: string;
  private readonly quotas: WorkspaceQuotas;
  private readonly now: () => number;
  constructor(o: { root: string; quotas?: Partial<WorkspaceQuotas>; now?: () => number }) {
    this.root = path.resolve(o.root);
    this.quotas = { ...DEFAULT_QUOTAS, ...o.quotas };
    this.now = o.now ?? Date.now;
  }
  forTenant(tenant: string): TenantWorkspaces {
    return new TenantWorkspaces({ root: this.root, tenant, quotas: this.quotas, now: this.now });
  }
  tenants(): string[] {
    return fs.existsSync(this.root) ? fs.readdirSync(this.root).filter((n) => TENANT.test(n)) : [];
  }
  expireAll(): { archived: number; deleted: number } {
    let archived = 0, deleted = 0;
    for (const t of this.tenants()) {
      const r = this.forTenant(t).expire();
      archived += r.archived.length;
      deleted += r.deleted.length;
    }
    return { archived, deleted };
  }
}
