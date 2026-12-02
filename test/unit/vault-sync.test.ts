// The vault on several devices: remembered per device, the same sealed file everywhere (audit follow-up, 2026-12-02).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSecretVault } from "../../src/secrets/vault.ts";
import { serverKeySealer, windowsSealer, type Sealer } from "../../src/secrets/seal.ts";
import { reconcileVault, syncVault, type VaultTransport } from "../../src/cli/sync.ts";

const PASS = "correct horse battery staple";
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-vault-"));

/** A stand-in for Windows' account sealer: reversible, and different per "account". */
function fakeSealer(account: string, seen: Buffer[] = []): Sealer {
  const pad = Buffer.from(account.padEnd(32, "#")).subarray(0, 32);
  const xor = (b: Buffer) => Buffer.from(b.map((x, i) => x ^ pad[i % pad.length]!));
  return {
    protect: (plain) => (seen.push(Buffer.from(plain)), Buffer.concat([Buffer.from("SEALED:"), xor(plain)])),
    unprotect: (sealed) => {
      if (!sealed.subarray(0, 7).equals(Buffer.from("SEALED:"))) throw new Error("not sealed here");
      return xor(sealed.subarray(7));
    },
  };
}

/** The server: it keeps one text and remembers everything it was ever handed. */
function server() {
  const writes: string[] = [];
  let stored: string | undefined;
  const transport: VaultTransport = { read: () => stored, write: (t) => (writes.push(t), void (stored = t)) };
  return { transport, writes, get stored() { return stored; } };
}

test("remember this device: the vault opens by itself with the sealed key, and only there", () => {
  const dir = tmp();
  const file = path.join(dir, "vault.json");
  const seen: Buffer[] = [];
  const v = createSecretVault(file, { seal: fakeSealer("alice", seen) });
  assert.equal(v.canRemember(), true);
  v.create(PASS);
  v.put("brevo-key", "xkeysib-secret");
  assert.equal(v.remembered(), false); // off until asked
  v.remember();
  assert.equal(v.remembered(), true);
  // nothing readable is written: not the passphrase, not the key, not a secret
  const sealedText = fs.readFileSync(`${file}.sealed`, "utf8");
  for (const plain of [PASS, "xkeysib-secret", seen[0]!.toString("base64"), seen[0]!.toString("hex")]) assert.equal(sealedText.includes(plain), false);

  const after = createSecretVault(file, { seal: fakeSealer("alice") }); // a restart
  assert.equal(after.state(), "locked");
  assert.equal(after.unlockRemembered(), 1);
  assert.equal(after.state(), "unlocked");
  assert.equal(after.get("brevo-key"), "xkeysib-secret");

  const stranger = createSecretVault(file, { seal: fakeSealer("bob") }); // another Windows account
  assert.equal(stranger.unlockRemembered(), undefined);
  assert.equal(stranger.state(), "locked");

  after.forget();
  assert.equal(after.remembered(), false);
  assert.equal(createSecretVault(file, { seal: fakeSealer("alice") }).unlockRemembered(), undefined);
});

test("without a sealer (not Windows) there is nothing to remember and the passphrase is always asked", () => {
  const file = path.join(tmp(), "vault.json");
  const v = createSecretVault(file);
  v.create(PASS);
  assert.equal(v.canRemember(), false);
  assert.throws(() => v.remember(), /needs Windows/);
  v.lock();
  assert.equal(v.unlockRemembered(), undefined);
});

test("a sealed key left over from another vault opens nothing", () => {
  const dir = tmp();
  const file = path.join(dir, "vault.json");
  const seal = fakeSealer("alice");
  const first = createSecretVault(file, { seal });
  first.create(PASS);
  first.remember();
  fs.rmSync(file); // the vault is gone; a new one is made
  const second = createSecretVault(file, { seal });
  second.create("another long passphrase here");
  assert.equal(second.remembered(), false); // creating dropped the stale sealed key
  second.lock();
  assert.equal(second.unlockRemembered(), undefined);
});

