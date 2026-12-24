// The arguments a model wrote as text (src/models/providers/tool-args.ts): what is repaired, and that no text can hold the process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLooseJson, parseToolArgs } from "../../src/models/providers/tool-args.ts";

test("what stands in a code fence is read, whatever stands around it; a fence that is not closed is none", () => {
  for (const [text, want] of [
    ['```json\n{"a":1}\n```', { a: 1 }], ['  ```\n{"a":1}```  ', { a: 1 }], ['```JSON {"a":"```"} ```', { a: "```" }], ['```json\n{"a":1,}\n```\n', { a: 1 }],
    ['```json\n{"a":1}', '```json\n{"a":1}'], ['{"a":1}\n```', '{"a":1}\n```'], ["`````", "`````"], ["```json```", "```json```"],
  ] as const) assert.deepEqual(parseToolArgs(text), want, text);
});

test("E-1973 review: no text holds the process: brackets, quotes, commas and spaces by the hundred thousand are read in one pass", () => {
  // A description of 400 KB with one bracket missing took 6 to 12 seconds, in which nobody else got an answer; a fence before 2,000 spaces 2.4.
  const kb = 400, rep = (s: string): string => s.repeat(Math.ceil((kb * 1024) / s.length));
  const entries = Array.from({ length: 4000 }, (_, i) => ({ type: "list", title: `Part ${i}`, items: [{ name: "House blend", image: { src: "a.jpg", alt: "A bag" } }] }));
  for (const [what, text] of Object.entries({
    "objects as values, the last brace missing": `{${Array.from({ length: 30_000 }, (_, i) => `"${i}":{}`).join(",")}`, "a real description, the last brace missing": JSON.stringify({ pages: [{ sections: entries }] }).slice(0, -1),
    '{"a": again and again': rep('{"a":'), "entries closed too early": rep('[{"a":1},"b":2},'), "brackets that open": rep("["), "braces that open": rep("{"), "quotes": rep('"'), "backslashes in a word": `"${rep("\\")}`, "commas and spaces": rep(",    "),
    "closed too early again and again": `{"a":[1${rep(']},2')}`, "closed far too early": `${rep("[")}${rep("]")},1`, "a fence before spaces": `\`\`\`${rep(" ")}x`, "a fence before line breaks": `\`\`\`json${rep("\n")}{`,
  })) {
    const from = performance.now();
    parseLooseJson(text, { ends: true });
    const ms = performance.now() - from;
    assert.ok(ms < 3000, `${what}: ${Math.round(ms)} ms for ${Math.round(text.length / 1024)} KB`);
  }
});

test("E-1984, live 2026-12-24: text that goes on behind its end was closed too early, and what follows is read where it fits", () => {
  const read = (text: string) => { const r = parseLooseJson(text, { ends: true }); return r.ok ? [r.value, r.early ?? false] : r.why; };
  // The next entry of the outermost list, or the next field of the whole.
  assert.deepEqual(read('{"pages": [{"a": 1}]}, {"b": 2}]}'), [{ pages: [{ a: 1 }, { b: 2 }] }, true]);
  assert.deepEqual(read('{"pages": [{"a": [1]}]}, "footer": {"text": "Hi, there"}}'), [{ pages: [{ a: [1] }], footer: { text: "Hi, there" } }, true]);
  // A page closed behind its first section, as the model wrote it: every later page came after the end.
  const text = '{"name": "Harvest Coffee", "pages": [{"slug": "", "sections": [{"type": "hero", "actions": [{"label": "Shop"}]}]}, {"type": "list", "items": [{"name": "Guji"}]}]}, {"slug": "about", "sections": [{"type": "text", "body": "We roast."}]}]}';
  assert.deepEqual(read(text), [{ name: "Harvest Coffee", pages: [{ slug: "", sections: [{ type: "hero", actions: [{ label: "Shop" }] }] }, { type: "list", items: [{ name: "Guji" }] }, { slug: "about", sections: [{ type: "text", body: "We roast." }] }] }, true]);
  assert.deepEqual(read('{"a": [1]}, {"b": 2}}'), [{ a: [1, { b: 2 }] }, true], "the only list there is");
  // What was well formed is left alone, and what does not go on is not made to.
  assert.deepEqual(read('{"a": [1]}'), [{ a: [1] }, false]);
  for (const other of ['{"a": 1} {"b": 2}', '{"a": 1}, and that is the site', '{"a": 1}, {"b": 2}']) assert.equal(typeof read(other), "string", other);
});
