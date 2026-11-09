import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createChatHub, splitMessage } from "../../src/chat/hub.ts";
import type { ApprovalRequest } from "../../src/orchestrator.ts";
import { testApp } from "./helpers.ts";

const req = (tool: string): ApprovalRequest => ({ tool, input: {}, risk: "consequential", reason: "r" });
const tick = () => new Promise((r) => setTimeout(r, 5));

function setup(approvalTimeoutMs?: number) {
  const { app, dataDir } = testApp({});
  const sent: string[] = [];
  const hub = createChatHub<number>(app, {
    name: "test", signal: new AbortController().signal, mapFile: path.join(dataDir, "chat.json"),
    sendOne: async (_chat, text) => void sent.push(text),
    ...(approvalTimeoutMs ? { approvalTimeoutMs } : {}),
  });
  return { hub, sent };
}

test("two approvals in one chat are asked one at a time and each gets its own answer", async () => {
  const { hub, sent } = setup();
  const first = hub.askApproval(1, req("first_tool"));
  const second = hub.askApproval(1, req("second_tool"));
  await tick();
  assert.equal(sent.length, 1);
  assert.match(sent[0]!, /first_tool/);
  hub.onMessage(1, "yes");
  assert.equal(await first, true);
  await tick();
  assert.equal(sent.length, 2);
  assert.match(sent[1]!, /second_tool/);
  hub.onMessage(1, "no");
  assert.equal(await second, false);
});

test("an approval that times out does not swallow the answer to the next one", async () => {
  const { hub, sent } = setup(20);
  const first = hub.askApproval(1, req("first_tool"));
  const second = hub.askApproval(1, req("second_tool"));
  assert.equal(await first, false); // silence
  await tick();
  assert.match(sent[1]!, /second_tool/);
  hub.onMessage(1, "yes");
  assert.equal(await second, true);
});

test("approvals in different chats do not wait for each other", async () => {
  const { hub, sent } = setup();
  const a = hub.askApproval(1, req("a_tool"));
  const b = hub.askApproval(2, req("b_tool"));
  await tick();
  assert.equal(sent.length, 2);
  hub.onMessage(2, "yes");
  hub.onMessage(1, "nope");
  assert.deepEqual([await a, await b], [false, true]);
});

test("splitMessage honors a custom limit", () => {
  assert.deepEqual(splitMessage("aaaa\nbbbb", 6), ["aaaa", "bbbb"]);
  assert.deepEqual(splitMessage("", 6), ["(empty reply)"]);
});
