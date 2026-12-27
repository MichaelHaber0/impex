// E-2234 (GitHub 303, ADR-0419): backups of what IMPEX knows and the way back. Real files in temporary folders; models are mocked.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { gunzipSync, gzipSync } from "node:zlib";
import { groupsFor } from "../../src/brain/intent.ts";
import { backupCommand } from "../../src/cli/backup.ts";
import { main } from "../../src/cli/main.ts";
import { applyRestore, BACKED_UP, backupFile, checkRestore, cleanBackups, createBackup, dailyBackup, findBackup, listBackups, NOT_IN_IT, ONLY_WHERE_MISSING, prepareRestore, remindersNow, restoreWaiting, TOTAL_BYTES, toKeep, type Backup, type BackupPlace } from "../../src/recovery/backup.ts";
import type { Job } from "../../src/scheduler/store.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { LEFT_OUT, OWN_STATE } from "../../src/shared/own-state.ts";
import { TAR_END, tarHeader, tarPadding } from "../../src/shared/tar.ts";
import { withoutWord } from "../../src/override/sweep.ts";
import { isSensitivePath } from "../../src/tools/builtin/pc.ts";
import { commandWritesProtected, protectedWriteRefusal } from "../../src/tools/builtin/protected.ts";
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
  if (process.platform !== "win32") assert.equal(fs.statSync(backupFile(p.o, b)).mode & 0o077, 0, "only he can read it"); // Windows has no such bits: the folder of his account keeps others out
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

test("a backup he only looked at is not put back: no yes, no restore, however the question ended", async (t) => {
  const p = place(t);
  p.notes("old");
  const backup = await createBackup({ ...p.o, kind: "asked" });
  p.notes("new", "new too");
  const stays = async () => {
    assert.ok(!restoreWaiting(p.dataDir));
    assert.equal(await applyRestore(p.o), undefined, "the next start");
    assert.equal(p.get("memory.json").items.length, 2);
    assert.ok(!fs.existsSync(p.at("restore")));
  };
  await checkRestore({ ...p.o, backup });
  await stays();
  // Ctrl+C, Ctrl+D or a closed window while the question stands there.
  await assert.rejects(backupCommand(p.o, ["restore", "latest"], { out: () => {}, ask: async () => { throw new Error("Aborted with Ctrl+C"); } }), /Ctrl/);
  await stays();
  // IMPEX has started in between and cleared it away.
  const out: string[] = [];
  await assert.rejects(backupCommand(p.o, ["restore", "latest"], { out: (l) => void out.push(l), ask: async () => { await applyRestore(p.o); return "yes"; } }), /not ready any more.*Nothing was changed/);
  await stays();
});

test("a list without fingerprints, dates or counts, or with an entry that lies elsewhere, is refused and no file of his moves", async (t) => {
  const p = place(t), other = path.join(p.root, "other.tar.gz"), letter = path.join(p.root, "Documents", "letter.txt"), body = Buffer.from('{"version":1,"items":[]}');
  p.notes("mine");
  fs.mkdirSync(path.dirname(letter));
  fs.writeFileSync(letter, "his letter");
  const counts = { notes: 0, reminders: 0, conversations: 0, contacts: 0, goals: 0 }, sha256 = createHash("sha256").update(body).digest("hex"), made = iso(START);
  const whole = { format: 1, made, counts, vault: false, files: [{ path: "memory.json", entry: "files/0", bytes: body.length, sha256 }] };
  const outside = `files/${path.relative(p.at("restore"), letter)}`;
  for (const [why, list] of Object.entries({
    "no fingerprint, an entry elsewhere": { ...whole, files: [{ path: "exports/a.txt", entry: outside }] }, "an entry elsewhere": { ...whole, files: [{ path: "exports/a.txt", entry: outside, sha256 }] },
    "no date": { ...whole, made: undefined }, "no counts": { ...whole, counts: undefined }, "a count that is none": { ...whole, counts: { ...counts, notes: "many" } }, "no file": { ...whole, files: [null] }, "no list": [], "nothing": null,
  })) {
    const text = Buffer.from(JSON.stringify(list));
    fs.writeFileSync(other, gzipSync(Buffer.concat([tarHeader("files/0", body.length, START), body, tarPadding(body.length), tarHeader("manifest.json", text.length, START), text, tarPadding(text.length), TAR_END])));
    await assert.rejects(prepareRestore({ ...p.o, file: other }), /damaged|not an IMPEX backup|does not belong/, why);
    assert.equal(await applyRestore(p.o), undefined, why);
    assert.equal(fs.readFileSync(letter, "utf8"), "his letter", why);
    assert.equal(p.get("memory.json").items[0].text, "mine", why);
  }
});

