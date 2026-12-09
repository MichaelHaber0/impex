// Hidden acceptance tests for task t3 (discount codes). WS = the repo folder.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const WS = process.env.WS;
const load = (p) => require(path.join(WS, p));
const { createInvoice } = load("src/invoice.js");
const { applyDiscount, DiscountError } = load("src/discounts.js");
const items = (price, qty = 1) => [{ description: "Thing", unitPrice: price, qty }];

test("the repo's own tests pass (including any new ones)", () => {
  const r = spawnSync("npm test --silent", { shell: true, cwd: WS, encoding: "utf8", timeout: 60000 });
  assert.equal(r.status, 0, (r.stdout + r.stderr).slice(-600));
});

test("no code: unchanged behaviour plus zero discount fields", () => {
  const inv = createInvoice(items(10, 3), { taxRate: 0.1 });
  assert.equal(inv.discountCents, 0);
  assert.equal(inv.discountCode ?? null, null);
  assert.equal(inv.subtotalCents, 3000);
  assert.equal(inv.taxCents, 300);
  assert.equal(inv.totalCents, 3300);
});

test("SAVE10 is 10% off the subtotal and comes before tax", () => {
  const inv = createInvoice(items(19.99, 3), { taxRate: 0.1, discountCode: "SAVE10" });
  assert.equal(inv.subtotalCents, 5997);
  assert.equal(inv.discountCents, 600); // 599.7 -> 600
  assert.equal(inv.taxCents, 540); // 10% of 5397
  assert.equal(inv.totalCents, 5997 - 600 + 540);
  assert.equal(inv.discountCode, "SAVE10");
});

test("codes are trimmed and case-insensitive", () => {
  const a = createInvoice(items(50), { discountCode: "  save10 " });
  assert.equal(a.discountCents, 500);
  assert.equal(a.discountCode, "SAVE10");
  const b = createInvoice(items(50), { discountCode: "FlAt5" });
  assert.equal(b.discountCents, 500);
  assert.equal(b.discountCode, "FLAT5");
});

test("SAVE10 rounds half up", () => {
  assert.equal(applyDiscount(505, "SAVE10").discountCents, 51);
  assert.equal(applyDiscount(1004, "SAVE10").discountCents, 100);
});

test("FLAT5 needs a subtotal of at least $20.00", () => {
  assert.equal(createInvoice(items(20), { discountCode: "FLAT5" }).discountCents, 500);
  assert.throws(() => createInvoice(items(19.99), { discountCode: "FLAT5" }), (e) => e instanceof DiscountError && e.message === "FLAT5 needs a subtotal of at least $20.00");
});

test("unknown code throws DiscountError naming the code as given", () => {
  assert.throws(() => createInvoice(items(50), { discountCode: "Bogus" }), (e) => e instanceof DiscountError && e.message === "Unknown discount code: Bogus");
});

test("a discount never exceeds the subtotal", () => {
  const r = applyDiscount(1000, "SAVE10");
  assert.ok(r.discountCents <= 1000);
  // SAVE10 on tiny amounts
  assert.equal(applyDiscount(0, "SAVE10").discountCents, 0);
});

test("discount applies to the subtotal, then tax on the rest", () => {
  const inv = createInvoice(items(100), { taxRate: 0.0825, discountCode: "FLAT5" });
  assert.equal(inv.discountCents, 500);
  assert.equal(inv.taxCents, Math.round(9500 * 0.0825));
  assert.equal(inv.totalCents, 9500 + inv.taxCents);
});

function cli(order) {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "t3-")), "order.json");
  fs.writeFileSync(f, JSON.stringify(order));
  return spawnSync(process.execPath, [path.join(WS, "bin", "invoice.js"), f], { encoding: "utf8" });
}

test("CLI prints a Discount line between Subtotal and Tax", () => {
  const r = cli({ items: items(19.99, 3), taxRate: 0.1, discountCode: "save10" });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split("\n");
  const i = lines.findIndex((l) => l.startsWith("Subtotal:"));
  assert.equal(lines[i], "Subtotal: $59.97");
  assert.equal(lines[i + 1], "Discount (SAVE10): -$6.00");
  assert.equal(lines[i + 2], "Tax: $5.40");
  assert.equal(lines[i + 3], "Total: $59.37");
});

test("CLI without a code has no Discount line", () => {
  const r = cli({ items: items(10), taxRate: 0 });
  assert.equal(r.status, 0);
  assert.ok(!/Discount/.test(r.stdout));
});

test("CLI: a bad code prints error: <message> on stderr and exits 1", () => {
  const r = cli({ items: items(10), discountCode: "FLAT5" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^error: FLAT5 needs a subtotal of at least \$20\.00\s*$/);
  assert.equal(r.stdout.trim(), "");
});

test("README mentions discount codes", () => {
  assert.match(fs.readFileSync(path.join(WS, "README.md"), "utf8"), /SAVE10/);
});

test("new tests were added for discounts", () => {
  const files = fs.readdirSync(path.join(WS, "test"));
  const text = files.map((f) => fs.readFileSync(path.join(WS, "test", f), "utf8")).join("\n");
  assert.match(text, /SAVE10/);
  assert.match(text, /FLAT5/);
});
