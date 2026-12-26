// The business analyses on exports shaped the way banks, shops and accounting programs write them (E-850, E-851,
// E-852, E-854; plan item 8 of 2026-12-16). All fixtures are synthetic (no real names or accounts), modelled on three
// common shapes: a card/bank statement with separate Debit and Credit columns and month-first dates, a shop's orders
// export (one row per line item, Shopify's documented layout), and an accounting program's "transaction detail by
// account" report (title lines, a blank first header, group and total rows). No network, no model.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readCsv, readCsvRecords } from "../../src/business-os/csv.ts";
import { parseMoney, readDate } from "../../src/bizops/money.ts";
import { readTable, type Table } from "../../src/bizops/table.ts";
import { BANK_COLUMNS, LEDGER_COLUMNS, reconcile, reconcileReport } from "../../src/bizops/reconcile.ts";
import { analyseOrders, ORDER_COLUMNS } from "../../src/bizops/orders.ts";
import { analyseInventory, SALES_COLUMNS, STOCK_COLUMNS } from "../../src/bizops/inventory.ts";
import { analysePricing, PRICING_COLUMNS } from "../../src/bizops/pricing.ts";
import { diffSnapshots, extractPage, renames, type Snapshot } from "../../src/bizops/competitors.ts";
import { bizopsTools } from "../../src/bizops/tools.ts";
import type { Tool, ToolContext, ToolOutput } from "../../src/tools/registry.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";

const FIX = path.join(import.meta.dirname, "..", "fixtures", "bizops");
const text = (f: string) => fs.readFileSync(path.join(FIX, f), "utf8");
const day = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);
const roots: string[] = [];
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

test("E-852: rows and errors carry the physical line, also after a quoted line break", () => {
  const recs = readCsvRecords('a,b\r\n"x\r\ny",2\r\n\r\n3,4\n');
  assert.deepEqual(recs.map((r) => r.line), [1, 2, 5]);
  assert.equal(recs[1]!.cells[0], "x\r\ny");
  assert.throws(() => readCsv('a,b\n"one\ntwo",1\n2,"open\n', []), /never closed\) at line 4/);
  assert.throws(() => readCsv('a,b\n"x\ny",1\n1,2"\n', []), /quote inside an unquoted cell\) at line 4/);
  assert.throws(() => readCsv('a,b\n"x\ny",1\n1,2,3\n', []), /column count at data row 2 .* at line 4/);
  assert.throws(() => readCsv("Email,Name\n\"bad", ["Email"]), /Malformed CSV/); // the business importer's contract is unchanged
  // Through the analyses: the bank export's fee row comes after a description with a line break, so it is line 6, not 5.
  const bank = readTable("bank.csv", text("export-bank-debit-credit.csv"), BANK_COLUMNS);
  assert.deepEqual(bank.rows.map((r) => r.line), [2, 3, 4, 6, 7]);
  assert.throws(() => readTable("b.csv", 'date,amount,description\n2026-12-01,1.00,"multi\nline"\n2026-12-02,2.00,x,extra\n', BANK_COLUMNS), /line 4 has 4 cells, the header \(line 1\) has 3/);
  assert.throws(() => readTable("b.csv", 'date,amount,description\n2026-12-01,1.00,"multi\nline"\n2026-12-02,2.00,"open\n', BANK_COLUMNS), /b\.csv is not a valid CSV file: .*never closed\) at line 4\. Nothing was analysed/);
});

