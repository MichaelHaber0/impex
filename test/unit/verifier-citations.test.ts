import { test } from "node:test";
import assert from "node:assert/strict";
import { unsupportedCitations } from "../../src/brain/verifier.ts";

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
