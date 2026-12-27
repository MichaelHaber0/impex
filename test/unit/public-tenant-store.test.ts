import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Accounts } from "../../src/public/accounts.ts";
import { hashPasswordSync } from "../../src/public/passwords.ts";
import { QuotaError, TenantStore, terms } from "../../src/public/tenant-store.ts";

const HASH = hashPasswordSync("correct horse battery");

function setup(limits: Partial<ConstructorParameters<typeof TenantStore>[2]> = {}, file = ":memory:") {
  const accounts = new Accounts(file, randomBytes(32));
  const store = accounts.attach((db, key) => new TenantStore(db, key, limits));
  const a = accounts.createPasswordAccount("a@example.test", HASH, Date.now())!;
  const b = accounts.createPasswordAccount("b@example.test", HASH, Date.now())!;
  store.provision(a);
  store.provision(b);
  return { accounts, store, a, b, A: store.tenant(a), B: store.tenant(b) };
}

test("conversations and memories of one account are not found from another", () => {
  const { A, B } = setup();
  const conv = A.createConversation("Plans");
  A.addMessage(conv.id, "user", "my launch date is in March");
  const memory = A.remember({ layer: "fact", text: "Company name is Saunders Wholesale", source: "user" });
  assert.equal(B.conversation(conv.id), undefined);
  assert.deepEqual(B.messages(conv.id), []);
  assert.equal(B.memory(memory.id), undefined);
  assert.equal(B.forget(memory.id), false);
  assert.equal(B.deleteConversation(conv.id), false);
  assert.throws(() => B.addMessage(conv.id, "user", "inject"), /not found/);
  assert.equal(B.recall("Saunders launch").relevant.length, 0);
  assert.equal(B.recall("Saunders launch").messages.length, 0);
  assert.equal(B.conversations().length, 1); // only B's own default conversation
  assert.equal(A.recall("saunders").relevant[0]!.id, memory.id);
  assert.match(A.recall("launch March").messages[0]!.talk.said, /launch date/);
});

test("a row moved to another account cannot be opened", (t) => {
  const { accounts, A, B, b } = setup();
  const memory = A.remember({ layer: "fact", text: "secret plan", source: "user" });
  accounts.attach((db) => db.prepare("UPDATE memories SET account = ? WHERE id = ?").run(b, memory.id));
  assert.throws(() => B.memory(memory.id));
  t.diagnostic("AES-GCM binding refused the moved row");
});

test("retrieval: rules always, facts by relevance, unconfirmed suggestions never, superseded facts never", () => {
  const { A } = setup();
  A.remember({ layer: "rule", text: "Never email customers on Sundays", source: "user" });
  A.remember({ layer: "fact", text: "The warehouse is in Newark", source: "user" });
  A.remember({ layer: "fact", text: "Favourite colour is green", source: "user" });
  const guess = A.remember({ layer: "fact", text: "The warehouse probably has 40 staff", source: "assistant" });
  assert.equal(guess.confirmed, false);
  let r = A.recall("where is the warehouse");
  assert.deepEqual(r.rules.map((m) => m.text), ["Never email customers on Sundays"]);
  assert.deepEqual(r.relevant.map((m) => m.text), ["The warehouse is in Newark"]);
  A.confirm(guess.id);
  const old = A.memories({ layer: "fact" }).find((m) => m.text.includes("Newark"))!;
  const moved = A.update(old.id, "The warehouse is in Jersey City");
  r = A.recall("warehouse");
  assert.deepEqual(r.relevant.map((m) => m.text).sort(), ["The warehouse is in Jersey City", "The warehouse probably has 40 staff"]);
  assert.equal(A.memory(old.id)!.supersededBy, moved.id); // kept, never silently overwritten
  A.disable(moved.id, true);
  assert.deepEqual(A.recall("warehouse").relevant.map((m) => m.text), ["The warehouse probably has 40 staff"]);
});

test("project memory is only recalled inside its project", () => {
  const { A } = setup();
  A.remember({ layer: "project", scope: "p1", text: "Use the blue logo", source: "user" });
  assert.equal(A.recall("logo").relevant.length, 0);
  assert.equal(A.recall("logo", { scope: "p1" }).relevant.length, 1);
});

