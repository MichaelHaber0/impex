// The IMPEX account (ADR-0424): two computers and the real public service between them, over real HTTP on 127.0.0.1.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { accountName, keysFrom, newDataKey, newRecoveryCode, openBox, recoveryCode, sealBox, unwrapKey, wrapKey } from "../../src/account/crypto.ts";
import type { AccountProblem } from "../../src/account/index.ts";
import { accountService } from "../../src/account/service.ts";
import { SAVED_LIMITS } from "../../src/public/saved.ts";
import type { Sealer } from "../../src/secrets/seal.ts";
import { origin, world } from "./account-world.ts";

const PASSWORD = "correct horse battery", SECRET = "the-blue-door-4711";

const note = (id: string, text: string, at = "2026-12-20T00:00:00.000Z") => ({ id, kind: "fact", text, createdAt: at, updatedAt: at });
const chat = (text: string, at = "2026-12-20T00:00:00.000Z") => ({ createdAt: at, updatedAt: at, messages: [{ role: "user", text }] });
const problem = (re: RegExp, code?: string) => (e: unknown) => { assert.match((e as Error).message, re); if (code) assert.equal((e as AccountProblem).code, code); return true; };

test("the password opens the box, a wrong one does not, and the service's half says nothing about the other", async () => {
  assert.equal(accountName("  Mike@Example.com "), "mike@example.com");
  assert.equal(accountName("a b"), undefined);
  const key = newDataKey(), a = await keysFrom(PASSWORD, "mike", "password"), b = await keysFrom(PASSWORD, "mika", "password"), code = newRecoveryCode();
  assert.notEqual(a.auth, b.auth);
  assert.ok(!Buffer.from(a.auth).includes(a.wrap) && a.auth !== a.wrap.toString("base64url"));
  const wrapped = wrapKey(a.wrap, key, "mike");
  assert.deepEqual(unwrapKey(a.wrap, wrapped, "mike"), key);
  assert.throws(() => unwrapKey(b.wrap, wrapped, "mike"));
  const box = sealBox(key, "mike", 3, { v: 1, entries: {} });
  assert.deepEqual(openBox(key, "mike", 3, box), { v: 1, entries: {} });
  assert.throws(() => openBox(key, "mike", 4, box), "an old box shown as a newer one is refused");
  assert.throws(() => openBox(key, "mika", 3, box));
  assert.equal(recoveryCode(` ${code.toLowerCase().replaceAll("-", " ")} `), recoveryCode(code));
  assert.equal(recoveryCode("too short"), undefined);
});

