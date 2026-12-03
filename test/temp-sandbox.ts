// Loaded with `node --import` for every test process (see package.json).
// Redirects os.tmpdir() to a private folder for this process and deletes it on
// exit, so the many fs.mkdtempSync(os.tmpdir(), ...) calls in the tests no
// longer pile up in the real system Temp folder.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { nodeVersionProblem } from "./node-version.ts";

// Stop at once on a Node that is too old, before any test runs (see test/node-version.ts).
const tooOld = nodeVersionProblem(process.versions.node);
if (tooOld) {
  console.error(tooOld);
  process.exit(1);
}

const realTmp = os.tmpdir();
const sandbox = fs.mkdtempSync(path.join(realTmp, "impex-test-run-"));

// os.tmpdir() reads these on every call; child processes inherit them too.
process.env.TMPDIR = sandbox;
process.env.TMP = sandbox;
process.env.TEMP = sandbox;

process.on("exit", () => {
  try {
    fs.rmSync(sandbox, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    // A file may still be locked on Windows; it is one small folder, not thousands.
  }
});
