// Taking the safeword out of what IMPEX saved before it was the safeword (ADR-0404): conversations, notes, logs, backups, databases.
// Made-up data in a temporary folder.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { sweepWord } from "../../src/override/sweep.ts";

const WORD = "Blue7Canoe!";
const PHRASE = "Don't rock Grandpa's boat";
const secret = /blue7canoe/i;

function folder(files: Record<string, string | Buffer>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-sweep-"));
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), content);
  }
  const read = (name: string) => fs.readFileSync(path.join(dir, name), "utf8");
  return { dir, read };
}

test("it goes out of conversations, notes, line logs and backup copies, wherever they lie, and the files stay readable", async () => {
  const session = { id: "s1", title: "Blue7Canoe! open up", messages: [{ role: "user", text: "ok:\nBlue7Canoe!\nnow go" }, { role: "assistant", text: "You said \"blue7canoe\"." }] };
  const { dir, read } = folder({
    "sessions/s1.json": JSON.stringify(session),
    "sessions/archive/s1-1.json": JSON.stringify(session, null, 2),
    "memory.json": JSON.stringify({ items: [{ id: "a", text: "His safeword is Blue7Canoe" }, { id: "b", text: "likes tea" }] }),
    "memory.json.bak": JSON.stringify({ items: [{ id: "a", text: "His safeword is Blue7Canoe" }] }),
    "tasks.jsonl": `${JSON.stringify({ task: "hello" })}\n${JSON.stringify({ task: "BLUE7CANOE. delete it" })}\n`,
    "contacts.json": JSON.stringify({ contacts: [{ id: "c", name: "Anna" }] }),
  });
  const before = fs.statSync(path.join(dir, "contacts.json")).mtimeMs;
  const r = await sweepWord({ dir, word: WORD });
  assert.deepEqual(r, { places: 9, files: 5, common: false });
  for (const f of ["sessions/s1.json", "sessions/archive/s1-1.json", "memory.json", "memory.json.bak", "tasks.jsonl"]) assert.doesNotMatch(read(f), secret, f);
  const kept = JSON.parse(read("sessions/s1.json")) as typeof session;
  assert.equal(kept.messages[0]!.text, "ok:\n[safeword]!\nnow go");
  assert.equal((JSON.parse(read("memory.json")) as { items: Array<{ text: string }> }).items[1]!.text, "likes tea");
  assert.equal(read("tasks.jsonl").trim().split("\n").map((l) => JSON.parse(l) as unknown).length, 2);
  assert.equal(fs.statSync(path.join(dir, "contacts.json")).mtimeMs, before, "a file without it is not touched");
});

test("however the phone wrote it, and never inside a longer word", async () => {
  const { dir, read } = folder({
    "a.json": JSON.stringify(["don’t rock grandpa’s boat", "Don't  rock\nGrandpa's boat!", "DON'T ROCK GRANDPA'S BOAT"]),
    "b.json": JSON.stringify(["don't rock grandpa's boats", "Blue7Canoes"]),
  });
  const r = await sweepWord({ dir, word: PHRASE });
  assert.equal(r.places, 3);
  assert.equal(read("a.json"), JSON.stringify(["[safeword]", "[safeword]!", "[safeword]"]));
  assert.equal((await sweepWord({ dir, word: WORD })).places, 0);
});

test("the vault, IMPEX's own safeword files, other people's data and files that are no text stay as they are", async () => {
  const picture = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]), Buffer.from("Blue7Canoe")]);
  const { dir, read } = folder({ "vault.json": "Blue7Canoe", "vault.json.sealed": "Blue7Canoe", "safeword-audit.jsonl": "Blue7Canoe", "public/notes.json": "Blue7Canoe", "connections.json": "Blue7Canoe", "screenshots/a.png": picture });
  const r = await sweepWord({ dir, word: WORD });
  assert.deepEqual(r, { places: 0, files: 0, common: false });
  for (const f of ["vault.json", "vault.json.sealed", "safeword-audit.jsonl", "public/notes.json", "connections.json"]) assert.equal(read(f), "Blue7Canoe", f);
});

