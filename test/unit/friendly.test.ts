import { test } from "node:test";
import assert from "node:assert/strict";
import { ConfigError, loadConfig } from "../../src/config/index.ts";
import { explain, explainLines } from "../../src/setup/friendly.ts";

const err = (code: string, message = "boom") => Object.assign(new Error(message), { code });

test("a bad setting names the setting and what to do, never the value", () => {
  let e: unknown;
  try { loadConfig({ GROQ_API_KEY: "gsk_secretvalue", IMPEX_API_PORT: "banana-secret" }); } catch (x) { e = x; }
  assert.ok(e instanceof ConfigError);
  const x = explain(e);
  assert.match(x.what, /IMPEX_API_PORT/);
  assert.match(x.fix, /1 to 65535/);
  assert.equal(JSON.stringify(x).includes("banana-secret"), false);
  assert.equal(JSON.stringify(x).includes("gsk_secretvalue"), false);
  assert.match(explain(new ConfigError("Invalid configuration:\n  - IMPEX_MAX_STEPS: expected an integer from 1 to 200")).fix, /\.env/);
});

test("the common failures each get a sentence a non-programmer can act on", () => {
  assert.match(explain(err("EADDRINUSE")).what, /already running|port/i);
  assert.match(explain(err("EACCES")).what, /not allowed to write/);
  assert.match(explain(err("ENOSPC")).what, /disk is full/);
  assert.match(explain(err("ERR_MODULE_NOT_FOUND")).fix, /npm install/);
  assert.match(explain(err("ENOTFOUND")).what, /internet/);
  assert.match(explain(new TypeError("fetch failed")).what, /internet/);
  assert.match(explain(Object.assign(new Error("Unauthorized"), { status: 401 })).what, /refused IMPEX's key/);
  assert.match(explain(Object.assign(new Error("slow down"), { status: 429 })).what, /used up for now/);
  assert.match(explain(new Error("503 Service Unavailable")).what, /problem on its side/);
  assert.match(explain(new Error("SyntaxError: Unexpected token 'export'"), { nodeVersion: "20.1.0" }).what, /Node\.js 20\.1\.0/);
  assert.match(explain(new ConfigError("IMPEX is already running (pid 42); use self_restart.")).fix, /already open/);
  assert.match(explain(new Error("weird")).fix, /npm run doctor/);
});

test("an unknown error is not repeated back: a key inside its text cannot leak through this layer", () => {
  const text = explainLines(new Error("request to https://x?key=gsk_SECRETSECRETSECRET failed"));
  assert.equal(text.includes("gsk_SECRET"), false);
  assert.match(text, /What to do:/);
});

// E-409 (benchmark 2026-12-13): the missing-key message already ends with a full stop and the explainer added another.
test("a setting message that ends with a full stop does not get a second one (E-409)", () => {
  const out = explain(new ConfigError("Invalid configuration:\n  - No model provider key set: set GROQ_API_KEY or another provider's key."));
  assert.doesNotMatch(out.what, /\.\./);
  assert.match(out.what, /another provider's key\.$/);
});
