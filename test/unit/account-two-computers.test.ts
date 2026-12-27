// Two computers with one IMPEX account (ADR-0424, E-2261 to E-2271): what may never be lost, what must stay deleted, and when it has to be quiet.
// The accounts' service is the real one on 127.0.0.1. Nothing here was tried on Windows.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { loadStoredKeys, setKeys, storeKey } from "../../src/config/keys.ts";
import { SAVED_LIMITS } from "../../src/public/saved.ts";
import { owes, type Entry } from "../../src/records/book.ts";
import { createRecords } from "../../src/records/owner.ts";
import { origin, world } from "./account-world.ts";

const PASSWORD = "correct horse battery";
type World = Awaited<ReturnType<typeof world>>;
type Computer = ReturnType<World["computer"]>;
const chat = (id: string, at = "2026-12-26T10:00:00Z", text = "hi") => ({ id, title: id, updatedAt: at, messages: [{ role: "user", content: text }] });
const save = async (...all: Computer[]) => { for (const c of all) await c.account.save(); };
/** a makes the account with what `seed` puts there, b logs in. */
async function two(t: TestContext, seed?: (a: Computer, b: Computer) => void) {
  const w = await world(t), a = w.computer("a"), b = w.computer("b", { ip: "198.51.100.4" });
  seed?.(a, b);
  await a.account.create("mike", PASSWORD);
  await b.account.login("mike", PASSWORD, { mix: true });
  return { w, a, b };
}
const uploads = async (w: World, work: () => Promise<void>) => {
  let n = 0;
  w.net.before = (at) => { if (at.endsWith("/put")) n++; };
  try { await work(); } finally { w.net.before = undefined; }
  return n;
};
const talks = (c: Computer) => fs.readdirSync(c.file("sessions")).filter((n) => /^c\d+\.json$/.test(n)).length;

test("a missing folder of conversations deletes nothing anywhere; it is filled again (E-2261)", async (t) => {
  const { a, b } = await two(t, (x) => { for (let i = 0; i < 5; i++) x.write(`sessions/c${i}.json`, chat(`c${i}`)); });
  assert.equal(talks(b), 5);
  fs.renameSync(a.file("sessions"), a.file("sessions-away"));
  await save(a, b);
  assert.deepEqual([talks(a), talks(b)], [5, 5]);
  // Deleted as IMPEX does it: gone everywhere, in the other computer's bin.
  fs.mkdirSync(a.file("sessions/deleted"), { recursive: true });
  fs.renameSync(a.file("sessions/c1.json"), a.file("sessions/deleted/c1-1766750000000.json"));
  await save(a, b);
  assert.deepEqual([talks(a), talks(b), b.has("sessions/deleted/c1.json")], [4, 4, true]);
  // A folder that cannot be read stops the save.
  fs.renameSync(a.file("sessions"), a.file("sessions-2"));
  fs.writeFileSync(a.file("sessions"), "no folder");
  await assert.rejects(a.account.save(), /could not be read/);
  await b.account.save();
  assert.equal(talks(b), 4);
});

test("the account deleted and made again, or the service put back to an older copy: the other computer goes on after a login (E-2262)", async (t) => {
  const { w, a, b } = await two(t, (x) => x.write("contacts.json", { contacts: [{ id: "1", name: "Ann" }] }));
  for (let i = 0; i < 4; i++) { a.settings.set({ responseLength: 10 + i }); await save(a, b); }
  await a.account.remove(PASSWORD);
  await assert.rejects(b.account.save(), /no longer logged in/);
  await a.account.create("mike", PASSWORD);
  await b.account.login("mike", PASSWORD);
  await b.account.save();
  // The service's rows as they were some saves ago.
  const db = w.accounts.attach((d) => d), rows = (table: string) => db.prepare(`SELECT * FROM ${table}`).all() as Record<string, never>[];
  const accounts = rows("saved_accounts"), pieces = rows("saved_pieces");
  for (let i = 0; i < 3; i++) { a.settings.set({ responseLength: 30 + i }); a.write("contacts.json", { contacts: [{ id: "1", name: "Ann" }, { id: `n${i}`, name: "New" }] }); await a.account.save(); }
  db.exec("DELETE FROM saved_pieces");
  db.prepare("UPDATE saved_accounts SET rev = ?, bytes = ?").run(accounts[0]!.rev!, accounts[0]!.bytes!);
  for (const p of pieces) db.prepare("INSERT INTO saved_pieces VALUES (?, ?, ?, ?)").run(p.account!, p.rev!, p.n!, p.bytes!);
  await assert.rejects(a.account.save(), /older copy.*Log out and log in again/);
  await a.account.logout();
  await a.account.login("mike", PASSWORD);
  assert.equal(a.settings.get().responseLength, 32, "what stands here is the newer one");
  assert.ok(a.read("contacts.json").contacts.some((c: { id: string }) => c.id === "n2"));
  await b.account.save();
  assert.equal(b.settings.get().responseLength, 32);
});

