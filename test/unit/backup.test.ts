// E-2234 (GitHub 303, ADR-0419): backups of what IMPEX knows and the way back. Real files in temporary folders; models are mocked.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { gunzipSync, gzipSync } from "node:zlib";
import { groupsFor } from "../../src/brain/intent.ts";
import { backupCommand } from "../../src/cli/backup.ts";
import { main } from "../../src/cli/main.ts";
import { applyRestore, BACKED_UP, backupFile, createBackup, dailyBackup, findBackup, listBackups, NOT_IN_IT, ONLY_WHERE_MISSING, prepareRestore, remindersNow, restoreWaiting, toKeep, type Backup, type BackupPlace } from "../../src/recovery/backup.ts";
import type { Job } from "../../src/scheduler/store.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { LEFT_OUT, OWN_STATE } from "../../src/shared/own-state.ts";
import { TAR_END, tarHeader, tarPadding } from "../../src/shared/tar.ts";
import { testApp } from "./helpers.ts";

process.env.IMPEX_TIMEZONE = "America/New_York";
const GROUPS = [{ name: "dashboard", description: "" }] as Parameters<typeof groupsFor>[1];
const START = Date.parse("2026-12-28T17:00:00Z"), HOUR = 3_600_000, DAY = 24 * HOUR;
const iso = (t: number) => new Date(t).toISOString();

const job = (id: string, over: Partial<Job> = {}): Job => ({ id, objective: `remind ${id}`, message: `remind ${id}`, nextRunAt: iso(START + DAY), repeat: "once", createdAt: iso(START), ...over }) as Job;

function place(t: TestContext) {
  const root = fs.mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "impex-backup-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const clock = { t: START }, dataDir = path.join(root, "data"), o: BackupPlace = { dataDir, now: () => clock.t };
  const at = (n: string) => path.join(dataDir, n);
  const put = (n: string, v: unknown) => { fs.mkdirSync(path.dirname(at(n)), { recursive: true }); fs.writeFileSync(at(n), typeof v === "string" ? v : JSON.stringify(v)); };
  const get = (n: string) => JSON.parse(fs.readFileSync(at(n), "utf8"));
  const notes = (...texts: string[]) => put("memory.json", { version: 1, items: texts.map((text, i) => ({ id: `n${i}`, text })) });
  return { root, clock, dataDir, o, at, put, get, notes };
}
/** Every file of an archive, by the name it has in the data folder. */
function inside(file: string): Map<string, Buffer> {
  const tar = gunzipSync(fs.readFileSync(file)), raw = new Map<string, Buffer>();
  for (let i = 0; tar[i]; ) {
    const name = tar.toString("latin1", i, i + 100).replace(/\0.*$/s, ""), size = Number.parseInt(tar.toString("latin1", i + 124, i + 135), 8);
    raw.set(name, tar.subarray(i + 512, i + 512 + size));
    i += 512 + Math.ceil(size / 512) * 512;
  }
  const list = JSON.parse(raw.get("manifest.json")!.toString("utf8")) as { files: Array<{ path: string; entry: string }> };
  return new Map(list.files.map((f) => [f.path, raw.get(f.entry)!]));
}
/** An archive as a stranger could make one. */
function forged(file: string, files: Array<[string, string]>, format = 1): void {
  const parts: Buffer[] = [], list: object[] = [];
  const add = (name: string, b: Buffer) => parts.push(tarHeader(name, b.length, START), b, tarPadding(b.length));
  files.forEach(([p, text], i) => { const b = Buffer.from(text); add(`files/${i}`, b); list.push({ path: p, entry: `files/${i}`, bytes: b.length, sha256: createHash("sha256").update(b).digest("hex") }); });
  add("manifest.json", Buffer.from(JSON.stringify({ format, made: iso(START), app: "", files: list, counts: { notes: 0, reminders: 0, conversations: 0, contacts: 0, goals: 0 }, vault: false })));
  fs.writeFileSync(file, gzipSync(Buffer.concat([...parts, TAR_END])));
}

