// S-06: the data folder inside OneDrive, Dropbox or iCloud is found and moved to the local app-data folder, in two
// steps (copy while IMPEX runs, switch on the next start) so nothing written meanwhile is lost. Temp folders only.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";
import {
  MOVED_NOTE, MOVE_RECORD, MOVE_REQUEST, TARGET_MARK, finishDataMove, finishPendingDataMove, localDataDir, planDataMove, prepareDataMove,
  readMoveRecord, readMoveRequest, syncServiceOf,
} from "../../src/setup/data-folder.ts";

const win = { platform: "win32" as const, home: "C:\\Users\\Mike", env: { OneDrive: "C:\\Users\\Mike\\OneDrive", LOCALAPPDATA: "C:\\Users\\Mike\\AppData\\Local" } };

test("a synced folder is recognised on Windows, macOS and by its folder name; a local one is not", () => {
  assert.equal(syncServiceOf("C:\\Users\\Mike\\OneDrive\\Desktop\\impex-core\\data", win), "OneDrive");
  assert.equal(syncServiceOf("c:\\users\\mike\\onedrive\\desktop\\impex-core\\data", win), "OneDrive"); // Windows paths ignore case
  assert.equal(syncServiceOf("D:\\Work\\OneDrive - Contoso\\impex\\data", { ...win, env: {} }), "OneDrive");
  assert.equal(syncServiceOf("C:\\Users\\Mike\\Dropbox (Personal)\\impex\\data", { ...win, env: {} }), "Dropbox");
  assert.equal(syncServiceOf("C:\\Users\\Mike\\iCloudDrive\\impex\\data", { ...win, env: {} }), "iCloud");
  assert.equal(syncServiceOf("G:\\My Drive\\impex\\data", { ...win, env: {} }), "Google Drive");
  const mac = { platform: "darwin" as const, home: "/Users/mike", env: {} };
  assert.equal(syncServiceOf("/Users/mike/Library/CloudStorage/OneDrive-Personal/impex/data", mac), "OneDrive");
  assert.equal(syncServiceOf("/Users/mike/Library/Mobile Documents/com~apple~CloudDocs/impex/data", mac), "iCloud");
  assert.equal(syncServiceOf("/Users/mike/Library/CloudStorage/GoogleDrive-someone/impex/data", mac), "Google Drive");
  assert.equal(syncServiceOf("C:\\Users\\Mike\\impex-core\\data", win), undefined);
  assert.equal(syncServiceOf("C:\\Users\\Mike\\OneDriveBackupTool\\data", { ...win, env: {} }), undefined); // a name that only starts like one
  assert.equal(syncServiceOf("/home/ubuntu/impex/data", { platform: "linux", home: "/home/ubuntu", env: {} }), undefined);
});

test("the new place is the computer's own app-data folder", () => {
  assert.equal(localDataDir(win), "C:\\Users\\Mike\\AppData\\Local\\IMPEX\\data");
  assert.equal(localDataDir({ platform: "win32", home: "C:\\Users\\Mike", env: {} }), "C:\\Users\\Mike\\AppData\\Local\\IMPEX\\data");
  assert.equal(localDataDir({ platform: "darwin", home: "/Users/mike", env: {} }), "/Users/mike/Library/Application Support/IMPEX/data");
  assert.equal(localDataDir({ platform: "linux", home: "/home/u", env: {} }), "/home/u/.local/share/impex/data");
  assert.equal(localDataDir({ platform: "linux", home: "/home/u", env: { XDG_DATA_HOME: "/srv/xdg" } }), "/srv/xdg/impex/data");
});