test("vaults made separately both stay where they are, and he is told (E-2263)", async (t) => {
  const b64 = (n: number, c: string) => Buffer.alloc(n, c).toString("base64");
  const vault = (id: string, at: string, more = "x") => ({ version: 2, id, updatedAt: at, kdf: { name: "scrypt", N: 65536, r: 8, p: 2, salt: b64(16, "s") }, wrap: { nonce: b64(12, "n"), tag: b64(16, "t"), key: b64(32, id) }, nonce: b64(12, "n"), tag: b64(16, "t"), ciphertext: b64(20, more) });
  const { a, b } = await two(t, (x, y) => { x.write("vault.json", vault("AAAA", "2026-12-25T10:00:00Z")); y.write("vault.json", vault("BBBB", "2026-12-26T10:00:00Z")); });
  await save(a, b, a);
  assert.deepEqual([a.read("vault.json").id, b.read("vault.json").id], ["AAAA", "BBBB"]);
  assert.match((await b.account.status()).note ?? "", /made separately/);
  assert.equal((await a.account.status()).note, undefined);
  a.write("vault.json", vault("AAAA", "2026-12-26T11:00:00Z", "y"));
  await save(a, b);
  assert.equal(b.read("vault.json").id, "BBBB");
});

test("a model key that was changed or removed is so on both computers, and then it is quiet (E-2264)", async (t) => {
  const { w, a, b } = await two(t, (x) => { x.write("model-keys.json", { GEMINI_API_KEY: "old-key", GROQ_API_KEY: "gsk_a" }); });
  assert.deepEqual(b.read("model-keys.json"), { GEMINI_API_KEY: "old-key", GROQ_API_KEY: "gsk_a" });
  a.write("model-keys.json", { GEMINI_API_KEY: "new-key", GROQ_API_KEY: "gsk_a" });
  await save(a, b);
  assert.equal(b.read("model-keys.json").GEMINI_API_KEY, "new-key");
  a.write("model-keys.json", { GROQ_API_KEY: "gsk_a" });
  b.write("model-keys.json", { GEMINI_API_KEY: "new-key", GROQ_API_KEY: "gsk_a", MISTRAL_API_KEY: "mine" });
  await save(a, b, a);
  for (const c of [a, b]) assert.deepEqual(c.read("model-keys.json"), { GROQ_API_KEY: "gsk_a", MISTRAL_API_KEY: "mine" });
  a.write("model-keys.json", {});
  await save(a, b);
  assert.deepEqual(b.read("model-keys.json"), {}, "the last one too");
  assert.equal(await uploads(w, () => save(a, b, a, b)), 0);
});

test("the model keys in .env are in the account too, are not written down twice here, and nothing else of .env goes along (E-2277)", async (t) => {
  const { w, a, b } = await two(t, (x) => {
    x.write("model-keys.json", { GEMINI_API_KEY: "entered" });
    Object.assign(x.env, { GEMINI_API_KEY: "older-one-in-dot-env", GROQ_API_KEY: "gsk_dot_env", ANTHROPIC_API_KEY: "paid", IMPEX_API_TOKEN: "token", TELEGRAM_BOT_TOKEN: "bot" });
  });
  assert.deepEqual(b.read("model-keys.json"), { GEMINI_API_KEY: "entered", GROQ_API_KEY: "gsk_dot_env" });
  b.write("model-keys.json", { GEMINI_API_KEY: "entered", GROQ_API_KEY: "gsk_dot_env", MISTRAL_API_KEY: "from-b" });
  await save(b, a);
  assert.deepEqual(a.read("model-keys.json"), { GEMINI_API_KEY: "entered", MISTRAL_API_KEY: "from-b" }, "what stands in .env stays only there");
  b.write("model-keys.json", { GEMINI_API_KEY: "entered", GROQ_API_KEY: "gsk_newer", MISTRAL_API_KEY: "from-b" });
  await save(b, a, b);
  for (const c of [a, b]) assert.equal(c.read("model-keys.json").GROQ_API_KEY, "gsk_newer", "a newer key from the other computer counts");
  a.write("model-keys.json", {});
  delete a.env.GEMINI_API_KEY;
  await save(a, b);
  assert.deepEqual(b.read("model-keys.json"), { GROQ_API_KEY: "gsk_dot_env" }, "removed here, and .env has its own again");
  b.write("model-keys.json", {});
  await save(b, a, a, b);
  assert.deepEqual(b.read("model-keys.json"), { GROQ_API_KEY: "gsk_dot_env" }, "a key in .env is in use there, so it comes back until it is taken out of .env");
  assert.equal(await uploads(w, () => save(a, b, a, b)), 0);
});

