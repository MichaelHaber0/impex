// PDFs written without a browser (E-1614): what a person sees on the page, read back from the file's own text commands.
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseMarkdown } from "../../src/tools/builtin/docs.ts";
import { pdfHolds, textWidth, toPdf, type PdfFont } from "../../src/tools/builtin/pdf.ts";

const pdf = (md: string) => toPdf(parseMarkdown(md), "Test").toString("latin1");
/** Every piece of text on the pages, with where it stands. */
const shown = (raw: string) => [...raw.matchAll(/BT \/(F\d) ([\d.]+) Tf ([\d.]+) ([\d.]+) Td \(((?:\\.|[^\\)])*)\) Tj ET/g)]
  .map((m) => ({ font: m[1] as PdfFont, size: Number(m[2]), x: Number(m[3]), y: Number(m[4]), text: m[5]!.replace(/\\(.)/g, "$1") }));
const words = (raw: string) => shown(raw).map((p) => p.text).join(" ");
const LONG = `https://shop.example/vacuums/${"very-long-part-".repeat(12)}end?ref=(a)`;

test("E-1614: a PDF shows headings, styles, lists, a table and links that can be tapped, and nothing runs off the page", () => {
  const raw = pdf([
    "# Robot vacuums (2027)", "", "Kim Oduya", "418 Alder Street", "", "The **Alpha** costs € 199… “cheap”, *quiet* and `v2`; see [the test](https://test.example/a).", "",
    "- light", "- fast", "", "1. buy", "2. charge", "", "| Model | Price | What people say |", "|-|-|-|",
    `| Alpha | $199 | ${"It cleans well under the sofa. ".repeat(8)}|`, "| Beta ✅ | $249 | ✅ |", "| Gamma | $300 | ❌ |", "", "---", "", `[1] ${LONG}`,
  ].join("\n"));
  assert.match(raw, /^%PDF-1\.4\n[\s\S]*%%EOF\n$/);
  const all = shown(raw), text = words(raw);
  for (const w of ["Robot", "vacuums", "(2027)", "Alpha", "\x80", "199\x85", "\x93cheap\x94,", "quiet", "v2", "\x95", "light", "1.", "2.", "Model", "$249", "[1]"]) assert.ok(text.split(" ").some((x) => x === w || x.startsWith(w)), `${JSON.stringify(w)} in ${JSON.stringify(text.slice(0, 400))}`);
  assert.match(text, /Beta \$249 Yes Gamma \$300 No/);
  assert.doesNotMatch(text, /[*`|]|\?(?!ref)/, "no Markdown signs, no lost characters");
  for (const p of all) assert.ok(p.x >= 72 && p.x + textWidth(p.text, p.font, p.size) <= 540.5 && p.y >= 40 && p.y <= 720, JSON.stringify(p));
  assert.ok(all.find((p) => p.text === "Alpha" && p.font === "F2"), "bold is bold");
  assert.ok(all.find((p) => p.text === "418")!.y < all.find((p) => p.text === "Kim")!.y, "an address keeps its lines");
  const price = all.filter((p) => /^\$\d+$/.test(p.text)).map((p) => p.x);
  assert.equal(new Set(price).size, 1, "a column stands under itself");
  const links = [...raw.matchAll(/\/URI \(((?:\\.|[^\\)])*)\)/g)].map((m) => m[1]!.replace(/\\(.)/g, "$1"));
  assert.ok(links.includes("https://test.example/a") && links.filter((l) => l === LONG).length > 1, "each line of a long address leads there");
  // The table of contents of the file itself: every object is where the file says it is.
  const at = Number(/startxref\n(\d+)/.exec(raw)![1]);
  const offsets = [...raw.slice(at).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  offsets.forEach((o, i) => assert.ok(raw.startsWith(`${i + 1} 0 obj\n`, o), `object ${i + 1}`));
});

test("E-1614: a long PDF has numbered pages, and a heading is not left alone at the end of one", () => {
  const raw = pdf(Array.from({ length: 40 }, (_, i) => `## Part ${i + 1}\n\n${"Some words about this part of the plan. ".repeat(9)}`).join("\n\n"));
  const pages = Number(/\/Count (\d+)/.exec(raw)![1]);
  assert.ok(pages > 3);
  assert.ok(shown(raw).some((p) => p.text === `${pages} / ${pages}`));
  for (const p of shown(raw).filter((x) => x.size === 14)) assert.ok(p.y > 100, "a heading has its first lines below it");
});

test("E-1614: which texts a PDF's letters can show", () => {
  for (const ok of ["Crème brûlée, Größe, €5 – “ok” ✅ 🎉 → done", "¿Qué tal, señor?", ""]) assert.equal(pdfHolds(ok), true, ok);
  for (const no of ["Привет", "Łódź", "你好", "שלום", "नमस्ते", "١٢٣"]) assert.equal(pdfHolds(no), false, no);
});

test("E-1785: a word of many thousand letters takes no longer than any other text, and every letter of it is on the page", () => {
  for (const [name, md, letters] of [
    ["one word of 12,000 letters", "a".repeat(12_000), 12_000],
    ["thirty columns with a word of 1,000 letters each", `|${" h |".repeat(30)}\n|${" - |".repeat(30)}\n|${` ${"a".repeat(1000)} |`.repeat(30)}`, 30_000],
  ] as const) {
    const start = performance.now(), raw = pdf(md), ms = performance.now() - start;
    assert.equal(shown(raw).reduce((n, p) => n + p.text.replace(/[^a]/g, "").length, 0), letters, name);
    assert.ok(ms < 2000, `${name}: the line answered nobody for ${Math.round(ms)} ms`);
  }
});
