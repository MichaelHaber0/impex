import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cleanRelative, resolveInside } from "../../src/workspace/paths.ts";
import { ClaimError, QuotaError, tenantKey, WorkspaceStore } from "../../src/workspace/store.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "ws-store-"));

test("workspace paths: traversal, absolute, drive, stream, device and control names are refused", () => {
  for (const bad of ["../x", "a/../../x", "/etc/passwd", "C:\\Windows\\win.ini", "c:x", "a:b.txt", "con.txt", "nul", "a/ends.", "x\u0000y", "~/.ssh/id_rsa", "", "."]) {
    assert.throws(() => cleanRelative(bad), `${JSON.stringify(bad)} should be refused`);
  }
  assert.equal(cleanRelative("./src\\app.ts"), "src/app.ts");
  assert.equal(cleanRelative("site/index.html"), "site/index.html");
});

test("workspace paths: a link or junction inside the workspace is never followed", () => {
  const root = tmp();
  const outside = tmp();
  fs.writeFileSync(path.join(outside, "secret.txt"), "s");
  fs.symlinkSync(outside, path.join(root, "door"), "junction");
  assert.throws(() => resolveInside(root, "door/secret.txt"), /Links are not followed/);
});

test("a workspace keeps files, quotas and its own tenant", () => {
  const store = new WorkspaceStore({ root: tmp(), quotas: { workspaceBytes: 1000, workspaceFiles: 3, tenantWorkspaces: 2 } });
  const mine = store.forTenant("owner");
  const ws = mine.create({ title: "Bakery website", objective: "Build a website for the bakery" });
  ws.write("index.html", "<h1>Bakery</h1>");
  ws.write("css/site.css", "h1{}");
  assert.deepEqual(ws.list().map((f) => f.path), ["css/site.css", "index.html"]);
  assert.equal(ws.read("index.html").toString(), "<h1>Bakery</h1>");
  ws.edit("index.html", "Bakery", "Sunrise Bakery");
  assert.match(ws.read("index.html").toString(), /Sunrise Bakery/);
  assert.throws(() => ws.write("big.bin", Buffer.alloc(2000)), QuotaError);
  ws.write("c.txt", "c");
  assert.throws(() => ws.write("d.txt", "d"), QuotaError, "file count limit");
  mine.create({ title: "Second" });
  assert.throws(() => mine.create({ title: "Third" }), QuotaError, "workspace count limit");
});

test("one tenant cannot open, find or list another tenant's workspace (Test J, store level)", () => {
  const store = new WorkspaceStore({ root: tmp() });
  const a = store.forTenant("alice");
  const b = store.forTenant("bob");
  const wa = a.create({ title: "Alice private plan" });
  wa.write("plan.md", "alice only");
  assert.equal(b.get(wa.id), undefined);
  assert.deepEqual(b.list(), []);
  assert.deepEqual(b.find("alice private plan"), []);
  assert.equal(a.get(wa.id)?.read("plan.md").toString(), "alice only");
  // Opaque public account ids become folder-safe hashes, never their text.
  assert.match(tenantKey("Ab+/==weird id"), /^t-[a-f0-9]{24}$/);
});

test("checkpoints restore a workspace and list what changed", () => {
  const ws = new WorkspaceStore({ root: tmp() }).forTenant("owner").create({ title: "App" });
  ws.write("a.txt", "one");
  ws.write("b.txt", "two");
  const cp = ws.checkpoint("before change");
  ws.write("a.txt", "ONE");
  ws.remove("b.txt");
  ws.write("c.txt", "three");
  assert.deepEqual(ws.changesSince(cp), { added: ["c.txt"], changed: ["a.txt"], removed: ["b.txt"] });
  ws.restore(cp);
  assert.deepEqual(ws.list().map((f) => f.path), ["a.txt", "b.txt"]);
  assert.equal(ws.read("a.txt").toString(), "one");
});

test("finding a project by words: one match, several matches, none; never guesses", () => {
  let t = 1000;
  const mine = new WorkspaceStore({ root: tmp(), now: () => t++ }).forTenant("owner");
  const site = mine.create({ title: "Bakery website", objective: "Build the bakery website" });
  mine.create({ title: "Sales report", objective: "Weekly sales report spreadsheet" });
  assert.deepEqual(mine.find("continue building the website").map((m) => m.id), [site.id]);
  mine.create({ title: "Portfolio website", objective: "Personal portfolio website" });
  assert.equal(mine.find("continue building the website").length, 2, "two websites: ambiguous, both returned");
  assert.equal(mine.find("continue the bakery website")[0]!.id, site.id);
  assert.deepEqual(mine.find("tax return"), []);
});

test("idle workspaces are archived and old archived ones deleted", () => {
  let now = 0;
  const mine = new WorkspaceStore({ root: tmp(), now: () => now, quotas: { idleDays: 1, retentionDays: 2 } }).forTenant("owner");
  const ws = mine.create({ title: "Old" });
  now = 2 * 86_400_000;
  assert.deepEqual(mine.expire().archived, [ws.id]);
  assert.equal(mine.list().length, 0);
  now = 5 * 86_400_000;
  assert.deepEqual(mine.expire().deleted, [ws.id]);
  assert.equal(mine.get(ws.id), undefined);
});

test("parallel workers cannot write a file another worker claimed (Test G, store level)", () => {
  const ws = new WorkspaceStore({ root: tmp() }).forTenant("owner").create({ title: "Team" });
  ws.claim("w1", ["src/a.ts"]);
  ws.claim("w2", ["src/b.ts"]);
  assert.throws(() => ws.claim("w2", ["src/a.ts"]), ClaimError);
  assert.throws(() => ws.write("src/a.ts", "x", { worker: "w2" }), ClaimError);
  ws.write("src/a.ts", "a", { worker: "w1" });
  ws.write("src/b.ts", "b", { worker: "w2" });
  ws.release("w1");
  ws.write("src/a.ts", "a2", { worker: "w2" });
  assert.equal(ws.read("src/a.ts").toString(), "a2");
});

test("progress is durable and survives reopening the store (Test F, store level)", () => {
  const root = tmp();
  const ws = new WorkspaceStore({ root }).forTenant("owner").create({ title: "Report" });
  ws.record("planned", "Collect data, build sheet, write report");
  ws.record("verified", "Spreadsheet built", { evidence: "xlsx validated: 1 sheet, 5 rows" });
  const again = new WorkspaceStore({ root }).forTenant("owner").get(ws.id)!;
  assert.deepEqual(again.progress().map((p) => p.state), ["planned", "verified"]);
  fs.appendFileSync(path.join(again.dir, "progress.jsonl"), '{"torn":');
  assert.equal(again.progress().length, 2, "a torn last line after a crash is skipped");
});
