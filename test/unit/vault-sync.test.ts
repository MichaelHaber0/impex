// The vault on several devices: remembered per device, the same sealed file everywhere (audit follow-up, 2026-12-02).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSecretVault } from "../../src/secrets/vault.ts";
import { runSealer, serverKeySealer, windowsSealer, type Sealer, type SealSpawn } from "../../src/secrets/seal.ts";
import { mergeVaultConflicts, syncVault, type VaultTransport } from "../../src/cli/sync.ts";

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
    assert.deepEqual(Object.keys(parsed).sort(), ["ciphertext", "id", "kdf", "nonce", "rev", "tag", "updatedAt", "version", "wrap"]);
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

test("regression 2026-12-02: a new secret on this device is never replaced by the server's copy, whatever the save counts say", () => {
  const srv = server();
  const dir = tmp();
  const file = path.join(dir, "vault.json");
  const v = createSecretVault(file);
  v.create(PASS);
  v.put("account.google", "g");
  assert.equal(syncVault(dir, srv.transport), "pushed"); // the server and this device agree on revision 2
  // Something rewrote the file without a save count (older code), then the new sign-in was saved: the local count is now
  // lower than the server's although the local file is the newer one.
  const stale = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
  delete stale.rev;
  fs.writeFileSync(file, JSON.stringify(stale));
  const fresh = createSecretVault(file);
  fresh.unlock(PASS);
  fresh.put("gmail.account.saunders", "signed-in");
  assert.equal(syncVault(dir, srv.transport), "pushed", "the server's copy did not change, so this device's newer file goes up");
  const onServer = path.join(tmp(), "vault.json");
  fs.writeFileSync(onServer, srv.stored!);
  const check = createSecretVault(onServer);
  check.unlock(PASS);
  assert.equal(check.get("gmail.account.saunders"), "signed-in");
});