test("a lost .env takes no model key out of the account, and a key kept that way can be removed (E-2277)", async (t) => {
  const env = { GROQ_API_KEY: "gsk_dot_env", MISTRAL_API_KEY: "mistral" };
  for (const store of [undefined, { GEMINI_API_KEY: "entered" }]) {
    const { w, a, b } = await two(t, (x) => { if (store) x.write("model-keys.json", store); Object.assign(x.env, env); });
    const all = { ...env, ...store };
    assert.deepEqual(b.read("model-keys.json"), all);
    assert.ok(!fs.readFileSync(a.file("account.json"), "utf8").includes("gsk_dot_env"), "names only");
    for (const k of Object.keys(env)) delete a.env[k];
    if (!store) a.write("model-keys.json", { ZAI_API_KEY: "new" }); // a new installation where he entered another one
    await save(a, b, a, b);
    const now = store ? all : { ...all, ZAI_API_KEY: "new" };
    for (const c of [a, b]) assert.deepEqual(c.read("model-keys.json"), now);
    a.write("model-keys.json", { GROQ_API_KEY: "gsk_dot_env" });
    await save(a, b);
    assert.deepEqual(b.read("model-keys.json"), { GROQ_API_KEY: "gsk_dot_env" }, "taken out of the store is removed");
    assert.equal(await uploads(w, () => save(a, b, a, b)), 0);
  }
  // The other way round: the one that logged in loses its own.
  const { a, b } = await two(t, (x, y) => { x.write("model-keys.json", { GEMINI_API_KEY: "entered" }); y.env.GROQ_API_KEY = "gsk_b"; });
  await save(a);
  assert.deepEqual(a.read("model-keys.json"), { GEMINI_API_KEY: "entered", GROQ_API_KEY: "gsk_b" });
  delete b.env.GROQ_API_KEY;
  await save(b, a);
  for (const c of [a, b]) assert.deepEqual(c.read("model-keys.json"), { GEMINI_API_KEY: "entered", GROQ_API_KEY: "gsk_b" });
});

test("a key that came from the store when IMPEX started does not count as one from .env (E-2277)", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-keys-")), was = { ...process.env };
  t.after(() => { for (const k of ["IMPEX_DATA_DIR", "GROQ_API_KEY", "MISTRAL_API_KEY"]) if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; fs.rmSync(dir, { recursive: true, force: true }); });
  delete process.env.GROQ_API_KEY;
  Object.assign(process.env, { IMPEX_DATA_DIR: dir, MISTRAL_API_KEY: "from-dot-env" });
  storeKey(dir, "GROQ_API_KEY", "gsk_store");
  loadStoredKeys();
  assert.equal(process.env.GROQ_API_KEY, "gsk_store");
  const set = setKeys(process.env);
  assert.equal(set.GROQ_API_KEY, undefined);
  assert.equal(set.MISTRAL_API_KEY, "from-dot-env");
});

