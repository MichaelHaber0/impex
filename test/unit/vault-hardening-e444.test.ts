// The vault's passphrase is stretched harder, without a step from Michael (E-444, ADR-0374): a vault made by older code is
// strengthened when its passphrase is typed, and everything that was opened by its key before stays open. Real files and real scrypt.
import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { mergeVaultConflicts, syncVault, type VaultTransport } from "../../src/cli/sync.ts";
import { startHttpServer } from "../../src/http/server.ts";
import type { Sealer } from "../../src/secrets/seal.ts";
import { createSecretVault, vaultId, type VaultFile } from "../../src/secrets/vault.ts";
import { runTelegramBot, type TelegramApi, type TgUpdate } from "../../src/telegram/bot.ts";
import { driveTools } from "../../src/tools/builtin/extras.ts";
import { testApp } from "./helpers.ts";

const PASS = "correct horse battery";
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-vault-e444-"));
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A vault file exactly as IMPEX wrote it until 2026-12-22 (scrypt N=2^15, r=8, p=1), and the key inside it. */
function older(file: string, entries: Record<string, string>, pass = PASS): Buffer {
  const salt = randomBytes(16), nonce = randomBytes(12);
  const key = scryptSync(pass, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const c = createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([c.update(JSON.stringify(entries), "utf8"), c.final()]).toString("base64");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ version: 1, salt: salt.toString("base64"), nonce: nonce.toString("base64"), tag: c.getAuthTag().toString("base64"), ciphertext, rev: 4, updatedAt: "2026-12-01T00:00:00.000Z" }));
  return key;
}
/** How older code reads a vault file with a key it already holds. */
function olderOpen(file: string, key: Buffer): unknown {
  const v = read(file);
  const d = createDecipheriv("aes-256-gcm", key, Buffer.from(v.nonce, "base64"));
  d.setAuthTag(Buffer.from(v.tag, "base64"));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(v.ciphertext, "base64")), d.final()]).toString("utf8"));
}
/** Seals like Windows' account protection would, as far as the vault can tell. */
const sealer: Sealer = { protect: (b) => Buffer.from(b.map((x) => x ^ 0x5a)), unprotect: (b) => Buffer.from(b.map((x) => x ^ 0x5a)) };

test("E-444: typing the passphrase strengthens an older vault: stronger scrypt, a new salt, the same secrets", () => {
  const file = path.join(dir(), "vault.json");
  older(file, { "gmail-token": "g-1", stripe: "s-1" });
  const before = read(file);
  const v = createSecretVault(file);
  assert.equal(v.unlock(PASS), 2);
  const after = read(file);
  assert.equal(after.version, 2);
  assert.ok(after.kdf.N >= 1 << 16 && after.kdf.r === 8 && after.kdf.p >= 2, "at least OWASP's 2^16, r 8, p 2");
  assert.equal(after.salt, undefined);
  assert.ok(!JSON.stringify(after).includes(before.salt), "the old salt would allow guessing at the old, cheaper price");
  assert.equal(after.rev, 5);
  const again = createSecretVault(file);
  assert.equal(again.unlock(PASS), 2);
  assert.equal(again.get("gmail-token"), "g-1");
  const text = fs.readFileSync(file, "utf8");
  again.put("new-one", "n-1");
  assert.deepEqual(read(file).kdf, JSON.parse(text).kdf, "a save keeps how the passphrase is stretched");
  assert.equal(createSecretVault(file).unlock(PASS), 3);
  assert.throws(() => createSecretVault(file).unlock("not the passphrase at all"), /did not unlock/);
});

test("E-444: a new vault is strong from the start", () => {
  const file = path.join(dir(), "vault.json");
  createSecretVault(file).create(PASS);
  assert.equal(read(file).version, 2);
  assert.equal(createSecretVault(file).unlock(PASS), 0);
});

test("E-444: the key sealed to a device, and sign-ins sealed with it, still open after the vault was strengthened", () => {
  const file = path.join(dir(), "vault.json");
  const key = older(file, { a1: "one" });
  fs.writeFileSync(`${file}.sealed`, JSON.stringify({ version: 1, sealed: sealer.protect(key).toString("base64") }));
  const v = createSecretVault(file, { seal: sealer });
  assert.equal(v.unlockRemembered(), 1);
  assert.equal(read(file).version, 1, "without the passphrase nothing can be strengthened");
  const signIn = v.seal("oauth sign-in of this computer");
  assert.equal(v.unlock(PASS), 1, "typed while it is open: it is checked and used");
  assert.equal(read(file).version, 2);
  const next = createSecretVault(file, { seal: sealer });
  assert.equal(next.unlockRemembered(), 1);
  assert.equal(next.unseal(signIn), "oauth sign-in of this computer");
});