test("two devices: the same vault on both, a passphrase typed once each, changes travel both ways", () => {
  const srv = server();
  const [dirA, dirB] = [tmp(), tmp()];
  const a = createSecretVault(path.join(dirA, "vault.json"));
  a.create(PASS);
  a.put("github-token", "ghp_one");
  assert.equal(syncVault(dirA, srv.transport), "pushed");

  const b = createSecretVault(path.join(dirB, "vault.json"));
  assert.equal(b.state(), "uninitialized");
  assert.equal(syncVault(dirB, srv.transport), "pulled");
  assert.equal(b.state(), "locked");
  b.unlock(PASS); // typed once on this device
  assert.equal(b.get("github-token"), "ghp_one");

  b.put("brevo-key", "key_two");
  assert.equal(syncVault(dirB, srv.transport), "pushed");
  assert.equal(syncVault(dirA, srv.transport), "pulled");
  a.reload(); // device A is unlocked and picks up the new file with the key it already holds
  assert.equal(a.get("brevo-key"), "key_two");
  assert.equal(a.get("github-token"), "ghp_one");
  assert.equal(syncVault(dirA, srv.transport), "same");
  assert.equal(syncVault(dirB, srv.transport), "same");
});

test("the server only ever receives the sealed file: no passphrase, key or secret in anything it was sent", () => {
  const srv = server();
  const dir = tmp();
  const v = createSecretVault(path.join(dir, "vault.json"));
  v.create(PASS);
  v.put("brevo-key", "xkeysib-very-secret-value");
  v.put("github-token", "ghp_very_secret_token");
  syncVault(dir, srv.transport);
  v.put("another", "also-secret-value");
  syncVault(dir, srv.transport);
  assert.equal(srv.writes.length, 2);
  for (const text of srv.writes) {
    for (const plain of [PASS, "xkeysib-very-secret-value", "ghp_very_secret_token", "also-secret-value", "brevo-key", "github-token"]) {
      assert.equal(text.includes(plain), false, `the server was sent "${plain}"`);
    }
    const parsed = JSON.parse(text) as Record<string, unknown>;
    assert.deepEqual(Object.keys(parsed).sort(), ["ciphertext", "nonce", "rev", "salt", "tag", "updatedAt", "version"]);
  }
  // a device with the wrong passphrase gets nothing from the file
  const other = tmp();
  fs.writeFileSync(path.join(other, "vault.json"), srv.stored!);
  assert.throws(() => createSecretVault(path.join(other, "vault.json")).unlock("a different passphrase!"), /did not unlock/);
});

test("both devices changed the same version: the newer file wins and the other is kept sealed aside", () => {
  const srv = server();
  const [dirA, dirB] = [tmp(), tmp()];
  const a = createSecretVault(path.join(dirA, "vault.json"));
  a.create(PASS);
  syncVault(dirA, srv.transport);
  syncVault(dirB, srv.transport);
  const b = createSecretVault(path.join(dirB, "vault.json"));
  b.unlock(PASS);
  a.put("from-a", "1");
  b.put("from-b", "2"); // both are now at revision 2, with different contents
  assert.equal(syncVault(dirA, srv.transport, () => 1), "pushed"); // A got there first
  const verdict = syncVault(dirB, srv.transport, () => 2);
  assert.equal(verdict, "conflict-resolved");
  const aside = fs.readdirSync(dirB).filter((n) => n.startsWith("vault.json.conflict-"));
  assert.equal(aside.length, 1);
  // the file set aside is still a sealed vault the same passphrase opens
  fs.copyFileSync(path.join(dirB, aside[0]!), path.join(dirB, "aside.json"));
  const kept = createSecretVault(path.join(dirB, "aside.json"));
  kept.unlock(PASS);
  assert.ok(kept.get("from-a") === "1" || kept.get("from-b") === "2");
});

test("two vaults made separately are never overwritten by a sync", () => {
  const srv = server();
  const [dirA, dirB] = [tmp(), tmp()];
  const a = createSecretVault(path.join(dirA, "vault.json"));
  a.create(PASS);
  a.put("only-a", "x");
  syncVault(dirA, srv.transport);
  const b = createSecretVault(path.join(dirB, "vault.json"));
  b.create("some other passphrase 123");
  b.put("only-b", "y");
  const before = fs.readFileSync(path.join(dirB, "vault.json"), "utf8");
  assert.equal(syncVault(dirB, srv.transport), "different-vault");
  assert.equal(fs.readFileSync(path.join(dirB, "vault.json"), "utf8"), before);
  assert.equal(JSON.parse(srv.stored!).salt, JSON.parse(fs.readFileSync(path.join(dirA, "vault.json"), "utf8")).salt);
});

