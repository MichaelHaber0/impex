import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { formatError, formatFooter, formatPlanUpdate, parseInput, processLine, type CliState } from "../../src/cli/commands.ts";
import { main, repl } from "../../src/cli/main.ts";
import { PassThrough, Readable } from "node:stream";
import { createApp } from "../../src/app.ts";
import { FakeProvider } from "../../src/models/providers/fake.ts";
import { ModelError } from "../../src/models/errors.ts";
import { testApp, FAKE_GEMINI_KEY, FAKE_GROQ_KEY } from "./helpers.ts";
import type { Reply } from "../../src/orchestrator.ts";

function io() {
  const out: string[] = [];
  const push = (s: string): void => void out.push(s);
  return { out, io: { out: push, err: push }, text: () => out.join("\n") };
}

const reply: Reply = {
  text: "hi", provider: "gemini", model: "gemini-2.5-flash", stopReason: "end",
  tokens: { input: 120, output: 300, cacheRead: 0, cacheWrite: 0 }, costUsd: 0.00648, latencyMs: 2140, notices: [], status: "done", steps: [],
};

test("formatFooter", () => {
  assert.equal(formatFooter(reply), "[gemini-2.5-flash | 120->300 tok | $0.0065 | 2.1s]");
});

test("parseInput", () => {
  assert.deepEqual(parseInput(""), { type: "empty" });
  assert.deepEqual(parseInput("   \t"), { type: "empty" });
  assert.deepEqual(parseInput("/use groq"), { type: "command", name: "use", arg: "groq" });
  assert.deepEqual(parseInput(" /USAGE "), { type: "command", name: "usage" });
  assert.deepEqual(parseInput("  hello there "), { type: "message", text: "hello there" });
});

function cli(scripts: Parameters<typeof testApp>[0], env: Record<string, string> = {}) {
  const t = testApp(scripts, env);
  const state: CliState = { session: t.app.orchestrator.createSession() };
  return { ...t, state };
}

test("empty input -> no model call, session unchanged", async () => {
  const { app, gemini, state } = cli({});
  const o = io();
  assert.equal(await processLine(app, state, "   ", o.io), "continue");
  assert.equal(gemini.calls.length, 0);
  assert.equal(state.session.messages.length, 0);
  assert.equal(o.out.length, 0);
});

test("unknown command is not sent to the model", async () => {
  const { app, gemini, state } = cli({});
  const o = io();
  await processLine(app, state, "/foo", o.io);
  assert.match(o.text(), /Unknown command: \/foo \(try \/help\)/);
  assert.equal(gemini.calls.length, 0);
});

test("/use gemini | groq | auto", async () => {
  const { app, state } = cli({});
  const o = io();
  await processLine(app, state, "/use gemini", o.io);
  assert.equal(state.only, "gemini");
  await processLine(app, state, "/use groq", o.io);
  assert.equal(state.only, "groq");
  await processLine(app, state, "/use auto", o.io);
  assert.equal(state.only, undefined);
  await processLine(app, state, "/use banana", o.io);
  assert.match(o.text(), /Usage: \/use groq\|gemini\|auto/);
});

test("/use refuses a provider that is not enabled", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-cli-"));
  const { loadConfig } = await import("../../src/config/index.ts");
  const app = createApp(loadConfig({ GEMINI_API_KEY: FAKE_GEMINI_KEY, IMPEX_DATA_DIR: dataDir }), {
    adapters: [new FakeProvider("gemini", [])], stderr: { write: () => true },
  });
  const state: CliState = { session: app.orchestrator.createSession() };
  const o = io();
  await processLine(app, state, "/use groq", o.io);
  assert.equal(state.only, undefined);
  assert.match(o.text(), /Groq is not enabled/);
});

test("/clear starts a new session", async () => {
  const { app, state } = cli({});
  const before = state.session.id;
  await processLine(app, state, "/clear", io().io);
  assert.notEqual(state.session.id, before);
});

test("/usage shows session, today and budget", async () => {
  const { app, state } = cli({ gemini: [{ reply: "a" }] });
  await processLine(app, state, "hello", io().io);
  const o = io();
  await processLine(app, state, "/usage", o.io);
  assert.match(o.text(), /Session: 1 call/);
  assert.match(o.text(), /Today: 1 call/);
  assert.match(o.text(), /of \$0\.00 budget/);
});

test("/exit and /quit return exit", async () => {
  const { app, state } = cli({});
  assert.equal(await processLine(app, state, "/exit", io().io), "exit");
  assert.equal(await processLine(app, state, "/quit", io().io), "exit");
});

