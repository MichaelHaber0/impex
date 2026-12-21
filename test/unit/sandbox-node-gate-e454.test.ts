import { test } from "node:test";
import assert from "node:assert/strict";
import { NodePermissionBackend, permissionModelPatched } from "../../src/workspace/sandbox.ts";

// E-454: the version gate was `minor < 0` (never true), so any Node 24 ran the sandbox, including 24.0 to 24.12, whose
// permission model can be escaped through crafted relative symlinks (CVE-2025-55130, fixed in 20.20.0, 22.22.0,
// 24.13.0 and 25.3.0, nodejs.org security release of 2026-01-13).

test("E-454: which Node releases have the symlink fix", () => {
  for (const v of ["24.13.0", "24.13.1", "24.22.3", "24.100.0", "25.3.0", "25.4.1", "26.0.0", "30.1.0"]) assert.equal(permissionModelPatched(v), true, v);
  for (const v of ["24.0.0", "24.12.9", "25.0.0", "25.2.9", "23.11.0", "22.22.0", "22.0.0", "20.20.0", "18.20.4", "nonsense", ""]) assert.equal(permissionModelPatched(v), false, v);
});

test("E-454: an unpatched Node is refused with the CVE and the version to move to", () => {
  const old = new NodePermissionBackend({ nodeVersion: "24.12.0" });
  const s = old.status();
  assert.equal(s.state, "unsupported");
  assert.match(s.reason, /CVE-2025-55130/);
  assert.match(s.reason, /24\.13\.0/);
  assert.equal(new NodePermissionBackend({ nodeVersion: "24.13.0" }).status().state, "available");
});

test("E-454: doctor warns about an unpatched Node 24 and stays quiet on a patched one", async () => {
  const { checkSetup } = await import("../../src/cli/doctor.ts");
  const { testConfig } = await import("./helpers.ts");
  const warn = checkSetup(testConfig(), { nodeVersion: "24.12.0", platform: "linux" }).find((f) => /CVE-2025-55130/.test(f.title));
  assert.equal(warn?.level, "warn");
  assert.equal(checkSetup(testConfig(), { nodeVersion: "24.13.0", platform: "linux" }).some((f) => /CVE-2025-55130/.test(f.title)), false);
});