test("E-444: a wrong passphrase changes nothing, also while the vault is open", () => {
  const file = path.join(dir(), "vault.json");
  older(file, { a1: "one" });
  const text = fs.readFileSync(file, "utf8");
  const v = createSecretVault(file);
  assert.throws(() => v.unlock("a wrong passphrase"), /did not unlock/);
  assert.equal(fs.readFileSync(file, "utf8"), text);
  v.unlock(PASS);
  const strong = fs.readFileSync(file, "utf8");
  assert.throws(() => v.unlock("a wrong passphrase"), /did not unlock/);
  assert.equal(v.state(), "unlocked");
  assert.equal(fs.readFileSync(file, "utf8"), strong);
});

test("E-444: when the stronger file cannot be written, the vault opens as before", () => {
  const file = path.join(dir(), "vault.json");
  older(file, { a1: "one" });
  fs.mkdirSync(`${file}.tmp`); // the write has nowhere to go
  const v = createSecretVault(file);
  assert.equal(v.unlock(PASS), 1);
  assert.equal(read(file).version, 1);
  assert.equal(v.get("a1"), "one");
});

test("E-444: a file that asks for absurd memory is refused before anything is computed", () => {
  const file = path.join(dir(), "vault.json");
  createSecretVault(file).create(PASS);
  for (const kdf of [{ N: 1 << 30 }, { N: 3 << 15 }, { r: 4096 }, { p: 1000 }, { N: 1024 }]) {
    const v = read(file);
    fs.writeFileSync(`${file}.bad`, JSON.stringify({ ...v, kdf: { ...v.kdf, ...kdf } }));
    const t0 = Date.now();
    assert.throws(() => createSecretVault(`${file}.bad`).unlock(PASS), /not supported/);
    assert.ok(Date.now() - t0 < 100);
  }
});

test("E-444: older code can neither read nor overwrite a strengthened vault, so it can never lose the passphrase's way in", () => {
  const file = path.join(dir(), "vault.json");
  const key = older(file, { a1: "one" });
  assert.deepEqual(olderOpen(file, key), { a1: "one" });
  createSecretVault(file).unlock(PASS);
  assert.throws(() => olderOpen(file, key));
});

/** The other machine's folder, reached like the server is. */
const link = (file: string): VaultTransport => ({
  read: () => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined),
  write: (text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); },
});

test("E-444: two devices: the strengthened vault reaches the other one, whose open vault goes on without a passphrase", () => {
  const pc = dir(), server = dir();
  const pcFile = path.join(pc, "vault.json"), serverFile = path.join(server, "vault.json");
  const key = older(pcFile, { a1: "one" });
  assert.equal(syncVault(pc, link(serverFile)), "pushed");
  fs.writeFileSync(`${serverFile}.sealed`, JSON.stringify({ version: 1, sealed: sealer.protect(key).toString("base64") }));
  const there = createSecretVault(serverFile, { seal: sealer });
  assert.equal(there.unlockRemembered(), 1);
  const old = JSON.parse(fs.readFileSync(serverFile, "utf8")) as VaultFile;

  const here = createSecretVault(pcFile);
  here.unlock(PASS);
  assert.equal(vaultId(read(pcFile) as VaultFile), vaultId(old), "still the same vault");
  assert.equal(syncVault(pc, link(serverFile)), "pushed");
  there.reload();
  assert.equal(there.state(), "unlocked");
  there.put("b2", "two"); // saved by the other machine
  assert.equal(read(serverFile).version, 2);
  assert.equal(syncVault(pc, link(serverFile)), "pulled");
  here.reload();
  assert.equal(here.get("b2"), "two");
  assert.equal(createSecretVault(pcFile).unlock(PASS), 2);
});

test("E-444: strengthened here while the other machine saved a secret into the older file: neither is lost", () => {
  const pc = dir(), server = dir();
  const pcFile = path.join(pc, "vault.json"), serverFile = path.join(server, "vault.json");
  const key = older(pcFile, { a1: "one" });
  syncVault(pc, link(serverFile));
  const nonce = randomBytes(12), v1 = read(serverFile);
  const c = createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([c.update(JSON.stringify({ a1: "one", late: "l" }), "utf8"), c.final()]).toString("base64");
  fs.writeFileSync(serverFile, JSON.stringify({ ...v1, nonce: nonce.toString("base64"), tag: c.getAuthTag().toString("base64"), ciphertext, rev: 5, updatedAt: "2026-12-02T00:00:00.000Z" }));
  const here = createSecretVault(pcFile);
  here.unlock(PASS);
  assert.equal(syncVault(pc, link(serverFile)), "conflict-resolved");
  here.reload();
  mergeVaultConflicts(pc, here);
  assert.equal(here.get("late"), "l");
  assert.equal(here.get("a1"), "one");
});