test("a backup and the way back: notes, reminders, a goal and a conversation stand as they were, and what was there is kept", async (t) => {
  const p = place(t);
  p.notes("Lives in Boston", "Likes tea");
  p.put("schedule.json", { version: 1, jobs: [job("tomorrow")] });
  p.put("goals.json", { version: 1, goals: [{ id: "g1", status: "active" }, { id: "g2", status: "done" }] });
  p.put("sessions/a.json", { id: "a", messages: ["hello"] });
  p.put("sessions/_threads.json", { a: { title: "Old name" } });
  const b = await createBackup({ ...p.o, kind: "asked" });
  assert.deepEqual(b.counts, { notes: 2, reminders: 1, conversations: 1, contacts: 0, goals: 2 });
  assert.deepEqual(listBackups(p.o).map((x) => x.id), [b.id]);

  p.clock.t += HOUR;
  p.notes("Everything is wrong");
  p.put("memory.json.bak", "x");
  p.put("schedule.json", { version: 1, jobs: [] });
  p.put("lists.json", { lists: ["made later"] });
  p.put("sessions/a.json", { id: "a", messages: ["hello", "spoiled"] });
  p.put("sessions/b.json", { id: "b", messages: ["made later"] });
  p.put("sessions/_threads.json", { a: { title: "New name" }, b: { title: "Later" } });
  await prepareRestore({ ...p.o, backup: findBackup(p.o, "latest") });
  assert.equal(p.get("memory.json").items.length, 1, "nothing changes while IMPEX runs");
  assert.ok(restoreWaiting(p.dataDir));

  const said = await applyRestore(p.o);
  assert.match(said ?? "", /^Your data is back as it was on .*12:00.*Background goals wait/s);
  assert.deepEqual(p.get("memory.json").items.map((n: { text: string }) => n.text), ["Lives in Boston", "Likes tea"]);
  assert.deepEqual(p.get("schedule.json").jobs, [job("tomorrow")]);
  assert.deepEqual(p.get("goals.json").goals, [{ id: "g1", status: "active", paused: { at: iso(p.clock.t) } }, { id: "g2", status: "done" }], "a goal does not start working by itself");
  assert.deepEqual(p.get("sessions/a.json").messages, ["hello"]);
  assert.deepEqual(p.get("sessions/b.json").messages, ["made later"], "a conversation begun since stays");
  assert.deepEqual(p.get("sessions/_threads.json"), { a: { title: "Old name" }, b: { title: "Later" } });
  assert.ok(!fs.existsSync(p.at("lists.json")) && !fs.existsSync(p.at("memory.json.bak")) && !fs.existsSync(p.at("restore")));
  assert.equal(await applyRestore(p.o), undefined, "once");

  // And the restore itself can be taken back.
  const before = listBackups(p.o).find((x) => x.kind === "before-restore")!;
  assert.match(said!, new RegExp(before.id));
  await prepareRestore({ ...p.o, backup: before });
  await applyRestore(p.o);
  assert.equal(p.get("memory.json").items[0].text, "Everything is wrong");
  assert.ok(fs.existsSync(p.at("lists.json")));
});

test("no key, sign-in, permission, .env or browser profile is in a backup, and the vault only as the locked file it is", async (t) => {
  const p = place(t), SECRET = "sk-very-secret-value";
  p.notes("a note");
  for (const n of ["model-keys.json", "connections.json", "account.key", "pc-bridge.key", "safeword.json", "authorizations.json", "settings.json", "halt.json", "log.jsonl", "browser-profile/Default/Cookies", "sessions/x.json.tmp-3"]) p.put(n, SECRET);
  fs.writeFileSync(path.join(p.root, ".env"), SECRET);
  fs.symlinkSync(path.join(p.root, ".env"), p.at("contacts.json"));
  p.put("vault.json", { sealed: "locked bytes" });
  const b = await createBackup({ ...p.o, kind: "asked" }), all = inside(backupFile(p.o, b));
  assert.deepEqual([...all.keys()].sort(), ["memory.json", "vault.json"]);
  assert.ok(![...all.values()].some((v) => v.includes(SECRET)));
  assert.ok(b.vault);
  assert.equal(fs.statSync(backupFile(p.o, b)).mode & 0o077, 0, "only he can read it");
});

