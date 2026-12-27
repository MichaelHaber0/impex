// The safeword at the terminal's impex> prompt (ADR-0404). The model is a fake and every word here is made up.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { test, type TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import { main, repl } from "../../src/cli/main.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { testApp } from "./helpers.ts";

const WORD = "Blue7Canoe!";
const secret = /blue\W*7\W*canoe/i;
const call = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const saved = (dir: string) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => fs.readFileSync(path.join(e.parentPath, e.name), "latin1")).join("\n");

function prompt(t: TestContext, gemini: FakeStep[] = [], keyboard = true) {
  const x = testApp({ gemini });
  const ran: string[] = [];
  const tool = <T>(name: string, input: z.ZodType<T>): Tool<T> => ({ name, description: name, risk: "consequential", input, run: async () => { ran.push(name); return `${name}: ok`; } });
  x.app.tools.add([tool("delete_file", z.object({ file: z.string() }).strict()), tool("pay_invoice", z.object({ to: z.string(), amount: z.number() }).strict())]);
  const out: string[] = [];
  const input = Object.assign(new PassThrough(), keyboard ? { isTTY: true, setRawMode() {} } : {});
  const screen = new PassThrough();
  screen.on("data", (d) => out.push(String(d)));
  const done = repl(x.app, { out: (s) => void out.push(s), err: (s) => void out.push(s) }, input, screen);
  t.after(async () => { input.end(); await done; x.app.close(); });
  const until = async (ready: () => boolean) => { for (let i = 0; i < 300 && !ready(); i++) await wait(10); assert.ok(ready(), `never happened: ${out.join("\n")}`); };
  /** He types a line; what is printed from there until `then` shows. */
  const type = async (line: string, then: RegExp) => {
    const from = out.length;
    input.write(`${line}\n`);
    await until(() => then.test(out.slice(from).join("\n")));
    return out.slice(from).join("\n");
  };
  const setWord = async () => { await type("set my safeword", /next message/); await type(WORD, /once more/); await type(WORD, /Your safeword is set/); };
  return { ...x, ran, out, type, setWord, dir: x.app.config.dataDir };
}

test("lines from a pipe are no typing of his: it is taken out and opens nothing", async (t) => {
  const x = prompt(t, [], false);
  await x.type("set my safeword", /only works/i);
  assert.equal(x.app.safeword.isSet(), false);
});

test("at the prompt he sets it, opens full access with a request and closes it", async (t) => {
  const x = prompt(t, [call("a", "delete_file", { file: "old.txt" }), { reply: "Deleted." }, call("b", "delete_file", { file: "b.txt" }), { reply: "Kept." }]);
  await x.setWord();
  const got = await x.type(`${WORD} delete old.txt`, /Deleted\./);
  assert.match(got, /Full access is open until/);
  assert.doesNotMatch(got, /IMPEX wants to run/);
  assert.deepEqual(x.ran, ["delete_file"]);
  await x.type("close full access", /Full access is closed/);
  await x.type("delete b.txt", /IMPEX wants to run delete_file/);
  await x.type("n", /Kept\./);
  assert.deepEqual(x.ran, ["delete_file"]);
  await x.app.settled();
  assert.doesNotMatch(JSON.stringify(x.gemini.calls) + saved(x.dir), secret);
});

test("typed at a question it is the yes, but a question about money asks again", async (t) => {
  const x = prompt(t, [call("a", "delete_file", { file: "old.txt" }), call("b", "pay_invoice", { to: "Acme", amount: 40 }), { reply: "All done." }]);
  await x.setWord();
  await x.type("delete old.txt, then pay Acme 40 dollars", /IMPEX wants to run delete_file/);
  await x.type(WORD, /IMPEX wants to run pay_invoice/);
  assert.deepEqual(x.ran, ["delete_file"]);
  assert.match(await x.type(WORD, /still needs your own yes or no[\s\S]*IMPEX wants to run pay_invoice/), /Full access is open until/);
  assert.deepEqual(x.ran, ["delete_file"]);
  await x.type("y", /All done\./);
  assert.deepEqual(x.ran, ["delete_file", "pay_invoice"]);
});

test("E-2169: typed at a question of the task itself it reaches no model, and alone it answers nothing", async (t) => {
  const asks = (id: string) => call(id, "ask_michael", { question: "Which colour do you want?", kind: "text" });
  const x = prompt(t, [asks("a"), asks("b"), { reply: "Painted." }]);
  await x.setWord();
  await x.type("paint the door", /Which colour/);
  await x.type(WORD, /Full access is open until/);
  await x.type("blue", /Which colour/);
  await x.type(`green ${WORD}`, /Painted\./);
  await x.app.settled();
  const seen = JSON.stringify(x.gemini.calls);
  assert.match(seen, /Michael answered: blue/);
  assert.match(seen, /Michael answered: green/);
  assert.doesNotMatch(seen + saved(x.dir), secret);
});

test("on a command line it opens nothing, because the shell keeps what was typed there", async () => {
  const x = testApp({ gemini: [{ reply: "Sunny." }] });
  x.app.safeword.hear(`set my safeword to ${WORD}`, "window").act?.();
  x.app.safeword.hear(WORD, "window").act?.();
  const out: string[] = [], err: string[] = [];
  const deps = { env: { GEMINI_API_KEY: "g".repeat(30), IMPEX_DATA_DIR: x.dataDir }, out: (s: string) => void out.push(s), err: (s: string) => void err.push(s), makeApp: () => x.app };
  assert.equal(await main([WORD, "what", "is", "the", "weather"], deps as Parameters<typeof main>[1]), 0);
  assert.match(err.join("\n"), /history of your shell/);
  assert.equal(out.join(), "Sunny.");
  assert.doesNotMatch(JSON.stringify(x.gemini.calls) + out.join() + err.join(), secret);
});