/** A data folder inside a folder called OneDrive, and an XDG data home for the new place. */
function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "impex-move-"));
  const from = path.join(root, "OneDrive", "Desktop", "impex-core", "data");
  const put = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(from, rel)), { recursive: true });
    fs.writeFileSync(path.join(from, rel), text);
  };
  put("memory.json", '{"version":1,"items":[]}');
  put("tasks.jsonl", '{"id":"t1"}\n');
  put("sessions/abc.json", '{"id":"abc","messages":[]}');
  put("workspaces/w1/progress.jsonl", "step\n");
  put("old.json", "{}");
  put("settings.json.tmp", "half a save");
  put("impex.lock", JSON.stringify({ pid: 999_999_999 })); // a stale lock: not copied
  // This computer's own platform, so paths are real ones; the app-data folder is inside the temp folder.
  const where = { platform: process.platform, home: path.join(root, "home"), env: { XDG_DATA_HOME: path.join(root, "local"), LOCALAPPDATA: path.join(root, "local") } };
  const envFile = path.join(root, "OneDrive", "Desktop", "impex-core", ".env");
  fs.writeFileSync(envFile, "IMPEX_API_TOKEN=abc\r\nIMPEX_DATA_DIR=./data\r\n");
  return { root, from, put, where, envFile, to: localDataDir(where) };
}

test("a move refuses what it cannot do safely", () => {
  const s = setup();
  assert.match((planDataMove(path.join(s.root, "plain"), s.where) as { refused: string }).refused, /not inside a synced folder/);
  assert.match((planDataMove(s.from, { ...s.where, fromRealEnv: true }) as { refused: string }).refused, /outside \.env/);
  assert.match((planDataMove(s.from, { ...s.where, platform: s.where.platform === "darwin" ? "linux" : s.where.platform, env: { XDG_DATA_HOME: path.join(s.root, "Dropbox"), LOCALAPPDATA: path.join(s.root, "Dropbox") } }) as { refused: string }).refused, /itself synced by Dropbox/);
  fs.mkdirSync(s.to, { recursive: true });
  fs.writeFileSync(path.join(s.to, "someone-elses.txt"), "x");
  assert.match((planDataMove(s.from, s.where) as { refused: string }).refused, /did not put there/);
  fs.rmSync(path.join(s.to, "someone-elses.txt"));
  assert.deepEqual(planDataMove(s.from, s.where), { from: s.from, to: s.to, service: "OneDrive" });
});

test("copy while running, then switch on the next start: changes made in between arrive, .env points at the new folder", async () => {
  const s = setup();
  const plan = planDataMove(s.from, s.where);
  assert.ok(!("refused" in plan));
  const copied = await prepareDataMove(plan, () => new Date("2026-12-04T20:00:00Z"));
  assert.equal(copied.state, "copied");
  assert.equal(copied.files, 5);
  assert.equal(readMoveRequest(s.from)?.state, "copied");
  assert.equal(fs.existsSync(path.join(s.to, "impex.lock")), false);
  assert.equal(fs.existsSync(path.join(s.to, "settings.json.tmp")), false);
  // Nothing switched yet: .env is untouched until the next start.
  assert.equal(parseEnv(fs.readFileSync(s.envFile, "utf8")).IMPEX_DATA_DIR, "./data");

  // IMPEX keeps working until it restarts: a line appended, a file added, one removed, one rewritten at the same size.
  fs.appendFileSync(path.join(s.from, "tasks.jsonl"), '{"id":"t2"}\n');
  s.put("sessions/new.json", '{"id":"new"}');
  fs.rmSync(path.join(s.from, "old.json"));
  s.put("memory.json", '{"version":1,"items":[9]}'.slice(0, 24).padEnd(24, "]")); // same size as before
  const before = fs.readFileSync(path.join(s.from, "memory.json"), "utf8");

  const done = await finishDataMove({ dataDir: s.from, envFile: s.envFile, now: () => new Date("2026-12-04T20:05:00Z") });
  assert.ok(done && "moved" in done, JSON.stringify(done));
  assert.equal(fs.readFileSync(path.join(s.to, "tasks.jsonl"), "utf8"), '{"id":"t1"}\n{"id":"t2"}\n');
  assert.equal(fs.readFileSync(path.join(s.to, "sessions", "new.json"), "utf8"), '{"id":"new"}');
  assert.equal(fs.existsSync(path.join(s.to, "old.json")), false);
  assert.equal(fs.readFileSync(path.join(s.to, "memory.json"), "utf8"), before);
  assert.equal(fs.readFileSync(path.join(s.to, "workspaces", "w1", "progress.jsonl"), "utf8"), "step\n");
  // .env now names the new folder; the rest of it is as it was, and the old file is kept beside it.
  const env = parseEnv(fs.readFileSync(s.envFile, "utf8"));
  assert.deepEqual(env, { IMPEX_API_TOKEN: "abc", IMPEX_DATA_DIR: s.to });
  assert.equal(fs.readFileSync(done.envBackup!, "utf8"), "IMPEX_API_TOKEN=abc\r\nIMPEX_DATA_DIR=./data\r\n");
  // The old folder stays as the backup, says where the data went, and holds no pending request; the new one keeps the record.
  assert.ok(fs.existsSync(path.join(s.from, "memory.json")));
  assert.match(fs.readFileSync(path.join(s.from, MOVED_NOTE), "utf8"), /no longer reads or writes it/);
  assert.equal(readMoveRequest(s.from), undefined);
  assert.equal(readMoveRecord(s.to)?.from, s.from);
  assert.equal(fs.existsSync(path.join(s.to, TARGET_MARK)), false);
  assert.equal(fs.existsSync(path.join(s.to, MOVE_REQUEST)), false);
  // Nothing more to do on the start after that.
  assert.equal(await finishDataMove({ dataDir: s.to, envFile: s.envFile }), undefined);
});

