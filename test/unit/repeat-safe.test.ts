// E-388: live run 2026-12-12 (HTTP API, keyless free models): "make me a logo" met a 503 from the free image service,
// the model asked again, the second image was made and attached, and the task still ended "incomplete" with
// "generate_image: outcome unknown ... check before doing it again". A tool whose repeat can do no harm (it makes one
// more file) has no outcome worth being unsure about: a later success settles the failed try.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { unsettledActions } from "../../src/brain/evidence.ts";
import type { StepRecord } from "../../src/brain/agent.ts";
import { createToolRegistry, type Tool, type ToolContext } from "../../src/tools/registry.ts";
import { imageTools } from "../../src/tools/builtin/image.ts";

const ctx = (): ToolContext => ({ signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch });
const call = (name: string, input: unknown) => ({ id: "c1", name, input });
const step = (s: Partial<StepRecord> & { tool: string }): StepRecord => ({ input: {}, ok: true, output: "", latencyMs: 0, risk: "reversible", ...s });

test("E-388: a repeat-safe tool that met a 503 is a plain temporary failure, not an unknown outcome", async () => {
  const make = (repeatSafe: boolean): Tool<Record<string, never>> => ({
    name: repeatSafe ? "draw" : "post", description: "x", risk: "reversible", ...(repeatSafe ? { repeatSafe } : {}),
    input: z.object({}), run: async () => { throw new Error("Pollinations image generation failed (HTTP 503)."); },
  });
  const registry = createToolRegistry([make(true), make(false)]);
  const safe = await registry.execute(call("draw", {}), ctx());
  assert.equal(safe.isError, true);
  assert.equal(safe.unknown, undefined, "no unknown outcome for a tool whose repeat does no harm");
  assert.doesNotMatch(safe.text, /Do not send it again/);
  const unsafe = await registry.execute(call("post", {}), ctx());
  assert.equal(unsafe.unknown, true, "every other action keeps the old rule");
});

test("E-388: generate_image is repeat-safe, and a later success settles its failed try", () => {
  const tool = imageTools("/tmp/x").find((t) => t.name === "generate_image")!;
  assert.equal(tool.repeatSafe, true);
  const steps = [
    step({ tool: "generate_image", ok: false, errorClass: "ambiguous", input: { prompt: "a bakery logo" }, output: "Tool generate_image failed: HTTP 503" }),
    step({ tool: "generate_image", input: { prompt: "a bakery logo, simple" } }),
  ];
  assert.deepEqual(unsettledActions(steps), []);
  // an unknown outcome of a tool without the flag is still not settled by a different call
  const unknown = [step({ tool: "send_money", ok: false, unknown: true, errorClass: "ambiguous", input: { to: "A" } }), step({ tool: "send_money", input: { to: "A", note: "again" } })];
  assert.equal(unsettledActions(unknown).length, 1);
});