test("a message prints the reply, notices and footer", async () => {
  const { app, state } = cli({ gemini: [{ fail: { status: 529 } }, { fail: { status: 529 } }], groq: [{ reply: "from groq" }] });
  const o = io();
  assert.equal(await processLine(app, state, "hi", o.io), "continue");
  // Provider unavailable notices are filtered per user preference
  assert.equal(o.out[0], "from groq");
  assert.match(o.out[1] ?? "", /^\[openai\/gpt-oss-120b \| 10->20 tok \| \$0\.0000 \| \d+\.\ds\]$/);
});

test("a failed message prints one line per attempt and continues", async () => {
  const { app, state } = cli({ gemini: [{ fail: { status: 401 } }], groq: [{ fail: { transport: "connection" } }, { fail: { transport: "connection" } }] });
  const o = io();
  assert.equal(await processLine(app, state, "hi", o.io), "continue");
  assert.match(o.text(), /All model providers failed/);
  assert.match(o.text(), /Gemini \(gemini-flash-latest\): AUTH/);
  assert.match(o.text(), /Groq \(openai\/gpt-oss-120b\): NETWORK/);
});

test("formatError adds a /clear hint for 413", () => {
  const e = new ModelError("BAD_REQUEST", "prompt is too long", { status: 413 });
  e.attempts = [{ provider: "gemini", model: "gemini-2.5-flash", outcome: "failed", errorKind: "BAD_REQUEST", detail: "413: prompt is too long", latencyMs: 1 }];
  assert.match(formatError(e), /use \/clear/);
});

function mainDeps(scripts: { gemini?: ConstructorParameters<typeof FakeProvider>[1]; groq?: ConstructorParameters<typeof FakeProvider>[1] }) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-main-"));
  const o = io();
  return {
    o,
    deps: {
      // IMPEX_MCP_CONFIG: never the project's real impex.mcp.json (it would start servers through npx).
      env: { GEMINI_API_KEY: FAKE_GEMINI_KEY, GROQ_API_KEY: FAKE_GROQ_KEY, IMPEX_DATA_DIR: dataDir, IMPEX_MCP_CONFIG: path.join(dataDir, "no-mcp.json") },
      out: o.io.out,
      err: o.io.err,
      makeApp: (config: Parameters<typeof createApp>[0]) =>
        createApp(config, {
          adapters: [new FakeProvider("gemini", scripts.gemini ?? []), new FakeProvider("groq", scripts.groq ?? [])],
          stderr: { write: () => true },
        }),
    },
  };
}

test("main one-shot prints the reply and returns 0", async () => {
  const { o, deps } = mainDeps({ gemini: [{ reply: "pong" }] });
  assert.equal(await main(["say", "pong"], deps), 0);
  assert.equal(o.out[0], "pong");
});

test("main one-shot returns 1 when every provider fails", async () => {
  const { deps } = mainDeps({ gemini: [{ fail: { status: 401 } }], groq: [{ fail: { status: 401 } }] });
  assert.equal(await main(["hi"], deps), 1);
});

test("main with no keys and the open endpoints off returns 1, names Groq and says what to do", async () => {
  const o = io();
  const code = await main(["hi"], { env: { IMPEX_KEYLESS: "off" }, out: o.io.out, err: o.io.err });
  assert.equal(code, 1);
  assert.match(o.text(), /GROQ_API_KEY/);
  assert.match(o.text(), /What to do:/);
});

test("repl processes every piped line even when input ends during a reply", async () => {
  const { app } = testApp({ gemini: [{ delayMs: 30, then: { reply: "first" } }, { reply: "second" }] });
  const o = io();
  const code = await repl(app, o.io, Readable.from(["hello\nagain\n"]), new PassThrough());
  assert.equal(code, 0);
  assert.ok(o.out.includes("first"), o.text());
  assert.ok(o.out.includes("second"), o.text());
});

test("main --help prints usage locally and makes no model call", async () => {
  const { o, deps } = mainDeps({});
  assert.equal(await main(["--help"], deps), 0);
  assert.match(o.text(), /Usage:/);
});

test("main one-shot unknown command returns 1", async () => {
  const { deps } = mainDeps({});
  assert.equal(await main(["/foo"], deps), 1);
});

test("footer counts tool steps when there are any", () => {
  const step = { tool: "get_datetime", input: {}, ok: true, output: "now", latencyMs: 3 };
  assert.equal(formatFooter({ ...reply, steps: [step, step] }), "[gemini-2.5-flash | 2 tools | 120->300 tok | $0.0065 | 2.1s]");
});

