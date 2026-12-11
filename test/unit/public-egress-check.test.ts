import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { egressWarnings } from "../../src/public/egress-check.ts";

test("a proxy without NODE_USE_ENV_PROXY=1 is named loudly; no proxy or the variable set is quiet", () => {
  assert.equal(egressWarnings({ HTTPS_PROXY: "http://127.0.0.1:3128" }).length, 1);
  assert.match(egressWarnings({ https_proxy: "http://127.0.0.1:3128" })[0]!, /NODE_USE_ENV_PROXY/);
  assert.deepEqual(egressWarnings({ HTTPS_PROXY: "http://127.0.0.1:3128", NODE_USE_ENV_PROXY: "1" }), []);
  assert.deepEqual(egressWarnings({}), []);
  assert.equal(egressWarnings({ HTTPS_PROXY: "http://x:1", NODE_USE_ENV_PROXY: "0" }).length, 1);
});

test("the shipped public unit sets NODE_USE_ENV_PROXY=1, so a fresh install cannot regress", () => {
  const unit = readFileSync(join(import.meta.dirname, "../../deploy/impex-public.service"), "utf8");
  assert.match(unit, /^Environment=NODE_USE_ENV_PROXY=1$/m);
});