test("every file IMPEX keeps in its data folder is backed up or left out for a reason", () => {
  const names = [...OWN_STATE, ...Object.keys(LEFT_OUT)], inIt = new Set([...BACKED_UP, ...ONLY_WHERE_MISSING]);
  const why = (n: string) => NOT_IN_IT.filter(([, re]) => re.test(n)).length;
  assert.deepEqual(names.filter((n) => !inIt.has(n) && why(n) === 0), [], "in no list");
  assert.deepEqual(names.filter((n) => inIt.has(n) && why(n) > 0), [], "in both");
  assert.deepEqual([...inIt].filter((n) => !names.includes(n)), [], "backed up, but no file of IMPEX");
});

test("a damaged, cut off, foreign or newer backup is refused and nothing changes", async (t) => {
  const p = place(t);
  p.notes("mine");
  const b = await createBackup({ ...p.o, kind: "asked" }), file = backupFile(p.o, b), whole = fs.readFileSync(file);
  const refuses = async (what: { backup: Backup } | { file: string }, why: RegExp) => {
    await assert.rejects(prepareRestore({ ...p.o, ...what }), why);
    assert.equal(await applyRestore(p.o), undefined);
    assert.equal(p.get("memory.json").items[0].text, "mine");
  };
  const bad = Buffer.from(whole);
  bad[Math.floor(bad.length / 2)]! ^= 0xff;
  fs.writeFileSync(file, bad);
  await refuses({ backup: b }, /damaged/);
  const other = path.join(p.root, "other.tar.gz");
  fs.writeFileSync(other, whole.subarray(0, whole.length - 40));
  await refuses({ file: other }, /damaged|cut off/);
  fs.writeFileSync(other, "hello");
  await refuses({ file: other }, /damaged|not an IMPEX backup/i);
  for (const name of ["../.env", "sessions/../../.env", "/etc/passwd", "authorizations.json", "halt.json", "sessions/..", "sessions/a\\..\\b.json", "C:/x", "tools/evil.ts", "sessions/x.json.bak"]) {
    forged(other, [[name, "x"]]);
    await refuses({ file: other }, /does not belong/);
  }
  forged(other, [["memory.json", "{}"], ["Memory.json", "{}"]]);
  await refuses({ file: other }, /does not belong|damaged/);
  forged(other, [["memory.json", "{}"]], 2);
  await refuses({ file: other }, /newer IMPEX/);
});

test("files changed after they were checked are not put in place", async (t) => {
  const p = place(t);
  p.notes("mine");
  await prepareRestore({ ...p.o, backup: await createBackup({ ...p.o, kind: "asked" }) });
  p.put("restore/data/memory.json", { items: [{ text: "slipped in" }] });
  assert.match((await applyRestore(p.o)) ?? "", /not restored: .*changed since/);
  assert.equal(p.get("memory.json").items[0].text, "mine");
  assert.ok(!restoreWaiting(p.dataDir));
});

