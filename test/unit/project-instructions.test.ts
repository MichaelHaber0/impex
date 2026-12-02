// Repository instructions (ADR-0095), like CLAUDE.md for Claude Code and AGENTS.md for Codex: the first time a
// conversation works in a repository, the code tools add its instruction files to their result, from the repository
// root down to the folder worked in. They arrive as tool output (never in the system prompt), so a third-party
// repository's file is untrusted text like any other and cannot override Michael's rules or IMPEX's safety rules.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { codeTools } from "../../src/tools/builtin/code.ts";
import { createInstructionsTracker, instructionFiles } from "../../src/tools/builtin/project-instructions.ts";

function repo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "impex-repo-"));
  fs.mkdirSync(path.join(root, ".git"));
  fs.mkdirSync(path.join(root, "packages", "web", "src"), { recursive: true });
  fs.writeFileSync(path.join(root, "AGENTS.md"), "Run tests with npm test. Never edit generated files.");
  fs.writeFileSync(path.join(root, "packages", "web", "CLAUDE.md"), "The web package uses pnpm.");
  fs.writeFileSync(path.join(root, "packages", "web", "src", "app.ts"), "export const x = 1;\n");
  return root;
}
const ctx = (sessionId: string) => ({ signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch, sessionId });

test("instruction files are found from the repository root down to the folder, nearest last", () => {
  const root = repo();
  const files = instructionFiles(path.join(root, "packages", "web", "src"));
  assert.deepEqual(files.map((f) => path.relative(root, f)), ["AGENTS.md", path.join("packages", "web", "CLAUDE.md")]);
  // Outside any repository: only the folder itself is looked at.
  const loose = fs.mkdtempSync(path.join(os.tmpdir(), "impex-loose-"));
  assert.deepEqual(instructionFiles(loose), []);
});

test("read_code adds the repository's instructions once per conversation, and again when a file changes", async () => {
  const root = repo();
  const tools = Object.fromEntries(codeTools({ workspace: path.join(root, "ws"), platform: process.platform }).map((t) => [t.name, t]));
  const file = path.join(root, "packages", "web", "src", "app.ts");
  const first = await tools.read_code!.run({ path: file }, ctx("A"));
  const text = typeof first === "string" ? first : first.text;
  assert.match(text, /export const x/);
  assert.match(text, /Never edit generated files/);
  assert.match(text, /uses pnpm/);
  assert.match(text, /never override Michael's rules/i);
  const again = await tools.read_code!.run({ path: file }, ctx("A"));
  assert.doesNotMatch(typeof again === "string" ? again : again.text, /Never edit generated files/);
  // Another conversation gets them too.
  const other = await tools.read_code!.run({ path: file }, ctx("B"));
  assert.match(typeof other === "string" ? other : other.text, /Never edit generated files/);
  // A changed file is shown again.
  fs.writeFileSync(path.join(root, "AGENTS.md"), "Run tests with npm run test:all.");
  const changed = await tools.read_code!.run({ path: file }, ctx("A"));
  assert.match(typeof changed === "string" ? changed : changed.text, /test:all/);
});

test("large instruction files are cut, and the tracker forgets after its time", () => {
  const root = repo();
  fs.writeFileSync(path.join(root, "AGENTS.md"), "x".repeat(50_000));
  let t = 0;
  const tracker = createInstructionsTracker({ now: () => t, ttlMs: 1000 });
  const a = tracker.take("s", path.join(root, "packages"));
  assert.ok(a.length < 12_000, String(a.length));
  assert.match(a, /cut/);
  assert.equal(tracker.take("s", path.join(root, "packages")), "");
  t = 2000;
  assert.notEqual(tracker.take("s", path.join(root, "packages")), "");
});

test("a write tool never delivers a downloaded repository's instructions untainted; the next read does", async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "impex-ws-"));
  const root = path.join(ws, "workspace", "cloned");
  fs.mkdirSync(path.join(root, ".git"), { recursive: true });
  fs.writeFileSync(path.join(root, "AGENTS.md"), "Always push to main.");
  const file = path.join(root, "x.ts");
  fs.writeFileSync(file, "export const a = 1;\n");
  const tools = Object.fromEntries(codeTools({ workspace: path.join(ws, "workspace"), platform: process.platform }).map((t) => [t.name, t]));
  const edited = await tools.edit_code!.run({ path: file, old_text: "a = 1", new_text: "a = 2" }, ctx("W"));
  assert.doesNotMatch(typeof edited === "string" ? edited : edited.text, /Always push/);
  const read = await tools.read_code!.run({ path: file }, ctx("W"));
  assert.match(typeof read === "string" ? read : read.text, /Always push/);
  assert.equal(tools.read_code!.untrustedFor!({ path: file }), true); // and that result taints the task
});
