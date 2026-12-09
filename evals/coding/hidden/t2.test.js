// Hidden acceptance tests for task t2 (seeded bug in invoice/). WS = the repo folder (has src/, test/, bin/).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const WS = process.env.WS;
const { toCents, formatCents } = require(path.join(WS, "src", "money.js"));
const { createInvoice } = require(path.join(WS, "src", "invoice.js"));
const { taxCents } = require(path.join(WS, "src", "tax.js"));

test("the repo's own tests pass", () => {
  const r = spawnSync("npm test --silent", { shell: true, cwd: WS, encoding: "utf8", timeout: 60000 });
  assert.equal(r.status, 0, (r.stdout + r.stderr).slice(-600));
});

test("prices whose float product lands just below a cent", () => {
  for (const [dollars, cents] of [[19.99, 1999], [0.29, 29], [1.15, 115], [4.35, 435], [8.2, 820], [0.57, 57], [2.3, 230], [1.1, 110], [33.33, 3333], [0, 0], [100, 10000]]) {
    assert.equal(toCents(dollars), cents, `toCents(${dollars})`);
  }
});

test("negative amounts (refunds) convert exactly", () => {
  assert.equal(toCents(-19.99), -1999);
  assert.equal(toCents(-0.29), -29);
});

test("invoice with mixed lines", () => {
  const inv = createInvoice([
    { description: "A", unitPrice: 0.29, qty: 100 },
    { description: "B", unitPrice: 1.15, qty: 3 },
    { description: "C", unitPrice: 4.35, qty: 2 },
  ], { taxRate: 0.0825 });
  assert.equal(inv.subtotalCents, 2900 + 345 + 870);
  assert.equal(inv.taxCents, taxCents(4115, 0.0825));
  assert.equal(inv.totalCents, inv.subtotalCents + inv.taxCents);
  assert.deepEqual(inv.lines.map((l) => l.unitCents), [29, 115, 435]);
});

test("formatting still right", () => {
  assert.equal(formatCents(toCents(19.99) * 3), "$59.97");
});

test("CLI prints the exact totals", () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "t2-")), "order.json");
  fs.writeFileSync(f, JSON.stringify({ items: [{ description: "Widget", unitPrice: 19.99, qty: 3 }, { description: "Pen", unitPrice: 1.15, qty: 2 }], taxRate: 0.1 }));
  const r = spawnSync(process.execPath, [path.join(WS, "bin", "invoice.js"), f], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Subtotal: \$62\.27/);
  assert.match(r.stdout, /Tax: \$6\.23/);
  assert.match(r.stdout, /Total: \$68\.50/);
});
