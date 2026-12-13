import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { QR_MAX_BYTES, qrMatrix, qrSvg } from "../../src/observer/qr.ts";

const fingerprint = (text: string) => {
  const m = qrMatrix(text);
  return { size: m.length, hash: createHash("sha256").update(m.map((r) => r.map((v) => (v ? 1 : 0)).join("")).join("\n")).digest("hex").slice(0, 16) };
};

// These fingerprints are regression locks, not proof of correctness. Correctness was checked once, outside the repo, by
// decoding the rendered images of versions 1, 5, 6, 7, 8, 10 and a non-ASCII text with OpenCV's QRCodeDetector (all seven
// decoded to their input). If the encoder changes on purpose, decode the new output the same way before updating these.
test("the QR encoder's output is locked for fixed inputs (decoded with OpenCV when written)", () => {
  assert.deepEqual(fingerprint("a"), { size: 21, hash: "e8ab680854e4019c" });
  assert.deepEqual(fingerprint("https://example.com/connect/observe?id=abcdefghijklmnopqrstuvwxyz0123456789"), { size: 37, hash: "7273e4ebb8447e8c" });
  assert.deepEqual(fingerprint("y".repeat(100)), { size: 41, hash: "7e493e4d3583ecb3" });
  assert.deepEqual(fingerprint("w".repeat(200)), { size: 57, hash: "8c9fdd4ce3270b99" });
  assert.deepEqual(fingerprint("Ünïcode ✓ test"), { size: 25, hash: "5c6901c4b793edf5" });
});

test("a QR matrix has the three finder patterns, the timing rows and the dark module", () => {
  const m = qrMatrix("https://example.com/x");
  const n = m.length;
  for (const [r0, c0] of [[0, 0], [0, n - 7], [n - 7, 0]] as const) {
    for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) {
      const ring = Math.max(Math.abs(i - 3), Math.abs(j - 3));
      assert.equal(m[r0 + i]![c0 + j], ring !== 2 && ring !== 4, `finder at ${r0},${c0} cell ${i},${j}`);
    }
  }
  for (let i = 8; i < n - 8; i++) { assert.equal(m[6]![i], i % 2 === 0); assert.equal(m[i]![6], i % 2 === 0); }
  assert.equal(m[n - 8]![8], true);
});

test("the matrix grows with the text and every mask gives a different, same-sized code", () => {
  assert.equal(qrMatrix("a").length, 21);
  assert.ok(qrMatrix("x".repeat(QR_MAX_BYTES)).length === 57);
  const masks = new Set(Array.from({ length: 8 }, (_, mask) => qrMatrix("mask test", { mask }).map((r) => r.join("")).join("|")));
  assert.equal(masks.size, 8);
});

test("a text that does not fit is refused instead of being cut", () => {
  assert.throws(() => qrMatrix("x".repeat(QR_MAX_BYTES + 1)), /Too long/);
  assert.throws(() => qrMatrix("é".repeat(120)), /Too long/); // bytes, not characters
});

test("the SVG is self-contained: no script, no outside reference", () => {
  const svg = qrSvg("https://example.com/a?b=1&c=<2>");
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" /);
  assert.doesNotMatch(svg, /<script|href=|xlink|http:\/\/(?!www\.w3\.org)|on\w+=/i);
  assert.ok(svg.includes('fill="#000"') && svg.includes('fill="#fff"'));
  // The text itself is never in the picture, only modules: a link with a secret cannot leak through the markup.
  assert.ok(!svg.includes("example.com"));
});
