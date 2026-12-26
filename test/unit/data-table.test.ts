// The data tool (ADR-0067): CSV, Excel and JSON tables cleaned, deduped, filtered, grouped, joined, profiled, saved.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dataTools, loadTable, parseCsv, readXlsx, unzip, writeXlsx, zip } from "../../src/tools/builtin/data.ts";
import { groupsFor } from "../../src/brain/intent.ts";
const hintedGroups = (t: string) => groupsFor(t, [{ name: "data", description: "" }, { name: "pc", description: "" }] as never);

const ws = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-data-"));
const ctx = { signal: new AbortController().signal } as never;

test("CSV as Excel and Google Sheets write it: quotes, commas, new lines, semicolons, money", () => {
  const rows = parseCsv('﻿name,city,revenue\r\n"Acme, Inc.",New York,"$1,200.50"\r\n"Say ""hi""","Multi\nline",300\r\n');
  assert.deepEqual(rows[1], ["Acme, Inc.", "New York", "$1,200.50"], "quoted values stay text");
  assert.equal(rows[2]![0], 'Say "hi"');
  assert.equal(rows[2]![1], "Multi\nline");
  assert.equal(rows[2]![2], 300);
  assert.deepEqual(parseCsv("a;b\n1;2\n")[1], [1, 2], "semicolon files");
  assert.deepEqual(parseCsv("a\tb\nx\t$1,234\n")[1], ["x", 1234], "tabs and money");
});

test("Excel: a file shaped like Excel's own (shared strings, gaps, two sheets) reads; ours round-trips", () => {
  const x = (s: string) => Buffer.from(s);
  const excel = zip([
    ["[Content_Types].xml", x("<Types/>")],
    ["xl/workbook.xml", x('<workbook xmlns:r="r"><sheets><sheet name="Summary" sheetId="1" r:id="rId1"/><sheet name="Stores" sheetId="2" r:id="rId2"/></sheets></workbook>')],
    ["xl/_rels/workbook.xml.rels", x('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>')],
    ["xl/sharedStrings.xml", x('<sst><si><t>Store</t></si><si><t>Orders</t></si><si><r><t>Bed </t></r><r><t>&amp; Bath</t></r></si><si><t>Linen Co</t></si></sst>')],
    ["xl/worksheets/sheet1.xml", x("<worksheet><sheetData><row r=\"1\"><c r=\"A1\" t=\"inlineStr\"><is><t>x</t></is></c></row></sheetData></worksheet>")],
    ["xl/worksheets/sheet2.xml", x('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s" s="3"><v>2</v></c><c r="C2"><v>12</v></c></row><row r="3"><c r="A3" t="s"><v>3</v></c><c r="C3"><v>7.5</v></c></row></sheetData></worksheet>')],
  ]);
  const { table, sheets } = readXlsx(excel, "stores");
  assert.deepEqual(sheets, ["Summary", "Stores"]);
  assert.deepEqual(table.columns, ["Store", "column 2", "Orders"]);
  assert.deepEqual(table.rows, [["Bed & Bath", null, 12], ["Linen Co", null, 7.5]]);
  assert.throws(() => readXlsx(excel, "Nope"), /The sheets are: Summary, Stores/);

  const back = readXlsx(writeXlsx({ columns: ["name", "n"], rows: [["<A & B>", 1], [null, 2.5]] })).table;
  assert.deepEqual(back, { columns: ["name", "n"], rows: [["<A & B>", 1], [null, 2.5]] });
  assert.ok(unzip(writeXlsx({ columns: ["a"], rows: [] })).has("xl/worksheets/sheet1.xml"));
});

