// The table reader and files made to stop it (E-2040, E-1967, E-1968). A workbook names its own sheets, and the name was used as a
// search pattern: 650 bytes from anybody held IMPEX up for good as soon as it read them. What is read runs in a process of its own
// that is ended after some seconds or when it takes too much memory, so that a relapse cannot take the test run along.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dataTools, readXlsx } from "../../src/tools/builtin/data.ts";
import { decodeXml } from "../../src/shared/office-text.ts";
import { underCap } from "./under-cap.ts";
import { zipStore } from "./zip-helper.ts";

const PRICES = '<row r="1"><c r="A1" t="inlineStr"><is><t>item</t></is></c><c r="B1" t="inlineStr"><is><t>price</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>apple</t></is></c><c r="B2"><v>2</v></c></row>';
interface Parts { id?: string; sheets?: string; rels?: string; relations?: string; shared?: string; rows?: string; file?: string }
/** A small workbook with one sheet of prices, and what a test wants to be different in it. */
const parts = (o: Parts = {}): Record<string, string> => ({
  "xl/workbook.xml": `<workbook xmlns:r="r"><sheets>${o.sheets ?? ""}<sheet name="Prices" sheetId="1" r:id="${o.id ?? "rId1"}"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `<Relationships>${o.relations ?? ""}${o.rels ?? '<Relationship Id="rId1" Type="t" Target="worksheets/sheet1.xml"/>'}</Relationships>`,
  ...(o.shared === undefined ? {} : { "xl/sharedStrings.xml": o.shared }),
  [o.file ?? "xl/worksheets/sheet1.xml"]: `<worksheet><sheetData>${o.rows ?? PRICES}</sheetData></worksheet>`,
});
const read = (o: Parts) => readXlsx(zipStore(parts(o))).table;
const TABLE = '{"columns":["item","price"],"rows":[["apple",2]]}';

/** Reads each of these files in a process of its own and prints its name, the milliseconds and what came out. `body` may be text that makes the parts there. */
const readAll = (cases: Record<string, string>, before = "", seconds?: number, flags?: readonly string[], mb?: number) => underCap(`
  const { readXlsx, loadTable } = await import(src + "tools/builtin/data.ts");
  const { zipStore } = await import(src + "../test/unit/zip-helper.ts");
  const fs = await import("node:fs"), os = await import("node:os"), path = await import("node:path");
  const PRICES = ${JSON.stringify(PRICES)};
  const parts = ${parts.toString()};
  const read = (o) => readXlsx(zipStore(parts(o))).table;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-tables-"));
  const load = (name, text) => { const f = path.join(dir, name); fs.writeFileSync(f, text); return loadTable(f).table; };
  ${before}
  const cases = { ${Object.entries(cases).map(([name, code]) => `${JSON.stringify(name)}: () => ${code}`).join(",\n")} };
  for (const [name, run] of Object.entries(cases)) {
    let out; globalThis.gc?.(); const since = performance.now();
    try { out = JSON.stringify(run()).slice(0, 200); } catch (e) { out = "refused: " + e.message; }
    console.log(name + " | " + Math.round(performance.now() - since) + " | " + out);
  }
  fs.rmSync(dir, { recursive: true, force: true });`, seconds, flags, mb);
const answers = (out: string) => new Map(out.trim().split("\n").map((l) => { const [name, ms, ...rest] = l.split(" | "); return [name!, { ms: Number(ms), said: rest.join(" | ") }]; }));

test("E-2040: a sheet is found by its own id as it stands, never by that id as a search pattern", async () => {
  const r = await readAll({ evil: 'read({ id: "(a+)+b", rels: \'<Relationship Id="\' + "a".repeat(60) + \'" Target="worksheets/sheet1.xml"/>\' })' }, "", 10);
  assert.equal(r.end, "exit 0", "650 bytes that hold IMPEX up for good");
  assert.equal(answers(r.out).get("evil")!.said, TABLE);
  assert.equal(JSON.stringify(read({ id: "(" })), TABLE, "not a pattern at all");
  // An id with such signs in it is an id like any other, and the order of the attributes is up to the writer.
  const elsewhere = { file: "xl/worksheets/prices.xml", id: "rId1+(2)" };
  assert.equal(JSON.stringify(read({ ...elsewhere, rels: '<Relationship Id="rId1" Target="worksheets/none.xml"/><Relationship Target="/xl/worksheets/prices.xml" Type="t" Id="rId1+(2)"/>' })), TABLE);
  assert.equal(JSON.stringify(read({ ...elsewhere, rels: '<Relationship Id="rId1+(2)" Type="t" Target="worksheets/prices.xml"/>' })), TABLE);
});

test("E-1967: two million characters of tags that are never closed are read in a moment, and the table behind them too", async () => {
  const n = 2_000_000;
  const many = (s: string) => `${JSON.stringify(s)}.repeat(${Math.floor(n / s.length)})`;
  const r = await readAll({
    "sheets": `read({ sheets: ${many("<sheet ")} })`,
    "sheets with a name": `read({ sheets: ${many('<sheet name="a" ')} })`,
    "names of one sheet": `read({ sheets: "<sheet " + ${many('name="a" ')} + ">" })`,
    "relations": `read({ relations: ${many("<Relationship ")} })`,
    "ids of one relation": `read({ relations: "<Relationship " + ${many('Id="rId1" ')} + ">" })`,
    "shared texts": `read({ shared: "<sst>" + ${many("<si>")} })`,
    "pieces of a shared text": `read({ shared: "<sst><si>" + ${many("<t>")} + "</si></sst>" })`,
    "rows": `read({ rows: PRICES + ${many("<row ")} })`,
    "rows without attributes": `read({ rows: PRICES + ${many("<row>")} })`,
    "cells": `read({ rows: PRICES.replace("<v>2</v></c>", "<v>2</v></c>" + ${many("<c ")}) })`,
    "cells without attributes": `read({ rows: PRICES.replace("<v>2</v></c>", "<v>2</v></c>" + ${many("<c>")}) })`,
    "values": `read({ rows: PRICES.replace("<v>2</v></c>", "<v>2</v></c><c>" + ${many("<v>")} + "</c>") })`,
    "texts": `read({ rows: PRICES.replace("<v>2</v></c>", '<v>2</v></c><c t="inlineStr">' + ${many("<t>")} + "</c>") })`,
    "signs": `read({ rows: PRICES + ${many("<")} })`,
  }, "", 40);
  assert.equal(r.end, "exit 0", r.out);
  const all = answers(r.out);
  assert.equal(all.size, 14);
  for (const [name, { ms, said }] of all) {
    assert.ok(said.startsWith('{"columns":["item","price"'), `${name}: ${said}`);
    assert.match(said, /"apple",2/, name);
    assert.ok(ms < 3000, `${name}: ${ms} ms`);
  }
});

test("E-2040: what unpacks to more than there is room for, or names a cell in a far column, is refused before it fills the memory", async () => {
  const wide = (rows: string) => `read({ rows: '<row>' + Array.from({ length: 16_384 }, (_, i) => '<c><v>' + i + '</v></c>').join("") + '</row>' + ${rows} })`;
  const r = await readAll({
    "unpacks to 80 MB": 'read({ rows: PRICES + " ".repeat(80e6) })',
    "unpacks to 30 MB": 'read({ rows: PRICES + " ".repeat(30e6) })',
    "a far column": "read({ rows: PRICES.replace('r=\"B2\"', 'r=\"ZZZZZ2\"') })",
    "behind the last column": "read({ rows: PRICES.replace('r=\"B2\"', 'r=\"XFE2\"') })",
    "the last column": "read({ rows: PRICES.replace('r=\"B2\"', 'r=\"XFD2\"') }).columns.length",
    "100,000 rows below 16,384 columns": wide("'<row><c><v>1</v></c></row>'.repeat(100_000)"),
    "50 rows below 16,384 columns": `${wide("'<row><c><v>1</v></c></row>'.repeat(50)")}.rows.length`,
    "one far note in a sheet of 300 rows": "read({ rows: PRICES.replace('r=\"B2\"', 'r=\"XFD2\"') + '<row><c><v>1</v></c></row>'.repeat(300) }).rows.length",
    "one far cell in each of 100,000 rows": "read({ rows: '<row r=\"1\"><c r=\"XFD1\"><v>1</v></c></row>'.repeat(100_000) })",
    "a text of 2 million coded letters": "read({ rows: PRICES.replace('apple', '&#65;'.repeat(2e6)) }).rows[0][0].length",
    "a list with 100,000 columns": 'load("wide.csv", "a,".repeat(100_000) + "\\n" + "1\\n".repeat(100_000))',
    "a line of 5 million cells": 'load("line.csv", "a,".repeat(5e6))',
    "5 million empty lists": 'load("empty.json", "[" + "[],".repeat(5e6) + "[]]")',
    "5,000 entries with 200 names of their own": 'load("names.json", "[" + Array.from({ length: 5000 }, (_, i) => "{" + Array.from({ length: 200 }, (_, k) => \'"n\' + (i * 200 + k) + \'":1\').join() + "}").join() + "]")',
    // Both as on the server. The files themselves are made in there too: with them it takes up to 450 MB, a reader that builds too much ends at the 300 MB of Node's own limit.
  }, "process.availableMemory = () => 300e6;", 60, ["--max-old-space-size=300", "--expose-gc"], 700);
  assert.equal(r.end, "exit 0", r.out);
  const said = (name: string) => answers(r.out).get(name)?.said ?? "nothing";
  for (const name of ["unpacks to 80 MB", "100,000 rows below 16,384 columns", "one far cell in each of 100,000 rows", "a list with 100,000 columns", "a line of 5 million cells", "5 million empty lists", "5,000 entries with 200 names of their own"]) {
    assert.match(said(name), /^refused: That table is too large to read here/, `${name}: ${said(name)}`);
  }
  assert.equal(said("unpacks to 30 MB"), TABLE);
  for (const name of ["a far column", "behind the last column"]) assert.match(said(name), /^refused: Damaged \.xlsx file/, name);
  assert.equal(said("the last column"), "16384");
  assert.equal(said("50 rows below 16,384 columns"), "50");
  assert.equal(said("one far note in a sheet of 300 rows"), "301");
  assert.equal(said("a text of 2 million coded letters"), "2000000");
});

test("E-2040: a file of 100 KB that unpacks to 48 MB of little pieces does not take the server's memory with it", async () => {
  // Each in a process of its own, as much as a running IMPEX has left on the server: `most` is what one part of a file may unpack to there.
  const fill = (s: string) => `${JSON.stringify(s)}.repeat(Math.floor(48e6 / ${Buffer.byteLength(s)}))`;
  const files: Record<string, [code: string, said: RegExp]> = {
    "coded letters": [`(() => { const t = read({ rows: PRICES.replace("apple", ${fill("&#65;")}) }).rows[0][0]; return [t.length, t.slice(-3)]; })()`, /^\[9600000,"AAA"\]$/],
    "empty shared texts": [`read({ shared: "<sst>" + ${fill("<si/>")} })`, /^refused: That table is too large to read here/],
    "short shared texts": [`read({ shared: "<sst>" + ${fill("<si><t>ab</t></si>")} })`, /^refused: That table is too large to read here/],
    "one shared text in many pieces": [`read({ shared: "<sst><si>" + ${fill("<t>ab</t>")} + "</si></sst>" })`, /^refused: Damaged \.xlsx file/],
    "one cell in many pieces": [`read({ rows: PRICES.replace("<t>apple</t>", ${fill("<t>ab</t>")}) })`, /^refused: Damaged \.xlsx file/],
    "sheets": [`read({ sheets: ${fill('<sheet name="a" r:id="b"/>')} })`, /^refused: Damaged \.xlsx file/],
    "numbers in one place": [`read({ rows: "<row>" + ${fill('<c r="A1"><v>1</v></c>')} + "</row>" })`, /it has more than 1\d{6} cells/],
    "forty thousand texts in two pieces each, which is an ordinary file": [`(() => {
      const t = read({ shared: "<sst>" + Array.from({ length: 40_000 }, (_, i) => "<si><r><t>no </t></r><r><t>" + i + "</t></r></si>").join("") + "</sst>", rows: Array.from({ length: 40_000 }, (_, i) => '<row><c t="s"><v>' + i + '</v></c><c t="inlineStr"><is><r><t>a</t></r><r><t>b</t></r></is></c></row>').join("") });
      return [t.rows.length, ...t.rows[39_998]];
    })()`, /^\[39999,"no 39999","ab"\]$/],
  };
  for (const [name, [code, said]] of Object.entries(files)) {
    const r = await readAll({ [name]: code }, "process.availableMemory = () => 300e6;", 40, ["--max-old-space-size=170"], 700); // a reader that builds too much ends at the 170 MB of Node's own limit; the made-up file itself comes on top
    assert.equal(r.end, "exit 0", `${name}: ${r.end} ${/FATAL[^\n]*/.exec(r.out)?.[0] ?? ""}`);
    assert.match(answers(r.out).get(name)?.said ?? "nothing", said, name);
  }
});

test("E-2040: a text is put together piece by piece without losing one, and cut at the letters asked for", () => {
  const coded = "x&amp;".repeat(6000) + "&lt;end", plain = "x&".repeat(6000) + "<end";
  assert.equal(decodeXml(coded), plain);
  for (const max of [0, 1, 4999, 5000, 5001, 12_003]) assert.equal(decodeXml(coded, max), plain.slice(0, max), String(max));
  assert.equal(decodeXml("plain", 2), "pl");
});

test("E-2040: what writers other than Excel leave in a file is read as they mean it", () => {
  const sheet = (rows: string, shared?: string) => read({ rows, ...(shared === undefined ? {} : { shared }) });
  const texts = '<sst><si><t>name</t></si><si/><si><r><t/></r><r><t xml:space="preserve">Bed </t></r><r><t>&amp; Bath</t></r></si><si><t>&#x1F600; &#99999999;</t></si></sst>';
  const s = (n: number) => `<c t="s"><v>${n}</v></c>`;
  assert.deepEqual(sheet(`<row>${s(0)}${s(1)}</row><row>${s(2)}${s(3)}</row>`, texts), { columns: ["name", "column 2"], rows: [["Bed & Bath", "😀 &#99999999;"]] }, "an empty text keeps its place, an empty piece ends itself, a sign that does not exist stays");
  assert.deepEqual(sheet('<row><c><v>1</v></c><c t="str"><f>A1&amp;"x"</f><v xml:space="preserve"> a &lt; b </v></c><c t="b"><v>1</v></c><c t="e"><v>#N/A</v></c><c t="d"><v>2026-12-24</v></c></row><row><c><v>-2.5E3</v></c><c><v/></c><c><v></v></c><c t="b"><v>0</v></c><c s="2"/></row>'),
    { columns: ["1", "a < b", "TRUE", "#N/A", "2026-12-24"], rows: [[-2500, null, null, "FALSE", null]] });
  // Cells that only have a colour do not make the table wider: some writers colour a thousand columns of every row.
  const colours = Array.from({ length: 1000 }, () => '<c s="3"/>').join("");
  assert.deepEqual(sheet(`<row><c><v>1</v></c>${colours}</row><row><c s="3"/><c><v>5</v></c>${colours}</row><row spans="1:3"/><row><c><v>7</v></c></row>`), { columns: ["1", "column 2"], rows: [[null, 5], [7, null]] });
});

test("E-2040: a workbook of a .NET program, which writes x: in front of every name, and one with line breaks between the attributes", () => {
  // ClosedXML and Microsoft's own Open XML SDK write them so: such a file was "not found inside the file", or an empty table.
  const file = (p: string, gap: string) => {
    const sheet = (rows: string) => `<${p}worksheet${gap}xmlns${p && ":x"}="m"><${p}sheetData>${rows}</${p}sheetData></${p}worksheet>`;
    return readXlsx(zipStore({
      "xl/workbook.xml": `<?xml version="1.0"?><${p}workbook xmlns:r="r"><${p}sheets><${p}sheet${gap}name="Orders"${gap}sheetId="2"${gap}r:id="rId3" /></${p}sheets></${p}workbook>`,
      "xl/_rels/workbook.xml.rels": `<Relationships><Relationship${gap}Type="t"${gap}Target="/xl/worksheets/sheet.xml"${gap}Id="rId3" /></Relationships>`,
      "xl/sharedStrings.xml": `<${p}sst><${p}si><${p}t>item</${p}t></${p}si><${p}si/><${p}si><${p}t xml:space="preserve">Bed &amp; Bath</${p}t></${p}si></${p}sst>`,
      "xl/worksheets/sheet.xml": sheet(`<${p}row${gap}r="1"><${p}c${gap}r="A1"${gap}t="s"><${p}v>0</${p}v></${p}c><${p}c${gap}r="C1"${gap}t="inlineStr"><${p}is><${p}t>price</${p}t></${p}is></${p}c></${p}row><${p}row><${p}c${gap}xr="Z9"${gap}r="A2"${gap}t="s"><${p}v>2</${p}v></${p}c><${p}c${gap}r="B2"${gap}t="s"><${p}v>1</${p}v></${p}c><${p}c${gap}r="C2"><${p}v>4.5</${p}v></${p}c></${p}row>`),
    }));
  };
  for (const p of ["", "x:"]) for (const gap of [" ", "\n", "\t", "\r\n    "]) {
    assert.deepEqual(file(p, gap), { table: { columns: ["item", "column 2", "price"], rows: [["Bed & Bath", "", 4.5]] }, sheets: ["Orders"], more: false }, JSON.stringify([p, gap]));
  }
});

test("E-1968: the least and the greatest of 300,000 numbers", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-numbers-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "n.csv"), `shop,n\n${Array.from({ length: 300_000 }, (_, i) => `a,${(i * 7) % 300_000}`).join("\n")}\n`);
  const [tool] = dataTools({ workspace: dir });
  const ctx = { signal: new AbortController().signal } as never;
  assert.match(String(await tool!.run({ file: "n.csv" }, ctx)), /- n: number; min 0, avg 149999\.5, max 299999, total 44999850000/);
  assert.match(String(await tool!.run({ file: "n.csv", steps: [{ op: "group", by: ["shop"], aggregates: [{ fn: "min", column: "n" }, { fn: "max", column: "n" }] }] }, ctx)), /\| a \| 0 \| 299999 \|/);
});

test("E-2043: what is left out of a large table is said, and nothing else is left out", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-large-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const [tool] = dataTools({ workspace: dir });
  const run = async (file: string, body: string | Buffer, steps?: unknown[]) => { fs.writeFileSync(path.join(dir, file), body); return String(await tool!.run({ file, show: 0, ...(steps ? { steps } : {}) }, { signal: new AbortController().signal } as never)); };
  const rows = (n: number) => Array.from({ length: n }, () => "1").join("\n");
  const cells = (n: number) => zipStore(parts({ rows: '<row><c t="str"><v>n</v></c></row>' + "<row><c><v>1</v></c></row>".repeat(n) + '<row><c s="2"/></row>'.repeat(50) }));
  const list = (n: number) => `[${Array.from({ length: n }, () => '{"n":1}').join()}]`;
  // Read to its end: the total is the total.
  for (const [file, body] of [["whole.csv", `n\n${rows(300_000)}\n\n\n`], ["whole.xlsx", cells(300_000)], ["whole.json", list(300_000)]] as const) {
    const said = await run(file, body);
    assert.match(said, /^Loaded 300000 rows × 1 columns from [^\n]*whole\.\w+\.\n[^]*total 300000\b/, file);
    assert.doesNotMatch(said, /only the first/, file);
  }
  for (const [file, body] of [["long.csv", `n\n${rows(300_005)}\n`], ["long.xlsx", cells(300_005)], ["long.json", list(300_005)]] as const) {
    assert.match(await run(file, body), /^Loaded 300000 rows × 1 columns from [^\n]*long\.\w+ \(only the first 300,000 rows were read, the file has more\)\./, file);
    await assert.rejects(run("few.csv", "n\n1\n", [{ op: "join", file, on: "n" }]), /too large to read here: it has more than 300,000 rows/, `${file} joined to another table`);
  }
  // Blank lines are no rows, so they do not use up the limit.
  assert.match(await run("blanks.csv", `n\n${Array.from({ length: 200_000 }, () => "1\n").join("\n")}`), /^Loaded 200000 rows [^\n]*blanks\.csv\. 199999 empty rows were left out/);
  // A column that begins far down is a column too.
  const late = Array.from({ length: 6000 }, () => ["1"]);
  late.push(["1", "2", "late"]);
  assert.match(await run("late.csv", `n\n${late.join("\n")}\n`), /^Loaded 6001 rows × 3 columns/);
  assert.match(await run("late.json", JSON.stringify(late.map((r) => ({ n: 1, ...(r.length > 1 ? { note: "late" } : {}) })))), /^Loaded 6001 rows × 2 columns/);
});
