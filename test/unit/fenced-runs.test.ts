// On the server every program a page could steer is started through the kernel's fence, also those with walls of their own (E-2077).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultRunner } from "../../src/maintenance/checks.ts";
import { setFence, type FenceExtra } from "../../src/shell/fence.ts";
import { NodePermissionBackend } from "../../src/workspace/sandbox.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";

const temp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fenced-")));

test("a workspace's program and a product's check go through the fence, and may touch their own folder only", async (t) => {
  const seen: Array<{ line: string; extra: FenceExtra | undefined }> = [];
  setFence({ wrap: (file, args, extra) => { seen.push({ line: [file, ...args].join(" "), extra }); return { file, args }; } });
  t.after(() => setFence(undefined));
  const ws = new WorkspaceStore({ root: temp() }).forTenant("owner").create({ title: "Fenced" });
  ws.write("a.mjs", "console.log(6 * 7);\n");
  const r = await new NodePermissionBackend({ pollMs: 100 }).run(ws, { kind: "node", entry: "a.mjs" }, new AbortController().signal);
  assert.match(r.stdout, /42/);
  const folder = temp();
  fs.writeFileSync(path.join(folder, "ok.mjs"), "console.log('fine');\n");
  assert.equal((await defaultRunner(["node", "ok.mjs"], { cwd: folder, timeoutMs: 20_000 })).code, 0);
  assert.equal(seen.length, 2);
  assert.match(seen[0]!.line, /--permission.*a\.mjs/);
  assert.deepEqual(seen[0]!.extra, { write: [fs.realpathSync(ws.filesDir)], read: [process.execPath] });
  assert.match(seen[1]!.line, /--permission.*ok\.mjs/);
  assert.deepEqual(seen[1]!.extra, { read: [folder, process.execPath] });
});
