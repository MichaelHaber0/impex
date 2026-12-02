import fs from "node:fs";
import { renameRetry } from "../../shared/fs-retry.ts";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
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
export const ARTIFACT_PATH = /^\/v1\/artifacts\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/;
const stored = z.object({ name: z.string().regex(fileName), content: z.string() }).strict();
const input = z.object({
  name: z.string().regex(fileName).describe("Download filename, including its extension."),
  format,
  content: z.string().max(MAX_BYTES).optional().describe("File content for txt, md or json."),
  rows: z.array(z.array(z.string().max(8192)).min(1).max(100)).min(1).max(1000).optional().describe("Rows, including the header, for csv."),
}).strict();

function directory(dataDir: string) {
  return path.join(dataDir, "chat-artifacts");
}

export function readArtifact(dataDir: string, id: string) {
  if (!ARTIFACT_PATH.test(`/v1/artifacts/${id}`)) return undefined;
  const file = path.join(directory(dataDir), id);
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > MAX_BYTES * 6 + 256) return undefined;
  const data = stored.parse(JSON.parse(fs.readFileSync(file, "utf8")));
  const extension = format.safeParse(path.extname(data.name).slice(1).toLowerCase());
  return {
    name: data.name,
    bytes: Buffer.from(data.content, "utf8"),
    contentType: extension.success ? mime[extension.data] : "application/octet-stream",
  };
}

function csvCell(value: string) {
  const safe = /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function createArtifactTool(dataDir: string): Tool<z.infer<typeof input>> {
  return {
    name: "create_artifact",
    description: "Create a private downloadable text, Markdown, JSON or CSV file for the authenticated IMPEX web chat. Include the exact Markdown download link from the result.",
    risk: "reversible",
    input,
    async run(args, { signal }) {
      signal.throwIfAborted();
      if (!args.name.toLowerCase().endsWith("." + args.format)) throw new Error("The filename extension must match the format.");
      let content: string;
      if (args.format === "csv") {
        const rows = args.rows;
        if (args.content !== undefined || !rows || rows.some((row) => row.length !== rows[0]!.length)) {
          throw new Error("CSV needs rows with a consistent column count and no separate content.");
        }
        content = rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
      } else {
        if (args.rows || !args.content?.trim()) throw new Error("Provide nonempty file content.");
        content = args.content;
        if (args.format === "json") JSON.parse(content);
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
