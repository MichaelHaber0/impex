// S-06: setup chores IMPEX finds and fixes itself: a setting written twice in .env, the data folder in a synced folder,
// passwords and keys left in old records (E-10). Temp folders only; no real .env or data folder is read.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";
import { redactRecord } from "../../src/shared/logger.ts";
import { cleanRecord, recordFiles, scrubCredentials, secretValues } from "../../src/setup/credentials.ts";
import { findChores, fixChore } from "../../src/setup/chores.ts";
import { MOVE_REQUEST, localDataDir, readMoveRecord, readMoveRequest } from "../../src/setup/data-folder.ts";
import { buildStatus } from "../../src/setup/status.ts";
import { checkSetup, fixesAsked } from "../../src/cli/doctor.ts";
import { loadConfig } from "../../src/config/index.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { testApp } from "./helpers.ts";

const redact = (t: string) => redactRecord(t, ["CONFIGURED-SECRET-VALUE-123"]);
const tmp = (name = "impex-chores-") => fs.mkdtempSync(path.join(os.tmpdir(), name));

/** A data folder whose old records hold credentials, the way they were written before records were redacted. */
function records() {
  const dataDir = tmp();
  const said = JSON.stringify({ id: "t1", request: "log in, my password is Hunter2024! and go", steps: [{ tool: "server_shell", input: JSON.stringify({ command: "export AWS_SECRET_ACCESS_KEY=abcd1234EFGH5678ijkl" }) }] });
  const quoted = JSON.stringify({ id: "t2", request: 'the password: "Quoted99!" ok' }); // an escaped quote inside JSON
  const clean = JSON.stringify({ id: "t3", request: "the password is wrong, try again" });
  fs.writeFileSync(path.join(dataDir, "tasks.jsonl"), `${said}\n${quoted}\n${clean}\nnot json, key CONFIGURED-SECRET-VALUE-123\n`);
  fs.mkdirSync(path.join(dataDir, "sessions", "deleted"), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "sessions", "abc.json"), JSON.stringify({ id: "abc", messages: [{ role: "user", content: "use gsk_abcdefghijklmnopqrstuvwxyz0123456789 for groq" }] }));
  fs.writeFileSync(path.join(dataDir, "sessions", "deleted", "old.json"), JSON.stringify({ id: "old", messages: [{ role: "user", content: "hello" }] }));
  fs.writeFileSync(path.join(dataDir, "memory.json"), JSON.stringify({ version: 1, items: [{ id: "m1", text: "Michael's pwd = Sunshine#77" }] }, null, 2));
  fs.writeFileSync(path.join(dataDir, "settings.json"), JSON.stringify({ password: "NotARecord1!" })); // settings are not records
  return { dataDir, clean };
}

test("old records: a dry run counts what it would remove and changes nothing", async () => {
  const { dataDir } = records();
  const before = fs.readFileSync(path.join(dataDir, "tasks.jsonl"), "utf8");
  assert.deepEqual(recordFiles(dataDir).map((f) => path.relative(dataDir, f)).sort(), ["memory.json", path.join("sessions", "abc.json"), path.join("sessions", "deleted", "old.json"), "tasks.jsonl"].sort());
  const r = await scrubCredentials(dataDir, redact);
  assert.deepEqual(r.files.map((f) => [f.file, f.changed]).sort(), [["memory.json", 1], [path.join("sessions", "abc.json"), 1], ["tasks.jsonl", 3]]);
  assert.equal(r.changed, 5);
  assert.equal(fs.readFileSync(path.join(dataDir, "tasks.jsonl"), "utf8"), before);
  assert.equal(JSON.stringify(r).includes("Hunter2024"), false); // the report names files and counts, never what it found
});

