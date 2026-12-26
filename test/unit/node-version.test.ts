import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { nodeVersionProblem } from "../node-version.ts";

test("the test runner refuses a Node older than 24 with one clear message, and accepts 24 and newer", () => {
  for (const old of ["22.23.5", "v22.23.5", "20.11.0", "18.0.0"]) {
    const problem = nodeVersionProblem(old);
    assert.ok(problem, `Node ${old} must be refused`);
    assert.match(problem!, /Node 24 or newer/);
    assert.match(problem!, /scripts\/codex-setup\.sh/);
  }
  for (const fine of ["24.0.0", "v24.23.0", "25.1.0", "30.0.0"]) assert.equal(nodeVersionProblem(fine), undefined, `Node ${fine} must be accepted`);
  assert.ok(nodeVersionProblem("not-a-version"), "an unreadable version is not trusted");
});

// E-04: the checksum came from the host that served the file, so it vouched for whatever that host sent. The script now
// keeps the version and its sums itself. A stand-in `curl` plays a host that serves a changed file with a matching sum.
test("the Linux setup refuses a Node download that is not the pinned one, whatever checksum the host offers", { skip: process.platform === "win32" }, () => {
  const root = mkdtempSync(join(tmpdir(), "impex-setup-"));
  const put = (file: string, text: string) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), text, { mode: 0o755 }); };
  put("scripts/codex-setup.sh", readFileSync("scripts/codex-setup.sh", "utf8"));
  put("bin/node", "#!/bin/sh\necho 18\n");
  put("bin/npm", "#!/bin/sh\necho npm was reached >&2\nexit 9\n");
  const sum = createHash("sha256").update("a changed file\n").digest("hex");
  put("bin/curl", `#!/bin/sh
last=""; out=""; url=""
for a in "$@"; do [ "$last" = "-o" ] && out="$a"; case "$a" in https:*) url="$a";; esac; last="$a"; done
case "$url" in *SHASUMS*) for m in x64 arm64; do echo "${sum}  node-v24.24.0-linux-$m.tar.xz"; done; exit 0;; esac
echo "$url" >> "${root}/asked"
echo "a changed file" > "$out"
`);
  const r = spawnSync("bash", [join(root, "scripts/codex-setup.sh")], { encoding: "utf8", env: { HOME: root, PATH: `${join(root, "bin")}:/usr/bin:/bin` } });
  assert.notEqual(r.status, 0);
  assert.match(`${r.stdout}${r.stderr}`, /node-v24\.\d+\.\d+-linux-(x64|arm64)\.tar\.xz: FAILED/);
  assert.doesNotMatch(`${r.stdout}${r.stderr}`, /npm was reached|tar\.xz: OK/);
  assert.match(readFileSync(join(root, "asked"), "utf8"), /^https:\/\/nodejs\.org\/dist\/v24\.\d+\.\d+\/node-v24\.\d+\.\d+-linux-(x64|arm64)\.tar\.xz$/m);
});
