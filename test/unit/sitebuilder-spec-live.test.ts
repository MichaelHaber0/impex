// What a real website build on free models ran into on 2026-12-22 (docs/evals/live-verify-2026-12-22.md): five refused
// specs of 17,000 characters each over small differences in wording, a wholesale form the spec could not express, code
// the pages never loaded, a home title cut in the middle.
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderSite } from "../../src/sitebuilder/render.ts";
import { bistro, todoApp } from "../fixtures/site-specs.ts";

const NOW = new Date("2026-12-22T12:00:00Z");

test("E-1402: the pages of a website load assets/main.js, the file the builder tells the model to put its code in", () => {
  const out = renderSite(bistro(), { now: NOW });
  assert.ok(out.pages.length > 1);
  for (const p of out.pages) assert.match(out.files.get(p.file)!, /<\/footer>\s*<script src="assets\/main\.js"><\/script>\s*<\/body>/, p.file);
  assert.ok(out.starters.has("assets/main.js") && !out.files.has("assets/main.js"), "written once, never overwritten by a rebuild");
  assert.doesNotMatch(out.files.get("404.html")!, /main\.js/);
  const app = renderSite(todoApp(), { now: NOW });
  assert.equal(app.files.get("index.html")!.match(/assets\/main\.js/g)!.length, 1);
});
