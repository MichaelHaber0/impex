import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { unreadQuotes } from "../../src/brain/quotes.ts";
import { officeWords } from "../../src/shared/office-text.ts";
import { makeZip } from "../../src/workspace/artifacts.ts";
import { NodePermissionBackend } from "../../src/workspace/sandbox.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";
import { workspaceTools } from "../../src/workspace/tools.ts";
import type { Tool, ToolContext } from "../../src/tools/registry.ts";

// E-1999: in a live goal the plan had to be two to three pages. It was made as a .docx of 363 words, one page, and neither the goal nor its
// final check could see that: workspace_read answered for a Word file only how many bytes it has and that it is valid.

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "ws-office-"));
const ctx: ToolContext = { signal: new AbortController().signal, now: Date.now, fetch: (() => { throw new Error("no network"); }) as never };
async function project() {
  const store = new WorkspaceStore({ root: tmp() });
  const tools = new Map(workspaceTools({ store, tenant: "owner", dataDir: tmp(), backends: [new NodePermissionBackend()], outputsDir: tmp() }).map((t) => [t.name, t as Tool<unknown>]));
  const call = async (name: string, input: Record<string, unknown>) => { const t = tools.get(name)!, out = await t.run(t.input.parse(input), ctx); return typeof out === "string" ? out : out.text; };
  const workspace = /w-[a-z0-9]{12}/.exec(await call("workspace_open", { title: "Launch kit" }))![0];
  const ws = store.forTenant("owner").get(workspace)!;
  return { ws, make: (path: string, o: object) => call("workspace_make", { workspace, path, ...o }), read: (path: string, o: object = {}) => call("workspace_read", { workspace, path, ...o }) };
}

test("E-1999: the text of a Word file is read, with its lines, its length and its tables row by row", async () => {
  const p = await project();
  await p.make("plan.docx", { markdown: "# Launch plan\n\nWash cars in Austin.\n\n- Quick Wash\n- Full Detail\n\n| Package | Price |\n|---|---|\n| Quick Wash | $49 |\n| Full Detail | $129 |" });
  const text = await p.read("plan.docx");
  assert.match(text, /^plan\.docx \(lines 1–\d+ of \d+[^\n]* valid docx/);
  assert.match(text, /\n1\| Launch plan\n/);
  assert.match(text, /\| Wash cars in Austin\.\n/);
  assert.match(text, /\| Quick Wash \| \$49\n/);
  assert.match(text, /^[^\n]*, 18 words, /, "how long it is stands in the first line");
});

test("E-1999: a long paragraph can be read to its end, and a range works", async () => {
  const p = await project();
  await p.make("long.docx", { markdown: `${Array.from({ length: 1_500 }, (_, i) => `word${i}`).join(" ")}\n\nThe last line.` });
  const first = await p.read("long.docx");
  assert.match(first, /word1499\b/);
  const last = Number(/ of (\d+)/.exec(first)![1]);
  assert.match(await p.read("long.docx", { start_line: last }), /\| The last line\.\n$/);
});

test("E-1999: Excel cells and slides are read too; a PDF and a broken file say what they are", async () => {
  const p = await project();
  await p.make("budget.xlsx", { table: { columns: ["month", "profit"], rows: [["January", -1940], ["February", 1118]] } });
  assert.match(await p.read("budget.xlsx"), /\| January \| -1940\n[^\n]*\| February \| 1118\n/);
  await p.make("talk.pptx", { slides: [{ title: "Why now", bullets: ["Heat", "Dust"] }] });
  assert.match(await p.read("talk.pptx"), /Why now\n[^]*Heat\n/);
  await p.make("plan.pdf", { markdown: "# Plan\n\nWash cars." });
  assert.match(await p.read("plan.pdf"), /valid pdf[^]*words cannot be read here/);
  await p.make("all.zip", { files: ["plan.pdf", "talk.pptx"] });
  assert.match(await p.read("all.zip"), /plan\.pdf[^]*talk\.pptx/);
  p.ws.write("bad.docx", Buffer.from("not a zip"));
  assert.match(await p.read("bad.docx"), /^bad\.docx: 9 bytes, INVALID docx/);
});

test("E-1999: a line break inside a paragraph is a new line, and an empty cell keeps its place", () => {
  const xml = "<w:document><w:body><w:p><w:r><w:t>123 Main Street</w:t><w:br/><w:t>Austin</w:t></w:r></w:p>"
    + "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>a</w:t></w:r></w:p><w:p><w:r><w:t>b</w:t></w:r></w:p></w:tc><w:tc><w:p/></w:tc><w:tc><w:p><w:r><w:t>c</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>";
  assert.equal(officeWords(makeZip([["word/document.xml", Buffer.from(xml)]])), "== word/document.xml\n123 Main Street\nAustin\na b |  | c\n");
});

test("E-1999: quotation marks in a Word file made from markdown are looked up as those of a text file are", () => {
  const input = { workspace: "w", path: "competitors.docx", markdown: 'Just Wash says "a price nobody has ever read anywhere".' };
  const o = { request: "two prices in its exact words", his: "", messages: () => [], tools: { get: () => undefined } } as unknown as Omit<Parameters<typeof unreadQuotes>[0], "input">;
  assert.match(unreadQuotes({ ...o, input }), /Not found: .*a price nobody has ever read/);
});
