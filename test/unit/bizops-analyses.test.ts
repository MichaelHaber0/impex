// The business-operations analyses (ADR-0270) as pure functions on small synthetic fixtures, with exact expected
// numbers: money parsing, pricing, inventory, orders, suppliers, reconciliation, competitor extraction and diff.
// No network, no model, no workspace: the tools around them are tested in bizops-tools.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { formatMoney, parseDate, parseMoney, parseNumber } from "../../src/bizops/money.ts";
import { parseTable, readTable, type Table } from "../../src/bizops/table.ts";
import { analysePricing, PRICING_COLUMNS } from "../../src/bizops/pricing.ts";
import { analyseInventory, SALES_COLUMNS, STOCK_COLUMNS } from "../../src/bizops/inventory.ts";
import { analyseOrders, ORDER_COLUMNS } from "../../src/bizops/orders.ts";
import { analyseSuppliers, SUPPLIER_COLUMNS, supplierQuestions, suppliersReport } from "../../src/bizops/suppliers.ts";
import { BANK_COLUMNS, LEDGER_COLUMNS, reconcile, reconcileReport, reconciliationCsv } from "../../src/bizops/reconcile.ts";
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

test("E-855: shipping per unit and price-break rows count in the landed cost, and a price is only used from its quantity on", () => {
  const quotes = (rows: Array<Record<string, unknown>>) => readTable("q.json", JSON.stringify(rows.map((r) => ({ item: "Towel", currency: "USD", duties_pct: 10, source_url: "https://s.example/q", ...r }))), SUPPLIER_COLUMNS);
  // Per unit only, both kinds, and a flat charge only, at 200 units.
  const r = analyseSuppliers(quotes([
    { supplier: "Per unit", unit_price: 4, shipping_per_unit: "0.35" },
    { supplier: "Both", unit_price: 4, shipping: 50, shipping_per_unit: "0.125" },
    { supplier: "Flat", unit_price: 4, shipping: 100 },
    { supplier: "Neither", unit_price: 4 },
  ]), { quantity: 200 });
  const q = Object.fromEntries(r.quotes.map((x) => [x.supplier, x]));
  assert.equal(q["Per unit"]!.landed4, 47_850); // (4.00 + 0.35) x 1.10
  assert.equal(q["Both"]!.landed4, 48_125); // (4.00 + 0.125 + 50.00 / 200) x 1.10 = 4.8125
  assert.equal(q["Flat"]!.landed4, 49_500); // (4.00 + 100.00 / 200) x 1.10
  assert.equal(q["Neither"]!.landed4, undefined, "no shipping at all is still unknown, never free");
  assert.ok(!q["Per unit"]!.missing.includes("shipping"), "nothing to ask about shipping");
  assert.ok(q["Neither"]!.missing.includes("shipping"));
  assert.equal(r.items[0]!.cheapest!.supplier, "Per unit");
  const report = suppliersReport(r);
  const text = [...report.sections.flatMap((s) => s.lines), ...report.assumptions].join("\n");
  assert.match(text, /50\.00 \+ 0\.1250\/unit/);
  assert.match(text, /shipping per unit/i);

  // One supplier's price breaks: 5.00 from 1, 4.00 from 100, 3.00 from 1000; the other has one price.
  const tiers = [
    { supplier: "Mill", unit_price: 5, from_qty: 1, shipping: 0 }, { supplier: "Mill", unit_price: 4, from_qty: 100, shipping: 0 }, { supplier: "Mill", unit_price: 3, from_qty: 1000, shipping: 0 },
    { supplier: "Trader", unit_price: "4.20", moq: 50, shipping: 0 },
  ];
  const at = (quantity?: number) => analyseSuppliers(quotes(tiers), quantity === undefined ? {} : { quantity }).items[0]!;
  assert.deepEqual([at(60).cheapest!.supplier, at(60).cheapest!.unitPrice4], ["Trader", 42_000], "the price from 100 is not to be had at 60");
  assert.deepEqual([at(100).cheapest!.supplier, at(100).cheapest!.unitPrice4], ["Mill", 40_000]);
  assert.deepEqual([at(5000).cheapest!.supplier, at(5000).cheapest!.unitPrice4], ["Mill", 30_000]);
  assert.match(at(60).quotes.find((x) => x.unitPrice4 === 40_000)!.notCompared!, /this price starts at 100 units, the order is 60/);
  // Without a quantity: the smallest order every supplier takes, not the largest price break.
  assert.equal(at().qty, 50);
  assert.equal(at().qtyAssumed, true);

  // A supplier's price breaks are one offer in the median, so three of them do not make it look too cheap or too dear.
  const med = analyseSuppliers(quotes([
    { supplier: "Mill", unit_price: 9, from_qty: 1, shipping: 0, duties_pct: 0 }, { supplier: "Mill", unit_price: 8, from_qty: 10, shipping: 0, duties_pct: 0 }, { supplier: "Mill", unit_price: 7, from_qty: 20, shipping: 0, duties_pct: 0 },
    { supplier: "Trader", unit_price: 3, shipping: 0, duties_pct: 0 }, { supplier: "Shop", unit_price: 5, shipping: 0, duties_pct: 0 },
  ]), { quantity: 50 }).items[0]!;
  assert.equal(med.median4, 50_000, "3, 5 and 7: the middle one");
  assert.deepEqual(med.risks, []);
});

