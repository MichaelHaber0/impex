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

test("E-1785: a column that is as wide as its longest text breaks no word of it", () => {
  // Seen live on 2026-12-23 with the letters counted one by one: "Grand Teto" and an "n" on the next line. The sum of the letters differs from the word's width in the last digit.
  const raw = pdf(["| Park | Vehicle pass (7 days) | Notes |", "|-|-|-|", "| Yellowstone | $35 per vehicle | Standard 7-day entrance pass; annual park pass also available |", "| Grand Teton | $35 per vehicle | Standard 7-day entrance pass |"].join("\n"));
  assert.match(words(raw), /Yellowstone \$35 per vehicle .* also available Grand Teton \$35/);
  // Every width that text of these letters can have.
  for (let n = 1; n < 60; n++) for (const w of ["Teton", "illimitable", "Wyoming 82190", "available"]) {
    const word = w.repeat(Math.ceil(n / 5)).slice(0, n + 4).trim();
    assert.match(words(pdf(`| a | b |\n|-|-|\n| ${word} | x |`)), new RegExp(`(?:^| )${word} x$`), word);
  }
});

test("E-1614: a table's first row stands on one page with its header and with the heading above it", () => {
  for (let fill = 20; fill < 48; fill++) {
    const raw = pdf(`${Array.from({ length: fill }, (_, i) => `Line ${i}.  `).join("\n")}\n\n## Campgrounds\n\n| Campground | Why |\n|-|-|\n| Colter Bay | ${"Lakefront, walkable beach, flush toilets. ".repeat(4)} |\n| Madison | Central |`);
    const page = (text: string) => raw.slice(0, raw.indexOf(`(${text}) Tj`)).split("endstream").length;
    assert.deepEqual([page("Campgrounds"), page("Campground")], [page("Colter"), page("Colter")], `${fill} lines above`);
  }
});

test("E-1614: a table of many columns cuts no word in two: a column is never narrower than its longest word, and small letters come before that", () => {
  // Seen on 2026-12-23: seven columns, and "Dri|vin|g tim|e" stood in the one that was a little wider than its fair share.
  const table = (rows: string[]) => `${rows[0]}\n|${"-|".repeat(rows[0]!.split("|").length - 2)}\n${rows.slice(1).join("\n")}`;
  const trip = [
    "| Day | Route | Miles | Driving time | Campground | Reservation needed | Things to do with the kids |",
    "| 1 | Jackson to Colter Bay through Moose Junction | 40 | 1 hour | Colter Bay Campground | Yes, Recreation.gov | Swimming beach, visitor center, lakeshore trail and an easy ranger programme |",
    "| 2 | Colter Bay to Madison Junction via West Thumb | 85 | 2.5 hours | Madison Campground | Yes, Yellowstone National Park Lodges | Boardwalks, Old Faithful, wildlife watching in the Hayden Valley |",
  ];
  const vacuums = [
    "| Model | Price | Suction | Runtime | Navigation | Self-emptying | Mopping | Noise | Verdict |",
    "| Eufy RoboVac 11S | $149.99 | 1,300 Pa | 100 minutes | Random bounce | No | No | 55 dB | Good for small apartments with hardwood floors |",
    "| iRobot Roomba 694 | $249.00 | not published | 90 minutes | Random bounce | Not available | No | 65 dB | **Reliable**, but slower and louder |",
  ];
  for (const rows of [trip, vacuums]) {
    const all = shown(pdf(table(rows))), whole = new Set(rows.join(" ").replace(/[|*]/g, " ").split(/\s+/));
    for (const p of all) assert.ok(whole.has(p.text) || whole.has(`${p.text},`) || p.text === ",", `“${p.text}” is a piece of a word`);
    for (const p of all) assert.ok(p.x + textWidth(p.text, p.font, p.size) <= 540.5, JSON.stringify(p));
    assert.ok(all.every((p) => p.size >= 8));
  }
  assert.ok(shown(pdf(table(trip))).every((p) => p.size === 10), "small letters only where they are needed");
});
