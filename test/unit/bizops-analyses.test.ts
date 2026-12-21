// The business-operations analyses (ADR-0270) as pure functions on small synthetic fixtures, with exact expected
// numbers: money parsing, pricing, inventory, orders, suppliers, reconciliation, competitor extraction and diff.
// No network, no model, no workspace: the tools around them are tested in bizops-tools.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { formatMoney, parseDate, parseMoney, parseNumber } from "../../src/bizops/money.ts";
import { parseTable, type Table } from "../../src/bizops/table.ts";
import { analysePricing, PRICING_COLUMNS } from "../../src/bizops/pricing.ts";
import { analyseInventory, SALES_COLUMNS, STOCK_COLUMNS } from "../../src/bizops/inventory.ts";
import { analyseOrders, ORDER_COLUMNS } from "../../src/bizops/orders.ts";
import { analyseSuppliers, SUPPLIER_COLUMNS, supplierQuestions } from "../../src/bizops/suppliers.ts";
import { BANK_COLUMNS, LEDGER_COLUMNS, reconcile, reconciliationCsv } from "../../src/bizops/reconcile.ts";
import { diffSnapshots, extractPage, type Snapshot } from "../../src/bizops/competitors.ts";
import { csvCell, md, quoted, toCsv } from "../../src/bizops/report.ts";

const FIX = path.join(import.meta.dirname, "..", "fixtures", "bizops");
const fixture = (file: string, cols: { required: string[]; optional: string[] }): Table => parseTable(file, fs.readFileSync(path.join(FIX, file), "utf8"), cols.required, cols.optional);
const day = (iso: string) => { const d = parseDate(iso); assert.equal(d.kind, "ok"); return (d as { value: number }).value; };
const ok = (r: ReturnType<typeof parseMoney>) => { assert.equal(r.kind, "ok", JSON.stringify(r)); return (r as { value: number }).value; };

test("money is integer cents; ambiguous or garbage amounts are refused with a reason, never guessed", () => {
  assert.equal(ok(parseMoney("12.50")), 1250);
  assert.equal(ok(parseMoney("$1,200.00")), 120_000);
  assert.equal(ok(parseMoney("12,50")), 1250);
  assert.equal(ok(parseMoney("1.234,56 EUR")), 123_456);
  assert.equal(ok(parseMoney("-$3.5")), -350);
  assert.equal(ok(parseMoney("(7.25)")), -725);
  assert.equal(ok(parseMoney("€ 9")), 900);
  assert.equal(ok(parseMoney("0.125", 4)), 1250);
  assert.equal(parseMoney("").kind, "empty");
  for (const bad of ["1,200", "1.200", "12.5.0", "abc", "=1+1", "12.505", "1e5", "$", "0x10", "١٢"]) assert.equal(parseMoney(bad).kind, "bad", bad);
  assert.match((parseMoney("1,200") as { reason: string }).reason, /ambiguous/);
  assert.equal(formatMoney(-5), "-0.05");
  assert.equal(formatMoney(28_875, 4), "2.8875");
  assert.equal(parseDate("2026-02-30").kind, "bad");
  assert.equal(parseDate("13/12/2026").kind, "bad");
  assert.equal(parseDate("2026-12-13T10:00:00Z").kind, "ok");
  assert.equal(parseNumber("12.5%", { percent: true }).kind, "ok");
  assert.equal(parseNumber("1.5", { integer: true }).kind, "bad");
});

test("pricing: margin, markup, minimum margin, competitor position and bounded suggestions, exactly", () => {
  const r = analysePricing(fixture("products.csv", PRICING_COLUMNS), { maxChangePct: 10 });
  assert.deepEqual(r.items.map((i) => i.sku), ["A1", "A2", "A3", "A4"]);
  assert.deepEqual(r.skipped.map((s) => [s.line, s.reason]), [[6, `cost: "abc" is not a money amount`], [7, "sku A1 appears again (the first row was used)"]]);
  const [a1, a2, a3, a4] = r.items;
  assert.equal(a1!.marginPct, 40); assert.equal(a1!.markupPct, 66.7);
  assert.equal(a1!.floor, 858); // 6.00 / (1 - 0.30) = 8.5714 -> 8.58
  assert.deepEqual(a1!.vsCompetitor, { position: "above", diffPct: 5.3 });
  assert.equal(a1!.suggested, 950); assert.equal(a1!.suggestedMarginPct, 36.8); assert.equal(a1!.marginChangePerUnit, -50);
  // A2 is under its 30% minimum and the minimum-margin price 11.43 is beyond +10%: no suggestion, the need is stated.
  assert.equal(a2!.underMinimum, true); assert.equal(a2!.floor, 1143); assert.equal(a2!.suggested, undefined);
  assert.match(a2!.reason, /no suggestion within ±10%.*11\.43 \(14\.3% change\)/);
  // A3: no competitor, no minimum margin -> unknown minimum, no change.
  assert.equal(a3!.minMarginPct, undefined); assert.equal(a3!.suggested, 500); assert.equal(a3!.marginPct, 20);
  // A4: price "12,50" (comma decimal), competitor 10.00: toward it, but at most -10% -> 11.25.
  assert.equal(a4!.price, 1250); assert.equal(a4!.suggested, 1125); assert.match(a4!.reason, /limited to ±10%/);
  assert.equal(a4!.name, "Doohickey, large");
});