test("E-855: price breaks and freight per unit are found under the names suppliers use", () => {
  const t = readTable("quote.csv", "Vendor,Product,Price Break Qty,Unit Price,Currency,Freight per Unit,Duty,Link\nMill,Towel,100,4.00,USD,0.35,0,https://m.example/q\nMill,Towel,500,3.50,USD,0.30,0,https://m.example/q\n", SUPPLIER_COLUMNS);
  const item = analyseSuppliers(t, { quantity: 499 }).items[0]!;
  assert.deepEqual([item.cheapest!.unitPrice4, item.cheapest!.landed4], [40_000, 43_500]);
  assert.equal(analyseSuppliers(t, { quantity: 500 }).items[0]!.cheapest!.landed4, 38_000);
  assert.match(analyseSuppliers(t, { quantity: 20 }).items[0]!.risks.join("|"), /no quote can be compared at this quantity/);
});

// ---- E-972: a file in several currencies is not read as one ----
const BANK_MIXED = "date,amount,currency,description\n2026-12-01,100.00,USD,Stripe payout\n2026-12-01,100.00,EUR,Stripe payout\n2026-12-02,-40.00,usd,Hosting\n2026-12-03,-12.00,EUR,Monthly account fee\n2026-12-05,75.00,USD,Lakeside\n";
const LEDGER_MIXED = "date,amount,ccy,memo\n2026-12-01,100.00,EUR,Stripe payout\n2026-12-01,100.00,USD,Stripe payout\n2026-12-02,-40.00,US Dollar,Hosting\n2026-12-05,75.00,GBP,Lakeside\n";
const pairs = (r: ReturnType<typeof reconcile>) => r.matches.map((m) => [m.bank.line, m.ledger.line]);

test("E-972: lines are only paired in the same currency, and totals are given for each currency", () => {
  const r = reconcile(readTable("bank.csv", BANK_MIXED, BANK_COLUMNS), readTable("ledger.csv", LEDGER_MIXED, LEDGER_COLUMNS));
  assert.deepEqual(pairs(r), [[2, 3], [3, 2], [4, 4]], "100 USD is not 100 EUR, 75 USD is not 75 GBP");
  assert.deepEqual([r.unmatchedBank.map((x) => x.line), r.unmatchedLedger.map((x) => x.line)], [[5, 6], [5]]);
  assert.deepEqual(r.currencies, ["EUR", "GBP", "USD"]);
  assert.match(r.causes.find((c) => c.side === "bank" && c.line === 6)!.detail, /ledger line 5 has the same number in GBP/);
  const { summary, sections, assumptions } = reconcileReport(r);
  const text = summary.join("\n");
  assert.match(text, /USD: bank total 135\.00, ledger total 60\.00, difference 75\.00 = unmatched bank 75\.00 - unmatched ledger 0\.00\./);
  assert.match(text, /EUR: bank total 88\.00, ledger total 100\.00, difference -12\.00 = unmatched bank -12\.00 - unmatched ledger 0\.00\./);
  assert.match(text, /GBP: bank total 0\.00, ledger total 75\.00, difference -75\.00/);
  assert.doesNotMatch(text, /Bank total 223/, "no sum over different currencies");
  assert.match(sections[0]!.lines.join("\n"), /line 6, 2026-12-05, 75\.00 USD, Lakeside/);
  assert.match(assumptions.join("\n"), /same currency.*nothing is converted/i);
  const csv = reconciliationCsv(r);
  assert.equal(csv.header.at(-1), "currency");
  assert.deepEqual(csv.rows.map((row) => row.at(-1)), ["USD", "EUR", "USD", "EUR", "USD", "GBP"]);
});