test("E-444: the encrypted Drive backup takes the strengthened file and still refuses anything else", async () => {
  const file = path.join(dir(), "vault.json");
  createSecretVault(file).create(PASS);
  let sent = 0;
  const fetch = (async (_url: string, init: RequestInit = {}) => { if (init.method) sent++; return Response.json(init.method ? { id: "1", name: "x" } : { files: [] }); }) as never;
  const backup = driveTools(async () => "t", { backupFile: file, fetch }).find((t) => t.name === "drive_vault_backup")!;
  const ctx = { signal: new AbortController().signal } as never;
  assert.match(String(await backup.run({}, ctx)), /backed up/);
  assert.equal(sent, 1);
  fs.writeFileSync(file, JSON.stringify({ version: 2, secrets: { plain: "text" } }));
  await assert.rejects(async () => backup.run({}, ctx), /nothing was uploaded/);
  assert.equal(sent, 1);
});

async function chat(app: ReturnType<typeof testApp>["app"], text: string): Promise<{ sent: string[]; deleted: number }> {
  const sent: string[] = [];
  let deleted = 0, first = true, idle = 0;
  const ac = new AbortController();
  const api: TelegramApi = {
    async getUpdates() {
      await new Promise((r) => setTimeout(r, 5));
      if (!first) { if (++idle > 10) ac.abort(); return []; }
      first = false;
      return [{ update_id: 1, message: { message_id: 1, chat: { id: 5, type: "private" }, from: { id: 5 }, text } } as TgUpdate];
    },
    async sendMessage(_c, t) { sent.push(t); },
    async deleteMessage() { deleted++; },
  };
  await runTelegramBot(app, { api, allowedChats: new Set([5]), signal: ac.signal });
  return { sent, deleted };
}

test("E-444: IMPEX_VAULT_CHAT_UNLOCK=off keeps the passphrase out of chats; on (the default) it works as before", async () => {
  const off = testApp({}, { IMPEX_VAULT_CHAT_UNLOCK: "off" });
  const r = await chat(off.app, `/vault create ${PASS}`);
  assert.equal(off.app.vault.state(), "uninitialized");
  assert.match(r.sent.join("\n"), /window.*Settings/i);
  assert.equal(r.deleted, 1, "the passphrase he typed anyway is taken out of the chat");
  assert.match((await chat(off.app, "/vault status")).sent.join("\n"), /Vault: uninitialized/);
  const on = testApp({});
  await chat(on.app, `/vault create ${PASS}`);
  assert.equal(on.app.vault.state(), "unlocked");
});

test("E-444: the window opens the vault: made, locked, opened, remembered; the passphrase is written nowhere", async (t) => {
  const ta = testApp({});
  const token = "t".repeat(32);
  const srv = await startHttpServer(ta.app, { token, port: 0 });
  t.after(() => srv.close());
  const post = async (body: unknown, auth = token) => {
    const res = await fetch(`http://127.0.0.1:${srv.port}/v1/vault`, { method: "POST", headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, data: await res.json() as { vault?: { state: string }; error?: string } };
  };
  assert.equal((await post({ action: "status" })).data.vault?.state, "uninitialized");
  assert.equal((await post({ action: "status" }, "wrong")).status, 401);
  assert.match((await post({ action: "create", passphrase: "short" })).data.error ?? "", /12 characters/);
  assert.match((await post({ action: "unlock", passphrase: PASS })).data.error ?? "", /no readable vault/, "unlocking never makes a new, empty one");
  assert.equal((await post({ action: "create", passphrase: PASS })).data.vault?.state, "unlocked");
  assert.match((await post({ action: "create", passphrase: PASS })).data.error ?? "", /already exists/);
  assert.equal((await post({ action: "lock" })).data.vault?.state, "locked");
  const wrong = await post({ action: "unlock", passphrase: "a wrong passphrase" });
  assert.equal(wrong.status, 400);
  assert.match(wrong.data.error ?? "", /did not unlock/);
  assert.equal((await post({ action: "unlock", passphrase: PASS })).data.vault?.state, "unlocked");
  const files = fs.readdirSync(ta.dataDir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => fs.readFileSync(path.join(f.parentPath, f.name), "utf8")).join("\n");
  assert.ok(!files.includes(PASS) && !files.includes("a wrong passphrase"));
  assert.ok(!ta.stderr.join("").includes(PASS));
});