test("a setting an older IMPEX refuses stays with the newer one, and one put back to its default stays so (E-2265)", async (t) => {
  const { w, a, b } = await two(t);
  const real = b.settings.set;
  b.settings.set = (p) => { if (p.friendliness != null) throw new Error("unknown"); return real(p); };
  a.settings.set({ friendliness: 70, responseLength: 20 });
  await save(a, b, b, a);
  assert.deepEqual(a.settings.get(), { friendliness: 70, responseLength: 20 });
  assert.deepEqual(b.settings.get(), { responseLength: 20 });
  b.settings.set({ responseLength: 30 });
  await save(b, a);
  assert.deepEqual(a.settings.get(), { friendliness: 70, responseLength: 30 });
  assert.equal(await uploads(w, () => save(a, b, a, b)), 0);
  a.settings.set({ friendliness: null, responseLength: null });
  await save(a, b, a);
  assert.deepEqual([a.settings.get(), b.settings.get()], [{}, {}]);
  // A settings file that is only missing is no such wish.
  a.settings.set({ responseLength: 40 });
  await save(a, b);
  fs.rmSync(a.file("settings.json"));
  await save(a, b);
  assert.equal(b.settings.get().responseLength, 40);
});

for (const [file, list, id] of [["contacts.json", "contacts", "id"], ["directives.json", "directives", "id"], ["skills.json", "skills", "name"]] as const) {
  test(`${list}: one deleted here stays deleted when the other computer changed something in the same list, and is kept beside there (E-2266)`, async (t) => {
    const x = (n: string) => ({ [id]: n, name: n, text: n }), names = (c: Computer) => c.read(file)[list].map((i: Record<string, string>) => i[id]).sort();
    const { a, b } = await two(t, (c) => c.write(file, { [list]: [x("one"), x("two")] }));
    a.write(file, { [list]: [x("two")] });
    b.write(file, { [list]: [x("one"), x("two"), x("three")] });
    await save(a, b, a);
    assert.deepEqual([names(a), names(b)], [["three", "two"], ["three", "two"]]);
    const kept = (fs.readdirSync(b.file("account-before"), { recursive: true }) as string[]).filter((f) => f.endsWith(".json")).map((f) => fs.readFileSync(path.join(b.file("account-before"), f), "utf8")).join();
    assert.match(kept, /"one"/);
  });
}

test("lists: what is ticked off, deleted and added on two computers at the same time comes together (E-2266)", async (t) => {
  const i = (text: string, done = false) => ({ text, done, added: "2026-12-26T10:00:00Z" });
  const { w, a, b } = await two(t, (c) => c.write("lists.json", { groceries: [i("milk"), i("eggs"), i("bread")], old: [i("x")] }));
  a.write("lists.json", { groceries: [i("milk", true), i("bread")] });
  b.write("lists.json", { groceries: [i("milk"), i("eggs"), i("bread"), i("tea")], old: [i("x")] });
  await save(a, b, a);
  for (const c of [a, b]) assert.deepEqual(c.read("lists.json"), { groceries: [i("milk", true), i("bread"), i("tea")] });
  assert.equal(await uploads(w, () => save(a, b, a, b)), 0);
});

test("how much IMPEX may do alone never rises in the background, not even when the login's information comes later (E-2267)", async (t) => {
  const w = await world(t), a = w.computer("a"), b = w.computer("b");
  a.settings.set({ autonomy: "full", voiceName: "Mine" });
  await a.account.create("mike", PASSWORD);
  w.net.before = (at) => { if (/rev|get/.test(at)) throw new TypeError("away"); };
  await assert.rejects(b.account.login("mike", PASSWORD), /did not come yet/);
  w.net.before = undefined;
  b.settings.set({ autonomy: "ask" });
  w.later(86_400_000);
  await b.account.save();
  assert.deepEqual([b.settings.get().autonomy, b.settings.get().voiceName], ["ask", "Mine"]);
  await a.account.save();
  assert.equal(a.settings.get().autonomy, "full");
});

test("more conversations than the box takes, on both computers: after a few saves nothing moves any more (E-2268)", async (t) => {
  const { w, a, b } = await two(t, (x, y) => { for (const [c, n] of [[x, "a"], [y, "b"]] as const) for (let i = 0; i < 12; i++) c.write(`sessions/${n}${i}.json`, chat(`${n}${i}`, undefined, randomBytes(400_000).toString("base64"))); });
  await save(a, b, a, b);
  assert.equal(await uploads(w, () => save(a, b, a, b, a, b)), 0);
  for (let i = 0; i < 12; i++) assert.ok(a.has(`sessions/a${i}.json`) && b.has(`sessions/b${i}.json`), "nothing is deleted for it");
  a.write("sessions/new.json", chat("new", "2026-12-26T12:00:00Z", randomBytes(400_000).toString("base64")));
  fs.utimesSync(a.file("sessions/new.json"), Date.now() / 1000 + 60, Date.now() / 1000 + 60);
  await save(a, b);
  assert.ok(b.has("sessions/new.json"), "the newest one goes along");
  assert.equal(await uploads(w, () => save(a, b, a, b)), 0);
});