test("E-972: neither a fee gap, a sum of rows, a late payment nor a duplicate is found across currencies", () => {
  const r = reconcile(
    readTable("b.csv", "date,amount,currency,description\n2026-12-01,300.00,USD,Transfer in\n2026-12-01,100.00,USD,Card settlement\n2026-12-02,50.00,USD,Refund\n2026-12-09,80.00,USD,Same\n2026-12-09,80.00,EUR,Same\n", BANK_COLUMNS),
    readTable("l.csv", "date,amount,currency,memo\n2026-12-01,100.00,EUR,Part one\n2026-12-01,200.00,EUR,Part two\n2026-12-01,98.00,EUR,Settlement\n2026-12-20,50.00,EUR,Refund\n", LEDGER_COLUMNS));
  assert.equal(r.matches.length, 0);
  assert.deepEqual(r.duplicates, []);
  assert.deepEqual(r.causes.filter((c) => c.kind !== "currency"), []);
});

test("E-972: a currency written in the amount counts, one that names none is compared with every currency unless it is given", () => {
  const signs = reconcile(readTable("b.csv", "date,amount,description\n2026-12-01,€12.50,Coffee\n2026-12-01,$12.50,Coffee\n", BANK_COLUMNS), readTable("l.csv", "date,debit,credit,memo\n2026-12-01,CAD 12.50,,Coffee\n2026-12-01,12.50 EUR,,Coffee\n", LEDGER_COLUMNS));
  assert.deepEqual(pairs(signs), [[2, 3], [3, 2]], "a bare $ may be any dollar, never a euro");

  const bank = () => readTable("b.csv", "date,amount,description\n2026-12-01,20.00,Shop\n", BANK_COLUMNS);
  const ledger = () => readTable("l.csv", "date,amount,currency,memo\n2026-12-01,20.00,EUR,Shop\n2026-12-03,20.00,USD,Shop\n", LEDGER_COLUMNS);
  const open = reconcile(bank(), ledger());
  assert.deepEqual(pairs(open), [[2, 2]]);
  assert.match(reconcileReport(open).notes.join(" "), /1 bank line\(s\) name no currency.*EUR, USD.*currency/);
  assert.deepEqual(pairs(reconcile(bank(), ledger(), { currency: "usd" })), [[2, 3]]);

  // An accounting export whose Currency column belongs to its foreign amount: the amounts themselves are in one currency.
  const home = reconcile(readTable("b.csv", "date,amount,currency,description\n2026-12-01,108.00,USD,Berlin GmbH\n", BANK_COLUMNS), readTable("l.csv", "date,amount,foreign amount,currency,memo\n2026-12-01,108.00,100.00,EUR,Berlin GmbH\n", LEDGER_COLUMNS));
  assert.deepEqual(pairs(home), [[2, 2]]);
  assert.match(reconcileReport(home).notes.join(" "), /l\.csv.*foreign amount/);

  // A currency IMPEX does not know is still one: no line is left out for it, and the report says so.
  const odd = (memo: string) => reconcile(readTable("b.csv", "date,amount,currency,description\n2026-12-01,5.00,shells,Beach\n", BANK_COLUMNS), readTable("l.csv", memo, LEDGER_COLUMNS));
  for (const [ledgerText, want] of [["date,amount,memo\n2026-12-01,5.00,Beach\n", [[2, 2]]], ["date,amount,currency,memo\n2026-12-01,5.00,Shells,Beach\n", [[2, 2]]], ["date,amount,currency,memo\n2026-12-01,5.00,USD,Beach\n", []]] as const) {
    const r = odd(ledgerText);
    assert.deepEqual([pairs(r), r.skipped], [want, []], ledgerText);
    assert.match(reconcileReport(r).notes.join(" "), /b\.csv: its currency column says "SHELLS", not a currency code/);
  }
});

