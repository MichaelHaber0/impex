// Small supports of the site builder: Lighthouse (only read, never invented), the browser events, the finding list and the check's scoring.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Cdp } from "../../src/browser/internal.ts";
import { categoryScores, count, Findings, passes, sortFindings, lineOf } from "../../src/sitebuilder/findings.ts";
import { findLighthouse, parseLighthouse } from "../../src/sitebuilder/lighthouse.ts";

test("Lighthouse is found only where it is installed, and its report is read as it is", () => {
  assert.equal(findLighthouse({ env: { PATH: "/usr/bin" }, cwd: "/p", exists: () => false }), undefined);
  assert.equal(findLighthouse({ env: { PATH: "/opt/bin:/usr/bin" }, cwd: "/p", exists: (f) => f === "/opt/bin/lighthouse" }), "/opt/bin/lighthouse");
  const r = parseLighthouse({ categories: { performance: { score: 0.93 }, accessibility: { score: 0.71 }, seo: { score: null } }, audits: { "color-contrast": { title: "Colors have enough contrast", score: 0, scoreDisplayMode: "binary" }, "uses-http2": { title: "ok", score: 1 }, "x": { title: "info only", score: 0, scoreDisplayMode: "informative" } } });
  assert.deepEqual(r.scores, { performance: 93, accessibility: 71 });
  assert.deepEqual(r.failed.map((f) => f.id), ["color-contrast"]);
});

test("browser events reach a listener, a listener that throws does not break the others, and stopping works", async () => {
  // A stand-in socket: the real class needs a browser, the behaviour here is only the event fan-out.
  const handlers: Record<string, Array<(e: { data: string }) => void>> = {};
  const ws = { addEventListener: (t: string, f: (e: { data: string }) => void) => { (handlers[t] ??= []).push(f); }, send() {}, close() {} };
  const cdp = new (Cdp as unknown as new (w: unknown) => Cdp)(ws);
  const seen: string[] = [];
  const stop = cdp.on(() => { throw new Error("bad listener"); });
  cdp.on((m) => seen.push(m));
  handlers.message![0]!({ data: JSON.stringify({ method: "Network.requestWillBeSent", params: {} }) });
  assert.deepEqual(seen, ["Network.requestWillBeSent"]);
  stop();
  handlers.message![0]!({ data: JSON.stringify({ method: "Page.loadEventFired", params: {} }) });
  assert.deepEqual(seen, ["Network.requestWillBeSent", "Page.loadEventFired"]);
  handlers.message![0]!({ data: "not json" });
});

test("findings are de-duplicated, ordered by severity, scored by count and a pass needs no blocker and no major", () => {
  const f = new Findings();
  f.add({ id: "a", severity: "minor", category: "a11y", message: "m", fix: "x" });
  f.add({ id: "a", severity: "minor", category: "a11y", message: "m", fix: "x" });
  f.add({ id: "b", severity: "major", category: "layout", message: "overflow", viewport: "mobile 360", fix: "y" });
  f.add({ id: "c", severity: "blocker", category: "functional", message: "dead", page: "index.html", fix: "z" });
  assert.equal(f.list.length, 3);
  assert.deepEqual(sortFindings(f.list).map((x) => x.id), ["c", "b", "a"]);
  assert.deepEqual(count(f.list), { blocker: 1, major: 1, minor: 1, info: 0 });
  assert.equal(categoryScores(f.list).layout, 90);
  assert.equal(passes(f.list), false);
  assert.equal(passes(f.list.filter((x) => x.severity === "minor")), true);
  assert.match(lineOf(f.list[1]!), /overflow/);
});