test("only the accounts' own word logs a computer out: a release from before the accounts answers 401 too (E-2269)", async (t) => {
  const { w, a, b } = await two(t);
  w.net.change = () => Response.json({ error: "Sign in to continue." }, { status: 401 });
  await assert.rejects(a.account.save(), /can't be reached/);
  assert.equal((await a.account.status()).loggedIn, true);
  w.net.change = undefined;
  await a.account.save();
  await b.account.changePassword(PASSWORD, "four words nobody guesses");
  await assert.rejects(a.account.save(), /no longer logged in/);
  assert.equal((await a.account.status()).loggedIn, false);
});

test("a new recovery code needs the password, opens the account, and the one before does not (E-2270)", async (t) => {
  const w = await world(t), a = w.computer("a"), b = w.computer("b");
  a.write("contacts.json", { contacts: [{ id: "1", name: "Ann" }] });
  const first = (await a.account.create("mike", PASSWORD)).recovery;
  await assert.rejects(a.account.newCode("not the password"), /Wrong/);
  const { recovery } = await a.account.newCode(PASSWORD);
  assert.notEqual(recovery, first);
  await assert.rejects(b.account.recover("mike", first, "a whole new one"), /recovery code/);
  await b.account.recover("mike", recovery, "a whole new one");
  assert.equal(b.read("contacts.json").contacts.length, 1);
});

test("one address with slow uploads holds one place, and everybody else is served (E-2271)", async (t) => {
  const { w, a } = await two(t);
  const headers = { "content-type": "application/json" }, tokens: string[] = [];
  for (let i = 0; i < 5; i++) {
    const way = (c: string) => ({ auth: c.repeat(43), wrap: "w".repeat(80) });
    const r = await w.fetcher("198.51.100.9")(`${origin}/api/saved/create`, { method: "POST", headers: { ...headers, origin }, body: JSON.stringify({ name: `evil${i}`, password: way("A"), recovery: way("B") }) });
    tokens.push((await r.json() as { token: string }).token);
  }
  const slow = tokens.map((token) => {
    const c = net.connect(w.port, "127.0.0.1").on("error", () => {});
    c.write(`POST /api/saved/put HTTP/1.1\r\nHost: public.example\r\nOrigin: ${origin}\r\nX-Impex-Client-IP: 198.51.100.9\r\nAuthorization: Bearer ${token}\r\nContent-Type: application/octet-stream\r\nX-Impex-Rev: 0\r\nContent-Length: ${SAVED_LIMITS.box - 1}\r\n\r\nx`);
    return c;
  });
  try {
    await new Promise((r) => setTimeout(r, 300));
    a.settings.set({ friendliness: 6 });
    await a.account.save();
  } finally { for (const c of slow) c.destroy(); }
});

test("a setting that was refused once, was taken later and then cleared stays cleared (E-2272)", async (t) => {
  const { a, b } = await two(t), real = b.settings.set;
  b.settings.set = (p) => { if (p.friendliness != null) throw new Error("unknown"); return real(p); };
  a.settings.set({ friendliness: 70, responseLength: 20 });
  await save(a, b, a, b);
  b.settings.set = real;
  b.settings.set({ friendliness: 70 });
  await save(b, a, b);
  b.settings.set({ friendliness: null });
  await save(b, a, b, a);
  assert.deepEqual([a.settings.get(), b.settings.get()], [{ responseLength: 20 }, { responseLength: 20 }]);
});

test("a deleted note is gone as text on both computers, also when the other one had changed it or joins later (E-2273)", async (t) => {
  const ids: Record<string, string> = { keep: "m_00000001", secret: "m_00000002", one: "m_00000003" }; // as store.ts makes them
  const note = (name: string, text = name) => ({ id: ids[name], text, createdAt: "2026-12-20T00:00:00Z" });
  const { a, b } = await two(t, (x, y) => { x.write("memory.json", { items: [note("keep"), note("secret"), note("one")] }); y.write("memory.json", { items: [note("keep")], deletedIds: [ids.secret] }); });
  await save(a, b, a);
  assert.deepEqual([a.notes(), b.notes()], [["keep", "one"], ["keep", "one"]]);
  a.write("memory.json", { items: [note("keep")], deletedIds: [ids.one, ids.secret] });
  b.write("memory.json", { items: [note("keep"), note("one", "one, changed")], deletedIds: [ids.secret] });
  await save(a, b, a);
  assert.deepEqual([a.notes(), b.notes()], [["keep"], ["keep"]]);
});

test("when all room is taken a new box is refused, and one that is kept already still grows (E-2274)", async (t) => {
  const { w, a } = await two(t), more = w.computer("c", { ip: "198.51.100.5" }), db = w.accounts.attach((d) => d);
  const way = (c: string) => ({ auth: c.repeat(43), wrap: "w".repeat(80) });
  const r = await w.fetcher("198.51.100.9")(`${origin}/api/saved/create`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ name: "stranger", password: way("A"), recovery: way("B") }) });
  assert.equal(r.status, 200);
  const fill = (n: number) => db.prepare("UPDATE saved_accounts SET bytes = ? WHERE rev = 0").run(n); // the stranger's row stands for all of them
  fill(SAVED_LIMITS.all);
  more.write("contacts.json", { contacts: [{ id: "1", name: "Ann" }] });
  await more.account.create("anna", PASSWORD);
  assert.match((await more.account.status()).problem ?? "", /no room/);
  a.write("contacts.json", { contacts: [{ id: "1", name: randomBytes(3_000).toString("hex") }] });
  await a.account.save();
  fill(SAVED_LIMITS.grown);
  a.write("contacts.json", { contacts: [{ id: "1", name: randomBytes(6_000).toString("hex") }] });
  await assert.rejects(a.account.save(), /no room/);
  a.write("contacts.json", { contacts: [] });
  await a.account.save();
});

