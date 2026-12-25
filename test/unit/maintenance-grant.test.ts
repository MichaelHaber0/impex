// A repair goal runs under the product's own standing grant (ADR-0273), and the grant covers only what stays inside the
// product's folder. Review of 47998cb: relative paths resolve against IMPEX's own folder, absolute product paths were
// refused by the sensitive-path rule, symlinks and `cd`/`~`/`..` in a command escaped. Every case here is one of those probes.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createStandingStore } from "../../src/authz/store.ts";
import { standingGate } from "../../src/authz/gate.ts";
import { runWithOrigin } from "../../src/brain/initiative.ts";
import { repairCover } from "../../src/maintenance/grant.ts";

function rig() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mgrant-"));
  const data = path.join(root, "data");
  const folder = path.join(data, "workspaces", "owner", "w-1", "files", "shop");
  fs.mkdirSync(path.join(folder, "src"), { recursive: true });
  fs.writeFileSync(path.join(folder, "index.html"), "<p>x</p>");
  const outside = path.join(root, "outside"); fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(folder, "link"));
  const store = createStandingStore({ dataDir: root });
  store.grant({ scope: "edit_files", said: "fix shop", job: "maint-shop" });
  store.grant({ scope: "run_code", said: "fix shop", job: "maint-shop" });
  let enabled = true;
  const gate = standingGate(store, (mission, call) => (mission === "goal-1" && enabled ? repairCover(folder, "maint-shop", call) : undefined));
  const covered = (tool: string, input: Record<string, unknown>, afterOutsideText = false) =>
    Boolean(runWithOrigin({ mission: "goal-1" } as never, () => gate.match({ tool, input, risk: "consequential" } as never, afterOutsideText)));
  return { folder, outside, store, covered, off: () => { enabled = false; } };
}

test("a repair edit is covered only for an absolute path that really is inside the product folder", () => {
  const r = rig();
  assert.equal(r.covered("edit_code", { path: path.join(r.folder, "index.html"), old_text: "a", new_text: "b" }), true, "a real product file");
  assert.equal(r.covered("write_file", { path: path.join(r.folder, "src", "new.ts"), content: "x" }), true, "a new file in the folder");
  assert.equal(r.covered("edit_code", { path: "src/app.ts", old_text: "a", new_text: "b" }), false, "relative: the tool would edit IMPEX's own file");
  assert.equal(r.covered("write_file", { path: "deploy/impex-egress.service", content: "x" }), false);
  assert.equal(r.covered("write_code", { path: path.join(r.folder, "link", "evil.ts"), content: "x" }), false, "a symlink out of the folder");
  assert.equal(r.covered("edit_code", { path: path.join(r.folder, "..", "..", "x.ts"), old_text: "a", new_text: "b" }), false);
  assert.equal(r.covered("write_file", { path: r.folder, content: "x" }), false, "the folder itself");
  assert.equal(r.covered("write_file", { path: path.join(r.folder, ".env"), content: "x" }), false, "secrets inside the folder");
  assert.equal(r.covered("write_file", { path: path.join(r.folder, ".git", "config"), content: "x" }), false);
  assert.equal(r.covered("write_file", { path: path.join(r.folder, "index.html"), file: "/etc/passwd", content: "x" }), false, "a second path key outside");
});

test("a repair command is covered only for plain commands whose cwd is the product folder", () => {
  const r = rig();
  assert.equal(r.covered("run_command", { command: "npm test", cwd: r.folder }), true);
  assert.equal(r.covered("run_command", { command: "node build.js", cwd: path.join(r.folder, "src") }), true);
  assert.equal(r.covered("run_command", { command: "npm test" }), false, "no cwd: the process folder is IMPEX's");
  assert.equal(r.covered("run_command", { command: "npm test", cwd: "." }), false, "relative cwd");
  assert.equal(r.covered("run_command", { command: "npm test", cwd: r.outside }), false);
  assert.equal(r.covered("run_command", { command: "npm test", cwd: path.join(r.folder, "link") }), false, "cwd through a symlink");
  for (const command of [
    "cd / && touch x", "echo pwned >> ~/.bashrc", "cp /home/user/impex/.env /tmp/leak", "node -e \"1\"", "npm test; touch x",
    "npm run build --prefix /tmp/other", "npm test | tee /etc/x", "cat ../../.env", "git -C /home/user/impex status", "node $(pwd)/x.js",
    "npm run x --script-shell=/bin/sh", "node --require /tmp/evil.js build.js", "python3 -c 'print(1)'",
  ]) assert.equal(r.covered("run_command", { command, cwd: r.folder }), false, command);
});

test("the grant never covers a tool that is neither an edit nor a command, and it ends with the maintenance switch", () => {
  const r = rig();
  assert.equal(r.covered("send_email", { to: "a@b.co", body: "x" }), false);
  assert.equal(r.covered("maintenance_deploy", { product: "shop" }), false);
  assert.equal(r.covered("edit_code", { path: path.join(r.folder, "index.html"), old_text: "a", new_text: "b" }), true);
  r.off();
  assert.equal(r.covered("edit_code", { path: path.join(r.folder, "index.html"), old_text: "a", new_text: "b" }), false, "IMPEX_MAINTENANCE off");
});

test("review: a command argument that names a Windows drive or share is never covered, on any system, and .. is found with a backslash too", () => {
  const r = rig();
  for (const cmd of ["node C:/Windows/Temp/evil.js", "node c:/tmp/x.js", "node C:evil.js", "node //server/share/x.js", "node ..\\..\\evil.js", "node src/..\\..\\evil.js", "npm test --prefix=C:/x"]) {
    assert.equal(r.covered("run_command", { command: cmd, cwd: r.folder }), false, cmd);
  }
  assert.equal(r.covered("run_command", { command: "node build.js", cwd: r.folder }), true, "a plain run is still covered");
});

test("after outside text the grant holds for an edit in the product's folder and for nothing else (E-1695)", () => {
  const r = rig();
  r.store.grant({ scope: "send_communications", said: "you may mail the shop's report", mission: "goal-1" });
  r.store.grant({ scope: "edit_files", said: "you may edit files for this goal", mission: "goal-1" });
  const mail = { to: "a@b.co", subject: "Report", body: "x" }, page = { path: path.join(r.folder, "index.html"), content: "x" }, elsewhere = { path: "notes/plan.md", content: "x" };
  assert.deepEqual([r.covered("email_send", mail), r.covered("write_file", elsewhere), r.covered("run_command", { command: "npm test", cwd: r.folder })], [true, true, true], "without outside text");
  assert.equal(r.covered("write_file", page, true), true, "an edit in the product's folder");
  assert.equal(r.covered("write_file", elsewhere, true), false, "a grant for the goal itself ends");
  assert.equal(r.covered("email_send", mail, true), false);
  assert.equal(r.covered("run_command", { command: "npm test", cwd: r.folder }, true), false, "a command could run what the repair just wrote");
});