test("E-972: whatever stands in the currency column, a line is never dropped for it", () => {
  const table = (head: string, cells: readonly string[]) => `date,amount,currency,${head}\n${cells.map((c, i) => `2026-12-01,${10 + i}.00,${c},Shop ${i}`).join("\n")}\n`;
  const run = (bank: readonly string[], ledger: readonly string[], currency?: string) => reconcile(readTable("b.csv", table("description", bank), BANK_COLUMNS), readTable("l.csv", table("memo", ledger), LEDGER_COLUMNS), currency ? { currency } : {});
  for (const c of ["N/A", "n/a", "-", "none", "base", "home currency", "1", "Dollar", "C$", "R$", "₹", "Rs", "kr", "zł", "₺", "Fr.", "USDT", "Kč"]) {
    const r = run([c, c, c], [c, c, c]);
    assert.deepEqual([r.matches.length, r.skipped.length], [3, 0], c);
  }
  // The same money written two ways pairs, other money does not.
  assert.deepEqual(pairs(run(["C$", "kr", "Rs.", "zł", "Dollar", "USDT", "kr"], ["CAD", "SEK", "INR", "PLN", "USD", "USD", "EUR"])), [[2, 2], [3, 3], [4, 4], [5, 5], [6, 6]]);
  // A cell that names none takes the currency he gives, and says nothing by itself.
  const none = run(["N/A", "-"], ["EUR", "USD"], "usd");
  assert.deepEqual(pairs(none), [[3, 3]]);
  assert.deepEqual(none.currencyNotes, []);
});

// ---- E-973: a shop names an item one way in its product data and another way on the page ----
const shopPage = (o: { data: string; shown: string; label?: string }) => `<html><head><title>Mug shop</title><script type="application/ld+json">${JSON.stringify({ "@type": "Product", name: "Acme Ceramic Mug 350 ml, Blue", sku: "M-1", offers: { price: o.data, priceCurrency: "USD" } })}</script></head><body>
  <h1>Blue Ceramic Mug</h1><p>$${o.shown}</p>${o.label ? `<p>${o.label} $${o.shown}</p>` : ""}<ul><li>Red Ceramic Mug $12.00</li><li>Teapot $24.90</li></ul></body></html>`;
const snap = (html: string, day: number): Snapshot => { const p = extractPage(html); return { url: "https://shop.example/m", host: "shop.example", fetchedAt: `2026-12-0${day}T00:00:00.000Z`, ok: true, headlines: p.headlines, items: p.items, ...(p.title ? { title: p.title } : {}) }; };

test("E-973: an item the page data and the visible text name differently is listed once; another item at the same price stays", () => {
  const page = extractPage(shopPage({ data: "12.00", shown: "12.00", label: "Our price:" }));
  assert.deepEqual(page.items.map((i) => [i.name, i.price]), [["Acme Ceramic Mug 350 ml, Blue", 1200], ["Red Ceramic Mug", 1200], ["Teapot", 2490]]);
  assert.deepEqual(page.items[0]!.also, ["Blue Ceramic Mug", "Our price"]);
  // Not the same price, not the same item: a sale shown on the page only stays visible.
  assert.deepEqual(extractPage(shopPage({ data: "12.00", shown: "9.99" })).items.map((i) => [i.name, i.price]), [["Acme Ceramic Mug 350 ml, Blue", 1200], ["Blue Ceramic Mug", 999], ["Red Ceramic Mug", 1200], ["Teapot", 2490]]);
});

test("E-973: a price change between the two names is still a price change, and an older snapshot with both names reports nothing gone", () => {
  const usual = snap(shopPage({ data: "12.00", shown: "12.00" }), 1), sale = snap(shopPage({ data: "12.00", shown: "9.99" }), 2);
  assert.deepEqual(diffSnapshots(usual, sale).map((c) => [c.kind, c.oldPrice, c.newPrice]), [["price", 1200, 999]]);
  assert.match(diffSnapshots(usual, sale)[0]!.text, /Acme Ceramic Mug 350 ml, Blue/);
  assert.deepEqual(diffSnapshots(sale, { ...usual, fetchedAt: "2026-12-03T00:00:00.000Z" }).map((c) => [c.kind, c.oldPrice, c.newPrice]), [["price", 999, 1200]], "the sale is over");
  // A snapshot written before this fix holds the item under both names.
  const before: Snapshot = { ...usual, items: [...usual.items.map(({ also: _, ...i }) => i), { name: "Blue Ceramic Mug", price: 1200, raw: "$12.00" }] };
  assert.deepEqual(diffSnapshots(before, usual), []);
  // Both prices move together: one change, not two.
  assert.deepEqual(diffSnapshots(usual, snap(shopPage({ data: "13.00", shown: "13.00" }), 4)).map((c) => [c.kind, c.oldPrice, c.newPrice]), [["price", 1200, 1300]]);
});
