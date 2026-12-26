// E-1560, seen in a live goal: a conversation is saved with everything that could be a credential blacked out, and the rule
// for "name = value" also hits ordinary code. `const key = a.slice(2);` was saved as `const key = [REDACTED]);`. What is saved
// is what the model reads again after a restart and in every later session of a goal: 18 readings of its own program and two
// of its own calls had the bar in them. The code of a project stays readable; what a chat, a command or a page holds is
// blacked out as before (E-457).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { savedForm } from "../../src/memory/saved-form.ts";
import type { ChatMessage } from "../../src/models/types.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { redactCode, redactRecord } from "../../src/shared/logger.ts";
import { FAKE_GROQ_KEY, testApp } from "./helpers.ts";

const CODE = [
  "function parse(argv) {",
  "  const key = argv[0].slice(2);",
  "  const token = tokens2.next().value;",
  "  const field = { key: 'section-1-title', apiKey: process.env.SHOP_KEY_2, password: form.password_again };",
  "  return `${key}/${token}`;",
  "}",
  "module.exports = { parse };",
  "",
].join("\n");

test("E-1560: a program the model wrote and read reads the same after a restart", async () => {
  const at = { dataDir: "" };
  const ws = () => fs.readdirSync(path.join(at.dataDir, "workspaces", "owner")).find((n) => n.startsWith("w-"))!;
  let n = 0;
  const calls = (name: string, input: () => Record<string, unknown>): FakeStep => ({ reply: "", stopReason: "tool_use", get toolCalls() { return [{ id: `c${++n}`, name, input: input() }]; } } as FakeStep);
  const t = testApp({ groq: [
    calls("workspace_open", () => ({ title: "Parser", objective: "A small parser" })),
    calls("update_plan", () => ({ steps: [{ title: "Write it", status: "in_progress" }] })),
    calls("workspace_write", () => ({ workspace: ws(), path: "parse.cjs", content: CODE })),
    calls("workspace_read", () => ({ workspace: ws(), path: "parse.cjs" })),
    ...Array.from({ length: 12 }, () => ({ reply: "It takes the part after the dashes." })),
  ] }, {}, { workspaceOutputs: fs.mkdtempSync(path.join(os.tmpdir(), "code-readable-")) });
  at.dataDir = t.dataDir;
  const chat = t.app.orchestrator.createSession();
  await t.app.orchestrator.handle(chat, "write a small parser program in a workspace");
  const again = t.app.sessions.load(chat.id)!; // what a restart, or a goal's next session, starts from
  const before = t.groq.calls.length;
  await t.app.orchestrator.handle(again, "what does parse do with its first argument?");
  const seen = t.groq.calls.slice(before).flatMap((c) => c.messages);
  const written = seen.flatMap((m) => m.toolCalls ?? []).find((c) => c.name === "workspace_write")!;
  assert.equal((written.input as { content: string }).content, CODE);
  assert.ok(!JSON.stringify(again.messages).includes("[REDACTED]"), JSON.stringify(again.messages).match(/.{60}\[REDACTED\].{20}/)?.[0]);
  t.app.close();
});

const strict = (x: string) => redactRecord(x, [FAKE_GROQ_KEY]);
const code = (x: string) => redactCode(x, [FAKE_GROQ_KEY]);
const talk = (name: string, input: unknown, answer: string): ChatMessage[] => [
  { role: "assistant", text: "", toolCalls: [{ id: "1", name, input }], native: { provider: "groq", content: { tool_calls: [{ id: "1", function: { name, arguments: JSON.stringify(input) } }] } } },
  { role: "tool", toolCallId: "1", text: answer },
];

test("E-1560: a real credential in a project's code is still blacked out on the disk", () => {
  const file = `const client = connect("${FAKE_GROQ_KEY}");\nconst token = "aB3dE5fG7hJ9kL1mN3pQ5";\nconst db = "postgres://shop:Winter-2026@db.example.com/shop";\n`;
  const saved = JSON.stringify(savedForm({ id: "s", messages: talk("workspace_write", { workspace: "w-abcdefghijkl", path: "a.js", content: file }, file) }, strict, code));
  for (const secret of [FAKE_GROQ_KEY, "aB3dE5fG7hJ9kL1mN3pQ5", "Winter-2026"]) assert.ok(!saved.includes(secret), `${secret} is on the disk`);
});

test("E-1560: outside a project's code nothing changes: a command, a page, a file of the computer and what he types", () => {
  const line = "SHOP_API_KEY=ab-12-cd-34-ef password: Winter-2026";
  for (const [name, input] of [["server_shell", { command: line }], ["fetch_url", { url: "https://example.com" }], ["read_file", { path: "/home/me/shop.env.txt" }], ["my_connector", { name: "x" }]] as const) {
    const saved = JSON.stringify(savedForm({ id: "s", messages: [{ role: "user", text: line }, ...talk(name, input, line)] }, strict, code));
    assert.ok(!saved.includes("ab-12-cd-34-ef") && !saved.includes("Winter-2026"), `${name}: ${saved}`);
  }
  // The rest of a turn that also writes code keeps the strict rule.
  const turn: ChatMessage[] = [{ role: "assistant", text: line, toolCalls: [{ id: "1", name: "workspace_write", input: { path: "a.js", content: "const key = a.slice(2);" } }, { id: "2", name: "server_shell", input: { command: line } }] }, { role: "tool", toolCallId: "2", text: line }];
  const saved = savedForm({ id: "s", messages: turn }, strict, code);
  assert.equal((saved.messages[0]!.toolCalls![0]!.input as { content: string }).content, "const key = a.slice(2);");
  assert.ok(!JSON.stringify(saved).includes("ab-12-cd-34-ef"), JSON.stringify(saved));
});