test("one debt changed on two computers between two saves: every payment counts, the newer change of the rest does, and then it is quiet (E-2313)", async (t) => {
  const T = Date.parse("2026-12-26T10:00:00Z"), debt = (id: string, cents: number) => ({ id, kind: "debt" as const, on: "2026-12-20", at: T, text: "", who: "Ben", way: "to_me" as const, cents, currency: "USD" });
  const trip = (id: string) => ({ id, kind: "time" as const, on: "2026-12-20", at: T, text: "Acme", mins: 30 });
  let now = T;
  const book = (c: Computer) => createRecords(c.file("records.json"), () => now);
  const pay = (c: Computer, id: string, cents: number) => { const s = book(c), b = s.load(), e = b.entries.find((x) => x.id === id)!; (e.paid ??= []).push({ on: "2026-12-26", cents, at: now }); s.save(b); };
  const { w, a, b } = await two(t, (c) => book(c).save({ entries: [debt("part", 10_000), debt("whole", 4_000), debt("undone", 9_000), debt("deleted", 5_000), trip("t")], budgets: [{ sort: "food", cents: 100, currency: "USD" }], habits: [] }));
  const paid = (c: Computer, id: string) => book(c).load().entries.find((e) => e.id === id)?.paid?.map((p) => p.cents);
  now += 1_000; pay(a, "undone", 1_000); pay(a, "deleted", 1_000);
  await save(a, b);
  assert.deepEqual(paid(b, "undone"), [1_000]);

  now += 1_000; pay(a, "part", 2_000); pay(a, "whole", 4_000); pay(a, "undone", 3_000);
  { const s = book(a), x = s.load(); x.entries = x.entries.filter((e) => e.id !== "deleted"); s.save(x); }
  { const s = book(a), x = s.load(); x.entries.find((e) => e.id === "t")!.mins = 45; x.budgets[0]!.cents = 200; s.save(x); }
  now += 1_000; pay(b, "part", 3_000); pay(b, "whole", 4_000); pay(b, "deleted", 500);
  { const s = book(b), x = s.load(); delete x.entries.find((e) => e.id === "undone")!.paid; x.entries.find((e) => e.id === "t")!.mins = 60; x.budgets[0]!.cents = 300; s.save(x); }
  await save(b, a, b);
  for (const c of [a, b]) {
    assert.deepEqual(paid(c, "part"), [2_000, 3_000]);
    assert.deepEqual(paid(c, "whole"), [4_000], "told to both computers: never more than was owed");
    assert.deepEqual(paid(c, "undone"), [3_000], "a payment taken back on one computer does not return from the other");
    assert.deepEqual(paid(c, "deleted"), [1_000, 500], "a new payment keeps its debt");
    assert.equal(book(c).load().entries.find((e) => e.id === "t")!.mins, 60, "the newer change, whichever computer saves last");
    assert.equal(book(c).load().budgets[0]!.cents, 300);
  }
  assert.equal(await uploads(w, () => save(a, b, a, b)), 0);
});

