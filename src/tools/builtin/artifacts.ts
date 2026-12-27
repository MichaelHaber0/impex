import fs from "node:fs";
import { renameRetry } from "../../shared/fs-retry.ts";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { readCsvRecords } from "../../business-os/csv.ts";
import { NotAttempted } from "../outcome.ts";
import type { Tool } from "../registry.ts";

const MAX_BYTES = 512 * 1024;
const format = z.enum(["txt", "md", "json", "csv"]);
const mime = {
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  json: "application/json; charset=utf-8",
  csv: "text/csv; charset=utf-8",
};
const fileName = /^[a-z0-9][a-z0-9._-]{0,79}$/i;
/** The name of a file IMPEX made, as people write it: letters of any language, spaces and apostrophes (a shortcut is called what its file is, ADR-0384), nothing that means something in a path, a link or a header. */
const storedName = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} '._-]{0,79}$/u;
export const ARTIFACT_PATH = /^\/v1\/artifacts\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/;
const stored = z.object({ name: z.string().regex(fileName), content: z.string() }).strict();
const input = z.object({
  name: z.string().regex(fileName).describe("Download filename, including its extension."),
  format,
  content: z.string().max(MAX_BYTES).optional().describe("The file's text (also CSV text)."),
  rows: z.array(z.array(z.string().max(8192)).min(1).max(100)).min(1).max(1000).optional().describe("For csv, instead of content: rows, header first."),
}).strict();

/** A name the store takes, from any file name: plain letters, digits, dot, dash and underscore. */
export function artifactName(name: string): string {
  const ext = path.extname(name), plain = path.basename(name, ext).normalize("NFKD").replace(/\p{M}+/gu, "").replace(/[^a-z0-9._-]+/gi, "-").replace(/^[^a-z0-9]+/i, "").slice(0, 60).replace(/[-.]+$/, "");
  return `${plain || "IMPEX"}${ext}`;
}

function directory(dataDir: string) {
  return path.join(dataDir, "chat-artifacts");
}

const binMeta = z.object({
  name: z.string().regex(storedName),
  contentType: z.string().max(200),
  bytes: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  tenant: z.string().max(80),
  workspace: z.string().max(40).optional(),
  validation: z.string().max(400).optional(),
  createdAt: z.number(),
}).strict();
export type StoredArtifact = z.infer<typeof binMeta>;
export const MAX_BINARY_ARTIFACT = 20 * 1024 * 1024;

/** Store any file (binary too) with its owner tenant and a receipt (ADR-0093). Read back and compared before it is reported. */
export function storeArtifact(dataDir: string, a: { name: string; bytes: Buffer; contentType: string; tenant: string; workspace?: string; validation?: string; now?: number }): { id: string; path: string; meta: StoredArtifact } {
  if (!storedName.test(a.name)) throw new Error("The name of a file uses letters, digits, spaces, apostrophes, dots, dashes and underscores (max 80).");
  if (a.bytes.length > MAX_BINARY_ARTIFACT) throw new Error("The file is larger than the 20 MB artifact limit.");
  const dir = directory(dataDir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const id = randomUUID();
  const meta = binMeta.parse({ name: a.name, contentType: a.contentType, bytes: a.bytes.length, sha256: createHash("sha256").update(a.bytes).digest("hex"), tenant: a.tenant, ...(a.workspace ? { workspace: a.workspace } : {}), ...(a.validation ? { validation: a.validation.slice(0, 400) } : {}), createdAt: a.now ?? Date.now() });
  const bin = path.join(dir, `${id}.bin`), info = path.join(dir, `${id}.meta.json`);
  try {
    fs.writeFileSync(bin + ".partial", a.bytes, { flag: "wx", mode: 0o600 });
    renameRetry(bin + ".partial", bin);
    fs.writeFileSync(info + ".partial", JSON.stringify(meta), { flag: "wx", mode: 0o600 });
    renameRetry(info + ".partial", info);
    const back = readArtifact(dataDir, id, a.tenant);
    if (!back?.bytes.equals(a.bytes)) throw new Error("Could not verify the stored artifact.");
  } catch (error) {
    for (const f of [bin, info, bin + ".partial", info + ".partial"]) fs.rmSync(f, { force: true });
    throw error;
  }
  return { id, path: `/v1/artifacts/${id}`, meta };
}

/** A damaged file is no file: undefined, not an error of the page that asks for it (GitHub 245). */
function jsonIn(file: string): unknown {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return undefined; }
}