test("inventory: velocity over the window, cover, stock-out, reorder, dead stock, impossible levels, exactly", () => {
  const r = analyseInventory(fixture("stock.csv", STOCK_COLUMNS), fixture("sales.csv", SALES_COLUMNS), { today: day("2026-12-13"), windowDays: 30 });
  const by = Object.fromEntries(r.items.map((i) => [i.sku, i]));
  assert.equal(by.S1!.unitsInWindow, 60); assert.equal(by.S1!.velocity, 2); assert.equal(by.S1!.daysOfCover, 20);
  assert.equal(by.S1!.stockOutDate, "2027-01-02"); assert.equal(by.S1!.reorderQty, 8); // 2 x (10 + 7) + 2 x 7 - 40 - 0
  assert.equal(by.S2!.velocity, 0.5); assert.equal(by.S2!.leadTimeAssumed, true); assert.equal(by.S2!.leadTimeDays, 14);
  assert.equal(by.S2!.stockOutDate, "2026-12-23"); assert.equal(by.S2!.reorderQty, 0); assert.equal(by.S2!.atOrBelowReorderPoint, true);
  assert.equal(by.S3!.dead, true); assert.equal(by.S3!.deadValue, 1500);
  assert.equal(by.S5!.dead, true); assert.equal(by.S5!.deadValue, undefined); // no unit cost: unknown, not zero
  assert.deepEqual(r.impossible.map((i) => i.sku), ["S4"]);
  assert.deepEqual(r.skipped.map((s) => s.line), [7, 8]); // the future sale and the non-ISO date
  assert.deepEqual(r.unknownSkus, ["S9"]); assert.equal(r.outsideWindow, 1);
  // Without a sales file and without units_per_day the velocity is unknown, not zero.
  const blind = analyseInventory(fixture("stock.csv", STOCK_COLUMNS), undefined, { today: day("2026-12-13") });
  assert.equal(blind.items[0]!.velocity, undefined); assert.equal(blind.items[0]!.reorderQty, undefined); assert.equal(blind.items[0]!.dead, false);
});

test("orders: by status, late, stuck, refunds, duplicates, suspicious rows and repeat customers, exactly", () => {
  const r = analyseOrders(fixture("orders.csv", ORDER_COLUMNS), { today: day("2026-12-13"), stuckDays: 7 });
  assert.equal(r.orders.length, 8);
  assert.equal(r.orders.reduce((s, o) => s + o.total, 0), 29_000);
  assert.deepEqual(r.byStatus.map((s) => [s.status, s.count, s.total]), [["pending", 2, 3500], ["shipped", 2, 6000], ["cancelled", 1, 4000], ["delivered", 1, 10_000], ["processing", 1, 8000], ["refunded", 1, -2500]]);
  assert.deepEqual(r.late.map((p) => [p.id, p.detail]), [["1002", "promised 2026-12-08, not shipped (5 day(s) late)"]]);
  assert.deepEqual(r.stuck.map((p) => p.id), ["1002"]);
  assert.deepEqual(r.shippedLate.map((p) => p.id), ["1004"]);
  assert.deepEqual(r.refunds.map((p) => p.id), ["1004", "1007", "1009"]); assert.equal(r.refundTotal, 5000);
  assert.deepEqual(r.duplicates, [{ id: "1002", lines: [3, 9], identical: true }]);
  assert.deepEqual(r.suspicious.map((p) => [p.id, p.detail]), [
    ["1006", "order date 2026-12-20 is in the future"],
    ["1007", "negative total -25.00"],
    ["1009", "shipped 2026-12-01 before it was ordered 2026-12-04"],
    ["1009", "refund 20.00 is more than the total 10.00"],
  ]);
  assert.deepEqual(r.repeatCustomers, [{ customer: "Customer B", problems: 2, kinds: ["late", "refund", "stuck", "suspicious"] }]);
  assert.deepEqual(r.skipped.map((s) => s.line), [10]);
});

