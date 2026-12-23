// Documents (ADR-0073): Word, PDF and web pages from simple Markdown.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { documentTools, parseMarkdown, runs, toDocx } from "../../src/tools/builtin/docs.ts";
import { unzip } from "../../src/tools/builtin/data.ts";
import { setOwnPlaces, thirdPartyPath } from "../../src/tools/builtin/trust.ts";

const MD = `# Saunders Wholesale: Price List

Prices for **bulk orders** as of *November 2026*. Questions: [our site](https://theimpex.duckdns.org/sites/saunders-test/).

## Bamboo sheets
- Queen set, 4 pieces
- King set, 4 pieces

1. Order 2 cases
2. Pay on delivery

| Item | Case price | Units |
|---|---|---|
| Queen set | $180 | 12 |
| King set | $210 | 12 |

---
Use code \`SAUNDERS10\` & save 10% <today>.`;

test("Markdown becomes blocks: headings, paragraphs, lists, a table, a rule; inline bold, italic, code, links", () => {
  const b = parseMarkdown(MD);
  assert.deepEqual(b.map((x) => x.kind), ["heading", "para", "heading", "list", "list", "table", "rule", "para"]);
  const table = b.find((x) => x.kind === "table") as { rows: string[][] };
  assert.deepEqual(table.rows, [["Item", "Case price", "Units"], ["Queen set", "$180", "12"], ["King set", "$210", "12"]]);
  assert.deepEqual(runs("a **b** *c* `d` [e](https://f.example/x)").map((r) => Object.keys(r).filter((k) => k !== "text" && r[k as keyof typeof r]).join("") || "plain"), ["plain", "bold", "plain", "italic", "plain", "code", "plain", "link"]);
});

test("Word: a real .docx with headings, a table, a working link, and escaped text", () => {
  const files = unzip(toDocx(parseMarkdown(MD), "Price List"));
  for (const f of ["[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml", "word/_rels/document.xml.rels", "docProps/core.xml"]) assert.ok(files.has(f), f);
  const doc = files.get("word/document.xml")!.toString("utf8");
  assert.match(doc, /<w:pStyle w:val="Heading1"\/><\/w:pPr><w:r><w:t xml:space="preserve">Saunders Wholesale: Price List/);
  assert.equal((doc.match(/<w:tr>/g) ?? []).length, 3);
  assert.match(doc, /<w:hyperlink r:id="rIdL1">/);
  assert.match(files.get("word/_rels/document.xml.rels")!.toString(), /Target="https:\/\/theimpex.duckdns.org\/sites\/saunders-test\/" TargetMode="External"/);
  assert.match(doc, /&amp; save 10% &lt;today&gt;/);
  assert.match(doc, /<w:b\/>.*bulk orders/);
});

test("write_document: .docx, .html, and .pdf through the browser; refuses other kinds and overwriting", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-docs-"));
  let printed = "";
  const [tool] = documentTools({ workspace: dir, printPdf: async (html) => { printed = html; return Buffer.from("%PDF-1.7 fake"); } });
  const ctx = { signal: new AbortController().signal } as never;
  assert.match(String(await tool!.run({ path: "out/prices.docx", content: MD }, ctx)), /Wrote .*prices\.docx \(\d+ KB: 2 headings, 2 paras, 2 lists, 1 table, 1 rule\)/);
  await tool!.run({ path: "prices.html", content: MD }, ctx);
  const html = fs.readFileSync(path.join(dir, "prices.html"), "utf8");
  assert.match(html, /<title>Saunders Wholesale: Price List<\/title>/);
  assert.match(html, /<th>Item<\/th>/);
  assert.match(html, /<a href="https:\/\/theimpex.duckdns.org\/sites\/saunders-test\/">our site<\/a>/);
  await tool!.run({ path: "prices.pdf", content: MD }, ctx);
  assert.equal(fs.readFileSync(path.join(dir, "prices.pdf"), "utf8"), "%PDF-1.7 fake");
  assert.match(printed, /<h2>Bamboo sheets<\/h2>/);
  await assert.rejects(tool!.run({ path: "out/prices.docx", content: MD }, ctx), /already exists/);
  await assert.rejects(tool!.run({ path: "x.rtf", content: MD }, ctx), /\.docx, \.pdf or \.html/);
  const [noPdf] = documentTools({ workspace: dir });
  await assert.rejects(noPdf!.run({ path: "y.pdf", content: MD }, ctx), /save as \.docx or \.html/);
});

test("transcribe_audio: recordings written down with the voice speech-to-text, saved if asked (ADR-0075)", async () => {
  const { transcribeTool } = await import("../../src/tools/builtin/docs.ts");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-audio-"));
  fs.writeFileSync(path.join(dir, "memo.m4a"), Buffer.from("fake audio"));
  fs.writeFileSync(path.join(dir, "notes.docx"), "x");
  let got = "";
  const tool = transcribeTool({ workspace: dir, can: () => true, transcribe: async (_a, mime) => { got = mime; return "Call Dana about the bamboo order on Monday."; } });
  const ctx = { signal: new AbortController().signal } as never;
  assert.match(String(await tool.run({ path: "memo.m4a", save_as: "memo.txt" }, ctx)), /^Call Dana about the bamboo order on Monday\.\n\n\(Saved to /);
  assert.equal(got, "audio/mp4");
  assert.equal(fs.readFileSync(path.join(dir, "memo.txt"), "utf8"), "Call Dana about the bamboo order on Monday.\n");
  setOwnPlaces([dir]);
  try {
    assert.equal(thirdPartyPath(path.join(dir, "memo.txt")), true, "the words of whoever speaks there, also when a later task reads them (E-1644)");
    assert.equal(thirdPartyPath(path.join(dir, "mine.txt")), false);
  } finally { setOwnPlaces([]); }
  await assert.rejects(tool.run({ path: "notes.docx" }, ctx), /Not a recording/);
  const off = transcribeTool({ workspace: dir, can: () => false, transcribe: async () => "" });
  await assert.rejects(off.run({ path: "memo.m4a" }, ctx), /GROQ_API_KEY/);
});
