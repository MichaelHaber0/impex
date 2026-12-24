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
    "a fence before spaces": `\`\`\`${rep(" ")}x`, "a fence before line breaks": `\`\`\`json${rep("\n")}{`,
  })) {
    const from = performance.now();
    parseLooseJson(text, { ends: true });
    const ms = performance.now() - from;
    assert.ok(ms < 3000, `${what}: ${Math.round(ms)} ms for ${Math.round(text.length / 1024)} KB`);
  }
});
