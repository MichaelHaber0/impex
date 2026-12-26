// Truthful step outcomes (audit 2026-11-27, phase 1): a tool that ran but did not do its job is a FAILED step, so
// nothing downstream (claim checks, gates, lessons, scores) mistakes it for a success.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { pcBridgeTool } from "../../src/bridge.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { testApp } from "./helpers.ts";

const ctx = () => ({ signal: new AbortController().signal }) as never;
const call = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });

test("a tool result marked failed is recorded as a failed step, not a success", async () => {
  const exportCsv: Tool<Record<string, never>> = {
    name: "export_csv", description: "Export the leads to a CSV.", risk: "reversible", input: z.object({}).strict(),
    run: async () => ({ text: "exit code 1\nPermission denied: leads.csv", failed: true }),
  };
  const { app } = testApp({ gemini: [call("1", "export_csv", {}), { reply: "The export failed: permission denied." }] }, { IMPEX_AUTONOMY: "full" }, { extraTools: [exportCsv] });
  const r = await app.orchestrator.handle(app.orchestrator.createSession(), "Export the leads to CSV.");
  assert.equal(r.steps[0]?.tool, "export_csv");
  assert.equal(r.steps[0]?.ok, false);
  app.close();
});

const pcDo = (respond: () => Promise<Response>) => pcBridgeTool({ token: "t", fetch: (async (url: string) => (url.endsWith("/health") ? new Response("{}") : respond())) as unknown as typeof fetch });
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("pc_do: finished, stopped early, errors, unreachable and time-outs are told apart", async () => {
  const done = await pcDo(async () => reply({ reply: { text: "Opened it.", status: "done", stopReason: "end", steps: [{ tool: "open_app", ok: true }] } })).run({ task: "open notepad" }, ctx());
  assert.equal(typeof done === "object" && done.failed, false);
  assert.match(typeof done === "object" ? done.text : done, /^The PC's IMPEX finished \(1 step\)\. Its report:\nOpened it\./);

  const limit = await pcDo(async () => reply({ reply: { text: "I made 3 of 10.", status: "done", stopReason: "limit", steps: [{ tool: "write_file", ok: true }, { tool: "shell", ok: false }] } })).run({ task: "make 10 files" }, ctx());
  assert.equal(typeof limit === "object" && limit.failed, true);
  assert.match(typeof limit === "object" ? limit.text : limit, /stopped before finishing \(it hit a limit\) \(2 steps, 1 failed\)/);
  assert.doesNotMatch(typeof limit === "object" ? limit.text : limit, /The PC did it/);

  await assert.rejects(pcDo(async () => reply({ error: "busy" }, 500)).run({ task: "x" }, ctx()), /did not do it: busy/);
  await assert.rejects(pcDo(async () => { throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }); }).run({ task: "x" }, ctx()), /not reachable.*nothing was done/);
  await assert.rejects(pcDo(async () => { throw Object.assign(new Error("timed out"), { name: "TimeoutError" }); }).run({ task: "x" }, ctx()), /outcome is UNKNOWN/);
});
