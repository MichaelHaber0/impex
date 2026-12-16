// ISSUES E-104 and E-88 (2026-12-09).
// E-104: the entry points asked `import.meta.main`, which Node added in 24.2, while IMPEX accepts any Node 24: on 24.0 or
// 24.1 `npm run setup`, `setup:desktop` and `settings:docs` would exit 0 having done nothing. `isEntryPoint` does not use it.
// E-88: `npm run agent` built its self-heal guard before reading .env, so IMPEX_DATA_DIR set only there was missed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isEntryPoint } from "../../src/shared/entry.ts";

const root = path.resolve(import.meta.dirname, "../..");
const entryModule = pathToFileURL(path.join(root, "src/shared/entry.ts")).href;

test("E-104: a script knows it was started, through a link too, and an imported one does not", () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "impex-entry-")));
  const main = path.join(dir, "main.ts");
  fs.writeFileSync(main, `import { isEntryPoint } from ${JSON.stringify(entryModule)};\nexport const x = 1;\nif (isEntryPoint(import.meta.url)) console.log("RAN");\n`);
  fs.writeFileSync(path.join(dir, "other.ts"), `import ${JSON.stringify(pathToFileURL(main).href)};\nconsole.log("OTHER");\n`);
  const run = (file: string) => spawnSync(process.execPath, [file], { encoding: "utf8" });
  assert.equal(run(main).stdout.trim(), "RAN");
  assert.equal(run(path.join(dir, "other.ts")).stdout.trim(), "OTHER", "imported, not started: nothing runs");
  const link = path.join(dir, "link.ts");
  try { fs.symlinkSync(main, link); } catch { return; } // Windows without the right to make links
  assert.equal(run(link).stdout.trim(), "RAN");
});

test("E-104: the answer does not depend on import.meta.main", () => {
  const url = pathToFileURL(path.join(root, "src/cli/setup.ts")).href;
  assert.equal(isEntryPoint(url, path.join(root, "src/cli/setup.ts")), true);
  assert.equal(isEntryPoint(url, path.join(root, "src/cli/doctor.ts")), false);
  assert.equal(isEntryPoint(url, undefined), false);
  // No entry point asks import.meta.main any more (it is undefined on Node 24.0 and 24.1).
  const offenders: string[] = [];
  for (const dir of ["src", "evals", "scripts"]) {
    for (const f of fs.readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })) {
      if (!f.endsWith(".ts") || f.endsWith("entry.ts")) continue;
      if (/^\s*if \(import\.meta\.main\)/m.test(fs.readFileSync(path.join(root, dir, f), "utf8"))) offenders.push(`${dir}/${f}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test("E-88: npm run agent reads .env before it builds the guard, as npm run app does", () => {
  const text = fs.readFileSync(path.join(root, "src/cli/agent.ts"), "utf8");
  const load = text.indexOf("loadEnvFile(path.join(root, \".env\"))");
  assert.ok(load > 0, "agent.ts loads the root .env");
  assert.ok(load < text.indexOf("await guarded("), "before the guard reads IMPEX_DATA_DIR");
});