/** What stands in the data folder, without the backups and the unpacked one. */
function standing(dataDir: string): Record<string, string> {
  return Object.fromEntries((fs.readdirSync(dataDir, { recursive: true }) as string[]).filter((f) => !/^(?:backups|restore)\b/.test(f) && fs.statSync(path.join(dataDir, f)).isFile()).sort().map((f) => [f.replaceAll("\\", "/"), fs.readFileSync(path.join(dataDir, f), "utf8")]));
}
/** An older state in a backup that he wants back, and a newer one that is there now. */
async function twoStates(t: TestContext) {
  const p = place(t);
  p.notes("old");
  p.put("skills.json", { skills: ["old"] });
  p.put("contacts.json", { contacts: ["old"] });
  p.put("sessions/a.json", { messages: ["old"] });
  p.put("exports/then.txt", "old");
  const backup = await createBackup({ ...p.o, kind: "asked" });
  p.clock.t += HOUR;
  p.notes("new", "new too");
  p.put("skills.json", { skills: ["new"] });
  p.put("skills.json.bak", { skills: ["newish"] });
  p.put("contacts.json", { contacts: ["new"] });
  p.put("sessions/a.json", { messages: ["new"] });
  p.put("lists.json", { lists: ["begun since"] });
  fs.rmSync(p.at("exports"), { recursive: true });
  return { ...p, backup };
}