test("what he has on one computer is there after logging in on an empty one, and the service never sees any of it", async (t) => {
  const w = await world(t), old = w.computer("old"), fresh = w.computer("new");
  old.settings.set({ customPersonality: `calm ${SECRET}`, friendliness: 80 });
  old.write("memory.json", { items: [note("m1", `The code is ${SECRET}`)] });
  old.write("contacts.json", { contacts: [{ id: "c1", name: `Anna ${SECRET}`, updatedAt: "2026-12-20T00:00:00.000Z" }] });
  old.write("lists.json", { shopping: [{ text: `milk ${SECRET}` }] });
  old.write("model-keys.json", { GROQ_API_KEY: `gsk_${SECRET}` });
  old.write("sessions/chat-1.json", chat(`hello ${SECRET}`));
  old.write("schedule.json", { jobs: [{ id: "j1" }] });
  old.write("safeword.json", { hash: "x" });
  old.account.look({ "impex.theme": "dark" });
  const before = JSON.stringify(old.settings.get());
  const { recovery } = await old.account.create("Mike@Example.com", PASSWORD);
  assert.match(recovery, /^([A-Z0-9]{5}-){4}[A-Z0-9]{5}$/);
  assert.equal(JSON.stringify(old.settings.get()), before, "making an account changes nothing here");
  const s = await old.account.status();
  assert.deepEqual([s.service, s.loggedIn, s.name, s.problem], ["on", true, "mike@example.com", undefined]);
  assert.ok(s.savedAt);

  const r = await fresh.account.login("mike@example.com", PASSWORD);
  assert.equal(r.restart, true, "the model key came, so IMPEX starts again");
  assert.deepEqual(fresh.notes(), [`The code is ${SECRET}`]);
  assert.equal(JSON.stringify(fresh.settings.get()), before);
  assert.equal(fresh.read("contacts.json").contacts[0].id, "c1");
  assert.equal(fresh.read("lists.json").shopping.length, 1);
  assert.equal(fresh.read("sessions/chat-1.json").messages.length, 1);
  assert.equal(fresh.read("model-keys.json").GROQ_API_KEY, `gsk_${SECRET}`);
  assert.deepEqual((await fresh.account.status()).look, { "impex.theme": "dark" });
  assert.equal(fresh.has("schedule.json"), false, "reminders would run on both computers");
  assert.equal(fresh.has("safeword.json"), false);
  assert.ok(fresh.changes() > 0);

  // Everything that went over the line, and everything the service keeps.
  const sent = Buffer.concat(w.net.seen), kept = Buffer.concat(fs.readdirSync(w.dir).filter((f) => f.startsWith("public.sqlite")).map((f) => fs.readFileSync(path.join(w.dir, f))));
  for (const word of [PASSWORD, SECRET, recovery, recovery.replaceAll("-", ""), "gsk_"]) for (const where of [sent, kept]) assert.ok(!where.includes(word), word.slice(0, 4));
  assert.ok(!kept.includes("mike@example.com"), "the name is kept blinded");
  assert.ok(![...old.logged, ...fresh.logged].join().includes(PASSWORD));
});

test("a login takes nothing from the computer: both sides' notes stay, and replaced settings are kept beside", async (t) => {
  const w = await world(t), a = w.computer("a"), b = w.computer("b");
  a.settings.set({ voiceName: "From the account" });
  a.write("memory.json", { items: [note("m1", "from a")] });
  a.write("sessions/same.json", chat("newer", "2026-12-24T00:00:00.000Z"));
  await a.account.create("mike", PASSWORD);
  b.settings.set({ voiceName: "Here before" });
  b.write("memory.json", { items: [note("m2", "from b")] });
  b.write("sessions/same.json", chat("older"));
  b.write("sessions/only-b.json", chat("only here"));
  await assert.rejects(b.account.login("mike", PASSWORD), problem(/put into the account mike as well: 1 note, 2 conversations/, "other"), "he is asked before what is here goes into an account");
  assert.deepEqual(b.notes(), ["from b"]);
  await b.account.login("mike", PASSWORD, { mix: true });
  assert.deepEqual(b.notes(), ["from a", "from b"]);
  assert.equal(b.settings.get().voiceName, "From the account", "at a login the account counts");
  assert.ok(b.has("sessions/only-b.json"));
  const kept = fs.readdirSync(b.file("account-before")).flatMap((d) => fs.readdirSync(b.file(`account-before/${d}`)).map((f) => fs.readFileSync(b.file(`account-before/${d}/${f}`), "utf8"))).join();
  assert.match(kept, /Here before/);
  assert.match(kept, /older/);
  await a.account.save();
  assert.deepEqual(a.notes(), ["from a", "from b"]);
  assert.ok(a.has("sessions/only-b.json"));
});