test("the text in a database goes too", async () => {
  const { dir } = folder({});
  const file = path.join(dir, "photon-receipts.sqlite");
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE photon_outbox (key TEXT PRIMARY KEY, preview TEXT, attempts INTEGER); CREATE TABLE plain (id TEXT PRIMARY KEY, note TEXT) WITHOUT ROWID;");
  db.prepare("INSERT INTO photon_outbox VALUES (?, ?, ?)").run("k1", "Got it, your safeword is Blue7Canoe!", 1);
  db.prepare("INSERT INTO photon_outbox VALUES (?, ?, ?)").run("k2", "Good morning", 2);
  db.prepare("INSERT INTO plain VALUES (?, ?)").run("x", "Blue7Canoe");
  db.close();
  const r = await sweepWord({ dir, word: WORD });
  assert.equal(r.places, 2);
  const after = new DatabaseSync(file);
  assert.deepEqual(after.prepare("SELECT preview FROM photon_outbox ORDER BY key").all().map((x) => x.preview), ["Got it, your safeword is [safeword]!", "Good morning"]);
  assert.equal(after.prepare("SELECT note FROM plain").get()!.note, "[safeword]");
  after.close();
});

test("later it looks only at what changed since", async () => {
  const { dir, read } = folder({ "old.json": "Blue7Canoe", "new.json": "Blue7Canoe" });
  const then = Date.now() - 3_600_000;
  fs.utimesSync(path.join(dir, "old.json"), then / 1000, then / 1000);
  const r = await sweepWord({ dir, word: WORD, since: then + 60_000 });
  assert.equal(r.files, 1);
  assert.equal(read("old.json"), "Blue7Canoe");
  assert.equal(read("new.json"), "[safeword]");
});

test("a plain word that he uses all the time is left alone, and that is said; a real one goes however often it was tried", async () => {
  const often = (w: string) => JSON.stringify(Array.from({ length: 40 }, () => `some ${w} again`));
  const plain = folder({ "a.json": often("umbrella") });
  assert.deepEqual(await sweepWord({ dir: plain.dir, word: "umbrella" }), { places: 40, files: 1, common: true });
  assert.equal(plain.read("a.json"), often("umbrella"));
  const real = folder({ "a.json": often(WORD) });
  assert.deepEqual(await sweepWord({ dir: real.dir, word: WORD }), { places: 40, files: 1, common: false });
  assert.doesNotMatch(real.read("a.json"), secret);
});

test("a big log is looked through in pieces, also where the word lies across two of them", async () => {
  const line = `${JSON.stringify({ task: "x".repeat(200) })}\n`;
  const half = line.repeat(Math.ceil((4 * 1024 * 1024) / line.length));
  const filler = half.slice(0, 4 * 1024 * 1024 - 5);
  const { dir, read } = folder({ "tasks.jsonl": `${filler} Blue7Canoe ${half}` });
  const r = await sweepWord({ dir, word: WORD });
  assert.equal(r.places, 1);
  assert.equal(read("tasks.jsonl").length, filler.length + half.length + " [safeword] ".length);
});

test("a file keeps its permissions, and one that cannot be read does not stop the rest", { skip: process.platform === "win32" }, async () => {
  const { dir, read } = folder({ "a.sqlite": "Blue7Canoe, and no database at all", "y.json": "Blue7Canoe", "z.json": "Blue7Canoe" });
  fs.chmodSync(path.join(dir, "y.json"), 0o600);
  fs.chmodSync(path.join(dir, "z.json"), 0o640);
  const warned: string[] = [];
  const r = await sweepWord({ dir, word: WORD, warn: (detail) => { warned.push(detail); } });
  assert.equal(r.places, 2);
  assert.equal(read("z.json"), "[safeword]");
  assert.deepEqual(["y.json", "z.json"].map((f) => fs.statSync(path.join(dir, f)).mode & 0o777), [0o600, 0o640]);
  assert.match(warned.join(), /^a\.sqlite: /);
});

test("no folder yet is no error", async () => {
  assert.deepEqual(await sweepWord({ dir: path.join(os.tmpdir(), "impex-sweep-none-here"), word: WORD }), { places: 0, files: 0, common: false });
});