test("sync by the version both sides last agreed on: pull only an unchanged device, push only over an unchanged server", () => {
  const srv = server();
  const [dirA, dirB] = [tmp(), tmp()];
  const a = createSecretVault(path.join(dirA, "vault.json"));
  a.create(PASS);
  assert.equal(syncVault(dirA, srv.transport), "pushed");
  assert.equal(syncVault(dirB, srv.transport), "pulled");
  assert.equal(syncVault(dirA, srv.transport), "same");
  a.put("one", "1");
  assert.equal(syncVault(dirB, srv.transport), "same", "nothing new on the server yet");
  assert.equal(syncVault(dirA, srv.transport), "pushed");
  assert.equal(syncVault(dirB, srv.transport), "pulled");
  // A device whose file went backwards (an old copy put back) but the server did not change: it is the device's change.
  // Both sides changed: nothing is dropped, one of them is kept aside.
  const b = createSecretVault(path.join(dirB, "vault.json"));
  b.unlock(PASS);
  b.put("two", "2");
  a.put("three", "3");
  assert.equal(syncVault(dirA, srv.transport), "pushed");
  assert.equal(syncVault(dirB, srv.transport, () => 7), "conflict-resolved");
  assert.equal(fs.readdirSync(dirB).filter((n) => n.startsWith("vault.json.conflict-")).length, 1);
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

// E-53: the real sealer test above failed once in a full run on the PC. Reproduced on a Windows runner: the child has
// no PSModulePath, and there one cmdlet (`Add-Type`) cost 12.5 s idle and over 45 s with four sealers at once; the
// same work through .NET alone takes 0.2 s. So the script must never name a PowerShell command.
test("E-53: the sealer script calls .NET only, no PowerShell command, and its child gets the minimal environment", () => {
  for (const op of ["Protect", "Unprotect"] as const) {
    let script = "";
    let envNames: string[] = [];
    const spawn: SealSpawn = (command, args, o) => {
      assert.equal(command, "powershell.exe");
      script = Buffer.from(args[args.indexOf("-EncodedCommand") + 1]!, "base64").toString("utf16le");
      envNames = Object.keys(o.env).sort();
      return { status: 0, stdout: Buffer.from("out").toString("base64") };
    };
    assert.equal(runSealer(op, Buffer.from("in"), spawn).toString(), "out");
    assert.match(script, new RegExp(`ProtectedData\\]::${op}\\(`));
    // A PowerShell command is Verb-Noun (Add-Type, Write-Output, ...); .NET type and member names have no hyphen.
    assert.deepEqual(script.match(/[A-Za-z]+-[A-Za-z]+/g), null, "a cmdlet makes PowerShell look for its module, which takes seconds without PSModulePath");
    assert.deepEqual(envNames, ["IMPEX_SEAL_IN", "PATH", "SystemRoot"]);
  }
});

test("E-53: a failed seal says why (timeout, exit code) and never repeats what PowerShell wrote", () => {
  const timeout: SealSpawn = () => ({ status: null, stdout: null, error: Object.assign(new Error("spawnSync powershell.exe ETIMEDOUT"), { code: "ETIMEDOUT" }) });
  assert.throws(() => runSealer("Protect", Buffer.from("key"), timeout, 45_000), /could not seal .*did not answer within 45 s, 2 times/);
  assert.throws(() => runSealer("Unprotect", Buffer.from("x"), () => ({ status: 1, stdout: "S0VZLUJZVEVT" })), (e: Error) => /could not open .*ended with code 1/.test(e.message) && !e.message.includes("S0VZ"));
  assert.throws(() => runSealer("Protect", Buffer.from("key"), () => ({ status: null, stdout: null, error: Object.assign(new Error("spawnSync powershell.exe ENOENT"), { code: "ENOENT" }) })), /did not start: ENOENT/);
  assert.throws(() => runSealer("Protect", Buffer.from("key"), () => ({ status: 0, stdout: "" })), /returned nothing/);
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

test("review F-3: an open vault never writes over a file another writer replaced (the server's open vault after a push)", () => {
  const dir = tmp();
  const file = path.join(dir, "vault.json");
  const server = createSecretVault(file);
  server.create(PASS);
  server.put("brevo", "b-1");
  // The PC's copy of the same vault gets a new secret, and its file is pushed over the server's (what syncVault does).
  const pcDir = tmp();
  fs.copyFileSync(file, path.join(pcDir, "vault.json"));
  const pc = createSecretVault(path.join(pcDir, "vault.json"));
  pc.unlock(PASS);
  pc.put("gmail:saunders", "refresh-token");
  fs.copyFileSync(path.join(pcDir, "vault.json"), file);
  // Before the server's next reload, something on the server saves a secret of its own.
  server.put("telegram", "t-1");
  const check = createSecretVault(file);
  check.unlock(PASS);
  assert.deepEqual(check.list(), ["brevo", "gmail:saunders", "telegram"], "the pushed secret survived the server's own save");
  assert.equal(server.get("gmail:saunders"), "refresh-token", "and the server's open vault sees it");
  // Removing works from the file too.
  fs.copyFileSync(path.join(pcDir, "vault.json"), file);
  assert.equal(server.remove("gmail:saunders"), true);
  const again = createSecretVault(file);
  again.unlock(PASS);
  assert.deepEqual(again.list(), ["brevo"], "removed from the replaced file; the server's earlier telegram save was in the older file the PC never had");
});

test("review F-3: a file replaced under another passphrase is never overwritten; the vault locks and asks again", () => {
  const dir = tmp();
  const file = path.join(dir, "vault.json");
  const v = createSecretVault(file);
  v.create(PASS);
  v.put("alpha", "1");
  const otherDir = tmp();
  const other = createSecretVault(path.join(otherDir, "vault.json"));
  other.create("another passphrase entirely");
  other.put("beta", "2");
  fs.copyFileSync(path.join(otherDir, "vault.json"), file);
  const before = fs.readFileSync(file, "utf8");
  assert.throws(() => v.put("gamma", "3"), /another passphrase/);
  assert.equal(v.state(), "locked");
  assert.equal(fs.readFileSync(file, "utf8"), before, "nothing was written");
});

test("F-7: after a conflict the set-aside vault is merged back with the key already held: no secret is lost and nobody is asked", () => {
  const srv = server();
  const [dirA, dirB] = [tmp(), tmp()];
  const a = createSecretVault(path.join(dirA, "vault.json"));
  a.create(PASS);
  a.put("shared", "old");
  syncVault(dirA, srv.transport);
  syncVault(dirB, srv.transport);
  const b = createSecretVault(path.join(dirB, "vault.json"));
  b.unlock(PASS);
  a.put("from-a", "1");
  b.put("from-b", "2");
  syncVault(dirA, srv.transport, () => 1);
  assert.equal(syncVault(dirB, srv.transport, () => 2), "conflict-resolved");
  b.reload();
  const merged = mergeVaultConflicts(dirB, b);
  assert.deepEqual(merged, { merged: 1, files: 1, kept: 0 });
  assert.equal(b.get("from-a"), "1");
  assert.equal(b.get("from-b"), "2");
  assert.equal(fs.readdirSync(dirB).filter((n) => n.startsWith("vault.json.conflict-")).length, 0, "a fully merged file is removed");
  // the merged vault travels back, and the other device gets both secrets
  assert.equal(syncVault(dirB, srv.transport), "pushed");
  assert.equal(syncVault(dirA, srv.transport), "pulled");
  a.reload();
  assert.equal(a.get("from-b"), "2");
});

test("F-7: a set-aside vault waits while the vault is locked, and a differing value keeps the file", () => {
  const dir = tmp();
  const v = createSecretVault(path.join(dir, "vault.json"));
  v.create(PASS);
  v.put("kk", "new");
  fs.copyFileSync(path.join(dir, "vault.json"), path.join(dir, "older.json"));
  const older = createSecretVault(path.join(dir, "older.json"));
  older.unlock(PASS);
  older.put("kk", "old");
  fs.renameSync(path.join(dir, "older.json"), path.join(dir, "vault.json.conflict-5"));
  v.lock();
  assert.equal(mergeVaultConflicts(dir, v), undefined, "locked: nothing read, nothing removed");
  v.unlock(PASS);
  assert.deepEqual(mergeVaultConflicts(dir, v), { merged: 0, files: 1, kept: 1 });
  assert.equal(v.get("kk"), "new", "the newer value stays");
  assert.ok(fs.existsSync(path.join(dir, "vault.json.conflict-5")), "a file with a different value is kept");
});
