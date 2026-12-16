// E-132: the git tests are cut off from the machine's own git settings, and put everything back afterwards.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import os from "node:os";
import { isolateGit } from "./git-env.ts";

test("isolateGit: a global setting of the machine is not seen, and the environment is restored", () => {
  const before = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL };
  const restore = isolateGit();
  try {
    assert.notEqual(process.env.HOME, before.HOME);
    const seen = execFileSync("git", ["config", "--show-scope", "--list"], { encoding: "utf8", env: process.env, cwd: os.tmpdir() }).split(/\r?\n/);
    assert.deepEqual(seen.filter((l) => /^(global|system)\b/.test(l)), [], "no global or system git setting is read");
    assert.equal(process.env.GIT_CONFIG_NOSYSTEM, "1");
  } finally { restore(); }
  assert.deepEqual({ HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL }, before);
});
