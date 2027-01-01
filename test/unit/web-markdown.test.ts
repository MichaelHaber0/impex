// How the window draws an answer (E-2940, 2026-12-31). The drawing code lives in the page's script: its markdown part is
// cut out here and run on its own, with no browser and no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const script = fs.readFileSync(new URL("../../src/http/web/app.js", import.meta.url), "utf8");
const from = script.indexOf("const escapeHtml = "), to = script.indexOf("/** What is worth reading aloud");
assert.ok(from > 0 && to > from, "the markdown part of app.js was not found");
const md = vm.runInNewContext(`${script.slice(from, to)}; md`) as (text: string) => string;

test("E-2940: a table whose rule has one dash per column is a table, not lines of pipes", () => {
  const html = md("| Day | Task |\n|-|-|\n| Mon | Email |");
  assert.match(html, /<table><thead><tr><th scope="col">Day<\/th><th scope="col">Task<\/th><\/tr><\/thead><tbody><tr><td>Mon<\/td><td>Email<\/td><\/tr><\/tbody><\/table>/);
  assert.doesNotMatch(html, /\|/);
});

test("E-2940: a table straight under a line of text is still a table", () => {
  const html = md("Here are the days:\n| Day | Task |\n|---|---|\n| Mon | Email |\nAnd that is all.");
  assert.match(html, /^<p>Here are the days:<\/p><div class="table-wrap"/);
  assert.match(html, /<\/table><\/div><p>And that is all\.<\/p>$/);
});

test("E-2940: a wide table scrolls in its own box that the keyboard reaches; columns keep their side; a short row is filled", () => {
  const html = md("| Item | Price | Note |\n|:--|--:|:-:|\n| Tea | 3 |\n| A \\| B | `x|y` | ok |");
  assert.match(html, /<div class="table-wrap" tabindex="0" role="group" aria-label="Table"><table>/);
  assert.match(html, /<th scope="col">Item<\/th><th class="ta-r" scope="col">Price<\/th><th class="ta-c" scope="col">Note<\/th>/);
  assert.match(html, /<tr><td>Tea<\/td><td class="ta-r">3<\/td><td class="ta-c"><\/td><\/tr>/);
  assert.match(html, /<td>A \| B<\/td><td class="ta-r"><code>x\|y<\/code><\/td>/);
});

test("E-2940: a rule line alone is a line, and text with a pipe in it stays text", () => {
  assert.equal(md("above\n\n---\n\nbelow"), "<p>above</p><hr><p>below</p>");
  assert.equal(md("a | b"), "<p>a | b</p>");
});

test("E-2941: numbered points with an empty line between them count on, and a list may start at another number", () => {
  assert.equal(md("1. First\n\n2. Second\n\n3. Third"), "<ol><li>First</li><li>Second</li><li>Third</li></ol>");
  assert.equal(md("3. Third\n4. Fourth"), '<ol start="3"><li>Third</li><li>Fourth</li></ol>');
  // Two empty lines, or other text between, are two lists.
  assert.equal(md("- a\n\ntext\n\n- b"), "<ul><li>a</li></ul><p>text</p><ul><li>b</li></ul>");
});

test("E-2941: points under a point are a list inside it", () => {
  assert.equal(md("- Fruit\n  - Apple\n  - Pear\n- Bread"), "<ul><li>Fruit<ul><li>Apple</li><li>Pear</li></ul></li><li>Bread</li></ul>");
  assert.equal(md("1. Plan\n   - draft\n   - send\n2. Rest"), "<ol><li>Plan<ul><li>draft</li><li>send</li></ul></li><li>Rest</li></ol>");
  assert.equal(md("- a\n    1. one\n        - deep\n- b"), "<ul><li>a<ol><li>one<ul><li>deep</li></ul></li></ol></li><li>b</li></ul>");
  // A numbered list right after a bulleted one at the same depth is its own list, as before.
  assert.equal(md("- a\n1. b"), "<ul><li>a</li></ul><ol><li>b</li></ol>");
});

test("E-2941: check boxes, small headings, a code block's language, bold with underscores, pictures as links", () => {
  assert.equal(md("- [ ] call\n- [x] pay"), '<ul><li class="task"><input type="checkbox" disabled aria-label="Not done"> call</li><li class="task"><input type="checkbox" disabled checked aria-label="Done"> pay</li></ul>');
  assert.equal(md("#### Small\n###### Smallest ##"), "<h4>Small</h4><h6>Smallest</h6>");
  assert.equal(md("```TypeScript\nconst a = 1 < 2;\n```"), '<pre data-lang="typescript"><button type="button" class="copy">Copy</button><code>const a = 1 &lt; 2;</code></pre>');
  assert.equal(md("```\nplain\n```"), '<pre><button type="button" class="copy">Copy</button><code>plain</code></pre>');
  assert.equal(md("__bold__ and ***both*** and snake__case__name"), "<p><strong>bold</strong> and <strong><em>both</em></strong> and snake__case__name</p>");
  assert.equal(md("![a cat](https://example.com/cat.png)"), '<p><a href="https://example.com/cat.png" target="_blank" rel="noopener noreferrer">a cat</a></p>');
  assert.doesNotMatch(md("![x](https://example.com/x.png)"), /<img/);
});

test("E-2940: nothing an answer says becomes a tag of the page", () => {
  const html = md("| <img src=x onerror=alert(1)> | b |\n|-|-|\n| <script>1</script> | \"q\" |\n\n- [x] <b>hi</b>\n\n```<script>\n</code></pre><script>alert(1)</script>\n```");
  assert.doesNotMatch(html, /<(img|script|b)[\s>]/);
  assert.match(html, /&lt;script&gt;/);
});

test("a heading keeps a hash that is its own, loses the closing ones, and a line of spaces is drawn at once", () => {
  assert.equal(md("# Learn C#"), "<h1>Learn C#</h1>");
  assert.equal(md("## Plan ##"), "<h2>Plan</h2>");
  const began = performance.now();
  md(`# a${" ".repeat(3000)}x`);
  assert.ok(performance.now() - began < 500);
});

test("a picture inside a link shows its words (a README's badge)", () => {
  assert.equal(md("[![build](https://x.io/b.svg)](https://x.io/ci)"), '<p><a href="https://x.io/ci" target="_blank" rel="noopener noreferrer">build</a></p>');
});