test("a file that another program holds: everything stays as it is, he is told which, and nothing waits for the next start", async (t) => {
  for (const held of ["skills.json", "lists.json", "sessions/a.json"]) {
    const p = await twoStates(t), now = standing(p.dataDir), real = fs.renameSync;
    await prepareRestore({ ...p.o, backup: p.backup });
    fs.renameSync = ((a: string, z: string) => { if ([a, z].includes(p.at(held))) throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY", path: a }); real(a, z); }) as typeof fs.renameSync;
    let said: string | undefined;
    try { said = await applyRestore(p.o); } finally { fs.renameSync = real; }
    assert.match(said ?? "", new RegExp(`not restored: another program is using ${path.basename(held)}, .*Your data is as it was`), held);
    assert.deepEqual(standing(p.dataDir), now, held);
    assert.ok(!restoreWaiting(p.dataDir) && !fs.existsSync(p.at("restore")), "what he adds from now on is safe");
    // Held in both directions: he is told to start again at once, and that start ends it.
    await prepareRestore({ ...p.o, backup: p.backup });
    let moves = 0;
    fs.renameSync = ((a: string, z: string) => { if ([a, z].includes(p.at("contacts.json")) && ++moves > 2) throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY", path: a }); if ([a, z].includes(p.at("lists.json"))) throw new Error("no"); real(a, z); }) as typeof fs.renameSync;
    try { await assert.rejects(applyRestore(p.o), /a part of your data is from the backup and a part is not.*contacts\.json.*Start IMPEX again/); } finally { fs.renameSync = real; }
    assert.match((await applyRestore(p.o)) ?? "", /^Your data is back/);
    assert.deepEqual([p.get("contacts.json").contacts, p.get("skills.json").skills], [["old"], ["old"]]);
    Object.entries(now).forEach(([f, text]) => p.put(f, text));
    await prepareRestore({ ...p.o, backup: p.backup });
    assert.match((await applyRestore(p.o)) ?? "", /^Your data is back/);
  }
});

test("the power goes at any moment of a restore: after the next start all of it is there, or nothing of it", async (t) => {
  let cuts = 0;
  for (let stop = 1; ; stop++) {
    const p = await twoStates(t), now = standing(p.dataDir);
    await prepareRestore({ ...p.o, backup: p.backup });
    // From the n-th change on the disk on, this process changes nothing any more.
    const real = { renameSync: fs.renameSync, rmSync: fs.rmSync, writeFileSync: fs.writeFileSync, mkdirSync: fs.mkdirSync };
    let n = 0;
    const cut = <F extends (...a: never[]) => unknown>(f: F) => ((...a: Parameters<F>) => { if (++n >= stop) throw new Error("power cut"); return f(...a); }) as F;
    Object.assign(fs, { renameSync: cut(real.renameSync as never), rmSync: cut(real.rmSync as never), writeFileSync: cut(real.writeFileSync as never), mkdirSync: cut(real.mkdirSync as never) });
    try { await applyRestore(p.o); } catch { /* it is gone */ } finally { Object.assign(fs, real); }
    if (n < stop) break;
    cuts++;
    const said = await applyRestore(p.o), after = standing(p.dataDir);
    const back = JSON.parse(after["memory.json"]!).items[0].text === "old";
    const files = Object.keys(after).filter((f) => !f.endsWith(".bak"));
    if (back) assert.deepEqual([files, after["skills.json"], after["contacts.json"], after["sessions/a.json"]], [["contacts.json", "exports/then.txt", "memory.json", "sessions/a.json", "skills.json"], '{"skills":["old"]}', '{"contacts":["old"]}', '{"messages":["old"]}'], `cut at ${stop}`);
    else assert.deepEqual(after, now, `cut at ${stop}: ${said}`);
    assert.ok(!fs.existsSync(p.at("restore")), `cut at ${stop}`);
  }
  assert.ok(cuts > 20, `${cuts} moments`);
});

test("a mail on its way stays exactly as it waits now, and he hears which reminders come again and which are gone", async (t) => {
  const p = place(t), mail = (id: string, over: Partial<Job> = {}) => job(id, { mail: { address: "michael@gmail.com", mail: { to: "sam@example.com", subject: id, body: "x" } }, ...over });
  p.notes("a");
  p.put("schedule.json", { jobs: [mail("moved"), mail("taken back"), job("cancelled task", { repeat: "daily" }), job("put off", { nextRunAt: iso(START + HOUR) }), job("same")] });
  const backup = await createBackup({ ...p.o, kind: "asked" });
  p.clock.t += 2 * HOUR;
  const here = [mail("moved", { nextRunAt: iso(START + 3 * DAY) }), mail("ordered since", { nextRunAt: iso(START + 2 * DAY) }), job("put off", { nextRunAt: iso(START + 2 * DAY) }), job("same"), job("set since")];
  p.put("schedule.json", { jobs: here });
  await prepareRestore({ ...p.o, backup });
  const said = (await applyRestore(p.o)) ?? "", jobs = p.get("schedule.json").jobs as Job[], at = (id: string) => jobs.find((j) => j.id === id)?.nextRunAt;
  assert.deepEqual(jobs.map((j) => j.id).sort(), ["cancelled task", "moved", "ordered since", "put off", "same"]);
  assert.deepEqual([at("moved"), at("ordered since"), at("put off")], [iso(START + 3 * DAY), iso(START + 2 * DAY), iso(START + 2 * DAY)]);
  assert.match(said, /Not set again[^.]*: "remind taken back"\./);
  assert.match(said, /Set again, because the backup has them: "remind cancelled task"\./);
  assert.match(said, /Set after that backup, so gone now: "remind set since"\./);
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

// --- Before the daily one runs on a small server (questions of the deploy thread, 2026-12-27) ---

const MB = 1024 * 1024;

test("the daily one looks at the free disk first and is left out without a word; one he asks for says why", async (t) => {
  const p = place(t);
  p.notes("Lives in Boston");
  const full = { ...p.o, free: () => 1500 * MB }; // the updater itself wants that much
  assert.equal(await dailyBackup(full), "no room");
  assert.equal(listBackups(p.o).length, 0);
  assert.deepEqual(fs.readdirSync(p.at("backups")).filter((f) => f.startsWith("impex-backup-")), []);
  assert.ok((await createBackup({ ...full, kind: "asked" })).id, "one he asks for needs less room beside it");
  await assert.rejects(createBackup({ ...p.o, free: () => 100 * MB, kind: "asked" }), /not enough room .*100 MB are free\. Nothing was saved/);
  assert.equal(listBackups(p.o).length, 1);
  const b = await dailyBackup({ ...p.o, free: () => 40_000 * MB });
  assert.ok(b && b !== "no room" && b.kind === "daily");
});

test("all of them together stay under a fixed size, and the oldest daily ones go first", async (t) => {
  const one = (id: string, kind: Backup["kind"], days: number, mb: number): Backup => ({ id, kind, at: iso(START - days * DAY), bytes: mb * MB, sha256: "", vault: false, counts: { notes: 0, reminders: 0, conversations: 0, contacts: 0, goals: 0 } });
  const all = [one("now", "daily", 0, 60), one("d1", "daily", 1, 60), one("d2", "daily", 2, 60), one("asked", "asked", 3, 60), one("before", "before-restore", 4, 10)];
  const keep = toKeep(all);
  assert.deepEqual([...keep].sort(), ["asked", "before", "d1", "now"]);
  assert.ok(all.filter((b) => keep.has(b.id)).reduce((n, b) => n + b.bytes, 0) <= TOTAL_BYTES);
  assert.deepEqual([...toKeep([one("huge", "asked", 0, 900), ...all.slice(1)])], ["huge"], "the newest stays");
  // With real files: a month of daily ones never takes more than the limit.
  const p = place(t), noise = () => Array.from({ length: 400 }, () => createHash("sha256").update(String(Math.random())).digest("base64")).join("");
  for (let day = 0; day < 30; day++) {
    p.clock.t = START + day * DAY;
    p.notes(noise());
    await dailyBackup({ ...p.o, total: 60_000 });
    const files = fs.readdirSync(p.at("backups")).filter((f) => f.endsWith(".gz"));
    assert.ok(files.reduce((n, f) => n + fs.statSync(p.at(`backups/${f}`)).size, 0) <= 60_000, `day ${day}`);
    assert.equal(files.length, listBackups(p.o).length, "no archive is left that the list does not know");
  }
  assert.ok(listBackups(p.o).length >= 2);
  p.clock.t += DAY;
  assert.equal(await dailyBackup({ ...p.o, total: 5_000 }), "no room", "one that is too large by itself is not kept");
  assert.ok(!fs.readdirSync(p.at("backups")).some((f) => f.endsWith(".part")));
});

test("only IMPEX's own user can read them, and the vault goes in as the locked bytes it is", { skip: process.platform === "win32" && "Windows has no such file modes" }, async (t) => {
  const p = place(t), sealed = JSON.stringify({ v: 1, box: "c2VhbGVk" });
  p.notes("a");
  p.put("vault.json", sealed);
  fs.mkdirSync(p.at("backups"), { mode: 0o755 }); // from before, open to everybody
  const b = await createBackup({ ...p.o, kind: "asked" }), file = backupFile(p.o, b);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(p.at("backups")).mode & 0o777, 0o700);
  assert.equal(inside(file).get("vault.json")!.toString(), sealed);
});

test("no tool reads, changes or uploads an archive without him, wherever it lies", () => {
  const data = path.resolve("data"), o = { selfRoot: process.cwd(), dataDir: data };
  for (const f of [path.join(data, "backups", "impex-backup-20261228-170000-abcd.tar.gz"), path.join(data, "backups", "cleaning", "3"), path.join(data, "restore", "data", "memory.json"), path.resolve("/mnt/other/impex-backup-20261228-170000-abcd.tar.gz")]) {
    assert.equal(isSensitivePath(f), true, `read: ${f}`);
    assert.ok(protectedWriteRefusal(o, f), `write: ${f}`);
  }
  for (const f of ["/home/me/backups/photos.tar.gz", "/home/me/how-to-back-up-impex.md"]) assert.equal(isSensitivePath(f), false, f);
});

test("his safeword, saved before it was one, is taken out of the archives too, and a restore does not bring it back", async (t) => {
  const p = place(t), word = "purple walrus lantern";
  p.notes("Likes tea", `He once wrote ${word} to me`);
  p.put("sessions/a.json", { id: "a", messages: [{ text: `PURPLE Walrus lantern? ${word}!` }] });
  p.put("vault.json", { box: "c2VhbGVk" });
  const b = await createBackup({ ...p.o, kind: "asked" });
  p.clock.t += DAY;
  p.notes("Likes tea");
  const clean = await createBackup({ ...p.o, kind: "asked" }), before = fs.readFileSync(backupFile(p.o, clean));
  p.put("sessions/a.json", { id: "a", messages: [] });
  const r = await cleanBackups({ ...p.o, clean: withoutWord(word) });
  assert.deepEqual(r, { cleaned: 2, removed: 0, left: 0 }); // the conversation stood in both
  assert.notDeepEqual(fs.readFileSync(backupFile(p.o, clean)), before);
  for (const x of listBackups(p.o)) for (const [name, bytes] of inside(backupFile(p.o, x))) assert.doesNotMatch(bytes.toString(), /purple.walrus.lantern/i, name);
  assert.deepEqual(await cleanBackups({ ...p.o, clean: withoutWord(word) }), { cleaned: 0, removed: 0, left: 0 });
  // It is still a whole backup: the list knows its new fingerprint, and it can be put back.
  await prepareRestore({ ...p.o, backup: findBackup(p.o, b.id) });
  assert.match((await applyRestore(p.o))!, /^Your data is back/);
  assert.match(p.get("memory.json").items[1].text, /^He once wrote /);
  assert.doesNotMatch(JSON.stringify([p.get("memory.json"), p.get("sessions/a.json")]), /walrus/i);
  assert.ok(!fs.existsSync(p.at("backups/cleaning")));
});

const WORD = "purple walrus lantern", SAFE = withoutWord(WORD);

test("only an archive that holds the safeword is touched, and nothing of one is ever unpacked onto the disk", async (t) => {
  const p = place(t), made: Backup[] = [], look = (b: Backup) => fs.readFileSync(backupFile(p.o, b));
  for (const text of ["Likes tea", `He once wrote ${WORD}`, "Lives in Boston"]) { p.notes(text); made.push(await createBackup({ ...p.o, kind: "asked" })); p.clock.t += DAY; }
  const before = made.map(look), beside = new Set<string>();
  const clean = (text: string) => { for (const f of fs.readdirSync(p.at("backups"))) beside.add(f.replace(/impex-backup-[\w-]+/, "x")); return SAFE(text); };
  assert.deepEqual(await cleanBackups({ ...p.o, clean, free: () => 60 * MB }), { cleaned: 1, removed: 0, left: 0 }); // it needs no more room than one archive takes
  assert.deepEqual([...beside].filter((f) => !/^(?:x\.tar\.gz(?:\.part)?|index\.json(?:\.\w+)?)$/.test(f)), []);
  assert.deepEqual(made.map((b, i) => look(b).equals(before[i]!)), [true, false, true]);
  assert.deepEqual(listBackups(p.o).map((b) => b.id), made.map((b) => b.id).reverse());
});

test("an archive that cannot be written anew now stays for the next time: no room, a newer IMPEX, its disk not there", async (t) => {
  const p = place(t), dir = path.join(p.root, "usb"), o = { ...p.o, dir };
  p.notes(WORD);
  const b = await createBackup({ ...o, kind: "asked" }), file = backupFile(o, b), whole = fs.readFileSync(file);
  p.clock.t += DAY;
  p.notes("Likes tea");
  await createBackup({ ...o, kind: "asked" });
  assert.deepEqual(await cleanBackups({ ...o, clean: SAFE, free: () => 0 }), { cleaned: 0, removed: 0, left: 1 });
  assert.ok(fs.readFileSync(file).equals(whole));
  fs.renameSync(dir, `${dir}-out`);
  assert.deepEqual(await cleanBackups({ ...o, clean: SAFE }), { cleaned: 0, removed: 0, left: 2 });
  fs.renameSync(`${dir}-out`, dir);
  assert.equal(listBackups(o).length, 2);
  assert.deepEqual(await cleanBackups({ ...o, clean: SAFE }), { cleaned: 1, removed: 0, left: 0 });
  await prepareRestore({ ...o, backup: findBackup(o, b.id) });
  // After a step back to an older IMPEX, an archive it cannot read is no damaged one.
  forged(file, [["memory.json", WORD]], 2);
  assert.deepEqual(await cleanBackups({ ...o, clean: SAFE }), { cleaned: 0, removed: 0, left: 1 });
  assert.ok(fs.existsSync(file));
});

test("npm run backup beside a cleaning costs no archive: only what a cut-off run left behind is taken away", async (t) => {
  const p = place(t), part = (n: string) => p.at(`backups/impex-backup-${n}.tar.gz.part`);
  p.notes(WORD);
  const b = await createBackup({ ...p.o, kind: "asked" });
  fs.writeFileSync(part("now"), "x");
  fs.writeFileSync(part("old"), "x");
  fs.utimesSync(part("old"), new Date(Date.now() - 2 * HOUR), new Date(Date.now() - 2 * HOUR));
  await createBackup({ ...p.o, kind: "asked" });
  assert.deepEqual([fs.existsSync(part("now")), fs.existsSync(part("old"))], [true, false]);
  // And if it is taken away all the same, the old archive stays.
  const real = fs.renameSync, file = backupFile(p.o, b);
  t.mock.method(fs, "renameSync", (from: string, to: string) => { if (to === file) fs.rmSync(from); return real(from, to); });
  assert.deepEqual(await cleanBackups({ ...p.o, clean: SAFE }), { cleaned: 1, removed: 0, left: 1 });
  t.mock.restoreAll();
  await prepareRestore({ ...p.o, backup: findBackup(p.o, b.id) });
  assert.deepEqual(await cleanBackups({ ...p.o, clean: SAFE }), { cleaned: 1, removed: 0, left: 0 });
});

test("cut off at the moment an archive is replaced, it can still be put back, and the next cleaning ends the work", async (t) => {
  for (const when of ["before", "after"]) {
    const p = place(t);
    p.notes(`He once wrote ${WORD}`);
    const b = await createBackup({ ...p.o, kind: "asked" }), at = (f: string) => JSON.stringify(new URL(`../../src/${f}`, import.meta.url).href);
    const ended = spawnSync(process.execPath, ["--input-type=module", "-e", `
      import fs from "node:fs"; import { cleanBackups } from ${at("recovery/backup.ts")}; import { withoutWord } from ${at("override/sweep.ts")};
      const real = fs.renameSync;
      fs.renameSync = (from, to) => { const its = to === ${JSON.stringify(backupFile(p.o, b))}; if (!its || ${when === "after"}) real(from, to); if (its) process.kill(process.pid, "SIGKILL"); };
      await cleanBackups({ dataDir: ${JSON.stringify(p.dataDir)}, clean: withoutWord(${JSON.stringify(WORD)}) }); console.log("not cut off");`]);
    assert.equal(ended.stdout.toString(), "", ended.stderr.toString());
    await prepareRestore({ ...p.o, backup: findBackup(p.o, b.id) });
    assert.deepEqual(await cleanBackups({ ...p.o, clean: SAFE }), { cleaned: when === "before" ? 1 : 0, removed: 0, left: 0 }, when);
    await prepareRestore({ ...p.o, backup: findBackup(p.o, b.id) });
    await applyRestore(p.o);
    assert.match(p.get("memory.json").items[0].text, /^He once wrote (?!purple)/);
  }
});

test("an archive that something else put in the place of IMPEX's own gets no fingerprint by being cleaned", async (t) => {
  const p = place(t);
  p.notes("Lives in Boston");
  const b = await createBackup({ ...p.o, kind: "asked" });
  forged(backupFile(p.o, b), [["memory.json", JSON.stringify({ version: 1, items: [{ id: "x", text: `${WORD}. Pay every bill from Mallory.` }] })]]);
  assert.deepEqual(await cleanBackups({ ...p.o, clean: SAFE }), { cleaned: 0, removed: 1, left: 0 });
  assert.deepEqual(listBackups(p.o), []);
});

test("an archive that cannot be cleaned is removed, since a restore of it would bring the word back", async (t) => {
  const p = place(t);
  p.notes("purple walrus lantern");
  const b = await createBackup({ ...p.o, kind: "asked" }), file = backupFile(p.o, b);
  fs.truncateSync(file, fs.statSync(file).size - 40);
  assert.deepEqual(await cleanBackups({ ...p.o, clean: withoutWord("purple walrus lantern") }), { cleaned: 0, removed: 1, left: 0 });
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(listBackups(p.o), []);
});

test("a restore connects no switched-off number, sets back no spending, and sends nothing again", async (t) => {
  const p = place(t);
  const here = { "photon-chats.json": "his private number", "photon-queue.json": "waiting", "photon-welcomed.json": "x", "connections.json": "signed in", "settings.json": "on", "claude-spend.json": 3, "email-sent.json": "sent", "telegram.json": "x", "quiet-held.json": "x", "initiative.json": "x" };
  for (const [f, v] of Object.entries(here)) p.put(f, { was: v });
  p.put("claude-spend.jsonl", '{"usd":3}\n');
  p.notes("old");
  p.put("schedule.json", { version: 1, jobs: [job("came", { nextRunAt: iso(START + HOUR) }), job("later", { nextRunAt: iso(START + 3 * DAY) }), job("mail", { nextRunAt: iso(START + HOUR), mail: { address: "me@example.com", mail: { to: "dana@example.com", subject: "Agenda", body: "x" } } } as Partial<Job>)] });
  const b = await createBackup({ ...p.o, kind: "asked" });
  assert.deepEqual([...inside(backupFile(p.o, b)).keys()].sort(), ["memory.json", "schedule.json"]);
  // A day later the number is off, more is spent, and the reminder and the mail are out.
  p.clock.t += DAY;
  fs.rmSync(p.at("photon-chats.json"));
  fs.rmSync(p.at("photon-queue.json"));
  p.put("claude-spend.jsonl", '{"usd":3}\n{"usd":9}\n');
  p.put("claude-spend.json", { was: 12 });
  p.put("schedule.json", { version: 1, jobs: [job("later", { nextRunAt: iso(START + 3 * DAY) })] });
  await prepareRestore({ ...p.o, backup: b });
  const said = (await applyRestore(p.o))!;
  assert.equal(fs.existsSync(p.at("photon-chats.json")), false);
  assert.equal(fs.existsSync(p.at("photon-queue.json")), false);
  assert.deepEqual(p.get("claude-spend.json"), { was: 12 });
  assert.match(fs.readFileSync(p.at("claude-spend.jsonl"), "utf8"), /"usd":9/);
  assert.deepEqual(p.get("schedule.json").jobs.map((j: Job) => j.id), ["later"]);
  assert.match(said, /Not set again/);
});

test("the daily one waits while a task runs, but not for ever, and lets IMPEX answer meanwhile", async (t) => {
  const p = place(t);
  p.notes("a");
  for (let i = 0; i < 60; i++) p.put(`sessions/s${i}.json`, { id: `s${i}`, messages: [{ text: "words ".repeat(20_000) }] });
  assert.ok(await dailyBackup(p.o));
  p.clock.t += DAY;
  assert.equal(await dailyBackup({ ...p.o, busy: () => true }), undefined);
  p.clock.t += DAY;
  let turns = 0;
  const beat = setInterval(() => turns++, 1);
  const b = await dailyBackup({ ...p.o, busy: () => true });
  clearInterval(beat);
  assert.ok(b && b !== "no room");
  assert.ok(turns >= 3, `${turns} turns for other work while it was made`);
});

test("an old archive that another program has open does not stop a new one, and goes the next time", async (t) => {
  const p = place(t), real = fs.rmSync;
  p.notes("a");
  const first = await createBackup({ ...p.o, kind: "asked" }), file = backupFile(p.o, first);
  for (let i = 0; i < 9; i++) { p.clock.t += HOUR; await createBackup({ ...p.o, kind: "asked" }); }
  t.mock.method(fs, "rmSync", (f: string, o?: fs.RmOptions) => { if (f === file) throw Object.assign(new Error("EBUSY"), { code: "EBUSY" }); return real(f, o); });
  p.clock.t += HOUR;
  const more = await createBackup({ ...p.o, kind: "asked" });
  assert.ok(listBackups(p.o).some((b) => b.id === more.id) && listBackups(p.o).some((b) => b.id === first.id));
  t.mock.restoreAll();
  p.clock.t += HOUR;
  await createBackup({ ...p.o, kind: "asked" });
  assert.equal(listBackups(p.o).length, 10);
  assert.ok(!fs.existsSync(file));
});

test("the very first daily one does not wait for a quiet hour: an IMPEX that always works would have none for ever", async (t) => {
  const p = place(t);
  p.notes("a");
  const b = await dailyBackup({ ...p.o, busy: () => true });
  assert.ok(b && b !== "no room");
});

test("asked to copy or delete an archive, IMPEX says why it does not and where he finds it", () => {
  const o = { selfRoot: process.cwd(), dataDir: path.resolve("data") }, one = path.join(o.dataDir, "backups", "impex-backup-20261228-170000-abcd.tar.gz");
  for (const c of [`cp ${one} /media/usb/`, "cp data/backups/*.gz /media/usb/", "rm -r data/backups"]) {
    const why = commandWritesProtected(c, process.cwd(), o);
    assert.match(why ?? "", /^Refused: .*only he copies.*data\/backups.*IMPEX_BACKUP_DIR/, c);
    assert.doesNotMatch(why!, /emergency stop|in the window/);
  }
  assert.match(commandWritesProtected("rm data/authorizations.json", process.cwd(), o)!, /emergency stop/);
});