test("a copy that was cut off, a link in the folder, or IMPEX still running never switches anything", async () => {
  const s = setup();
  const plan = planDataMove(s.from, s.where) as Exclude<ReturnType<typeof planDataMove>, { refused: string }>;
  const envBefore = fs.readFileSync(s.envFile, "utf8");
  // Cut off: the request still says "copying" when IMPEX starts.
  fs.writeFileSync(path.join(s.from, MOVE_REQUEST), JSON.stringify({ ...plan, state: "copying", startedAt: new Date().toISOString() }));
  const cut = await finishDataMove({ dataDir: s.from, envFile: s.envFile });
  assert.ok(cut && "failed" in cut && /cut off/.test(cut.failed));
  assert.equal(readMoveRequest(s.from)?.state, "failed");
  assert.equal(await finishDataMove({ dataDir: s.from, envFile: s.envFile }), undefined); // a failed one waits for a new press
  assert.equal(fs.readFileSync(s.envFile, "utf8"), envBefore);

  // Still running: a live process holds the folder's lock.
  await prepareDataMove(plan);
  fs.writeFileSync(path.join(s.from, "impex.lock"), JSON.stringify({ pid: process.ppid }));
  const busy = await finishDataMove({ dataDir: s.from, envFile: s.envFile });
  assert.ok(busy && "waiting" in busy);
  assert.equal(fs.readFileSync(s.envFile, "utf8"), envBefore);
  fs.rmSync(path.join(s.from, "impex.lock"));

  // A link inside the data folder: not followed, not moved.
  fs.symlinkSync(os.tmpdir(), path.join(s.from, "link"), "junction"); // a junction needs no admin rights on Windows
  const linked = await prepareDataMove(plan);
  assert.equal(linked.state, "failed");
  assert.match(linked.failed ?? "", /holds a link/);
  assert.equal(fs.readFileSync(s.envFile, "utf8"), envBefore);
});

test("at start-up the pending move is finished and the process is pointed at the new folder", async () => {
  const s = setup();
  const plan = planDataMove(s.from, s.where) as Exclude<ReturnType<typeof planDataMove>, { refused: string }>;
  await prepareDataMove(plan);
  const env: Record<string, string | undefined> = { IMPEX_DATA_DIR: s.from };
  const lines: string[] = [];
  await finishPendingDataMove({ envFile: s.envFile, env, log: (l) => lines.push(l) });
  assert.equal(env.IMPEX_DATA_DIR, s.to);
  assert.match(lines.join("\n"), /moved its data folder off OneDrive/);
  assert.ok(readMoveRecord(s.to));
  assert.ok(fs.existsSync(path.join(s.to, MOVE_RECORD)));
  // Nothing pending: nothing said, nothing changed.
  const quiet: string[] = [];
  await finishPendingDataMove({ envFile: s.envFile, env, log: (l) => quiet.push(l) });
  assert.deepEqual(quiet, []);
});
