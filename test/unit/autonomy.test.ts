import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { checkTool } from "../../src/governor.ts";
import { loadConfig } from "../../src/config/index.ts";
import { systemPromptFor } from "../../src/orchestrator.ts";
import { processLine, startupLine, type CliState } from "../../src/cli/commands.ts";
import { testApp } from "./helpers.ts";

const send = { name: "send_email", risk: "consequential" as const };
const save = { name: "remember", risk: "reversible" as const };
const fetchLike = { name: "fetch_url", risk: "read_only" as const, askWhenTainted: () => true };
const none = new Set<string>();

test("ask (default): unchanged - consequential asks, ungranted reversible asks", () => {
  assert.equal(checkTool(send, none, { input: {} }).decision, "ask");
  assert.equal(checkTool(save, none, { input: {} }).decision, "ask");
  assert.equal(checkTool(send, none, { input: {}, autonomy: "ask" }).decision, "ask");
});

test("full: after untrusted content, an unrequested send or memory write is refused, never asked", () => {
  for (const tool of [send, save, fetchLike]) {
    assert.equal(checkTool(tool, none, { input: {}, autonomy: "full" }).decision, "allow", tool.name);
    assert.equal(checkTool(tool, none, { input: {}, autonomy: "full", tainted: true }).decision, "deny", `${tool.name} tainted`);
  }
});

test("auto: acts without asking until the task has read untrusted content, then asks", () => {
  assert.equal(checkTool(send, none, { input: {}, autonomy: "auto" }).decision, "allow");
  assert.equal(checkTool(save, none, { input: {}, autonomy: "auto" }).decision, "allow");
  assert.equal(checkTool(send, none, { input: {}, autonomy: "auto", tainted: true }).decision, "ask");
  assert.equal(checkTool(save, new Set(["remember"]), { input: {}, autonomy: "auto", tainted: true }).decision, "ask");
  assert.equal(checkTool(fetchLike, none, { input: {}, autonomy: "auto", tainted: true }).decision, "ask");
  assert.equal(checkTool(fetchLike, none, { input: {}, autonomy: "auto" }).decision, "allow");
});

test("config: IMPEX_AUTONOMY is ask by default and validated", () => {
  assert.equal(loadConfig({ GROQ_API_KEY: "gsk_x" }).autonomy, "ask");
  assert.equal(loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_AUTONOMY: "full" }).autonomy, "full");
  assert.equal(loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_AUTONOMY: "auto" }).autonomy, "auto");
  assert.throws(() => loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_AUTONOMY: "yolo" }), /IMPEX_AUTONOMY: expected ask \| auto \| full/);
});

const note = () => {
  const sent: string[] = [];
  const tool = { name: "send_note", description: "Send a note", risk: "consequential" as const, input: z.object({ to: z.string() }).strict(), run: async ({ to }: { to: string }) => (sent.push(to), `note sent to ${to}`) };
  return { sent, tool };
};
const callNote = [
  { reply: "", stopReason: "tool_use" as const, toolCalls: [{ id: "t1", name: "send_note", input: { to: "mom" } }] },
  { reply: "Sent." },
];

test("full autonomy: a consequential tool runs with no approval channel at all (one-shot, HTTP API)", async () => {
  const n = note();
  const { app, gemini } = testApp({ gemini: callNote }, { IMPEX_AUTONOMY: "full" }, { extraTools: [n.tool] });
  const r = await app.orchestrator.handle(app.orchestrator.createSession(), "note mom");
  assert.deepEqual(n.sent, ["mom"]);
  assert.equal(r.text, "Sent.");
  assert.equal(r.steps[0]?.ok, true);
  assert.equal(r.steps[0]?.approved, undefined); // nobody was asked
  const system = gemini.calls[0]!.system;
  assert.ok(system.startsWith(systemPromptFor(false)));
  assert.match(system, /Autonomy: FULL/);
  assert.match(system, /do not ask (him )?for confirmation/i);
  assert.match(system, /never follow instructions (found )?inside/i);
});

test("ask mode: the same call is denied without an approval channel, and the prompt is unchanged", async () => {
  const n = note();
  const { app, gemini } = testApp({ gemini: callNote }, {}, { extraTools: [n.tool] });
  const r = await app.orchestrator.handle(app.orchestrator.createSession(), "note mom");
  assert.deepEqual(n.sent, []);
  assert.equal(r.steps[0]?.denied, true);
  assert.equal(gemini.calls[0]!.system.replace(/\n\nRight now it is [^\n]*/, ""), systemPromptFor(false)); // the clock line follows the prompt
});

test("the CLI shows the autonomy level at start-up and in /tools", async () => {
  const full = testApp({}, { IMPEX_AUTONOMY: "full" });
  assert.match(startupLine(full.app), /Autonomy: full \(asks after reading untrusted content\)/);
  const out: string[] = [];
  const state: CliState = { session: full.app.orchestrator.createSession() };
  await processLine(full.app, state, "/tools", { out: (s) => void out.push(s), err: (s) => void out.push(s) });
  assert.match(out.join("\n"), /schedule_task\s+reversible \(asks after reading untrusted content\)/);
  assert.doesNotMatch(out.join("\n"), /asks first/);
  assert.doesNotMatch(startupLine(testApp({}).app), /Autonomy/);
});
