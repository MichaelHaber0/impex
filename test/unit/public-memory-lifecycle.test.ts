// ADR-0255 (E-794, E-795): the same memory discipline for every public account: a note can be temporary, says when
// it was last confirmed, an old unconfirmed project fact is marked as possibly outdated, a user's correction keeps the
// history, deletion is real, the export carries all of it, and one account's memory never reaches another's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Accounts } from "../../src/public/accounts.ts";
import { TenantStore, tenantDoubt } from "../../src/public/tenant-store.ts";
import { hashPasswordSync } from "../../src/public/passwords.ts";

const DAY = 86_400_000;
const T0 = Date.parse("2026-12-13T12:00:00Z");

function rig() {
  const accounts = new Accounts(":memory:", randomBytes(32));
  const store = accounts.attach((db, key) => new TenantStore(db, key));
  const hash = hashPasswordSync("correct horse battery");
  const a = accounts.createPasswordAccount("a@example.test", hash, T0)!;
  const b = accounts.createPasswordAccount("b@example.test", hash, T0)!;
  store.provision(a, T0);
  store.provision(b, T0);
  return { A: store.tenant(a), B: store.tenant(b), store };
}

test("E-794: a temporary memory is recalled until it ends, then not; it stays visible to its owner to correct or delete", () => {
  const { A } = rig();
  A.remember({ layer: "fact", text: "I am travelling to Lisbon this week", source: "user", expires: T0 + 5 * DAY }, T0);
  A.remember({ layer: "fact", text: "My dog is called Rex", source: "user" }, T0);
  assert.equal(A.recall("Lisbon travelling", { now: T0 + DAY }).relevant.length, 1);
  assert.equal(A.recall("Lisbon travelling", { now: T0 + 6 * DAY }).relevant.length, 0, "ended: no longer recalled");
  assert.equal(A.recall("dog Rex", { now: T0 + 6 * DAY }).relevant.length, 1, "a lasting memory is untouched");
  const listed = A.memories({}, T0 + 6 * DAY).find((m) => m.text.includes("Lisbon"));
  assert.ok(listed, "the user can still see it");
  assert.equal(listed.expired, true);
});

test("E-794: confirming a memory records when; an unconfirmed project memory goes stale, a personal one never does", () => {
  const { A } = rig();
  const project = A.remember({ layer: "project", text: "The shop project uses Shopify", source: "user" }, T0);
  const personal = A.remember({ layer: "fact", text: "My sister is called Eve", source: "user" }, T0);
  const later = T0 + 90 * DAY;
  assert.match(tenantDoubt(A.memory(project.id)!, later), /not confirmed since 2026-12-13, may be outdated/);
  assert.equal(tenantDoubt(A.memory(personal.id)!, later), "");
  assert.ok(A.confirm(project.id, later));
  assert.equal(tenantDoubt(A.memory(project.id)!, later), "");
  assert.equal(A.memory(project.id)!.verified, later);
});

test("E-794: a suggestion IMPEX wrote is an assumption until the user confirms it, and is not recalled meanwhile", () => {
  const { A } = rig();
  const s = A.remember({ layer: "business", text: "The user sells bamboo sheets", source: "assistant" }, T0);
  assert.equal(A.recall("bamboo sheets").relevant.length, 0);
  assert.match(tenantDoubt(A.memory(s.id)!, T0), /assumption/);
  A.confirm(s.id, T0 + 1000);
  assert.equal(A.recall("bamboo sheets").relevant.length, 1);
  assert.equal(tenantDoubt(A.memory(s.id)!, T0 + 1000), "");
});

