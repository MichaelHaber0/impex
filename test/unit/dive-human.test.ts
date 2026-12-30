// Dive's setting "Only humanized text" (ADR-0487, E-2661): what goes through the humanizer and what never does.
import assert from "node:assert/strict";
import { test } from "node:test";
import { humanSteps, wantsHuman, type Humanizer } from "../../src/dive/human.ts";
import type { Step } from "../../src/dive/actions.ts";

const LONG = "Furthermore, our new schedule ensures that every member of the team can enjoy a balanced week with plenty of rest.";
const type = (text: string) => ({ do: "type", text }) as Step;
const run = (steps: Step[], o: { words?: string; answers?: boolean; humanize?: Humanizer } = {}) => {
  const got: string[] = [];
  const humanize: Humanizer = async (text) => { got.push(text); return { text: `H(${text.length})`, lost: [], added: [] }; };
  return humanSteps(steps, { words: o.words ?? "write a note about the schedule", answers: o.answers ?? false, secret: false, signal: new AbortController().signal, humanize: o.humanize ?? humanize }).then((r) => ({ ...r, got, texts: r.steps.map((s) => s.text) }));
};

test("Dive's own writing is changed, with its line ends kept, and other steps are left alone", async () => {
  const click = { do: "click", x: 1, y: 2 } as Step, r = await run([click, type(`${LONG}\n\n`)]);
  assert.equal(r.steps[0], click);
  assert.deepEqual([r.texts[1], r.changed, r.failed], [`H(${LONG.length})\n\n`, 1, 0]);
});

test("the user's own words, code, short answers and a one-line test answer stay word for word", async () => {
  const r = await run([type("Dana Levi"), type("=SUM(A1:A9) and so on with many more words in this cell to be long enough"), type("const a = 1;\nfunction go() { return a; }\nand more words to make this one long enough here")]);
  assert.equal(r.changed, 0);
  assert.equal((await run([type(LONG)], { words: `type this: "${LONG.toLowerCase()}"` })).changed, 0);
  assert.equal((await run([type(LONG)], { answers: true })).changed, 0);
  assert.equal((await run([type(`${LONG}\n${LONG}`)], { answers: true })).changed, 1, "an essay question");
});

test("what cannot be done, or only with a fact lost, is typed as it was", async () => {
  for (const humanize of [async () => { throw new Error("no model"); }, async () => ({ text: "x", lost: ["25"], added: [] })] as Humanizer[]) {
    const r = await run([type(LONG)], { humanize });
    assert.deepEqual([r.texts[0], r.changed, r.failed], [LONG, 0, 1]);
  }
});

test("Stop ends the wait at once", async () => {
  const stop = new AbortController();
  const wait = humanSteps([type(LONG)], { words: "", answers: false, secret: false, signal: stop.signal, humanize: () => new Promise(() => {}) });
  stop.abort();
  assert.equal((await wait).failed, 1);
});

test("on by the setting, or by the user's words for one job", () => {
  assert.equal(wantsHuman(true, "write a letter"), true);
  assert.equal(wantsHuman(false, "write a letter"), false);
  assert.equal(wantsHuman(false, "write a letter and humanize it"), true);
});