test("data_table: profile, clean, dedupe, filter, group, sort, join, and save as Excel", async () => {
  const dir = ws();
  fs.writeFileSync(path.join(dir, "leads.csv"), [
    "Name,Email,City,Revenue",
    "Acme,a@acme.com,Newark,100",
    "  Acme ,A@ACME.COM ,Newark,100",
    "Beds Plus,b@beds.com,Trenton,250",
    "Sleep Co,,Newark,50",
    ",,,",
  ].join("\n"));
  fs.writeFileSync(path.join(dir, "owners.json"), JSON.stringify([{ email: "b@beds.com", owner: "Dana" }, { email: "a@acme.com", owner: "Lee" }]));
  const [tool] = dataTools({ workspace: dir });
  const out = String(await tool!.run({
    file: "leads.csv",
    steps: [
      { op: "clean" },
      { op: "dedupe", by: ["Email", "Name"] },
      { op: "join", file: "owners.json", on: "Email", other_on: "email" },
      { op: "filter", column: "City", is: "=", value: "newark" },
    ],
    save_as: "newark.xlsx",
  }, ctx));
  assert.match(out, /Loaded 4 rows × 4 columns/, "the empty row is dropped when reading");
  assert.match(out, /dedupe: 4 → 3 rows/);
  assert.match(out, /filter: 3 → 2 rows/);
  assert.match(out, /Revenue: number; min 50, avg 75, max 100, total 150/);
  const saved = loadTable(path.join(dir, "newark.xlsx")).table;
  assert.deepEqual(saved.columns, ["Name", "Email", "City", "Revenue", "owner"]);
  assert.deepEqual(saved.rows[0], ["Acme", "a@acme.com", "Newark", 100, "Lee"]);
  await assert.rejects(tool!.run({ file: "leads.csv", save_as: "newark.xlsx" }, ctx), /already exists/);

  const grouped = String(await tool!.run({ file: "leads.csv", steps: [{ op: "clean" }, { op: "group", by: ["City"], aggregates: [{ fn: "count" }, { fn: "sum", column: "Revenue" }] }, { op: "sort", by: "sum of Revenue", desc: true }] }, ctx));
  assert.match(grouped, /\| City \| count \| sum of Revenue \|/);
  assert.match(grouped, /\| Newark \| 3 \| 250 \|\n\| Trenton \| 1 \| 250 \|/);
  await assert.rejects(tool!.run({ file: "leads.csv", steps: [{ op: "sort", by: "Price" }] }, ctx), /No column "Price". The columns are: Name, Email, City, Revenue/);
  assert.equal(tool!.riskFor!({ file: "leads.csv" }), "read_only");
  assert.equal(tool!.riskFor!({ file: "leads.csv", save_as: "x.csv" }), "reversible");
});

test("E-1476: empty rows left out while a file is read are said, so the answer cannot claim there were none", async () => {
  const dir = ws();
  const [tool] = dataTools({ workspace: dir });
  const load = async (name: string, text: string, steps: unknown[] = []) => {
    fs.writeFileSync(path.join(dir, name), text);
    return String(await tool!.run({ file: name, steps } as never, ctx)).split("\n");
  };
  const lines = await load("products.csv", "SKU,Product,Price\nA-100,Towel,12\n,,\nA-101,Robe,30\n\nA-100,Towel,12\n", [{ op: "clean" }]);
  assert.match(lines[0]!, /^Loaded 3 rows × 3 columns from .*products\.csv\. 2 empty rows were left out\.$/);
  assert.equal(lines[1], "clean: 3 → 3 rows");
  assert.match((await load("one.csv", "a,b\n1,2\n,\n3,4"))[0]!, / 1 empty row was left out\.$/);
  assert.match((await load("tail.csv", "a,b\n1,2\n,\n,\n"))[0]!, / 2 empty rows were left out\.$/, "Excel's trailing rows of separators are empty rows");
  for (const text of ["a,b\n1,2\n", "a,b\n1,2", "a,b\r\n1,2\r\n\r\n"]) assert.match((await load("full.csv", text))[0]!, /columns from .*full\.csv\.$/, "the end of a file is not an empty row");
  const typed = String(await tool!.run({ csv: "a,b\n1,2\n,\n3,4" } as never, ctx));
  assert.match(typed, /^Loaded 2 rows × 2 columns from the csv text\. 1 empty row was left out\.\n/);
});

test("E-1599: a table given as JSON rows is that table, not one line of text", async () => {
  // Seen live: the budget as [["Category","Amount"],["Income","3200"],...] became "0 rows x 16 columns", and that was saved.
  const [tool] = dataTools({ workspace: ws() });
  for (const csv of [
    '[["Category","Amount"],["Income","3200"],["Rent",1500]]', '[{"Category":"Income","Amount":3200},{"Category":"Rent","Amount":"1500"}]',
    ' {"rows": [["Category","Amount"],["Income","3200"],["Rent",1500]]}',
  ]) {
    const out = String(await tool!.run({ csv } as never, ctx));
    assert.match(out, /^Loaded 2 rows × 2 columns/, csv);
    assert.match(out, /- Amount: number; min 1500, avg 2350, max 3200, total 4700/, csv);
  }
  // Text that only begins like JSON is still a table with that text in it.
  assert.match(String(await tool!.run({ csv: "[ref],n\n[1],2" } as never, ctx)), /^Loaded 1 rows × 2 columns/);
});

test("E-1605: a saved table and a drawn chart say how the file reaches Michael, a table that is only shown does not", async () => {
  const dir = ws();
  const [tool] = dataTools({ workspace: dir });
  const csv = "City,Revenue\nNewark,300\nHoboken,120";
  const run = async (input: Record<string, unknown>) => String(await tool!.run({ csv, ...input } as never, ctx));
  const hand = /Give this path in your answer and Michael has the file; no tool has to deliver it\./;
  assert.match((await run({ save_as: "cities.xlsx" })).split("\n").find((l) => l.startsWith("Saved"))!, hand);
  assert.match((await run({ chart: { type: "bar", x: "City", y: "Revenue", save_as: "cities.svg" } })).split("\n").find((l) => l.startsWith("Drew"))!, hand);
  assert.doesNotMatch(await run({}), /Give this path/);
});

