// Stage 4b: a real process is killed in the middle of a task with messages waiting, then IMPEX starts again on the
// same data folder (B-10). The unit tests write the crash leftovers by hand; this one makes them by killing a process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createChatHub } from "../../src/chat/hub.ts";
import { describeInterrupted, recoverInterrupted } from "../../src/brain/open-tasks.ts";
import { recentTasks } from "../../src/memory/tasks.ts";
import { testApp } from "./helpers.ts";

const tick = () => new Promise((r) => setTimeout(r, 20));

test("kill -9 in the middle of a task with a message waiting: the next start finishes the waiting one, reports the cut-off one, and runs nothing twice", { timeout: 60_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-4b-kill-"));
  const dataDir = path.join(dir, "data");
  fs.mkdirSync(dataDir);
  const helpers = pathToFileURL(path.resolve("test/unit/helpers.ts")).href;
  const hub = pathToFileURL(path.resolve("src/chat/hub.ts")).href;
  fs.writeFileSync(path.join(dataDir, "photo.txt"), "a photo");
  const script = path.join(dir, "child.mts");
  fs.writeFileSync(script, `
    import { testApp } from ${JSON.stringify(helpers)};
    import { createChatHub } from ${JSON.stringify(hub)};
    const t = testApp({ gemini: [
      { reply: "", stopReason: "tool_use", toolCalls: [{ id: "1", name: "get_datetime", input: {} }] },
      { delayMs: 600000, then: { reply: "never" } },
    ] }, { IMPEX_DATA_DIR: ${JSON.stringify(dataDir)} });
    const h = createChatHub(t.app, { name: "test", signal: new AbortController().signal, mapFile: ${JSON.stringify(path.join(dataDir, "chat.json"))}, queueFile: ${JSON.stringify(path.join(dataDir, "test-queue.json"))}, sendOne: async () => {} });
    h.onMessage(1, "email the report to Bob and file it");
    setTimeout(() => h.onMessage(1, "what is the weather", { files: [${JSON.stringify(path.join(dataDir, "photo.txt"))}] }), 300);
    setInterval(() => {}, 1000);
  `);
  const child = spawn(process.execPath, [script], { stdio: ["ignore", "pipe", "pipe"] });
  let childOut = "";
  child.stdout!.on("data", (d) => (childOut += d));
  child.stderr!.on("data", (d) => (childOut += d));
  const exited = new Promise<void>((r) => child.once("exit", () => r()));
  const journal = path.join(dataDir, "tasks-open.jsonl");
  const queueFile = path.join(dataDir, "test-queue.json");
  try {
    const deadline = Date.now() + 40_000;
    const ready = () => fs.existsSync(journal) && fs.readFileSync(journal, "utf8").includes('"tool":"get_datetime"') && fs.existsSync(queueFile) && fs.readFileSync(queueFile, "utf8").includes("what is the weather");
    while (!ready() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    assert.ok(ready(), `the child got as far as one finished step and a waiting message: ${childOut.slice(0, 600)} ${fs.readdirSync(dataDir)}`);
  } finally {
    child.kill("SIGKILL");
    await exited;
  }

  // The next start.
  const restart = testApp({ gemini: [{ reply: "the weather is fine" }] }, { IMPEX_DATA_DIR: dataDir });
  const tasksFile = path.join(dataDir, "tasks.jsonl");
  const cut = recoverInterrupted(tasksFile);
  assert.equal(cut.length, 1);
  assert.equal(cut[0]!.status, "interrupted");
  assert.deepEqual(cut[0]!.steps.map((s) => s.tool), ["get_datetime"]);
  assert.match(describeInterrupted(cut, () => false), /email the report to Bob/);
  assert.deepEqual(recoverInterrupted(tasksFile), [], "told once");

  const sent: string[] = [];
  const hub2 = createChatHub<number>(restart.app, { name: "test", signal: new AbortController().signal, mapFile: path.join(dataDir, "chat.json"), queueFile, sendOne: async (_c, text) => void sent.push(text) });
  await hub2.idle();
  await tick();
  assert.equal(restart.gemini.calls.length, 1, "one model call: the waiting message only");
  assert.match(restart.gemini.calls[0]?.messages.at(-1)?.text ?? "", /what is the weather/);
  assert.ok(sent.includes("the weather is fine"));
  const told = sent.find((t) => /I restarted while/.test(t)) ?? "";
  assert.match(told, /email the report to Bob and file it/);
  assert.match(told, /did not run it again/);
  assert.deepEqual(JSON.parse(fs.readFileSync(queueFile, "utf8")), { queue: [] });
  assert.equal(recentTasks(tasksFile, 5).filter((r) => r.status === "interrupted").length, 1);

  // And a second restart does not repeat any of it.
  const again = testApp({ gemini: [] }, { IMPEX_DATA_DIR: dataDir });
  const sent2: string[] = [];
  await createChatHub<number>(again.app, { name: "test", signal: new AbortController().signal, mapFile: path.join(dataDir, "chat.json"), queueFile, sendOne: async (_c, text) => void sent2.push(text) }).idle();
  assert.deepEqual(sent2, []);
  assert.equal(again.gemini.calls.length, 0);
  assert.deepEqual(recoverInterrupted(tasksFile), []);
});