test("a restore that is cut off anywhere goes on at the next start and ends the same", async (t) => {
  for (let stop = 1; stop <= 12; stop++) {
    const p = place(t);
    p.notes("old");
    p.put("schedule.json", { version: 1, jobs: [job("a"), job("b", { nextRunAt: iso(START + HOUR) })] });
    p.put("goals.json", { goals: [{ id: "g", status: "active" }] });
    p.put("sessions/a.json", { messages: ["old"] });
    const b = await createBackup({ ...p.o, kind: "asked" });
    p.clock.t += 2 * HOUR;
    p.notes("new", "new too");
    p.put("schedule.json", { version: 1, jobs: [] });
    p.put("lists.json", {});
    await prepareRestore({ ...p.o, backup: b });
    // The power goes at the n-th file that is put in place under its name.
    const real = fs.renameSync;
    let n = 0;
    fs.renameSync = ((a: string, z: string) => { if (++n === stop) throw new Error("power cut"); real(a, z); }) as typeof fs.renameSync;
    let cut = false;
    try { const said = await applyRestore(p.o); cut = /power cut/.test(said ?? ""); } catch (e) { assert.match((e as Error).message, /power cut/); cut = true; } finally { fs.renameSync = real; }
    if (cut && !restoreWaiting(p.dataDir)) { assert.equal(p.get("memory.json").items.length, 2, "given up before anything was replaced"); continue; }
    if (cut) assert.match((await applyRestore(p.o)) ?? "", /^Your data is back/);
    assert.equal(p.get("memory.json").items[0].text, "old", `cut at ${stop}`);
    assert.deepEqual(p.get("schedule.json").jobs.map((j: Job) => j.id), ["a"], `cut at ${stop}`);
    assert.ok(p.get("goals.json").goals[0].paused, `cut at ${stop}`);
    assert.deepEqual(p.get("sessions/a.json").messages, ["old"]);
    assert.ok(!fs.existsSync(p.at("lists.json")));
    const kept = inside(backupFile(p.o, listBackups(p.o).filter((x) => x.kind === "before-restore").at(-1)!));
    assert.match(kept.get("memory.json")!.toString(), /new too/, "how it was before is whole");
  }
});

test("nothing goes off late and no mail goes out twice after a restore", () => {
  const now = START, mail = { to: "sam@example.com" } as never;
  const then = [
    job("past", { nextRunAt: iso(now - HOUR) }), job("ahead"), job("daily", { nextRunAt: iso(now - 3 * DAY + HOUR), repeat: "daily" }),
    job("cron", { nextRunAt: iso(now - DAY), cron: "0 9 * * *" }), job("sent", { mail }), job("waits", { mail }), job("again", { retryAt: iso(now + 1000) } as never),
  ];
  const { jobs, passed } = remindersNow(then, [job("waits", { mail })], now);
  assert.deepEqual(jobs.map((j) => j.id), ["ahead", "daily", "cron", "waits", "again"]);
  assert.deepEqual(passed, ["remind past", "remind sent"]);
  assert.ok(jobs.every((j) => Date.parse(j.nextRunAt) > now && !("retryAt" in j)));
  assert.equal(jobs[1]!.nextRunAt, iso(now + HOUR), "its own time of day");
});

test("a rule he gave since, a private file and a fuller vault are not lost by an older backup; on a new computer they come along", async (t) => {
  const p = place(t);
  p.notes("a");
  p.put("directives.json", { rules: ["old rule"] });
  p.put("vault.json", "old vault");
  const b = await createBackup({ ...p.o, kind: "asked" }), file = backupFile(p.o, b);
  p.put("directives.json", { rules: ["old rule", "never write to Bob"] });
  p.put("vault.json", "vault with more");
  await prepareRestore({ ...p.o, backup: b });
  await applyRestore(p.o);
  assert.equal(p.get("directives.json").rules.length, 2);
  assert.equal(fs.readFileSync(p.at("vault.json"), "utf8"), "vault with more");
  const fresh = place(t);
  fs.mkdirSync(fresh.dataDir, { recursive: true });
  await prepareRestore({ ...fresh.o, file });
  assert.match((await applyRestore(fresh.o)) ?? "", /^Your data is back/);
  assert.equal(fs.readFileSync(fresh.at("vault.json"), "utf8"), "old vault");
  assert.deepEqual(listBackups(fresh.o), [], "there was nothing to keep first");
});