test("old records: applying removes every credential, keeps the JSON valid, leaves other lines byte for byte and keeps no copy", async () => {
  const { dataDir, clean } = records();
  const r = await scrubCredentials(dataDir, redact, { apply: true });
  assert.equal(r.changed, 5);
  const all = fs.readdirSync(dataDir, { recursive: true }).map(String);
  assert.deepEqual(all.filter((n) => /tmp|bak|backup/.test(n)), []);
  const tasks = fs.readFileSync(path.join(dataDir, "tasks.jsonl"), "utf8").split("\n");
  for (const secret of ["Hunter2024", "abcd1234EFGH5678ijkl", "Quoted99", "CONFIGURED-SECRET-VALUE-123"]) assert.equal(tasks.join("\n").includes(secret), false, secret);
  assert.doesNotThrow(() => JSON.parse(tasks[0]!));
  assert.doesNotThrow(() => JSON.parse(tasks[1]!)); // an escaped quote did not break the line
  assert.equal(JSON.parse(JSON.parse(tasks[0]!).steps[0].input).command, "export AWS_SECRET_ACCESS_KEY=[REDACTED]"); // JSON inside JSON stays JSON
  assert.equal(tasks[2], clean);
  assert.equal(tasks[3], "not json, key [REDACTED]");
  const memory = fs.readFileSync(path.join(dataDir, "memory.json"), "utf8");
  assert.match(memory, /^\{\n {2}"version"/); // pretty printing kept
  assert.equal(memory.includes("Sunshine"), false);
  assert.equal(fs.readFileSync(path.join(dataDir, "sessions", "abc.json"), "utf8").includes("gsk_"), false);
  assert.match(fs.readFileSync(path.join(dataDir, "settings.json"), "utf8"), /NotARecord1!/);
  assert.equal((await scrubCredentials(dataDir, redact)).changed, 0); // a second look finds nothing
});

test("why records are parsed first: redacting the raw line can cut an escape in half and break the JSON", async () => {
  const line = JSON.stringify({ request: 'password: Secret12\\" ok' }); // a backslash, then a quote, after the password
  assert.throws(() => JSON.parse(redact(line))); // the logger's own text redaction, run over the stored line
  const r = await cleanRecord(`${line}\n`, "jsonl", redact);
  assert.equal(JSON.parse(r.text.trim()).request, 'password: [REDACTED]" ok');
});

test("the secrets IMPEX is configured with are cleaned too", () => {
  const config = loadConfig({ IMPEX_API_TOKEN: "t".repeat(32), GROQ_API_KEY: "gsk_SECRET_KEY_VALUE", TELEGRAM_BOT_TOKEN: "123:BOTSECRETVALUE", IMPEX_DATA_DIR: tmp() });
  const values = secretValues(config);
  for (const v of ["t".repeat(32), "gsk_SECRET_KEY_VALUE", "123:BOTSECRETVALUE"]) assert.ok(values.includes(v), v);
});

test(".env written twice: the chore names the setting and its lines, never a value; the fix is a dry run until applied", async () => {
  const dir = tmp();
  const envFile = path.join(dir, ".env");
  fs.writeFileSync(envFile, "IMPEX_API_TOKEN=old-token-value\r\nGROQ_API_KEY=gsk_one\r\nIMPEX_API_TOKEN=new-token-value\r\n");
  const before = fs.readFileSync(envFile);
  const chores = findChores({ envFile, dataDir: path.join(dir, "data") });
  assert.equal(chores.length, 1);
  assert.equal(chores[0]!.title, "IMPEX_API_TOKEN is written twice in .env");
  assert.match(chores[0]!.detail, /lines 1, 3/);
  assert.equal(JSON.stringify(chores).includes("token-value"), false);
  const dry = await fixChore("env-duplicates", { envFile, dataDir: path.join(dir, "data"), apply: false, redact });
  assert.deepEqual([dry.ok, dry.changed], [true, false]);
  assert.deepEqual(fs.readFileSync(envFile), before);
  const done = await fixChore("env-duplicates", { envFile, dataDir: path.join(dir, "data"), apply: true, redact, now: () => new Date("2026-12-04T21:00:00Z") });
  assert.deepEqual([done.ok, done.changed], [true, true]);
  assert.equal(fs.readFileSync(envFile, "utf8"), "GROQ_API_KEY=gsk_one\r\nIMPEX_API_TOKEN=new-token-value\r\n");
  assert.deepEqual(parseEnv(fs.readFileSync(envFile, "utf8")), parseEnv(before.toString("utf8"))); // IMPEX reads the same settings
  assert.deepEqual(fs.readFileSync(path.join(dir, ".env.backup-20261204-210000")), before);
  assert.deepEqual(findChores({ envFile, dataDir: path.join(dir, "data") }), []);
});

test("the data folder in OneDrive: the status page prepares the move and an explicit restart switches folders", async () => {
  const root = tmp();
  const dataDir = path.join(root, "OneDrive", "Desktop", "impex-core", "data");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, "memory.json"), "{}");
  const envFile = path.join(root, "OneDrive", "Desktop", "impex-core", ".env");
  fs.writeFileSync(envFile, "IMPEX_API_TOKEN=abc\n");
  const where = { platform: process.platform, home: path.join(root, "home"), env: { XDG_DATA_HOME: path.join(root, "local"), LOCALAPPDATA: path.join(root, "local") } };
  const to = localDataDir(where);
  const ctx = { envFile, dataDir, ...where };
  const [found] = findChores(ctx);
  assert.equal(found?.title, "IMPEX's data folder is inside OneDrive");
  assert.equal(found?.action, "Move it off OneDrive");
  // With saved passwords still in the records, removing them comes first, so the copy left behind is clean too.
  const both = findChores({ ...ctx, credentials: { files: [{ file: "tasks.jsonl", changed: 1 }], changed: 1, busy: [] } });
  assert.deepEqual(both.map((c) => c.id), ["old-credentials", "data-folder"]);
  assert.match(both[1]!.detail, /Remove the saved passwords above first/);
  // Dry run first: nothing copied.
  assert.equal((await fixChore("data-folder", { ...ctx, apply: false, redact })).changed, false);
  assert.equal(fs.existsSync(to), false);
  // The running app only prepares the copy. The next explicit restart switches folders.
  const pressed = await fixChore("data-folder", { ...ctx, apply: true, redact, running: true });
  assert.deepEqual([pressed.ok, pressed.changed], [true, true]);
  assert.match(pressed.message, /the next time an operator restarts it/);
  const again = await fixChore("data-folder", { ...ctx, apply: true, redact, running: true });
  assert.deepEqual([again.ok, again.changed], [true, false]);
  assert.equal(readMoveRequest(dataDir)?.state, "copied");
  assert.equal(parseEnv(fs.readFileSync(envFile, "utf8")).IMPEX_DATA_DIR, undefined);
  assert.match(findChores(ctx)[0]!.title, /IMPEX switches when it next starts/);
  // A failed copy is shown as broken with "Try again".
  fs.writeFileSync(path.join(dataDir, MOVE_REQUEST), JSON.stringify({ ...readMoveRequest(dataDir), state: "failed", failed: "Disk full." }));
  const failed = findChores(ctx)[0]!;
  assert.equal(failed.level, "fail");
  assert.equal(failed.action, "Try again");
  const status = buildStatus({
    config: loadConfig({ IMPEX_API_TOKEN: "t".repeat(32), IMPEX_DATA_DIR: dataDir }), platform: "win32", nodeVersion: "24.1.0", providers: [], models: [],
    autonomy: "auto", pcControl: false, gmail: false, voice: { transcribe: false, speech: null, problem: null }, channels: [], dataWritable: true, chores: [failed], dataSynced: "OneDrive",
  });
  assert.match(status.items.find((i) => i.id === "data")!.detail, /which OneDrive also uploads/); // no longer "nothing is sent anywhere"
  const row = status.items.find((i) => i.group === "Housekeeping")!;
  assert.equal(row.state, "broken");
  assert.deepEqual(row.fix?.action, { id: "data-folder", label: "Try again" });
  assert.notEqual(status.next?.why, row.title); // a chore never takes over the "next step" from a missing key
});

