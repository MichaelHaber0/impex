// The chat website's pages hang together (2026-11-21). On 2026-11-20 a self-edit on the server removed two sidebar
// entries from index.html that app.js still updates, and every status refresh on the phone threw. These checks run in
// self_check and in the nightly self-test, so an edit like that is caught before it reaches Michael.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const web = path.resolve(import.meta.dirname, "../../src/http/web");
const js = fs.readFileSync(path.join(web, "app.js"), "utf8");
const html = fs.readFileSync(path.join(web, "index.html"), "utf8");

test("every element app.js looks up by id exists in index.html or is made by app.js", () => {
  // Looked up directly, $("id"), or through the badge helper, badge("id", n).
  const used = new Set([...js.matchAll(/(?:\$|\bbadge)\("([\w-]+)"[),]/g)].map((m) => m[1]!));
  const onPage = new Set([...html.matchAll(/\bid="([\w-]+)"/g)].map((m) => m[1]!));
  const madeByJs = new Set([...js.matchAll(/(?:\bid="|\.id = "|\bid: ")([\w-]+)"/g)].map((m) => m[1]!));
  const missing = [...used].filter((id) => !onPage.has(id) && !madeByJs.has(id));
  assert.deepEqual(missing, [], `app.js uses ids that are on no page: ${missing.join(", ")}`);
});

test("app.js parses, and index.html loads it and the stylesheet with the same cache version", () => {
  execFileSync(process.execPath, ["--check", path.join(web, "app.js")]);
  const versions = [...html.matchAll(/(?:app\.js|app\.css)\?v=(\d+)/g)].map((m) => m[1]);
  assert.ok(versions.length >= 2, "index.html loads app.js and app.css with ?v=");
  assert.equal(new Set(versions).size, 1, "one cache version for both");
});

test("every sidebar entry opens a view that exists", () => {
  const views = [...html.matchAll(/data-view="([\w-]+)"/g)].map((m) => m[1]!);
  for (const v of views) assert.ok(html.includes(`id="view-${v}"`) || v === "chat", `the sidebar entry "${v}" has no view-${v}`);
});

test("the web app reloads after explicit sign-in and keeps the page in place during background checks", () => {
  const reloads = js.match(/\blocation\.reload\(/g);
  assert.equal(reloads?.length, 1);
  assert.match(js, /store\.set\("impex\.token", data\.token\);\s*location\.reload\(\);/);
});
