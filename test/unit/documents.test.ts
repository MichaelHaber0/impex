// Documents (ADR-0073): Word, PDF and web pages from simple Markdown.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { documentTools, parseMarkdown, runs, toDocx, toHtml } from "../../src/tools/builtin/docs.ts";
import { unzip } from "../../src/tools/builtin/data.ts";
import { setOwnPlaces, thirdPartyPath } from "../../src/tools/builtin/trust.ts";
import { filesIn } from "../../src/shared/reply-files.ts";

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

test("E-1615: Markdown as free models write it: deeper headings, points with text between them, a thin table line, the lines of a letter", () => {
  const b = parseMarkdown("Kim Oduya  \n418 Alder Street  \nMadison, WI\n\nI am writing to end my lease early, as section five of it allows me to,\nand I will be out by the first of May.\n\nSincerely,\nKim\n\n#### Next\n\n1. Pack\n\n   Two weeks before.\n\n2. Clean\n3. Hand over\n\n| Day | Task |\n|-|-|\n| Mon | Boxes |");
  assert.deepEqual(b.map((x) => x.kind), ["para", "para", "para", "heading", "list", "para", "list", "table"]);
  assert.deepEqual(b.filter((x) => x.kind === "para").map((x) => (x as { text: string }).text.split("\n").length), [3, 1, 2, 1], "an address and a greeting keep their lines, running text does not");
  assert.deepEqual(b[3], { kind: "heading", level: 3, text: "Next" });
  assert.equal((b[7] as { rows: string[][] }).rows.length, 2);
  const doc = unzip(toDocx(b, "Letter")).get("word/document.xml")!.toString("utf8"), html = toHtml(b, "Letter");
  assert.match(doc, /Kim Oduya<\/w:t><w:br\/><w:t[^>]*>418 Alder Street/);
  assert.match(doc, />2\.\t<[\s\S]*Clean[\s\S]*>3\.\t<[\s\S]*Hand over/);
  assert.match(html, /<p>Kim Oduya<br>418 Alder Street<br>Madison, WI<\/p>[\s\S]*<ol start="2"><li>Clean/);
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

test("write_document reads the file back and says so, so that nobody looks for a tool that can open it (E-1473)", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-docs-"));
  const twoPages = "%PDF-1.4\n1 0 obj << /Type /Pages /Count 2 >> endobj 2 0 obj << /Type /Page >> endobj 3 0 obj <</Type/Page>> endobj";
  const [tool] = documentTools({ workspace: dir, printPdf: async () => Buffer.from(twoPages) });
  const ctx = { signal: new AbortController().signal } as never;
  const write = async (name: string, content = MD) => String(await tool!.run({ path: name, content }, ctx));
  for (const name of ["prices.docx", "prices.html"]) {
    assert.match(await write(name), /Read back from the file: all of your text is in it \(\d+ words\), so the file itself needs no opening or checking\./, name);
  }
  assert.match(await write("prices.pdf"), /Read back from the file: a PDF of 2 pages, so the file itself needs no opening or checking\./);
  // A character that no Word file can hold is dropped on purpose and is no loss.
  assert.match(await write("bell.docx", "Ring\u0007 the  bell & <go>"), /all of your text is in it \(5 words\)/);
  // The file on the disk decides, not the text that was handed in: here a table and more did not arrive.
  const real = fs.writeFileSync;
  t.mock.method(fs, "writeFileSync", ((f: never, data: never, o: never) => real(f, (String(f).endsWith("lost.html") ? "<html><body><h1>Saunders Wholesale: Price List</h1></body></html>" : data) as never, o)) as never);
  const lost = await write("lost.html");
  assert.match(lost, /Read back from the file: not all of your text is in it, for example "Prices for bulk orders as of November 2026/);
  assert.doesNotMatch(lost, /needs no opening/);
});

test("write_document says how its file reaches Michael, so that nobody looks for a tool that delivers it (E-1605)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-docs-"));
  const [tool] = documentTools({ workspace: dir, printPdf: async () => Buffer.from("%PDF-1.7 fake") });
  const ctx = { signal: new AbortController().signal } as never;
  for (const name of ["prices.docx", "prices.html", "prices.pdf"]) {
    const said = String(await tool!.run({ path: name, content: MD }, ctx));
    assert.match(said, /Give this path in your answer and Michael has the file; no tool has to deliver it\.$/, name);
    // What it promises holds: a path that is read in the answer is a file the chat, a goal and a scheduled job send along.
    assert.deepEqual(filesIn(`Done, it is in ${path.join(dir, name)}.`), [path.join(dir, name)]);
  }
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
