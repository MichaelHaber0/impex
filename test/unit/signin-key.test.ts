// E-1102 (ADR-0300): a fresh IMPEX has an access key but no email and password, and its window's sign-in card asked for
// the password anyway (and a red "run: npm run app" error sat behind it). The card now takes the access key too. The page
// is not driven here (no DOM harness without Chrome); this pins the server contract the card relies on and the card's wording.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { startHttpServer } from "../../src/http/server.ts";
import { testApp } from "./helpers.ts";

const TOKEN = "k".repeat(32);

test("E-1102: with no password set up, login says so, and the access key opens the state endpoint", async (t) => {
  delete process.env.IMPEX_LOGIN_HASH;
  const srv = await startHttpServer(testApp({}).app, { token: TOKEN, port: 0 });
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.port}`;
  const login = await fetch(`${base}/v1/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "a@b.c", password: "x" }) });
  assert.equal(login.status, 401);
  assert.match(((await login.json()) as { error: string }).error, /not set up/i, "the sign-in card switches to the key on this wording");
  assert.equal((await fetch(`${base}/v1/state`, { headers: { authorization: "Bearer wrong" } })).status, 401, "a mistyped key is caught before it is kept");
  assert.equal((await fetch(`${base}/v1/state`, { headers: { authorization: `Bearer ${TOKEN}` } })).status, 200);
});

test("E-1102: the sign-in card offers the access key and shows no command to run", () => {
  const js = fs.readFileSync(new URL("../../src/http/web/app.js", import.meta.url), "utf8");
  assert.match(js, /Use my access key instead/);
  assert.match(js, /Access key/);
  assert.doesNotMatch(js.split("if (!token) {\n  // The sign-in card")[1]?.slice(0, 400) ?? "", /npm run app/, "no error bubble behind the card that tells him to run a command");
});

// E-1103: what IMPEX tells him when Google refuses a tool must be something he can click, not a command for a terminal
// (he does not run shell commands; the Connectors page does the Google sign-in). `npm run gmail-auth` did not even exist.
test("E-1103: the Google tools' error texts send him to Settings, Connectors, not to a terminal", () => {
  for (const file of ["../../src/tools/builtin/extras.ts", "../../src/tools/builtin/capabilities.ts"]) {
    const src = fs.readFileSync(new URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(src, /npm run gmail[:-]auth/, file);
    assert.match(src, /Settings, Connectors/, file);
  }
});