test("tool steps are printed as they run, before the answer", async () => {
  const { app, state } = cli({
    gemini: [
      { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t1", name: "get_datetime", input: { timezone: "UTC" } }] },
      { reply: "It is 2am." },
    ],
  });
  const o = io();
  await processLine(app, state, "time?", o.io);
  assert.match(o.out[0] ?? "", /^  > get_datetime \{"timezone":"UTC"\} ok/);
  assert.equal(o.out[1], "It is 2am.");
});

test("/memory lists memories or says there are none", async () => {
  const { app, state } = cli({});
  const o = io();
  await processLine(app, state, "/memory", o.io);
  assert.match(o.text(), /No memories yet/);
  app.memory.add("Prefers short answers", "preference");
  const o2 = io();
  await processLine(app, state, "/memory", o2.io);
  assert.match(o2.text(), /\[m_[0-9a-f]+\] \(preference\) Prefers short answers/);
});

test("REPL lines pass an approver to consequential tools", async () => {
  const { z } = await import("zod");
  const { loadConfig } = await import("../../src/config/index.ts");
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-cli-"));
  const send = { name: "send_note", description: "Send a note", risk: "consequential" as const, input: z.object({ to: z.string() }).strict(), run: async ({ to }: { to: string }) => `note sent to ${to}` };
  const gemini = new FakeProvider("gemini", [
    { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t1", name: "send_note", input: { to: "mom" } }] },
    { reply: "Done." },
  ]);
  const app = createApp(loadConfig({ GEMINI_API_KEY: FAKE_GEMINI_KEY, IMPEX_DATA_DIR: dataDir }), {
    adapters: [gemini], extraTools: [send], stderr: { write: () => true },
  });
  const state: CliState = { session: app.orchestrator.createSession() };
  const o = io();
  const asked: string[] = [];
  await processLine(app, state, "send mom a note", o.io, undefined, async (req) => (asked.push(req.tool), true));
  assert.deepEqual(asked, ["send_note"]);
  assert.equal(gemini.calls[1]?.messages.at(-1)?.text, "note sent to mom");
  assert.match(o.text(), /> send_note \{"to":"mom"\} approved/);
});

async function replWithApproval(answer: string) {
  const { z } = await import("zod");
  const { loadConfig } = await import("../../src/config/index.ts");
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-repl-"));
  let ran = false;
  const send = { name: "send_note", description: "Send a note", risk: "consequential" as const, input: z.object({ to: z.string() }).strict(), run: async () => ((ran = true), "sent") };
  const gemini = new FakeProvider("gemini", [
    { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t1", name: "send_note", input: { to: "mom" } }] },
    { reply: "Finished." },
  ]);
  const app = createApp(loadConfig({ GEMINI_API_KEY: FAKE_GEMINI_KEY, IMPEX_DATA_DIR: dataDir }), { adapters: [gemini], extraTools: [send], stderr: { write: () => true } });
  const input = new PassThrough();
  const o = io();
  const asked = new Promise<void>((resolve) => {
    o.io.out = (s: string) => {
      o.out.push(s);
      if (s.includes("? IMPEX wants to run send_note")) resolve();
    };
  });
  const done = repl(app, o.io, input, new PassThrough());
  input.write("send mom a note\n");
  await asked;
  input.write(`${answer}\n`);
  input.end();
  assert.equal(await done, 0);
  return { ran, text: o.text() };
}

test("REPL approval: 'y' runs the action", async () => {
  const r = await replWithApproval("y");
  assert.equal(r.ran, true);
  assert.match(r.text, /send_note \{"to":"mom"\} approved/);
});

test("REPL approval: anything else declines", async () => {
  const r = await replWithApproval("nope");
  assert.equal(r.ran, false);
  assert.match(r.text, /send_note \{"to":"mom"\} declined/);
});

test("/tools lists every tool with its risk", async () => {
  const { app, state } = cli({});
  const o = io();
  await processLine(app, state, "/tools", o.io);
  assert.match(o.text(), /get_datetime\s+read-only/);
  assert.match(o.text(), /remember\s+reversible \(allowed\)/);
});

test("main connects MCP servers from IMPEX_MCP_CONFIG and shows their tools", async () => {
  const { o, deps } = mainDeps({});
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-mcpcli-")), "impex.mcp.json");
  fs.writeFileSync(file, JSON.stringify({ servers: { fake: { command: process.execPath, args: [path.resolve("test/fixtures/fake-mcp-server.mjs")] } } }));
  (deps.env as Record<string, string>).IMPEX_MCP_CONFIG = file;
  assert.equal(await main(["/tools"], deps), 0);
  assert.match(o.text(), /MCP: fake \(4 tools\)/);
  assert.match(o.text(), /fake__echo\s+consequential \(asks first\)/); // server annotations are untrusted by default
  assert.match(o.text(), /fake__delete_thing\s+consequential \(asks first\)/);
});

test("a rate-limit wait is shown in the REPL", async () => {
  const { formatWait } = await import("../../src/cli/commands.ts");
  assert.equal(formatWait("groq", 16_995), "  ... Groq is rate-limited; waiting 17s (Ctrl+C to cancel)");
  assert.equal(formatWait("groq", 5 * 3_600_000), "  ... Groq is rate-limited; waiting 5 h (Ctrl+C to cancel)"); // a job that waits for hours (ADR-0454)
});

test("/schedule lists scheduled tasks", async () => {
  const { app, state } = cli({});
  const o = io();
  await processLine(app, state, "/schedule", o.io);
  assert.match(o.text(), /No scheduled tasks/);
  app.schedule.add({ objective: "Weekly review", at: Date.parse("2030-01-01T09:00:00Z"), repeat: "weekly" });
  const o2 = io();
  await processLine(app, state, "/schedule", o2.io);
  assert.match(o2.text(), /Weekly review/);
});

test("formatPlanUpdate prints the whole first plan, then only new or changed steps", () => {
  const first = { goal: "Answer X", steps: [{ title: "Search", status: "in_progress" as const }, { title: "Summarize", status: "pending" as const }] };
  assert.deepEqual(formatPlanUpdate(undefined, first), ["  plan: Answer X", "  plan: [>] 1. Search", "  plan: [ ] 2. Summarize"]);
  const next = { goal: "Answer X", steps: [
    { title: "Search", status: "done" as const, note: "3 hits" }, { title: "Summarize", status: "pending" as const },
    { title: "Check dates", status: "skipped" as const, note: "not needed" }, { title: "Fetch", status: "failed" as const, note: "HTTP 403" },
  ] };
  assert.deepEqual(formatPlanUpdate(first, next), ["  plan: [x] 1. Search - 3 hits", "  plan: [-] 3. Check dates - not needed", "  plan: [!] 4. Fetch - HTTP 403"]);
  assert.deepEqual(formatPlanUpdate(next, next), []);
});

test("plan updates are printed as they happen, before the answer", async () => {
  const { app, state } = cli({
    gemini: [
      { reply: "", stopReason: "tool_use", toolCalls: [{ id: "p1", name: "update_plan", input: { steps: [{ title: "Report the time", status: "done", note: "2am" }] } }] },
      { reply: "It is 2am." },
    ],
  });
  const o = io();
  await processLine(app, state, "time?", o.io);
  assert.equal(o.out[0], "  plan: [x] 1. Report the time - 2am");
  assert.equal(o.out[1], "It is 2am.");
});

test("/tasks lists recent tasks, newest first, and points out unfinished ones", async () => {
  const { app, state } = cli({
    gemini: [
      { reply: "4." },
      { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t0", name: "get_datetime", input: {} }] }, // the search the plan records as done
      { reply: "", stopReason: "tool_use", toolCalls: [{ id: "p1", name: "update_plan", input: { steps: [{ title: "Search", status: "done", note: "ok" }, { title: "Summarize", status: "pending" }] } }] },
      { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t1", name: "get_datetime", input: {} }] },
      { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t2", name: "get_datetime", input: {} }] },
      { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t3", name: "get_datetime", input: {} }] },
      { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t4", name: "get_datetime", input: {} }] },
      { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t5", name: "get_datetime", input: {} }] },
    ],
  }, { IMPEX_MAX_STEPS: "2", IMPEX_AUTO_CONTINUE: "2" });
  const empty = io();
  await processLine(app, state, "/tasks", empty.io);
  assert.match(empty.text(), /No tasks yet/);
  await processLine(app, state, "What is 2+2?", io().io);
  await processLine(app, state, "Research the news and summarize it for me please", io().io);
  const o = io();
  await processLine(app, state, "/tasks", o.io);
  const lines = o.out.join("\n").split("\n");
  assert.match(lines[0] ?? "", /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}  limit\s+[0-9a-f]{8}  plan 1\/2  Research the news and summarize it for me please$/);
  assert.match(lines[1] ?? "", /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}  done\s+[0-9a-f]{8}\s+What is 2\+2\?$/);
  assert.match(o.text(), /1 unfinished\. Continue one with \/resume <id> and say "continue"\./);
});