test("reconcileVault decides by salt, then by how many saves each side has", () => {
  const f = (o: Record<string, unknown> = {}) => ({ version: 1 as const, salt: "s", nonce: "n", tag: "t", ciphertext: "c", rev: 1, ...o });
  assert.equal(reconcileVault(undefined, undefined), "same");
  assert.equal(reconcileVault(f(), undefined), "push");
  assert.equal(reconcileVault(undefined, f()), "pull");
  assert.equal(reconcileVault(f({ salt: "x" }), f()), "different-vault");
  assert.equal(reconcileVault(f({ rev: 3 }), f({ rev: 2 })), "push");
  assert.equal(reconcileVault(f({ rev: 2 }), f({ rev: 3 })), "pull");
  assert.equal(reconcileVault(f(), f()), "same");
  assert.equal(reconcileVault(f({ ciphertext: "d" }), f()), "conflict");
});

test("a vault file from before syncing existed (no revision) still syncs", () => {
  const srv = server();
  const dir = tmp();
  const v = createSecretVault(path.join(dir, "vault.json"));
  v.create(PASS);
  const old = JSON.parse(fs.readFileSync(path.join(dir, "vault.json"), "utf8")) as Record<string, unknown>;
  delete old.rev;
  delete old.updatedAt;
  fs.writeFileSync(path.join(dir, "vault.json"), JSON.stringify(old));
  assert.equal(syncVault(dir, srv.transport), "pushed");
  v.put("xx", "1"); // saving adds the counter
  assert.equal((JSON.parse(fs.readFileSync(path.join(dir, "vault.json"), "utf8")) as { rev: number }).rev, 1);
});

test("Windows: the real account sealer round-trips a key and hides it", { skip: process.platform !== "win32" }, () => {
  const sealer = windowsSealer()!;
  const key = Buffer.from("0123456789abcdef0123456789abcdef");
  const sealed = sealer.protect(key);
  assert.notDeepEqual(sealed, key);
  assert.equal(sealed.includes(key), false);
  assert.deepEqual(sealer.unprotect(sealed), key);
  assert.throws(() => sealer.unprotect(Buffer.from("not a sealed blob")), /could not/);
  assert.equal(windowsSealer("linux"), undefined);
});

test("server key file: off unless the server's own .env asks for it, never on Windows", () => {
  assert.equal(serverKeySealer({}, "linux"), undefined);
  assert.equal(serverKeySealer({ IMPEX_VAULT_REMEMBER: "no" }, "linux"), undefined);
  assert.equal(serverKeySealer({ IMPEX_VAULT_REMEMBER: "file" }, "win32"), undefined);
  assert.ok(serverKeySealer({ IMPEX_VAULT_REMEMBER: "file" }, "linux"));
});

test("server key file: opens the vault after a restart, is never synced, and is refused when its rights are loose", () => {
  const seal = serverKeySealer({ IMPEX_VAULT_REMEMBER: "file" }, "linux", process.getuid?.())!;
  const dir = tmp();
  const file = path.join(dir, "vault.json");
  const v = createSecretVault(file, { seal });
  v.create(PASS);
  v.put("brevo-key", "xkeysib-secret");
  v.remember();
  const restarted = createSecretVault(file, { seal });
  assert.equal(restarted.unlockRemembered(), 1);
  assert.equal(restarted.get("brevo-key"), "xkeysib-secret");

  // the key file never travels: syncing sends vault.json only, and the key is not inside it
  const srv = server();
  syncVault(dir, srv.transport);
  const sentKey = Buffer.from(JSON.parse(fs.readFileSync(`${file}.sealed`, "utf8")).sealed, "base64").subarray(9).toString("base64");
  for (const text of srv.writes) assert.equal(text.includes(sentKey) || text.includes("FILEKEY1"), false);

  if (process.platform !== "win32") {
    assert.equal(fs.statSync(`${file}.sealed`).mode & 0o777, 0o600);
    fs.chmodSync(`${file}.sealed`, 0o644);
    assert.equal(createSecretVault(file, { seal }).unlockRemembered(), undefined); // world-readable: not trusted
    assert.match(seal.check!(`${file}.sealed`) ?? "", /must be 600/);
  }
});

test("a sealer that distrusts its file keeps the vault locked", () => {
  const distrust: Sealer = { ...fakeSealer("alice"), check: () => "too many people can read this" };
  const file = path.join(tmp(), "vault.json");
  const v = createSecretVault(file, { seal: distrust });
  v.create(PASS);
  v.remember();
  assert.equal(createSecretVault(file, { seal: distrust }).unlockRemembered(), undefined);
});
