// recall_past searches every past talk and task. It built its index anew every two minutes, all in one go: as long as 20 seconds
// on the server, and nothing else of IMPEX ran meanwhile, not even a reminder (E-1499).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { libraryTools } from "../../src/tools/builtin/library.ts";

function history() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-recall-")), sessions = path.join(dataDir, "sessions"), tasks = path.join(dataDir, "tasks.jsonl");
  fs.mkdirSync(path.join(sessions, "archive"), { recursive: true });
  const fresh = () => libraryTools({ reposDir: path.join(dataDir, "none"), dataDir }).find((t) => t.name === "recall_past")!;
  const one = fresh();
  const ask = async (query: string, tool = one) => String(await tool.run({ query, max_results: 20 }, { signal: new AbortController().signal, now: Date.now, fetch }));
  const file = (name: string) => path.join(sessions, `${name}.json`);
  return {
    tasks, file, ask,
    talk: (name: string, ...texts: string[]) => fs.writeFileSync(file(name), JSON.stringify({ id: name, messages: texts.map((text, i) => ({ role: i % 2 ? "assistant" : "user", text })) })),
    line: (objective: string) => `${JSON.stringify({ objective, status: "done", startedAt: "2026-12-20T09:00:00Z", steps: [{ tool: "x" }] })}\n`,
    /** The answer, which must be the one an index built this moment gives. */
    now: async (query: string) => {
      const answer = await ask(query);
      assert.equal(answer, await ask(query, fresh()));
      return answer;
    },
  };
}

test("everything else goes on while the old talks are read", async () => {
  const h = history();
  for (let i = 0; i < 160; i++) h.talk(`s${i}`, `the harbor plan ${i}`, "a violin");
  let turns = 0, on = true;
  const turn = () => { turns++; if (on) setImmediate(turn); };
  setImmediate(turn);
  assert.match(await h.ask("harbor"), /the \[harbor\] plan/);
  on = false;
  assert.ok(turns >= 10, `${turns} times something else could run`);
});

test("only what changed is read again", async (t) => {
  const h = history();
  for (let i = 0; i < 40; i++) h.talk(`s${i}`, `the harbor plan ${i}`);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 60_000 }); // a file of this very moment is always read again
  await h.ask("harbor");
  h.talk("s7", "the saffron plan");
  const read: string[] = [], note = (f: unknown) => { if (String(f).endsWith(".json")) read.push(path.basename(String(f))); };
  const { readFileSync } = fs, { readFile } = fs.promises;
  t.mock.method(fs, "readFileSync", ((f: string, o: "utf8") => { note(f); return readFileSync(f, o); }) as typeof fs.readFileSync);
  t.mock.method(fs.promises, "readFile", ((f: string, o: "utf8") => { note(f); return readFile(f, o); }) as typeof fs.promises.readFile);
  assert.match(await h.ask("saffron"), /the \[saffron\] plan/);
  assert.deepEqual(read, ["s7.json"]);
});

test("a question sees what the files say now: a deleted talk and cleaned-out words are gone at once", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 60_000 });
  const h = history();
  h.talk("a", "the harbor plan", "a violin by the harbor");
  h.talk("b", "granite for the harbor wall");
  fs.writeFileSync(h.tasks, h.line("paint the harbor") + h.line("tune the violin") + h.line("order granite"));
  assert.equal((await h.now("harbor")).split("\n").length, 4);

  h.talk("a", "the harbor plan", "a violin by the harbor", "and the harbor light");
  assert.match(await h.now("light"), /and the harbor \[light\]/);

  const { atime, mtime } = fs.statSync(h.file("b"));
  fs.writeFileSync(h.file("b"), fs.readFileSync(h.file("b"), "utf8").replace("granite", "xxxxxxx")); // as long, and the old time put back
  fs.utimesSync(h.file("b"), atime, mtime);
  assert.doesNotMatch(await h.now("granite harbor"), /\[granite\] for/);

  fs.rmSync(h.file("a"));
  assert.doesNotMatch(await h.now("harbor violin"), /plan|by the/);

  fs.writeFileSync(h.tasks, fs.readFileSync(h.tasks, "utf8").replace("tune the violin", "xxxx xxx xxxxxx"));
  assert.match(await h.now("violin"), /^Nothing/);
  fs.appendFileSync(h.tasks, h.line("sail to the harbor"));
  assert.match(await h.now("sail"), /\[sail\] to the harbor/);
  fs.writeFileSync(h.tasks, h.line("tune the violin") + h.line("sail to the harbor")); // lines taken out in the middle
  assert.doesNotMatch(await h.now("harbor granite violin"), /paint|order/);
  fs.rmSync(h.tasks);
  assert.doesNotMatch(await h.now("harbor violin"), /task/);

  const whole = fs.readFileSync(h.file("b"), "utf8");
  fs.writeFileSync(h.file("b"), whole.slice(0, 40)); // half written
  assert.match(await h.now("harbor"), /^Nothing/);
  fs.writeFileSync(h.file("b"), whole);
  assert.match(await h.now("harbor"), /the \[harbor\] wall/);
});

test("questions asked at once agree, and one that failed halfway spoils none after it", async (t) => {
  const h = history();
  for (let i = 0; i < 40; i++) h.talk(`s${i}`, `the harbor plan ${i % 5}`);
  fs.writeFileSync(h.tasks, h.line("paint the harbor"));
  const [a, b, c] = await Promise.all([h.ask("harbor"), h.ask("harbor"), h.ask("harbor")]);
  assert.ok(a === b && b === c && a === (await h.now("harbor")), "all the same");

  fs.rmSync(h.file("s0"));
  fs.appendFileSync(h.tasks, h.line("sail to the harbor"));
  t.mock.method(fs, "createReadStream", () => { throw new Error("out of memory"); }, { times: 1 });
  await assert.rejects(h.ask("harbor"), /out of memory/);
  assert.match(await h.now("harbor sail"), /\[sail\] to the \[harbor\]/);
});