test("suppliers: landed cost at the order quantity, cheapest complete quote, risks, UNVERIFIED, questions", () => {
  const r = analyseSuppliers(fixture("quotes.csv", SUPPLIER_COLUMNS));
  const mug = r.items.find((i) => i.item === "Ceramic mug")!;
  assert.equal(mug.qty, 200); assert.equal(mug.qtyAssumed, true); assert.equal(mug.currency, "USD");
  const q = Object.fromEntries(mug.quotes.map((x) => [x.supplier, x]));
  assert.equal(q["Supplier One"]!.landed4, 28_875); // (2.50 x 200 + 50.00) x 1.05 / 200 = 2.8875
  assert.equal(q["Supplier Two"]!.landed4, 29_400); // (2.20 x 200 + 120.00) x 1.05 / 200 = 2.94
  assert.equal(q["Supplier Three"]!.landed4, undefined); assert.equal(q["Supplier Three"]!.lowerBound4, 25_200); assert.equal(q["Supplier Three"]!.verified, false);
  assert.match(q["Supplier Four"]!.notCompared!, /EUR.*no exchange rate/);
  assert.equal(mug.cheapest!.supplier, "Supplier One");
  assert.ok(mug.risks.some((x) => /Supplier Three could be cheaper but its quote lacks shipping/.test(x)));
  const tote = r.items.find((i) => i.item === "Tote bag")!;
  assert.equal(tote.qty, 500); assert.equal(tote.cheapest!.landed4, 1750); // (0.125 x 500 + 25.00) / 500
  assert.ok(tote.risks.some((x) => /only one supplier/.test(x)) && tote.risks.some((x) => /UNVERIFIED/.test(x)));
  assert.deepEqual(r.skipped.map((s) => s.line), [7]);
  const questions = supplierQuestions(r);
  assert.match(questions, /IMPEX sends nothing/);
  assert.match(questions, /Supplier Three \(about Ceramic mug\):\n- What does shipping cost[^\n]*\n- What are the payment terms[^\n]*\n- Can you give references[^\n]*\n- Can you send the quote in writing/);
  assert.doesNotMatch(questions, /Supplier Four/);

  // Three complete quotes, the cheapest under half the median: flagged as possibly bad data.
  const far = analyseSuppliers(parseTable("q.json", JSON.stringify([
    { supplier: "S1", item: "Box", unit_price: 1, currency: "usd", moq: 10, shipping: 0, duties_pct: 0, source_url: "https://s1.example/q" },
    { supplier: "S2", item: "Box", unit_price: 3, currency: "USD", moq: 10, shipping: 0, duties_pct: 0, source_url: "https://s2.example/q" },
    { supplier: "S3", item: "Box", unit_price: "3.20", currency: "USD", moq: 10, shipping: 0, duties_pct: 0, source_url: "https://s3.example/q" },
  ]), SUPPLIER_COLUMNS.required, SUPPLIER_COLUMNS.optional), { quantity: 10 });
  assert.ok(far.items[0]!.risks.some((x) => /less than half the median \(3\.0000\)/.test(x)), far.items[0]!.risks.join("|"));
});

test("reconciliation: passes, no double match, duplicates, unmatched totals, timing, fee and split causes, exactly", () => {
  const r = reconcile(fixture("bank.csv", BANK_COLUMNS), fixture("ledger.csv", LEDGER_COLUMNS), { dateWindowDays: 3 });
  assert.deepEqual(r.matches.map((m) => [m.pass, m.bank.line, m.ledger.line]), [[1, 2, 2], [2, 3, 3], [2, 7, 7], [3, 4, 4]]);
  const used = r.matches.flatMap((m) => [`b${m.bank.line}`, `l${m.ledger.line}`]);
  assert.equal(new Set(used).size, used.length, "no row matched twice");
  assert.deepEqual(r.unmatchedBank.map((b) => b.line), [5, 6, 8, 9]);
  assert.deepEqual(r.unmatchedLedger.map((l) => l.line), [5, 6, 8, 9]);
  assert.equal(r.bankTotal, 74_950); assert.equal(r.ledgerTotal, 79_450);
  assert.equal(r.bankTotal - r.ledgerTotal, r.unmatchedBank.reduce((s, x) => s + x.amount, 0) - r.unmatchedLedger.reduce((s, x) => s + x.amount, 0));
  assert.deepEqual(r.duplicates, [{ side: "bank", lines: [7, 8] }]);
  assert.deepEqual(r.causes.map((c) => [c.side, c.line, c.kind]), [["bank", 8, "duplicate"], ["bank", 9, "timing"], ["ledger", 8, "timing"], ["bank", 5, "fee"], ["bank", 6, "split/combined"]]);
  assert.equal(r.causes.find((c) => c.kind === "split/combined")!.detail, "equals ledger lines 5 + 6");
  const csv = reconciliationCsv(r);
  assert.equal(csv.rows.length, 4 + 4 + 4);
  // A cent tolerance is used only when it is given, and it is flagged as its own pass.
  const bank = parseTable("b.csv", "date,amount,description\n2026-12-01,100.01,Rent\n", BANK_COLUMNS.required, BANK_COLUMNS.optional);
  const ledger = parseTable("l.csv", "date,amount,memo\n2026-12-01,100.00,Office lease\n", LEDGER_COLUMNS.required, LEDGER_COLUMNS.optional);
  assert.equal(reconcile(bank, ledger).matches.length, 0);
  const tol = reconcile(bank, ledger, { toleranceCents: 1 });
  assert.deepEqual(tol.matches.map((m) => m.pass), [4]); assert.equal(tol.toleranceUsed, 1);
});