test("E-1600: a row with more cells than the header is refused, never cut into other numbers", async () => {
  // Seen live: "Beach towel,$1,200.00,3" was read as price 1 and stock 200, and the 3 was gone without a word.
  const [tool] = dataTools({ workspace: ws() });
  const towels = (price: string) => `SKU,Product,Price,Stock\nA-100,Bath towel,12.5,40\nA-102,Beach towel,${price},3`;
  await assert.rejects(async () => tool!.run({ csv: towels("$1,200.00") } as never, ctx), /row 3 has 5 cells for 4 columns: A-102, Beach towel, 1, 200, 3.*quotes/i);
  assert.match(String(await tool!.run({ csv: towels('"$1,200.00"') } as never, ctx)), /A-102 \| Beach towel \| \$1,200\.00 \| 3 \|/);
  assert.match(String(await tool!.run({ csv: "a,b\n1,2,,\n3,4" } as never, ctx)), /^Loaded 2 rows × 2 columns/, "empty cells at the end say nothing");
});

test("E-1601: a ZIP code, a phone number and a long id come out of a table as they went in", async () => {
  // Found while reading the code: "02139" was read as the number 2139, a phone number lost its first 0, and a 20-digit id was rounded.
  const dir = ws();
  fs.writeFileSync(path.join(dir, "customers.csv"), "name,zip,phone,order,owed\nAnn,02139,0041791234567,12345678901234567890,0\nAnn,02139,0041791234567,12345678901234567890,0\nBo,10001,2125550100,42,-0.50\n");
  const [tool] = dataTools({ workspace: dir });
  await tool!.run({ file: "customers.csv", steps: [{ op: "clean" }, { op: "dedupe" }], save_as: "customers-clean.xlsx" } as never, ctx);
  assert.deepEqual(loadTable(path.join(dir, "customers-clean.xlsx")).table.rows, [
    ["Ann", "02139", "0041791234567", "12345678901234567890", 0], ["Bo", 10001, 2125550100, 42, -0.5],
  ]);
});

test("Michael's words about spreadsheets load the data tool", () => {
  assert.ok(hintedGroups("dedupe this spreadsheet of leads and total the revenue by city").includes("data"));
  assert.ok(hintedGroups("clean up the list in customers.csv").includes("data"));
});

test("charts: bar, line and pie of a grouped table, saved as .svg or a phone page (ADR-0072)", async () => {
  const dir = ws();
  fs.writeFileSync(path.join(dir, "sales.csv"), "City,Revenue\nNewark,570\nTrenton,900\nNewark,30\nCamden,-50\n");
  const [tool] = dataTools({ workspace: dir });
  const steps = [{ op: "group", by: ["City"], aggregates: [{ fn: "sum", column: "Revenue" }] }, { op: "sort", by: "sum of Revenue", desc: true }];
  const out = String(await tool!.run({ file: "sales.csv", steps, chart: { type: "bar", x: "City", y: "sum of Revenue", title: "Revenue by city", save_as: "charts/revenue.html" } }, ctx));
  assert.match(out, /Drew a bar chart of "sum of Revenue" by "City"/);
  const page = fs.readFileSync(path.join(dir, "charts", "revenue.html"), "utf8");
  assert.match(page, /<meta name="viewport"/);
  assert.match(page, /<svg[\s\S]*Revenue by city/);
  for (const s of [">900<", ">600<", ">-50<", ">Trenton<", ">Newark<", ">Camden<"]) assert.ok(page.includes(s), s);
  assert.ok(!page.includes(">-1000<"), "the axis does not mirror the positive side for one small negative");
  assert.equal((page.match(/<rect x=/g) ?? []).length, 3, "one bar per city");
  await tool!.run({ file: "sales.csv", steps, chart: { type: "line", x: "City", y: "sum of Revenue", save_as: "line.svg" } }, ctx);
  assert.match(fs.readFileSync(path.join(dir, "line.svg"), "utf8"), /^<svg[\s\S]*<polyline/);
  await tool!.run({ file: "sales.csv", steps, chart: { type: "pie", x: "City", y: "sum of Revenue", save_as: "pie.svg" } }, ctx);
  assert.match(fs.readFileSync(path.join(dir, "pie.svg"), "utf8"), /Trenton: 900 \(60%\)/, "pie shares of the positive values");
  await assert.rejects(tool!.run({ file: "sales.csv", chart: { type: "bar", x: "City", y: "Profit", save_as: "x.svg" } }, ctx), /Chart columns not found/);
  await assert.rejects(tool!.run({ file: "sales.csv", chart: { type: "bar", x: "City", y: "Revenue", save_as: "x.png" } }, ctx), /\.svg or \.html/);
  assert.equal(tool!.riskFor!({ file: "sales.csv", chart: { type: "bar", x: "City", y: "Revenue", save_as: "x.svg" } }), "reversible");
});
