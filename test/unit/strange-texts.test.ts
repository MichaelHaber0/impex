// While one text is read nobody else's is: IMPEX does one thing at a time. What a model answers is steered by whoever writes
// to it, so on the public number one person could ask for "a # and 5,000 spaces" and stop everybody's answers (E-1749). No
// reader may need more than a blink for a text, however strange; each of these took between one second and thirty.
import assert from "node:assert/strict";
import { test } from "node:test";
import { toPlainText } from "../../src/photon/render.ts";
import { spoken } from "../../src/public/call.ts";
import { urlsIn } from "../../src/public/web.ts";
import { runs } from "../../src/tools/builtin/docs.ts";

const many = (piece: string, length: number) => piece.repeat(Math.ceil(length / piece.length));

test("E-1749: no text, however strange, holds up everybody else", () => {
  const texts: [string, (text: string) => unknown, string][] = [
    ["a heading with a gap", toPlainText, `# a${many(" ", 3_000)}x`],
    ["a table line with gaps", toPlainText, `${many(" ", 1_500)}--${many(" ", 1_500)}x|`],
    ["links that never end", toPlainText, many("[1](", 4_000)],
    ["pictures that never end", toPlainText, many("![1](", 4_000)],
    ["an HTML link that never ends", toPlainText, many('<a href="x" ', 12_000)],
    ["brackets", toPlainText, many("[", 60_000)],
    ["bold that never ends", toPlainText, many(" **a", 60_000)],
    ["italics that never end", toPlainText, many(" *a", 60_000)],
    ["a gap in a line", toPlainText, `a${many(" ", 60_000)}x`],
    ["code marks", toPlainText, `${many("```", 60_000)}a`],
    ["brackets, read aloud", spoken, many("[", 60_000)],
    ["empty lines, read aloud", spoken, `x${many("\n", 60_000)}x`],
    ["links that never end, read aloud", spoken, many("[1](", 100_000)],
    ["brackets in a document", runs, many("[", 60_000)],
    ["an address full of dots", urlsIn, `http://a${many(".", 60_000)}a`],
  ];
  const slow: string[] = [];
  for (const [what, read, text] of texts) {
    const from = performance.now();
    read(text);
    const ms = performance.now() - from;
    if (ms > 1_000) slow.push(`${what}: ${Math.round(ms)} ms`);
  }
  assert.deepEqual(slow, []);
});