test("CSV and Markdown output never carry a live formula or raw markup from a cell", () => {
  assert.equal(csvCell('=HYPERLINK("http://evil.test","x")'), `"'=HYPERLINK(""http://evil.test"",""x"")"`);
  for (const c of ["+1+2", "-2+3", "@SUM(A1)", "\tx"]) assert.ok(csvCell(c).replace(/^"/, "").startsWith("'"), c);
  assert.equal(csvCell("-12.50"), "-12.50"); // a plain number stays a number
  assert.equal(toCsv(["a"], [["=1+1"]]), "a\r\n'=1+1\r\n");
  assert.equal(md("<script>|x|"), "\\<script\\>\\|x\\|");
  assert.equal(quoted('say "hi"\u202e\nnow', 10), `"say 'hi' …"`);
});

test("competitor page extraction and diff: prices by name, ranked changes, quoted excerpts", () => {
  const html = `<html><head><title>Shop &amp; Co</title><script>var p = "$1.00";</script></head><body>
    <h1>Spring sale</h1><ul><li>Blue mug - $12.00</li><li>Red mug <s>$15.00</s> $13.50</li><li>Teapot: 24,90 €</li><li>Big box $1,200</li></ul>
    <p>Free shipping</p></body></html>`;
  const page = extractPage(html);
  assert.equal(page.title, "Shop & Co");
  assert.deepEqual(page.headlines, ["Spring sale"]);
  assert.deepEqual(page.items.map((i) => [i.name, i.price]), [["Blue mug", 1200], ["Red mug", 1350], ["Teapot", 2490], ["Big box", 120_000]]); // E-850: with $ the comma separates thousands
  const prev: Snapshot = { url: "https://shop.example/", host: "shop.example", fetchedAt: "2026-12-01T00:00:00.000Z", ok: true, title: "Shop & Co", headlines: ["Spring sale"], items: page.items };
  const next: Snapshot = { ...prev, fetchedAt: "2026-12-08T00:00:00.000Z", title: "Shop & Co - Winter", headlines: ["Winter sale"], items: [{ name: "Blue mug", price: 1500, raw: "$15.00" }, { name: "Teapot", price: 2490, raw: "" }, { name: "Kettle", price: 3000, raw: "" }] };
  const changes = diffSnapshots(prev, next);
  assert.deepEqual(changes.map((c) => c.kind), ["price", "removed", "removed", "added", "title", "headline added", "headline removed"]);
  assert.equal(changes[0]!.pctChange, 25); assert.equal(changes[0]!.score, 75);
  assert.equal(changes[0]!.text, `price of "Blue mug": 12.00 -> 15.00 (+25.0%)`);
  assert.equal(diffSnapshots(prev, { ...next, ok: false, error: "HTTP 503" })[0]!.kind, "unreachable");
  assert.equal(diffSnapshots(undefined, prev)[0]!.kind, "baseline");
});

test("E-892: a double sign and a three-decimal amount are not guessed", () => {
  for (const bad of ["--5", "(-5.00)", "-$-5"]) assert.equal(parseMoney(bad).kind, "bad", bad);
  assert.equal(parseMoney("1.200", 4).kind, "bad", "1.2 or twelve hundred?");
  assert.deepEqual(parseMoney("0.125", 4), { kind: "ok", value: 1250 });
  assert.deepEqual(parseMoney("-12.50"), { kind: "ok", value: -1250 });
  assert.deepEqual(parseMoney("(12.50)"), { kind: "ok", value: -1250 });
});

test("review: a very slow mover does not crash the analysis: the stock-out date is unknown beyond the calendar", () => {
  const stock = "sku,name,on_hand,reorder_point,lead_time_days,unit_cost,on_order\nSLOW,Anvil,1000000000,0,10,1.00,0\n";
  const sales = "date,sku,qty\n2026-12-01,SLOW,1\n";
  const r = analyseInventory(parseTable("stock.csv", stock, STOCK_COLUMNS.required, STOCK_COLUMNS.optional), parseTable("sales.csv", sales, SALES_COLUMNS.required, SALES_COLUMNS.optional), { today: day("2026-12-13"), windowDays: 730 });
  const it = r.items.find((i) => i.sku === "SLOW")!;
  assert.ok(it, "reported, not thrown");
  assert.equal(it.stockOutDate, undefined);
});
