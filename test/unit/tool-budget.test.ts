// E-07: the always-sent tool list is part of every model call, and the free tiers count it (Groq allows about
// 8K tokens a minute). The system prompt has a size guard (learning.test.ts); this is the same guard for the tool
// specs sent before any group is loaded. If it fails, put the new tool in a group instead of raising the budget.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { testApp } from "./helpers.ts";

const ok = () => ({ stdout: "", stderr: "", code: 0 });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-budget-"));

async function alwaysSent(platform: NodeJS.Platform, env: Record<string, string>): Promise<number> {
  const { app, gemini, groq } = testApp({ gemini: [{ reply: "Hi." }], groq: [{ reply: "Hi." }] }, env, { platform, pcExec: async () => ok(), selfRoot: tmp(), git: async () => ok(), selfRun: async () => ok(), selfBoot: async () => ({ ok: true, detail: "ok" }) });
  // The first real request of a plain question that loads no group: exactly the tools the agent loop sends (the
  // always-on specs, the plan tool and the group loader with every group's description). A bare greeting is
  // answered without tools, so it would measure nothing.
  await app.orchestrator.handle(app.orchestrator.createSession(), "What is 17 times 23?");
  const first = [...gemini.calls, ...groq.calls][0];
  assert.ok(first?.tools?.length, "a model call with tools was made");
  return JSON.stringify(first.tools).length;
}

// Measured 2026-12-03 on main 8ee4a9b: 17,163 characters (about 4,300 tokens) plain, 17,492 with PC control and self-improvement. The budget leaves
// about 10% room.
const BUDGET = 18_900;

test("the always-sent tool specs stay inside their budget", async () => {
  const plain = await alwaysSent("linux", {});
  const full = Math.max(await alwaysSent("win32", { IMPEX_PC_CONTROL: "on", IMPEX_SELF_IMPROVE: "on" }), await alwaysSent("linux", { IMPEX_PC_CONTROL: "on", IMPEX_SELF_IMPROVE: "on" }));
  assert.ok(plain <= BUDGET, `plain setup sends ${plain} characters of tool specs (budget ${BUDGET}); put new tools in a group`);
  assert.ok(full <= BUDGET, `full setup sends ${full} characters of tool specs (budget ${BUDGET}); put new tools in a group`);
});

// E-04: an MCP server started with npx runs whatever version the registry serves that day. The checked-in configs pin it.
test("the checked-in MCP configs pin every npx package to a version", () => {
  for (const file of ["impex.mcp.json", "impex.mcp.example.json"]) {
    const cfg = JSON.parse(fs.readFileSync(file, "utf8")) as { servers: Record<string, { command?: string; args?: string[] }> };
    for (const [name, s] of Object.entries(cfg.servers)) {
      if (!/^npx(\.cmd)?$/.test(s.command ?? "")) continue;
      const pkg = (s.args ?? []).find((a) => !a.startsWith("-"));
      assert.match(pkg ?? "", /^(@[\w.-]+\/)?[\w.-]+@\d+\.\d+\.\d+$/, `${file}: server ${name} runs ${pkg} without a pinned version`);
    }
  }
});
