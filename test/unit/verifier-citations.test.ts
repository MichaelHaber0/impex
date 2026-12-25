import { test } from "node:test";
import assert from "node:assert/strict";
import { unsupportedCitations, withoutUnopened } from "../../src/brain/verifier.ts";

const fetched = new Set([
  "https://standards.example/notice",
  "https://en.wikipedia.org/wiki/Function_(mathematics)",
  "https://docs.example/guide/",
  "https://shop.example/search?q=a%20b&page=2",
]);

test("a cited URL that was fetched is supported, however the answer decorates it", () => {
  for (const answer of [
    "See https://standards.example/notice",
    "See https://standards.example/notice.",
    "See (https://standards.example/notice).",
    "See [the notice](https://standards.example/notice).",
    "See **https://standards.example/notice**.",
    "See *https://standards.example/notice*, which says so.",
    "See _https://standards.example/notice_.",
    "See 'https://standards.example/notice'.",
    "See https://standards.example/notice: it says so.",
    "See <https://standards.example/notice>.",
    "See https://standards.example/notice#section-2",
    "See HTTPS://STANDARDS.EXAMPLE/notice",
    "See https://standards.example:443/notice",
    "See https://standards.example/notice…",
    "Source: https://standards.example/notice\n",
    "[https://standards.example/notice](https://standards.example/notice)",
  ]) assert.equal(unsupportedCitations(answer, fetched), false, answer);
});

test("URLs that contain parentheses or percent-encoding are read whole", () => {
  assert.equal(unsupportedCitations("See https://en.wikipedia.org/wiki/Function_(mathematics).", fetched), false);
  assert.equal(unsupportedCitations("See (https://en.wikipedia.org/wiki/Function_(mathematics)).", fetched), false);
  assert.equal(unsupportedCitations("[f](https://en.wikipedia.org/wiki/Function_(mathematics))", fetched), false);
  assert.equal(unsupportedCitations("https://shop.example/search?q=a%20b&page=2", fetched), false);
  assert.equal(unsupportedCitations("https://shop.example/search?q=a+b&page=2", fetched), true);
});

test("a trailing slash on a path does not make a fetched page a different citation", () => {
  assert.equal(unsupportedCitations("https://standards.example/notice/", fetched), false);
  assert.equal(unsupportedCitations("https://docs.example/guide", fetched), false);
});

test("made-up citations are still unsupported", () => {
  for (const answer of [
    "See https://standards.example/invented",
    "See https://standards.example/notice/extra",
    "See https://other.example/notice",
    "See http://standards.example/notice",
    "See https://standards.example.evil.example/notice",
    "See https://standards.example/notice?x=1",
    "See https://en.wikipedia.org/wiki/Function",
    "See https://docs.example/guide/other",
    "[https://standards.example/notice](https://standards.example/invented)",
    "[the notice](https://standards.example/invented).",
    "**https://standards.example/invented**",
  ]) assert.equal(unsupportedCitations(answer, fetched), true, answer);
});

test("E-1291: a repository file and its raw copy are one document; another file or branch is not", () => {
  const raw = new Set(["https://raw.githubusercontent.com/nodejs/Release/main/README.md"]);
  assert.equal(unsupportedCitations("See https://github.com/nodejs/Release/blob/main/README.md#release-schedule.", raw), false);
  assert.equal(unsupportedCitations("See https://github.com/nodejs/Release/blob/v1/README.md", raw), true);
  assert.equal(unsupportedCitations("See https://github.com/nodejs/Release", raw), true);
});

test("E-1291: only the address that was never opened leaves the answer; the words and the real citations stay", () => {
  const cases: Array<[string, string]> = [
    ["Fact one ([notice](https://standards.example/notice)). More at [the hub](https://standards.example/invented).", "Fact one ([notice](https://standards.example/notice)). More at the hub (address left out: not opened)."],
    ["See https://standards.example/notice and https://evil.example/x?d=1.", "See https://standards.example/notice and (address left out: not opened)."],
    ["[f](https://en.wikipedia.org/wiki/Function_(mathematics)), **https://a.example/b**", "[f](https://en.wikipedia.org/wiki/Function_(mathematics)), **(address left out: not opened)**"],
  ];
  for (const [answer, want] of cases) {
    const r = withoutUnopened(answer, fetched);
    assert.equal(r.text, want);
    assert.equal(r.cites, true);
    assert.equal(unsupportedCitations(r.text, fetched), false);
  }
  assert.equal(withoutUnopened("See https://a.example/b", fetched).cites, false);
  for (const odd of ["[https://a.example/b](https://standards.example/notice)", "[x](https://a.example/b \"t\")", "[x](https://a.example/(b)) end", "https://https://a.example"]) {
    assert.equal(unsupportedCitations(withoutUnopened(odd, fetched).text, fetched), false, odd);
  }
});

test("E-2068, live 2026-12-24: the address of the owner's own computer is an instruction, not a source", () => {
  // The run instructions of a finished app named http://localhost:8000, and the whole answer was withheld as "cites a URL without a source".
  for (const a of ["Run `python3 -m http.server 8000`, then open `http://localhost:8000`.", "Open http://127.0.0.1:4100/index.html.", "Open [the app](http://localhost:3000/) now."]) {
    assert.equal(unsupportedCitations(a, fetched), false, a);
    assert.equal(withoutUnopened(a, fetched).text, a);
  }
  assert.equal(withoutUnopened("Open http://localhost:3000/", fetched).cites, false, "it shows no source either");
  for (const a of ["See http://localhost.example/x", "See http://localhost@evil.example/", "See https://127.0.0.1.example/"]) assert.equal(unsupportedCitations(a, fetched), true, a);
});