test("in the background: what he changes and deletes goes both ways, and how much IMPEX may do alone stays each computer's", async (t) => {
  const w = await world(t), a = w.computer("a"), b = w.computer("b");
  a.write("memory.json", { items: [note("m1", "one"), note("m2", "two")] });
  a.write("sessions/gone.json", chat("bye"));
  await a.account.create("mike", PASSWORD);
  await b.account.login("mike", PASSWORD);
  assert.ok(b.has("sessions/gone.json"));
  // Deleted on b as IMPEX does it, changed on a.
  fs.mkdirSync(b.file("sessions/deleted"), { recursive: true });
  fs.renameSync(b.file("sessions/gone.json"), b.file("sessions/deleted/gone.json"));
  a.settings.set({ voiceName: "Changed", autonomy: "full" });
  w.later(60_000);
  await a.account.save(); await b.account.save(); await a.account.save();
  assert.equal(a.has("sessions/gone.json"), false);
  assert.ok(a.has("sessions/deleted/gone.json"), "put with the deleted ones, not destroyed");
  assert.equal(b.settings.get().voiceName, "Changed");
  assert.equal(b.settings.get().autonomy, undefined, "never behind his back");
  const c = w.computer("c");
  await c.account.login("mike", PASSWORD);
  assert.equal(c.settings.get().autonomy, "full", "it follows him when he logs in himself");
  assert.equal(c.has("sessions/gone.json"), false);
});

test("two computers saving at the same moment both keep what they had", async (t) => {
  const w = await world(t), a = w.computer("a"), b = w.computer("b");
  await a.account.create("mike", PASSWORD);
  await b.account.login("mike", PASSWORD);
  a.write("memory.json", { items: [note("m1", "from a")] });
  b.write("memory.json", { items: [note("m2", "from b")] });
  let once = true;
  w.net.before = async (at) => { if (at === "/api/saved/put" && once) { once = false; await b.account.save(); } };
  await a.account.save();
  w.net.before = undefined;
  assert.equal(once, false);
  await b.account.save();
  assert.deepEqual(a.notes(), ["from a", "from b"]);
  assert.deepEqual(b.notes(), ["from a", "from b"]);
});

test("wrong password, taken name, short password, unknown name: said plainly, nothing changes here", async (t) => {
  const w = await world(t), a = w.computer("a"), b = w.computer("b");
  await a.account.create("mike", PASSWORD);
  await assert.rejects(b.account.create("MIKE", "another password"), problem(/taken/));
  await assert.rejects(b.account.create("anna", "short"), problem(/at least 10/));
  await assert.rejects(b.account.create("a", PASSWORD), problem(/3 to 64/));
  for (const easy of ["1234567890", "Password123!", "aaaaaaaaaaaa", "qwertyuiop1"]) await assert.rejects(b.account.create("anna", easy), problem(/first a stranger would try/), easy);
  await assert.rejects(b.account.login("mike", "not the password"), problem(/Wrong name or password/));
  await assert.rejects(b.account.login("nobody", PASSWORD), problem(/Wrong name or password/));
  assert.equal((await b.account.status()).loggedIn, false);
  assert.deepEqual(fs.readdirSync(b.dataDir), []);
  for (let i = 0; i < 12; i++) await b.account.login("mike", `wrong wrong ${i}`).catch(() => {});
  await assert.rejects(b.account.login("mike", PASSWORD), problem(/Too many/), "guessing is held up");
  await a.account.save();
  w.later(16 * 60_000);
  await b.account.login("mike", PASSWORD);
});

test("a forgotten password: the recovery code opens it, sets a new one and logs the other computers out", async (t) => {
  const w = await world(t), a = w.computer("a"), b = w.computer("b"), c = w.computer("c");
  a.write("memory.json", { items: [note("m1", "still here")] });
  const { recovery } = await a.account.create("mike", PASSWORD);
  await assert.rejects(b.account.recover("mike", newRecoveryCode(), "a whole new one"), problem(/recovery code/));
  await assert.rejects(b.account.recover("mike", "abc", "a whole new one"), problem(/25 letters/));
  await b.account.recover("mike", recovery.toLowerCase(), "a whole new one");
  assert.deepEqual(b.notes(), ["still here"]);
  await assert.rejects(c.account.login("mike", PASSWORD), problem(/Wrong name or password/));
  await c.account.login("mike", "a whole new one");
  await assert.rejects(a.account.save(), problem(/log in again|no longer logged in/i));
  const s = await a.account.status();
  assert.equal(s.loggedIn, false);
  assert.match(s.problem ?? "", /log in again/);
  assert.deepEqual(a.notes(), ["still here"]);
  await b.account.changePassword("a whole new one", "and one more new");
  await b.account.save();
  await assert.rejects(b.account.changePassword("a whole new one", "whatever it is"), problem(/Wrong/));
});

