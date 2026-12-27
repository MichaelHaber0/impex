import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Accounts } from "../../src/public/accounts.ts";
import { backup, list, restore } from "../../src/public/backup.ts";
import { Control, level, heldMemory, measure, worst } from "../../src/public/control.ts";
import { hashPasswordSync } from "../../src/public/passwords.ts";
import { TenantStore } from "../../src/public/tenant-store.ts";

test("resource levels follow the thresholds; an unreadable disk counts as full", () => {
  const t = { warn: 0.7, restrict: 0.85, reject: 0.95 };
  assert.deepEqual([0.5, 0.7, 0.9, 0.96].map((s) => level(s, t)), ["normal", "warn", "restrict", "reject"]);
  assert.equal(worst(["normal", "restrict", "warn"]), "restrict");
  // What Linux can take back is no memory in use (E-2275): the numbers of an idle web service after 400 requests.
  const status = (own: number, files: number) => `VmRSS:\t  ${own + files} kB\nRssAnon:\t  ${own} kB\nRssFile:\t   ${files} kB\nRssShmem:\t       0 kB\n`, limit = 180 * 1024 * 1024;
  assert.equal(level(heldMemory(status(117_296, 64_408)) / limit, t), "warn");
  assert.equal(level(heldMemory(status(150_000, 64_408)) / limit, t), "reject", "what it holds itself still counts, with room for its code");
  assert.ok(heldMemory("") > 1e6, "without Linux's numbers: all of it");
  const r = measure({ memoryLimit: 1e12, dataDir: join(tmpdir(), "does-not-exist-impex"), running: 1, maxRunning: 4, thresholds: t });
  assert.equal(r.find((x) => x.name === "disk")!.level, "reject");
  assert.equal(r.find((x) => x.name === "work")!.level, "normal");
  assert.ok(Math.abs(r.find((x) => x.name === "memory")!.used - heldMemory()) < 8e6, "the reading is what is held (Node's own file alone makes more than 8 MB of difference)");
});

test("settings changes are validated and audited; suspension is recorded", () => {
  const accounts = new Accounts(":memory:", randomBytes(32));
  const c = accounts.attach((db) => new Control(db));
  assert.throws(() => c.update("admin", { thresholds: { warn: 0.9, restrict: 0.8, reject: 0.95 } }));
  c.update("admin", { signupsPaused: true, disabledProviders: ["x"] });
  assert.equal(c.settings().signupsPaused, true);
  const id = accounts.createPasswordAccount("s@x.test", hashPasswordSync("long password 123"), Date.now())!;
  c.suspend("admin", id, "abuse");
  assert.ok(c.isSuspended(id));
  assert.deepEqual(c.auditLog().map((r) => r.action), ["suspend", "settings"]);
});

test("encrypted backup restores with the key, refuses without it, and keeps a bounded number", async () => {
  const dir = mkdtempSync(join(tmpdir(), "impex-backup-"));
  try {
    const key = randomBytes(32);
    const accounts = new Accounts(join(dir, "live.sqlite"), key);
    const store = accounts.attach((db, k) => new TenantStore(db, k));
    const id = accounts.createPasswordAccount("r@x.test", hashPasswordSync("long password 123"), Date.now())!;
    store.provision(id);
    store.tenant(id).remember({ layer: "fact", text: "restore-me-fact", source: "user" });
    let last;
    mkdirSync(join(dir, "bk")); writeFileSync(join(dir, "bk", ".tmp-1-dead.sqlite"), "plain leftover");
    for (let i = 0; i < 4; i++) last = await accounts.attach((db) => backup(db, key, join(dir, "bk"), { keep: 3, now: Date.now() + i * 1000 }));
    assert.deepEqual(readdirSync(join(dir, "bk")).filter((n) => !n.endsWith(".impexbk")), []);
    assert.equal(list(join(dir, "bk")).length, 3);
    assert.ok(!readFileSync(last!.file).toString("latin1").includes("SQLite format")); // encrypted on disk
    await assert.rejects(restore(last!.file, randomBytes(32), join(dir, "wrong.sqlite")));
    assert.equal(existsSync(join(dir, "wrong.sqlite")), false); // no unauthenticated plaintext left
    await restore(last!.file, key, join(dir, "restored.sqlite"));
    const back = new Accounts(join(dir, "restored.sqlite"), key);
    const s2 = back.attach((db, k) => new TenantStore(db, k));
    assert.equal(s2.tenant(id).recall("restore fact").relevant[0]!.text, "restore-me-fact");
    await assert.rejects(restore(last!.file, key, join(dir, "restored.sqlite")), /EEXIST/);
    assert.ok(existsSync(join(dir, "restored.sqlite"))); // never overwrites
    const tampered = readFileSync(last!.file); tampered[tampered.length - 5]! ^= 1;
    writeFileSync(join(dir, "t.impexbk"), tampered);
    await assert.rejects(restore(join(dir, "t.impexbk"), key, join(dir, "t.sqlite")));
    back.close(); accounts.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