/** A stored artifact, only for its own tenant (text artifacts made before ADR-0093 belong to the owner). */
export function readArtifact(dataDir: string, id: string, tenant = "owner") {
  if (!ARTIFACT_PATH.test(`/v1/artifacts/${id}`)) return undefined;
  const file = path.join(directory(dataDir), id);
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) {
    const info = fs.lstatSync(`${file}.meta.json`, { throwIfNoEntry: false });
    const bin = fs.lstatSync(`${file}.bin`, { throwIfNoEntry: false });
    if (!info?.isFile() || !bin?.isFile() || bin.size > MAX_BINARY_ARTIFACT) return undefined;
    const meta = binMeta.safeParse(jsonIn(`${file}.meta.json`));
    if (!meta.success || meta.data.tenant !== tenant || meta.data.bytes !== bin.size) return undefined;
    return { name: meta.data.name, bytes: fs.readFileSync(`${file}.bin`), contentType: meta.data.contentType, meta: meta.data };
  }
  if (tenant !== "owner" || !stat.isFile() || stat.size > MAX_BYTES * 6 + 256) return undefined;
  const read = stored.safeParse(jsonIn(file));
  if (!read.success) return undefined;
  const { data } = read;
  const extension = format.safeParse(path.extname(data.name).slice(1).toLowerCase());
  return {
    name: data.name,
    bytes: Buffer.from(data.content, "utf8"),
    contentType: extension.success ? mime[extension.data] : "application/octet-stream",
  };
}

/** The header a file downloads under: a name outside plain ASCII also goes as RFC 6266 wants it, since a header takes nothing else. */
export function downloadHeader(name: string): string {
  const plain = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const full = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${plain}"${plain === name ? "" : `; filename*=UTF-8''${full}`}`;
}

function csvCell(value: string) {
  const safe = /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function createArtifactTool(dataDir: string): Tool<z.infer<typeof input>> {
  return {
    name: "create_artifact",
    description: "Create a private text, Markdown, JSON or CSV file to download in the IMPEX web chat. Include the exact Markdown download link from the result.",
    risk: "reversible",
    newOwnDocument: () => true, // always a new private file under a random id: nothing is replaced and nothing leaves (E-1284)
    input,
    async run(args, { signal }) {
      signal.throwIfAborted();
      if (!args.name.toLowerCase().endsWith("." + args.format)) throw new NotAttempted("The filename extension must match the format.");
      let content: string;
      if (args.format === "csv") {
        if (args.content !== undefined && args.rows) throw new NotAttempted("Give the table once: as rows or as CSV text in content, not both.");
        let rows = args.rows;
        if (args.content !== undefined) try { rows = readCsvRecords(args.content).map((r) => r.cells); } catch (e) { throw new NotAttempted(`The content is not valid CSV: ${e instanceof Error ? e.message : String(e)}`); }
        if (!rows?.length || rows.some((row) => row.length !== rows[0]!.length)) {
          throw new NotAttempted('CSV needs rows (or CSV text) with a consistent column count. In CSV text a cell with a comma in it needs quotes: "1,200.00".');
        }
        content = rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
      } else {
        if (args.rows || !args.content?.trim()) throw new NotAttempted("Provide nonempty file content.");
        content = args.content;
        if (args.format === "json") try { JSON.parse(content); } catch (e) { throw new NotAttempted(`The content is not valid JSON: ${e instanceof Error ? e.message : String(e)}`); }
      }
      if (Buffer.byteLength(content) > MAX_BYTES) throw new Error("The artifact exceeds 512 KiB.");
      const dir = directory(dataDir);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const id = randomUUID();
      const file = path.join(dir, id);
      try {
        fs.writeFileSync(file + ".partial", JSON.stringify({ name: args.name, content }), { flag: "wx", mode: 0o600 });
        renameRetry(file + ".partial", file);
        const recorded = readArtifact(dataDir, id);
        if (!recorded?.bytes.equals(Buffer.from(content, "utf8")) || recorded.name !== args.name) throw new Error("Could not verify the stored artifact.");
      } catch (error) {
        fs.rmSync(file + ".partial", { force: true });
        fs.rmSync(file, { force: true });
        throw error;
      }
      const link = `/v1/artifacts/${id}`;
      return { text: `[${args.name}](${link})`, artifact: { name: args.name, path: link } };
    },
  };
}