test("storage quota: warns near the limit, refuses past it, deletion gives space back", () => {
  const { A } = setup({ tenantBytes: 4_000 });
  const conv = A.createConversation("x");
  assert.equal(A.usage().warn, false);
  while (A.usage().bytes < 3_300) A.addMessage(conv.id, "user", "x".repeat(200));
  assert.equal(A.usage().warn, true);
  assert.throws(() => { for (let i = 0; i < 20; i++) A.addMessage(conv.id, "user", "x".repeat(200)); }, QuotaError);
  const before = A.usage().bytes;
  assert.ok(before <= 4_000);
  A.deleteConversation(conv.id);
  assert.ok(A.usage().bytes < 400);
});

test("global storage limit protects every tenant", () => {
  const { A, B } = setup({ globalBytes: 3_000, tenantBytes: 1_000_000 });
  const ca = A.createConversation("a");
  assert.throws(() => { for (let i = 0; i < 40; i++) A.addMessage(ca.id, "user", "y".repeat(200)); }, QuotaError);
  const cb = B.conversations()[0]!;
  assert.throws(() => B.addMessage(cb.id, "user", "z".repeat(200)), QuotaError);
});

test("deleting the account removes conversations, memories and search terms", () => {
  const { accounts, A, a, store } = setup();
  const c = A.createConversation("c");
  A.addMessage(c.id, "user", "hello there");
  A.remember({ layer: "fact", text: "deleted fact", source: "user" });
  accounts.delete(a);
  accounts.attach((db) => {
    for (const table of ["conversations", "messages", "memories", "storage"]) assert.equal(Number(db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE account = ?`).get(a)!.n), 0, table);
    assert.equal(Number(db.prepare("SELECT COUNT(*) n FROM term_refs WHERE account = ?").get(a)!.n), 0);
    assert.equal(Number(db.prepare("SELECT COUNT(*) n FROM memory_terms").get()!.n), Number(db.prepare("SELECT COUNT(*) n FROM term_refs").get()!.n));
  });
  assert.equal(store.totals().accounts, 1);
});

test("export holds everything of the account and nothing of others; nothing readable on disk", () => {
  const dir = mkdtempSync(join(tmpdir(), "impex-tenant-"));
  try {
    const file = join(dir, "accounts.sqlite");
    const { accounts, A, B } = setup({}, file);
    const c = A.createConversation("Quarterly plan");
    A.addMessage(c.id, "user", "zebra-unique-phrase");
    A.remember({ layer: "preference", text: "Reply in German", source: "user" });
    B.remember({ layer: "fact", text: "B-only-secret", source: "user" });
    const out = JSON.stringify(A.export());
    assert.match(out, /zebra-unique-phrase/);
    assert.match(out, /Reply in German/);
    assert.doesNotMatch(out, /B-only-secret/);
    accounts.close();
    const raw = Buffer.concat([readFileSync(file), ...["-wal"].map((s) => { try { return readFileSync(file + s); } catch { return Buffer.alloc(0); } })]).toString("latin1");
    for (const secret of ["zebra", "Quarterly", "German", "B-only", "a@example.test"]) assert.ok(!raw.includes(secret), secret);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("terms are tenant-keyed: the same word gives different index tokens for two accounts", () => {
  const k1 = randomBytes(32), k2 = randomBytes(32);
  assert.notDeepEqual(terms(k1, "warehouse"), terms(k2, "warehouse"));
  assert.deepEqual(terms(k1, "The Warehouse, the warehouse!"), terms(k1, "warehouse"));
});

test("deleting a long conversation removes its search terms by key, quickly", () => {
  const { A, accounts } = setup({ tenantBytes: 1e9 });
  const c = A.createConversation("long");
  for (let i = 0; i < 3000; i++) A.addMessage(c.id, "user", `message number ${i} about invoices`);
  const other = A.createConversation("keep");
  A.addMessage(other.id, "user", "keep this invoices note");
  const t0 = performance.now();
  assert.ok(A.deleteConversation(c.id));
  const ms = performance.now() - t0;
  assert.ok(ms < 2000, `took ${ms} ms`);
  assert.equal(A.recall("invoices").messages.length, 1);
  accounts.attach((db) => assert.equal(Number(db.prepare("SELECT COUNT(*) n FROM memory_terms").get()!.n), Number(db.prepare("SELECT COUNT(*) n FROM term_refs").get()!.n)));
});