test("E-851: a bank export with Debit and Credit columns and month-first dates is read as one signed amount", () => {
  const bank = readTable("bank.csv", text("export-bank-debit-credit.csv"), BANK_COLUMNS);
  assert.deepEqual(bank.rows.map((r) => [r.cells.date, r.cells.amount]), [["2026-12-01", "1250.00"], ["2026-12-03", "-84.20"], ["2026-12-05", "-49.00"], ["2026-12-15", "-12.00"], ["2026-12-18", "2400.00"]]);
  assert.deepEqual(bank.skipped, [{ file: "bank.csv", line: 8, reason: "both credit (5.00) and debit (5.00) have an amount" }]);
  assert.ok(bank.notes.some((n) => /date <- "Transaction Date"/.test(n)), bank.notes.join("|"));
  assert.ok(bank.notes.some((n) => /amount = credit - debit/.test(n)) && bank.notes.some((n) => /month\/day\/year/.test(n)));
  assert.deepEqual(bank.ignoredColumns, ["posted_date", "card_no", "category"]);
});

test("E-851: an accounting report with title lines, group and total rows reconciles against the bank export, exactly", () => {
  const bank = readTable("bank.csv", text("export-bank-debit-credit.csv"), BANK_COLUMNS);
  const ledger = readTable("ledger.csv", text("export-ledger-report.csv"), LEDGER_COLUMNS);
  assert.ok(ledger.notes.some((n) => /header is on line 5; 3 line\(s\) above it/.test(n)), ledger.notes.join("|"));
  assert.ok(ledger.notes.some((n) => /memo <- "Memo\/Description", ref <- "Num", payee <- "Name"/.test(n)));
  const r = reconcile(bank, ledger);
  assert.equal(r.ledgerSign, "same");
  assert.deepEqual(r.matches.map((m) => [m.bank.line, m.ledger.line, m.pass]), [[2, 7, 1], [7, 10, 1], [3, 8, 2], [4, 9, 2]]);
  assert.deepEqual(r.unmatchedBank.map((b) => b.line), [6]);
  assert.deepEqual(r.unmatchedLedger.map((l) => [l.line, l.text]), [[11, "December rent"]]);
  assert.deepEqual(r.causes.map((c) => [c.side, c.line, c.kind]), [["bank", 6, "fee"]]);
  assert.deepEqual(r.skipped.map((s) => [s.file, s.line]), [["bank.csv", 8], ["ledger.csv", 6], ["ledger.csv", 12]]); // the both-sides row, the group row, the total row
  const summary = reconcileReport(r).summary.join(" ");
  assert.match(summary, /4 pair\(s\) matched \(2 by reference, 2 by amount\+date\+words/);
  assert.match(summary, /difference 888\.00 = unmatched bank -12\.00 - unmatched ledger -900\.00/);
});

test("E-854: a ledger kept with the opposite sign is detected, can be forced either way, and the report says which", () => {
  const bank = readTable("bank.csv", text("export-bank-debit-credit.csv"), BANK_COLUMNS);
  const flipped = readTable("cashbook.csv", text("export-cashbook-flipped.csv"), LEDGER_COLUMNS);
  assert.deepEqual(flipped.rows.map((r) => r.cells.amount), ["-1250.00", "84.20", "49.00", "-2400.00", "900.00"]); // debit read as money in
  const same = reconcile(bank, flipped, { ledgerSign: "same" });
  assert.equal(same.matches.length, 0);
  assert.ok(same.causes.some((c) => c.kind === "sign" && /ledgerSign "opposite"/.test(c.detail)));
  const forced = reconcile(bank, flipped, { ledgerSign: "opposite" });
  assert.equal(forced.ledgerSign, "opposite"); assert.equal(forced.matches.length, 4); assert.equal(forced.signChoice, undefined);
  const auto = reconcile(bank, flipped);
  assert.equal(auto.ledgerSign, "opposite");
  assert.deepEqual(auto.signChoice, { asked: "auto", same: 0, opposite: 4 });
  assert.deepEqual(auto.unmatchedLedger.map((l) => l.amount), [-90_000]); // the rent, now in the bank's sign
  const report = reconcileReport(auto);
  assert.match(report.summary.join(" "), /Ledger amounts were read with the opposite sign \(automatic: 4 pair\(s\) match that way, 0 as written; give ledgerSign "same"/);
  assert.match(report.assumptions.join(" "), /opposite sign to the bank; its amounts were negated/);
  // A ledger that already matches is never flipped by auto.
  const ok = reconcile(bank, readTable("ledger.csv", text("export-ledger-report.csv"), LEDGER_COLUMNS));
  assert.deepEqual(ok.signChoice, { asked: "auto", same: 4, opposite: 0 });
  assert.match(reconcileReport(ok).assumptions.join(" "), /same sign.*checked: 4 pair\(s\) match as written, 0 with the ledger's sign flipped/);
});

test("E-851: a shop orders export: line-item rows folded, cancelled orders not stuck, refunds read, exactly", () => {
  const t = readTable("orders.csv", text("export-shop-orders.csv"), ORDER_COLUMNS);
  assert.ok(t.notes.some((n) => /order_id <- "Name", date <- "Created at", customer <- "Email", status <- "Fulfillment Status", shipped_date <- "Fulfilled at", refund <- "Refunded Amount", cancelled_date <- "Canceled at"/.test(n)), t.notes.join("|"));
  assert.ok(t.notes.some((n) => /2 further line-item row\(s\) .* were folded/.test(n)));
  const r = analyseOrders(t, { today: day("2026-12-16") });
  assert.deepEqual(r.orders.map((o) => [o.id, o.line, o.status, o.total]), [["#1001", 2, "fulfilled", 6000], ["#1002", 4, "fulfilled", 3000], ["#1003", 5, "unfulfilled", 5500], ["#1004", 6, "fulfilled", 3000], ["#1005", 7, "cancelled", 1250]]);
  assert.deepEqual(r.duplicates, []); // a further line item is not a duplicate order
  assert.deepEqual(r.stuck.map((p) => p.id), ["#1003"]); // #1005 is cancelled, so not stuck
  assert.deepEqual(r.refunds.map((p) => p.id), ["#1004"]); assert.equal(r.refundTotal, 3000);
  assert.deepEqual(r.skipped, []);
  // A generic file whose "name" is a customer name is not read as order numbers (the alias needs line-item columns).
  assert.throws(() => readTable("o.csv", "name,date,status,total\nBuyer,2026-12-01,open,1.00\n", ORDER_COLUMNS), /missing the column\(s\) order_id, customer/);
});

test("E-851: the shop export as a sales file and a stock list with other column names drive the inventory analysis", () => {
  const sales = readTable("orders.csv", text("export-shop-orders.csv"), SALES_COLUMNS);
  assert.deepEqual(sales.rows.map((r) => [r.line, r.cells.sku, r.cells.date, r.cells.qty]), [[2, "MUG-BLU", "2026-12-01", "2"], [3, "POT-01", "2026-12-01", "1"], [4, "POT-01", "2026-12-04", "1"], [5, "MUG-BLU", "2026-12-02", "4"], [6, "POT-01", "2026-12-06", "1"], [7, "MUG-BLU", "2026-12-08", "1"], [8, "POT-01", "2026-12-08", "3"]]);
  const stock = readTable("stock.csv", text("export-stock.csv"), STOCK_COLUMNS);
  const r = analyseInventory(stock, sales, { today: day("2026-12-16"), windowDays: 30 });
  const by = Object.fromEntries(r.items.map((i) => [i.sku, i]));
  assert.equal(by["MUG-BLU"]!.name, "Mug, blue"); assert.equal(by["MUG-BLU"]!.unitsInWindow, 6); // 2 + 4; the cancelled order's 1 is not a sale
  assert.equal(by["POT-01"]!.unitsInWindow, 3); // 1 + 1 + 1; the cancelled order's 3 is not a sale
  assert.deepEqual(r.skipped.map((s) => [s.line, s.reason]), [[7, "the order was cancelled; not counted as a sale"], [8, "the order was cancelled; not counted as a sale"]]);
});

test("E-851: a columns map names headers the matching does not know; wrong maps are refused plainly", () => {
  const csv = "Booked On,Payee Text,Value\n2026-12-01,Rent,-900.00\n";
  assert.throws(() => readTable("b.csv", csv, BANK_COLUMNS), /missing the column\(s\) date, description\. .*Give a columns map/);
  const t = readTable("b.csv", csv, BANK_COLUMNS, { columns: { date: "Booked On", description: "payee text" } });
  assert.deepEqual(t.rows[0]!.cells, Object.assign(Object.create(null), { date: "2026-12-01", description: "Rent", amount: "-900.00" }));
  assert.throws(() => readTable("b.csv", csv, BANK_COLUMNS, { columns: { when: "Booked On" } }), /"when" is not a column this analysis reads; it reads date, amount, description, id, currency, credit, debit/);
  assert.throws(() => readTable("b.csv", csv, BANK_COLUMNS, { columns: { date: "Posted" } }), /missing the column\(s\) date \(no header "posted"\)/);
  // A map wins over the automatic match: here Posted Date instead of Transaction Date.
  const both = readTable("b.csv", "Transaction Date,Posted Date,Description,Amount\n2026-12-01,2026-12-03,x,1.00\n", BANK_COLUMNS, { columns: { date: "Posted Date" } });
  assert.equal(both.rows[0]!.cells.date, "2026-12-03");
  // `Qty Sold` and a product title are read without a map.
  const p = analysePricing(readTable("p.csv", "Variant SKU,Title,Cost per item,Variant Price,Qty Sold\nA,Cup,2.00,5.00,7\n", PRICING_COLUMNS), {});
  assert.equal(p.items[0]!.marginPct, 60);
});

test("E-851: numeric dates are read once the file settles month or day first; an unsettled file asks for dateFormat", () => {
  const amb = "Date,Description,Amount\n03/04/2026,a,1.00\n05/06/2026,b,2.00\n";
  assert.throws(() => readTable("b.csv", amb, BANK_COLUMNS), /"03\/04\/2026" \(line 2\) can be month\/day or day\/month .* give dateFormat "mdy" .* or "dmy"/);
  assert.deepEqual(readTable("b.csv", amb, BANK_COLUMNS, { dateFormat: "dmy" }).rows.map((r) => r.cells.date), ["2026-04-03", "2026-06-05"]);
  assert.deepEqual(readTable("b.csv", amb, BANK_COLUMNS, { dateFormat: "mdy" }).rows.map((r) => r.cells.date), ["2026-03-04", "2026-05-06"]);
  assert.deepEqual(readTable("b.csv", "Date,Description,Amount\n03/04/2026,a,1.00\n25/12/2026,b,2.00\n", BANK_COLUMNS).rows.map((r) => r.cells.date), ["2026-04-03", "2026-12-25"]);
  assert.throws(() => readTable("b.csv", "Date,Description,Amount\n13/04/2026,a,1.00\n04/13/2026,b,2.00\n", BANK_COLUMNS), /both month-first and day-first/);
  for (const [raw, iso] of [["3 Dec 2026", "2026-12-03"], ["03-Dec-2026", "2026-12-03"], ["Dec 3, 2026", "2026-12-03"], ["2026/12/03", "2026-12-03"], ["2026-12-01 10:15:32 -0500", "2026-12-01"]]) assert.deepEqual(readDate(raw), { kind: "ok", iso }, raw);
  assert.equal(readDate("31/02/2026").kind, "bad");
  // A date the file cannot read stays as written and the analysis names the row.
  const r = reconcile(readTable("b.csv", "Date,Description,Amount\n12/25/2026,a,1.00\nsoon,b,2.00\n", BANK_COLUMNS), readTable("l.csv", "date,memo,amount\n2026-12-25,a,1.00\n", LEDGER_COLUMNS));
  assert.deepEqual(r.skipped.map((s) => [s.line, s.reason]), [[3, `date: "soon" is not an ISO date (YYYY-MM-DD)`]]);
});

test("E-851: an unused duplicate header is passed over; a used one is refused; header text in notes is defused", () => {
  const t = readTable("o.csv", "Order Number,Phone,Email,Status,Total,Created at,Phone\n1,x,a@example.com,open,1.00,2026-12-01,y\n", ORDER_COLUMNS);
  assert.equal(t.rows.length, 1);
  assert.throws(() => readTable("o.csv", "Order Number,Email,Email,Status,Total,Created at\n1,a,b,open,1.00,2026-12-01\n", ORDER_COLUMNS), /the column "email" twice/);
  const hostile = readTable("b.csv", "Date,Description,Amount,`<img src=x>`|[x](y)\n2026-12-01,a,1.00,z\n", BANK_COLUMNS, { columns: { id: "`<img src=x>`|[x](y)" } });
  for (const n of hostile.notes) assert.ok(!/<img|`|\||\[x\]/.test(n), n);
});

test("E-850: page prices written $1,200, split across elements, as raised cents or only in product data are read", () => {
  assert.equal((parseMoney("1,200", 2, { decimal: "." }) as { value: number }).value, 120_000);
  assert.equal((parseMoney("1.200", 2, { decimal: "," }) as { value: number }).value, 120_000);
  assert.equal(parseMoney("1,200", 2, { decimal: "," }).kind, "bad");
  assert.equal(parseMoney("1,200").kind, "bad"); // without a hint it is still not guessed
  const html = `<html><head><title>Shop</title>
    <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Product","name":"Oak Desk","sku":"DESK-1","offers":{"@type":"Offer","price":"1200.00","priceCurrency":"USD"}},
      {"@type":"ItemList","itemListElement":[{"@type":"ListItem","item":{"@type":"Product","name":"Pine Chair","offers":[{"@type":"Offer","price":89.99}]}}]}]}</script>
    <script type="application/ld+json">{ not json</script></head><body>
    <div class="card"><h3>Walnut Shelf</h3><span class="price"><span class="cur">$</span><span class="w">1,450</span><span class="c">.00</span></span></div>
    <div class="card"><a>Lamp</a> <span>$</span><span>39</span><sup>95</sup></div>
    <li>Rug - £1,020</li><li>Vase 1.200 kr</li></body></html>`;
  const page = extractPage(html);
  assert.deepEqual(page.items.map((i) => [i.name, i.price, i.sku ?? ""]), [["Oak Desk", 120_000, "DESK-1"], ["Pine Chair", 8999, ""], ["Walnut Shelf", 145_000, ""], ["Lamp", 3995, ""], ["Rug", 102_000, ""]]);
  // A price drawn only by JavaScript with the product price meta tags.
  const meta = extractPage(`<html><head><meta property="og:title" content="Glass Teapot"><meta property="product:price:amount" content="24.50"></head><body><div id="app"></div></body></html>`);
  assert.deepEqual(meta.items.map((i) => [i.name, i.price]), [["Glass Teapot", 2450]]);
  // The decimal mark the owner gives settles prices without a $ or £.
  assert.deepEqual(extractPage("<ul><li>Bowl 1.200,50 EUR</li><li>Plate 1.200 EUR</li></ul>", { decimal: "," }).items.map((i) => i.price), [120_050, 120_000]);
});

test("E-850: a renamed item is matched by product code or by its name words, not shown as removed plus added", () => {
  const base: Snapshot = { url: "https://shop.example/", host: "shop.example", fetchedAt: "2026-12-01T00:00:00.000Z", ok: true, headlines: [], items: [
    { name: "Oak Desk", price: 120_000, raw: "", sku: "DESK-1" }, { name: "Blue Ceramic Mug 350ml", price: 1200, raw: "" }, { name: "Garden Hose", price: 2500, raw: "" },
  ] };
  const next: Snapshot = { ...base, fetchedAt: "2026-12-08T00:00:00.000Z", items: [
    { name: "Solid Oak Writing Desk", price: 125_000, raw: "", sku: "DESK-1" }, { name: "Blue Ceramic Mug 350 ml", price: 1300, raw: "" }, { name: "Electric Kettle", price: 3000, raw: "" },
  ] };
  const changes = diffSnapshots(base, next);
  const texts = changes.map((c) => `${c.kind}: ${c.text}`);
  assert.ok(texts.includes(`renamed: item renamed: "Oak Desk" -> "Solid Oak Writing Desk" (same product code)`), texts.join("\n"));
  assert.ok(texts.some((t) => /^renamed: item renamed: "Blue Ceramic Mug 350ml" -> "Blue Ceramic Mug 350 ml" \(probably renamed/.test(t)), texts.join("\n"));
  assert.ok(texts.includes(`price: price of "Solid Oak Writing Desk": 1200.00 -> 1250.00 (+4.2%)`));
  assert.ok(texts.includes(`price: price of "Blue Ceramic Mug 350 ml": 12.00 -> 13.00 (+8.3%)`));
  assert.deepEqual(changes.filter((c) => c.kind === "added" || c.kind === "removed").map((c) => c.kind), ["removed", "added"]); // hose out, kettle in
  // Not a rename: a far price, too few shared words, or two equally good candidates.
  const it = (name: string, price: number) => ({ name, price, raw: "" });
  assert.deepEqual(renames([it("Blue Mug", 1000)], [it("Blue Mug Set", 4000)]), []);
  assert.deepEqual(renames([it("Blue Mug", 1000)], [it("Red Teapot", 1000)]), []);
  assert.deepEqual(renames([it("Mug Small", 1000), it("Mug Large", 1000)], [it("Mug", 1000)]), []);
});

test("the tools take columns, dateFormat, ledgerSign and decimal, and show what the reader did", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bizops-exp-"));
  roots.push(root);
  const store = new WorkspaceStore({ root });
  const tools = new Map(bizopsTools({ store, tenant: "owner", now: () => new Date("2026-12-16T09:00:00Z"), fetchPage: async () => ({ ok: true, body: "<li>Desk $1,200</li>" }) }).map((t) => [t.name, t as Tool<unknown>]));
  const ws = store.forTenant("owner").create({ title: "Shop data", objective: "test" });
  for (const f of ["export-bank-debit-credit.csv", "export-cashbook-flipped.csv", "export-shop-orders.csv", "export-stock.csv"]) ws.write(`data/${f}`, text(f));
  ws.write("data/bank-odd.csv", "Booked On,What,Money\n12/01/2026,PAYMENT FROM CUSTOMER INV-1042,1250.00\n");
  const ctx: ToolContext = { signal: new AbortController().signal, now: () => Date.parse("2026-12-16T09:00:00Z"), fetch: (() => { throw new Error("no network"); }) as never };
  const call = async (name: string, input: Record<string, unknown>): Promise<ToolOutput> => {
    const tool = tools.get(name)!;
    const out = await tool.run(tool.input.parse(input), ctx);
    return typeof out === "string" ? { text: out } : out;
  };
  const rec = await call("bizops_reconcile", { workspace: ws.id, bankFile: "data/export-bank-debit-credit.csv", ledgerFile: "data/export-cashbook-flipped.csv" });
  assert.match(rec.text, /4 pair\(s\) matched/);
  assert.match(rec.text, /Ledger amounts were read with the opposite sign/);
  assert.match(rec.text, /Notes: .*amount = credit - debit/);
  const same = await call("bizops_reconcile", { workspace: ws.id, bankFile: "data/export-bank-debit-credit.csv", ledgerFile: "data/export-cashbook-flipped.csv", ledgerSign: "same" });
  assert.match(same.text, /0 pair\(s\) matched/);
  const odd = await call("bizops_reconcile", { workspace: ws.id, bankFile: "data/bank-odd.csv", ledgerFile: "data/export-cashbook-flipped.csv", bankColumns: { date: "Booked On", description: "What", amount: "Money" }, dateFormat: "mdy", ledgerSign: "opposite" });
  assert.match(odd.text, /1 pair\(s\) matched/);
  assert.match(ws.read("reports/bizops/reconciliation.md").toString(), /columns read as: date <- "Booked On"/);
  assert.throws(() => tools.get("bizops_reconcile")!.input.parse({ workspace: ws.id, bankFile: "a.csv", ledgerFile: "b.csv", dateFormat: "ymd" }));
  const orders = await call("bizops_orders", { workspace: ws.id, file: "data/export-shop-orders.csv" });
  assert.match(orders.text, /5 order\(s\) analysed as of 2026-12-16/);
  const inv = await call("bizops_inventory", { workspace: ws.id, stockFile: "data/export-stock.csv", salesFile: "data/export-shop-orders.csv" });
  assert.match(inv.text, /Skipped 2 row\(s\)/);
  const comp = await call("bizops_competitors", { workspace: ws.id, urls: ["https://shop.example/"] });
  assert.match(comp.text, /1 priced item/);
  assert.match(JSON.parse(ws.read(ws.list().find((f) => /^bizops\/competitors\//.test(f.path))!.path).toString()).items[0].raw, /\$1,200/);
});

test("E-970: a hostile page of unclosed tags is read in linear time (was a lazy regex rescanning the page per tag)", () => {
  const N = 2 * 1024 * 1024; // the page cap of the default fetchPage
  for (const [what, page] of [
    ["unclosed JSON-LD blocks", "<html><body>" + '<script type="application/ld+json">'.repeat(60_000)],
    ["unclosed scripts", "<p>x</p>" + "<script>".repeat(260_000)],
    ["unclosed headings", "<p>x</p>" + "<h1>".repeat(500_000)],
    ["unclosed titles", "<title>".repeat(300_000) + ">"],
    ["meta tags without an end", "<html>" + '<meta property="og:title"'.repeat(80_000) + ">"],
  ] as const) {
    const start = Date.now();
    extractPage(page.slice(0, N));
    assert.ok(Date.now() - start < 2_000, `${what}: ${Date.now() - start} ms`);
  }
  // Behaviour kept: scripts and the head are not text, headings and the title are read.
  const p = extractPage("<html><head><title>T &amp; C</title><style>h1{}</style></head><body><header><h2>Deals</h2></header><script>var x='<h1>no</h1> $1.00'</script><h1>Sale</h1><li>Cup $2.00</li></body></html>");
  assert.equal(p.title, "T & C"); assert.deepEqual(p.headlines, ["Deals", "Sale"]); assert.deepEqual(p.items.map((i) => [i.name, i.price]), [["Cup", 200]]);
});

test("a competitor's page with Turkish capital letters is read like any other: the letter whose small form is longer moves nothing (E-1461)", () => {
  const capitals = "İNDİRİM İSTANBUL ".repeat(20);
  const product = JSON.stringify({ "@type": "Product", name: "Glass Teapot", offers: { price: "24.50", priceCurrency: "USD" } });
  const shop = (words: string) => `<html><head><title>Shop</title></head><body><p>${words}</p><h1>Sale</h1><script>var x = "<h1>no</h1>"</script><h2>Mugs</h2><script type="application/ld+json">${product}</script></body></html>`;
  const page = extractPage(shop(capitals));
  assert.deepEqual(page.items.map((i) => [i.name, i.price]), [["Glass Teapot", 2450]]);
  assert.deepEqual(page.headlines, ["Sale", "Mugs"]);
  assert.deepEqual(page, extractPage(shop("indirim")));
});