test("log out keeps everything here; another person's account asks first", async (t) => {
  const w = await world(t), a = w.computer("a");
  a.write("memory.json", { items: [note("m1", "mine")] });
  await a.account.create("mike", PASSWORD);
  await a.account.logout();
  assert.equal((await a.account.status()).loggedIn, false);
  assert.equal(a.has("account.key"), false);
  assert.deepEqual(a.notes(), ["mine"]);
  await assert.rejects(a.account.create("anna", PASSWORD), problem(/holds the information of mike/, "other"));
  await a.account.create("anna", PASSWORD, { mix: true });
  assert.equal((await a.account.status()).name, "anna");
});

test("deleting the account needs the password and takes everything from the service, nothing from the computer", async (t) => {
  const w = await world(t), a = w.computer("a"), b = w.computer("b");
  a.write("memory.json", { items: [note("m1", "mine")] });
  await a.account.create("mike", PASSWORD);
  await assert.rejects(a.account.remove("not the password"), problem(/Nothing was deleted/));
  await a.account.remove(PASSWORD);
  assert.deepEqual(a.notes(), ["mine"]);
  await assert.rejects(b.account.login("mike", PASSWORD), problem(/Wrong name or password/));
  for (const table of ["saved_accounts", "saved_pieces", "saved_devices", "accounts"]) assert.equal(Number(w.accounts.attach((d) => d).prepare(`SELECT COUNT(*) n FROM ${table}`).get()!.n), 0, table);
});

