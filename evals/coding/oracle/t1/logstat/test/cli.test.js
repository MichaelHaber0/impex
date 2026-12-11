const test = require("node:test");
const assert = require("node:assert/strict");
const { stats } = require("../cli.js");

test("counts", () => assert.equal(stats("2026-12-01T10:00:00Z GET /a 200 5\n").total, 1));
test("skips junk", () => assert.equal(stats("junk\n").skipped, 1));
test("empty", () => assert.equal(stats("").p95Ms, null));
