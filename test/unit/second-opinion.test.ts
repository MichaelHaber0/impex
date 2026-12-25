// ChatGPT through the owner's own sign-in on the PC (ADR-0356). Mocked: a stand-in for the Codex program; nothing is asked
// of ChatGPT here (the live check is written down in the ADR).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CODEX_TEXT_ONLY_OFF, CodexAgent, type AskResult, type RunSpec } from "../../src/executive/agents.ts";
import { holdPrivate, inTaskScope } from "../../src/models/private-data.ts";
import { OPINIONS_PER_DAY, secondOpinionTool, type OpinionSource } from "../../src/tools/builtin/second-opinion.ts";
import { testApp } from "./helpers.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-op-test-"));
function rig(answer: () => AskResult = () => ({ ok: true, text: "Paris.", durationMs: 1 }), probe = { ok: true, detail: "Logged in using ChatGPT" }) {
  const clock = { t: Date.parse("2026-12-22T05:00:00Z") };
  const asked: string[] = [];
  const source: OpinionSource = { probe: async () => probe, ask: async (o) => { asked.push(o.prompt); assert.ok(fs.existsSync(o.cwd) && fs.readdirSync(o.cwd).length === 0, "an empty folder"); return answer(); } };
  const state = { unattended: false };
  const file = path.join(tmp(), "second-opinion.json");
  const make = () => secondOpinionTool({ source, file, unattended: () => state.unattended });
  const run = (tool = make()) => tool.run({ question: "What is the capital of France?" }, { signal: AbortSignal.timeout(5_000), now: () => clock.t, fetch }) as Promise<string>;
  return { run, make, asked, clock, state };
}

test("ADR-0356: a question gets ChatGPT's answer, and only the question leaves", async () => {
  const r = rig();
  assert.equal(await r.run(), "ChatGPT says:\nParis.");
  assert.match(r.asked[0]!, /What is the capital of France\?$/);
});

test("ADR-0356: refused in unattended work, with private data, and when the sign-in bills or is gone; nothing is asked then", async () => {
  const r = rig();
  r.state.unattended = true;
  await assert.rejects(r.run(), /not in scheduled or background work/);
  r.state.unattended = false;
  await inTaskScope(false, async () => { holdPrivate(); await assert.rejects(r.run(), /private data/); });
  assert.equal(r.asked.length, 0);
  const paid = rig(undefined, { ok: false, detail: "Codex is signed in with an API key (paid API billing): refused" });
  await assert.rejects(paid.run(), /API key/);
  assert.equal(paid.asked.length, 0);
});

test("ADR-0356: a daily cap that a restart does not forget, and a used-up allowance is left alone until it is back", async () => {
  const r = rig();
  for (let i = 0; i < OPINIONS_PER_DAY; i++) await r.run(r.make());
  await assert.rejects(r.run(r.make()), /are used/);
  assert.equal(r.asked.length, OPINIONS_PER_DAY);
  r.clock.t += 86_400_000;
  await r.run();
  const full = rig(() => ({ ok: false, kind: "usage_limit", error: "usage limit reached", restUntil: new Date("2026-12-22T09:00:00Z"), durationMs: 1 }));
  await assert.rejects(full.run(), /usage_limit/);
  await assert.rejects(full.run(full.make()), /used up until 2026-12-22T09:00/);
  assert.equal(full.asked.length, 1);
});

test("E-1693: the answer counts although Windows still holds the temporary folder, and questions asked at once share one cap", async (t) => {
  const r = rig();
  const remove = fs.rmSync;
  let held = 0;
  const mocked = t.mock.method(fs, "rmSync", (p: fs.PathLike, o?: fs.RmOptions) => {
    if (!path.basename(String(p)).startsWith("impex-opinion-")) return remove(p, o);
    held += 1;
    throw Object.assign(new Error("EBUSY: resource busy or locked, rmdir"), { code: "EBUSY" });
  });
  assert.equal(await r.run(), "ChatGPT says:\nParis.");
  assert.equal(held, 1);
  mocked.mock.restore();
  const many = rig();
  const all = await Promise.allSettled(Array.from({ length: OPINIONS_PER_DAY + 3 }, () => many.run()));
  assert.deepEqual([many.asked.length, all.filter((a) => a.status === "rejected").length], [OPINIONS_PER_DAY, 3]);
});

test("ADR-0356: the program is started for text only: its tools for files, commands, connected apps and memories are off", async () => {
  const seen: RunSpec[] = [];
  const agent = new CodexAgent("gpt", { command: ["node", "codex.js"], sandbox: "read-only", textOnly: true }, async (spec) => {
    seen.push(spec);
    fs.writeFileSync(spec.args[spec.args.indexOf("-o") + 1]!, "4");
    return { code: 0, stdout: "", stderr: "", timedOut: false, durationMs: 1 };
  }, {});
  const dir = tmp();
  const r = await agent.ask({ cwd: dir, prompt: "2+2", timeoutMs: 1000, scratch: (n) => path.join(dir, n), now: () => new Date() });
  assert.equal(r.ok && r.text, "4");
  const args = seen[0]!.args;
  for (const f of CODEX_TEXT_ONLY_OFF) assert.equal(args[args.indexOf(f) - 1], "--disable", f);
  for (const f of ["--ephemeral", "--ignore-user-config", 'web_search="disabled"']) assert.ok(args.includes(f), f);
  assert.equal(args[args.indexOf("--sandbox") + 1], "read-only");
  assert.equal(args.includes("--output-schema"), false);
  assert.equal(seen[0]!.stdin, "2+2", "the question goes in on stdin, never as an argument");
});

test("ADR-0356 in the app: offered only where the program is, run without a question to Michael, refused in a scheduled task", async () => {
  assert.equal(testApp({}).app.tools.get("second_opinion"), undefined);
  const asked: string[] = [];
  const source: OpinionSource = { probe: async () => ({ ok: true, detail: "" }), ask: async (o) => { asked.push(o.prompt); return { ok: true, text: "Blue.", durationMs: 1 }; } };
  const step = () => [
    { reply: "", stopReason: "tool_use" as const, toolCalls: [{ id: "t1", name: "second_opinion", input: { question: "Which colour is the sky?" } }] },
    { reply: "ChatGPT says blue." },
  ];
  const { app } = testApp({ gemini: [...step(), ...step(), ...step()], groq: [...step(), ...step(), ...step()] }, {}, { opinionSource: source });
  assert.ok(app.tools.get("second_opinion"));
  const answer = await app.orchestrator.handle(app.orchestrator.createSession(), "Ask ChatGPT for a second opinion: which colour is the sky?");
  assert.equal(asked.length, 1, JSON.stringify(answer));
  await app.orchestrator.handle(app.orchestrator.createSession(), "Ask ChatGPT for a second opinion: which colour is the sky?", { unattended: "a scheduled task" });
  assert.equal(asked.length, 1);
});