/** One debt book on two computers with one account; every step takes a second unless said otherwise. */
async function debts(t: TestContext, ...cents: number[]) {
  let now = Date.parse("2026-12-26T10:00:00Z");
  const book = (c: Computer) => createRecords(c.file("records.json"), () => now), T = now;
  const kit = await two(t, (c) => book(c).save({ entries: cents.map((n, i) => ({ id: `d${i}`, kind: "debt" as const, on: "2026-12-20", at: T, text: "", who: "Ben", way: "to_me" as const, cents: n, currency: "USD" })), budgets: [], habits: [] }));
  const change = (c: Computer, id: string, how: (e: Entry) => void) => { now += 1_000; const s = book(c), b = s.load(); how(b.entries.find((x) => x.id === id)!); s.save(b); };
  return {
    ...kit, later: (ms: number) => { now += ms; },
    pay: (c: Computer, id: string, n: number) => change(c, id, (e) => { (e.paid ??= []).push({ on: "2026-12-26", cents: n, at: now }); }),
    takeBack: (c: Computer, id: string, n: number) => change(c, id, (e) => { e.paid = e.paid!.filter((p) => p.cents !== n); if (!e.paid.length) delete e.paid; }),
    is: (c: Computer, id: string) => { const e = book(c).load().entries.find((x) => x.id === id)!; return { paid: (e.paid ?? []).map((p) => p.cents), open: owes(e) }; },
  };
}

test("more written down on two computers than was owed: nothing is cut off, so a payment taken back leaves the other whole and does not return (E-2313)", async (t) => {
  const { w, a, b, pay, takeBack, is } = await debts(t, 4_000, 3_000);
  pay(a, "d0", 3_000); pay(b, "d0", 2_000);
  await save(a, b, a);
  for (const c of [a, b]) assert.deepEqual(is(c, "d0"), { paid: [3_000, 2_000], open: 0 }, "settled, never less than nothing");
  takeBack(a, "d0", 3_000);
  await save(a, b, a);
  for (const c of [a, b]) assert.deepEqual(is(c, "d0"), { paid: [2_000], open: 2_000 });
  // Taken back where the other computer's payment has not arrived yet.
  pay(b, "d1", 800); pay(a, "d1", 3_000);
  await save(a, b);
  takeBack(a, "d1", 3_000);
  await save(a, b, a);
  for (const c of [a, b]) assert.deepEqual(is(c, "d1"), { paid: [800], open: 2_200 });
  assert.equal(await uploads(w, () => save(a, b, a, b)), 0);
});

test("a part payment told to both computers before one knew of the other's is one payment; a second one is not (E-2313)", async (t) => {
  const { w, a, b, pay, later, is } = await debts(t, 4_000, 9_000, 9_000);
  pay(a, "d0", 2_000); later(4 * 60_000); pay(b, "d0", 2_000);
  pay(a, "d1", 1_000); pay(a, "d1", 1_000); pay(b, "d1", 1_000);
  pay(a, "d2", 1_000); later(3 * 3_600_000); pay(b, "d2", 1_000);
  await save(a, b, a);
  for (const c of [a, b]) {
    assert.deepEqual(is(c, "d0"), { paid: [2_000], open: 2_000 });
    assert.deepEqual(is(c, "d1"), { paid: [1_000, 1_000], open: 7_000 }, "he told one computer two of them");
    assert.deepEqual(is(c, "d2"), { paid: [1_000, 1_000], open: 7_000 }, "hours apart");
  }
  pay(b, "d0", 2_000);
  await save(b, a, b);
  for (const c of [a, b]) assert.deepEqual(is(c, "d0"), { paid: [2_000, 2_000], open: 0 }, "told where the first one was known already");
  assert.equal(await uploads(w, () => save(a, b, a, b)), 0);
});