test("E-794: a correction keeps the old text as history; the export carries source, dates, expiry and verification", () => {
  const { A } = rig();
  const m = A.remember({ layer: "project", text: "The site uses WordPress", source: "user", expires: T0 + 100 * DAY }, T0);
  const fixed = A.update(m.id, "The site uses Shopify");
  assert.equal(A.memory(m.id)!.supersededBy, fixed.id);
  const out = A.export();
  const rows = out.memories;
  assert.equal(rows.length, 2);
  const old = rows.find((r) => r.id === m.id)!;
  const cur = rows.find((r) => r.id === fixed.id)!;
  assert.equal(old.supersededBy, fixed.id);
  assert.equal(cur.source, "user");
  assert.equal(typeof cur.verified, "number");
  assert.equal(cur.expires, undefined, "a correction is a new statement: it does not inherit the old expiry silently");
  assert.equal(old.expires, T0 + 100 * DAY);
});

test("E-795 / acceptance test 10: preferences and project facts given once come back in a later conversation without being repeated, and only for their own account", () => {
  const { A, B } = rig();
  A.remember({ layer: "preference", text: "The user prefers short answers", source: "user" }, T0);
  A.remember({ layer: "project", text: "Project Atlas is a wholesale ordering portal for bedding retailers, built with Next.js", source: "user" }, T0);
  B.remember({ layer: "project", text: "Project Atlas is a mobile game about gardening", source: "user" }, T0);
  B.remember({ layer: "fact", text: "The user's password hint is the first pet's name", source: "user" }, T0);

  // A later mission, a new conversation, no repetition of the instructions.
  const later = A.recall("continue the Atlas portal work for the retailers", { now: T0 + 7 * DAY });
  assert.deepEqual(later.rules.map((m) => m.text), ["The user prefers short answers"]);
  assert.deepEqual(later.relevant.map((m) => m.text), ["Project Atlas is a wholesale ordering portal for bedding retailers, built with Next.js"]);
  const theirs = B.recall("continue the Atlas portal work", { now: T0 + 7 * DAY });
  assert.deepEqual(theirs.relevant.map((m) => m.text), ["Project Atlas is a mobile game about gardening"]);
  // Nothing of B's reaches A, by any query, in any listing, or in the export.
  for (const q of ["password hint pet", "gardening game", "Atlas"]) assert.ok(!A.recall(q).relevant.some((m) => /gardening|password/.test(m.text)), q);
  assert.ok(!JSON.stringify(A.export()).includes("gardening"));
  assert.ok(!A.memories({ history: true }).some((m) => /gardening|password/.test(m.text)));
});

test("E-795: deleting a memory removes it from recall, the listing and the export", () => {
  const { A } = rig();
  const m = A.remember({ layer: "fact", text: "I owe Dana forty dollars", source: "user" }, T0);
  assert.equal(A.recall("Dana dollars").relevant.length, 1);
  assert.ok(A.forget(m.id));
  assert.equal(A.recall("Dana dollars").relevant.length, 0);
  assert.equal(A.memories({ history: true }).length, 0);
  assert.ok(!JSON.stringify(A.export()).includes("Dana"));
});

test("E-794: a database created before this change (no expiry or verification columns) opens, reads and writes", () => {
  const accounts = new Accounts(":memory:", randomBytes(32));
  const { db, key } = accounts.attach((d, k) => ({ db: d, key: k }));
  const first = new TenantStore(db, key);
  const id = accounts.createPasswordAccount("old@example.test", hashPasswordSync("correct horse battery"), T0)!;
  first.provision(id, T0);
  const old = first.tenant(id).remember({ layer: "fact", text: "An old note about Zurich", source: "user" }, T0);
  db.exec("ALTER TABLE memories DROP COLUMN expires; ALTER TABLE memories DROP COLUMN verified;");
  const t = new TenantStore(db, key).tenant(id); // a restart
  assert.equal(t.memory(old.id)?.text, "An old note about Zurich");
  assert.equal(t.memory(old.id)?.verified, T0, "an old note reads as verified when it was written");
  assert.equal(t.recall("Zurich").relevant.length, 1);
  t.remember({ layer: "fact", text: "A new note about Bern", source: "user" }, T0);
  assert.equal(t.memories().length, 2);
});