test("a service that is away, old, or sends something else costs him nothing", async (t) => {
  const w = await world(t), a = w.computer("a"), b = w.computer("b");
  a.write("memory.json", { items: [note("m1", "mine")] });
  w.net.down = true;
  assert.equal((await a.account.status()).service, "away");
  await assert.rejects(a.account.create("mike", PASSWORD), problem(/can't be reached/));
  assert.equal((await a.account.status()).loggedIn, false);
  w.net.down = false;
  await a.account.create("mike", PASSWORD);
  a.write("memory.json", { items: [note("m1", "mine"), note("m2", "more")] });
  await a.account.save();
  // The answers of a service that was put back to an older copy, or that somebody took over.
  w.net.change = (at, r) => (at === "/api/saved/rev" ? Response.json({ rev: 1 }) : r);
  await assert.rejects(a.account.save(), problem(/older copy/));
  w.net.change = async (at, r) => { if (at !== "/api/saved/get") return r; const bytes = Buffer.from(await r.arrayBuffer()); bytes[40]! ^= 1; return new Response(bytes, { headers: r.headers }); };
  await assert.rejects(b.account.login("mike", PASSWORD), problem(/could not be opened/));
  assert.equal(b.has("memory.json"), false);
  assert.match((await b.account.status()).problem ?? "", /did not come yet/);
  w.net.change = undefined;
  b.settings.set({ voiceName: "Here" });
  await b.account.save();
  assert.deepEqual(b.notes(), ["mine", "more"]);
  assert.deepEqual(a.notes(), ["mine", "more"]);
});

test("a piece that is missing at the service breaks the download off: nobody waits for the rest, nothing half is taken (E-2327)", async (t) => {
  const w = await world(t), a = w.computer("a"), b = w.computer("b");
  a.write("memory.json", { items: [note("m1", "mine")] });
  await a.account.create("mike", PASSWORD);
  w.accounts.attach((d) => d).exec("DELETE FROM saved_pieces");
  // Ended early instead of broken off, the caller waits until the connection is closed for being idle: 5 seconds and more.
  let late: NodeJS.Timeout | undefined;
  const waiting = new Promise<never>((_, no) => { w.net.before = (at) => { if (at === "/api/saved/get") late ??= setTimeout(() => no(new Error("still waiting for the rest")), 4_000); }; });
  await assert.rejects(Promise.race([b.account.login("mike", PASSWORD), waiting]), (e: Error) => !/still waiting/.test(e.message));
  clearTimeout(late);
  assert.ok(late, "the download was asked for");
  assert.equal(b.has("memory.json"), false);
  assert.deepEqual(a.notes(), ["mine"]);
});

test("a damaged file here is never taken for an empty one", async (t) => {
  const w = await world(t), a = w.computer("a"), b = w.computer("b");
  a.write("memory.json", { items: [note("m1", "mine")] });
  await a.account.create("mike", PASSWORD);
  fs.writeFileSync(a.file("memory.json"), "{ broken");
  await assert.rejects(a.account.save(), problem(/memory.json is damaged/));
  await b.account.login("mike", PASSWORD);
  assert.deepEqual(b.notes(), ["mine"]);
});

test("too many conversations: the newest go along, the others stay here and are not deleted", async (t) => {
  const w = await world(t), a = w.computer("a"), b = w.computer("b");
  for (let i = 0; i < 12; i++) {
    a.write(`sessions/c${i}.json`, chat(randomBytes(450_000).toString("base64"), `2026-12-${10 + i}T00:00:00.000Z`));
    fs.utimesSync(a.file(`sessions/c${i}.json`), 1_700_000_000 + i, 1_700_000_000 + i);
  }
  a.write("memory.json", { items: [note("m1", "mine")] });
  await a.account.create("mike", PASSWORD);
  assert.equal((await a.account.status()).problem, undefined);
  await b.account.login("mike", PASSWORD);
  assert.ok(b.has("sessions/c11.json"));
  assert.equal(b.has("sessions/c0.json"), false);
  await b.account.save(); await a.account.save(); await b.account.save();
  for (let i = 0; i < 12; i++) assert.ok(a.has(`sessions/c${i}.json`), `c${i}`);
  assert.ok(Number(w.accounts.attach((d) => d).prepare("SELECT MAX(bytes) n FROM saved_accounts").get()!.n) < SAVED_LIMITS.box);
});

test("the login is sealed to the Windows account, survives a restart, and is never kept readable when sealing fails", async (t) => {
  const w = await world(t);
  const flip = (b: Buffer) => Buffer.from(b.map((x) => x ^ 0x5a));
  const sealer = { protect: flip, unprotect: flip } as unknown as Sealer;
  const a = w.computer("a", { sealer });
  await a.account.create("mike", PASSWORD);
  assert.deepEqual(Object.keys(a.read("account.key")), ["sealed"]);
  assert.ok(!fs.readFileSync(a.file("account.json"), "utf8").includes("token"));
  const again = w.computer("a", { sealer });
  assert.equal((await again.account.status()).loggedIn, true);
  again.write("memory.json", { items: [note("m1", "after the restart")] });
  await again.account.save();
  const broken = w.computer("b", { sealer: { protect: () => { throw new Error("no DPAPI"); }, unprotect: flip } as unknown as Sealer });
  await broken.account.login("mike", PASSWORD);
  assert.equal(broken.has("account.key"), false);
  assert.deepEqual(broken.notes(), ["after the restart"]);
});

test("one person's login opens nothing of another's", async (t) => {
  const w = await world(t), a = w.computer("a"), b = w.computer("b");
  a.write("memory.json", { items: [note("m1", "mike's")] });
  b.write("memory.json", { items: [note("m2", "anna's")] });
  await a.account.create("mike", PASSWORD);
  await b.account.create("anna", PASSWORD);
  await a.account.save(); await b.account.save();
  assert.deepEqual(a.notes(), ["mike's"]);
  assert.deepEqual(b.notes(), ["anna's"]);
  const service = accountService(origin, (async (u: string, i: RequestInit) => { throw new Error(u + String(i)); }) as unknown as typeof fetch);
  await assert.rejects(service.rev("x".repeat(43)), /can't be reached/);
});