test("one a day, and of the old ones the last seven and one a week for four weeks", async (t) => {
  const p = place(t);
  assert.equal(await dailyBackup(p.o), undefined, "nothing to back up yet");
  p.notes("a");
  const asked = await createBackup({ ...p.o, kind: "asked" });
  for (let d = 0; d < 60; d++) {
    p.clock.t = START + d * DAY;
    assert.ok(await dailyBackup(p.o));
    p.clock.t += 5 * HOUR;
    assert.equal(await dailyBackup(p.o), undefined, "today has one");
  }
  const daily = listBackups(p.o).filter((b) => b.kind === "daily").map((b) => Math.round((p.clock.t - Date.parse(b.at)) / DAY));
  assert.deepEqual(daily.slice(0, 7), [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(daily.length, 11);
  assert.ok(daily.at(-1)! >= 28 - 7 && daily.at(-1)! <= 42);
  assert.ok(listBackups(p.o).some((b) => b.id === asked.id), "one he asked for is not pushed out by daily ones");
  assert.equal(fs.readdirSync(p.at("backups")).filter((n) => n.endsWith(".gz")).length, 12, "the files of the others are gone");
  const many = Array.from({ length: 15 }, (_, i) => ({ id: `r${i}`, at: iso(START + i), kind: "before-restore" }) as Backup);
  assert.deepEqual([...toKeep(many)], ["r14", "r13", "r12"]);
});

test("a folder that cannot be written says so and leaves nothing behind", async (t) => {
  const p = place(t);
  p.notes("a");
  fs.writeFileSync(path.join(p.root, "a-file"), "");
  await assert.rejects(createBackup({ ...p.o, dir: path.join(p.root, "a-file"), kind: "asked" }), /No backup was made|may not write/);
  assert.deepEqual(listBackups(p.o), []);
  const dir = path.join(p.root, "other disk");
  const b = await createBackup({ ...p.o, dir, kind: "asked" });
  assert.deepEqual(fs.readdirSync(dir), [`impex-backup-${b.id}.tar.gz`]);
});

test("in chat: \"back up my data\" makes one; putting one back always asks, also when IMPEX may do everything", async () => {
  for (const s of ["back up my data", "make a backup of my data", "restore yesterday's backup", "restore my memory from the last backup", "what backups do you have? list your backups"]) assert.ok(groupsFor(s, GROUPS).includes("dashboard"), s);
  for (const s of ["back up a bit, what did you say?", "restore this old photo for me", "write a backup plan for the party"]) assert.ok(!groupsFor(s, GROUPS).includes("dashboard"), s);
  const t = testApp({ gemini: [], groq: [] }, { IMPEX_AUTONOMY: "full" });
  t.app.memory.add("Lives in Boston.", "fact", { source: "owner", confidence: "confirmed" });
  const session = t.app.orchestrator.createSession(), asked: string[] = [];
  let yes = false;
  /** His message, and the one call the model makes for it. */
  const say = async (text: string, input: object) => {
    const steps = [{ reply: "", stopReason: "tool_use" as const, toolCalls: [{ id: "c", name: "data_backup", input }] }, ...[1, 2, 3].map(() => ({ reply: "Okay." }))];
    for (const m of [t.gemini, t.groq]) { const left = (m as unknown as { steps: unknown[] }).steps; left.length = 0; left.push(...steps); }
    const r = await t.app.orchestrator.handle(session, text, { approve: async (q) => { asked.push(q.tool); return yes; } });
    return r.steps.find((x) => x.tool === "data_backup")!;
  };
  assert.equal((await say("back up my data", { action: "create" })).ok, true);
  assert.equal(listBackups(t.app.config).length, 1);
  assert.equal((await say("list my backups", { action: "list" })).ok, true);
  assert.deepEqual(asked, []);
  assert.equal((await say("restore my latest backup", { action: "restore", which: "latest" })).ok, false);
  assert.deepEqual(asked, ["data_backup"], "asked, and his no counts");
  assert.ok(!restoreWaiting(t.app.config.dataDir));
  yes = true;
  assert.equal((await say("restore my latest backup", { action: "restore", which: "latest" })).ok, true);
  assert.ok(restoreWaiting(t.app.config.dataDir));
  const run = (input: object) => t.app.tools.execute({ id: "x", name: "data_backup", input }, { signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch } as never);
  assert.match((await run({ action: "list" })).text, /made when asked.*1 note/);
  assert.match((await run({ action: "restore", which: "latest" })).text, /not done yet: .*next time it starts/);
  assert.match((await run({ action: "restore", which: "2020-01-01" })).text, /There is no backup "2020-01-01"\. There are: /);
  let note = "";
  t.app.setRestarter(async (n) => { note = n; return "soon"; });
  assert.match((await run({ action: "restore", which: "latest" })).text, /IMPEX restarts now/);
  assert.match(note, /put back the backup of/);
  t.app.close();
});

test("npm run backup: make, list, and restore only on a yes", async (t) => {
  const p = place(t), out: string[] = [], questions: string[] = [];
  const io = (answer: string) => ({ out: (l: string) => void out.push(l), ask: async (q: string) => { questions.push(q); return answer; } });
  p.notes("a");
  assert.equal(await backupCommand(p.o, [], io("")), 0);
  p.notes("b", "c");
  await backupCommand(p.o, ["list"], io(""));
  assert.match(out[1]!, /1 note/);
  await backupCommand(p.o, ["restore", "latest"], io("no"));
  assert.match(out.at(-1)!, /Nothing was changed/);
  assert.ok(!restoreWaiting(p.dataDir));
  assert.match(questions[0]!, /1 note.*replaces what IMPEX knows now/);
  await backupCommand(p.o, ["restore", "latest"], io("yes"));
  assert.match(out.at(-1)!, /^Your data is back/);
  assert.equal(p.get("memory.json").items.length, 1);
  assert.equal(await backupCommand(p.o, ["nonsense"], io("")), 1);
});

test("over the web address: the token is needed, a download is the file itself, and a restore needs confirm", async (t) => {
  const ta = testApp({});
  ta.app.memory.add("Lives in Boston.", "fact", { source: "owner", confidence: "confirmed" });
  const srv = await startHttpServer(ta.app, { token: "t".repeat(32), port: 0 });
  t.after(() => srv.close());
  const call = (route: string, method = "GET", body?: object, token = "t".repeat(32)) => fetch(`http://127.0.0.1:${srv.port}/v1/backups${route}`, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  assert.equal((await call("", "GET", undefined, "x")).status, 401);
  assert.equal((await call("", "POST", {}, "x")).status, 401);
  const made = await call("", "POST", {});
  assert.equal(made.status, 201);
  const id = ((await made.json()) as { backup: Backup }).backup.id;
  const file = await call(`/${id}`);
  const place = { dataDir: ta.app.config.dataDir };
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), fs.readFileSync(backupFile(place, { id })));
  assert.equal((await call(`/${id}/restore`, "POST", {})).status, 400);
  assert.equal((await call("/..%2F..%2Fmemory.json")).status, 404);
  assert.ok(!restoreWaiting(place.dataDir));
  assert.equal((await call(`/${id}/restore`, "POST", { confirm: true })).status, 200);
  assert.equal(((await (await call("")).json()) as { waiting: boolean }).waiting, true);
});

test("/backup inside IMPEX: a yes prepares the restore, and the next start puts it back before anything opens the data", async (t) => {
  const p = place(t), out: string[] = [];
  p.notes("a");
  const env = { IMPEX_DATA_DIR: p.dataDir, IMPEX_MCP_CONFIG: path.join(p.root, "none.json"), GROQ_API_KEY: "x" };
  const start = (...argv: string[]) => main(argv, { env, out: (l) => void out.push(l), err: (l) => void out.push(l) });
  assert.equal(await start("/backup"), 0);
  assert.match(out.join("\n"), /Backed up: 1 note/);
  p.notes("b", "c");
  assert.equal(await start("/backup", "restore", "latest"), 0);
  assert.match(out.join("\n"), /add --yes\.\nNothing was changed/);
  assert.equal(await start("/backup", "restore", "latest", "--yes"), 0);
  assert.match(out.at(-1)!, /the next time it starts/);
  assert.equal(p.get("memory.json").items.length, 2);
  assert.equal(await start("/backup", "list"), 0);
  assert.ok(out.some((l) => /^Your data is back as it was/.test(l)));
  assert.match(out.at(-1)!, /before a restore.*: 2 notes.*\n.*made when asked.*: 1 note/);
  assert.equal(p.get("memory.json").items.length, 1);
});