test("doctor: chores appear as findings with the command that does them; --fix names chores, --apply is separate", () => {
  const config = loadConfig({ IMPEX_API_TOKEN: "t".repeat(32), IMPEX_DATA_DIR: tmp() });
  const f = checkSetup(config, { chores: [{ id: "env-duplicates", level: "warn", title: "IMPEX_API_TOKEN is written twice in .env", detail: "IMPEX uses the last line.", action: "Remove the repeated lines" }] });
  const line = f.find((x) => x.id === "env-duplicates")!;
  assert.equal(line.level, "warn");
  assert.match(line.detail ?? "", /npm run doctor -- --fix=env-duplicates --apply/);
  assert.equal(fixesAsked(["node", "doctor.ts"]), undefined);
  assert.deepEqual(fixesAsked(["node", "doctor.ts", "--fix"]), ["env-duplicates", "old-credentials", "data-folder"]); // credentials go before a move
  assert.deepEqual(fixesAsked(["node", "doctor.ts", "--fix=old-credentials"]), ["old-credentials"]);
  assert.throws(() => fixesAsked(["node", "doctor.ts", "--fix=everything"]), /Unknown fix/);
});

test("the window's fix button: token required, known chores only, and nothing changes without apply", async (t) => {
  const { app } = testApp({});
  const srv = await startHttpServer(app, { token: "t".repeat(32), port: 0 });
  t.after(() => srv.close());
  const url = `http://127.0.0.1:${srv.port}/v1/status/fix`;
  const post = (body: unknown, auth = true) => fetch(url, { method: "POST", headers: { "content-type": "application/json", ...(auth ? { authorization: `Bearer ${"t".repeat(32)}` } : {}) }, body: JSON.stringify(body) });
  assert.equal((await post({ id: "env-duplicates", apply: true }, false)).status, 401);
  assert.equal((await post({ id: "rm-rf" })).status, 400);
  const none = await post({ id: "env-duplicates", apply: true });
  assert.equal(none.status, 409); // this test process loaded no .env, so there is nothing to change
  assert.match(((await none.json()) as { error: string }).error, /did not read a \.env/);
  const scan = await post({ id: "old-credentials" });
  assert.equal(scan.status, 200);
  assert.equal(((await scan.json()) as { changed: boolean }).changed, false);
  assert.equal(readMoveRecord(app.config.dataDir), undefined);
});
