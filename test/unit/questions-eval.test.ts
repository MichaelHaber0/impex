// The harness of `npm run eval:questions` (evals/questions.ts, E-103): a filter that matches nothing fails, and a run
// that does not return is stopped and waited for before the next run changes the working folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import type { Tool } from "../../src/tools/registry.ts";
import { isStuck, run, world } from "../../evals/questions.ts";

const root = path.resolve(import.meta.dirname, "../..");

test("a filter that matches no scenario fails the eval and names the filter", () => {
  const r = spawnSync(process.execPath, ["--import", "./test/temp-sandbox.ts", "evals/questions.ts", "no-such-scenario"], { cwd: root, encoding: "utf8", timeout: 60_000 });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /No scenario matches "no-such-scenario"/);
  assert.doesNotMatch(r.stdout, /scenarios pass/);
});

test("the eval runs when started through a symlinked folder", { skip: process.platform === "win32" }, () => {
  const link = path.join(os.tmpdir(), `impex-link-${process.pid}`);
  fs.symlinkSync(root, link, "dir");
  try {
    const r = spawnSync(process.execPath, ["--import", "./test/temp-sandbox.ts", path.join(link, "evals", "questions.ts"), "no-such-scenario"], { cwd: link, encoding: "utf8", timeout: 60_000 });
    assert.equal(r.status, 1); // it ran main(); before, a path through a link ran nothing and exited 0
    assert.match(r.stderr, /No scenario matches "no-such-scenario"/);
  } finally {
    fs.unlinkSync(link);
  }
});

test("a run that does not return is stopped through its signal and waited for", async () => {
  const start = process.cwd();
  let stopped = false;
  const waitForever: Tool<Record<string, never>> = {
    name: "wait_forever",
    description: "Wait.",
    risk: "read_only",
    input: z.object({}).strict(),
    run: (_i, ctx) => new Promise<string>((_, reject) => ctx.signal.addEventListener("abort", () => { stopped = true; reject(new Error("stopped")); }, { once: true })),
  };
  let w: ReturnType<typeof world> | undefined;
  try {
    w = world("full", ({ n }) => (n === 0 ? { call: [{ name: "wait_forever", input: {} }] } : { say: "Done." }), [waitForever]);
    await assert.rejects(run(w, "Wait for it.", undefined, 300), /did not return within 0\.3 s; it was stopped/);
    assert.equal(stopped, true);
  } finally {
    w?.app.close();
    process.chdir(start);
  }
});

test("a tool that ignores its signal still ends with its stopped task (ADR-0104), so the run is not left going", async () => {
  const start = process.cwd();
  const ignoresSignal: Tool<Record<string, never>> = {
    name: "ignore_stop",
    description: "Wait without listening.",
    risk: "read_only",
    input: z.object({}).strict(),
    run: () => new Promise<string>(() => {}),
  };
  let w: ReturnType<typeof world> | undefined;
  try {
    w = world("full", ({ n }) => (n === 0 ? { call: [{ name: "ignore_stop", input: {} }] } : { say: "Done." }), [ignoresSignal]);
    await assert.rejects(run(w, "Wait for it.", undefined, 300), /did not return within 0\.3 s; it was stopped/);
  } finally {
    w?.app.close();
    process.chdir(start);
  }
});

test("a task that does not end even when stopped stops the eval: no further run starts", async () => {
  // A loop fault no tool can cause (the test above): handle() never settles. Kept last: it leaves the module stuck.
  let aborted = false;
  const app = {
    prompts: { open: () => [], answer: () => undefined },
    windowSeen: () => undefined,
    orchestrator: { createSession: () => "s", handle: (_s: string, _t: string, o: { signal: AbortSignal }) => { o.signal.addEventListener("abort", () => { aborted = true; }); return new Promise(() => {}); } },
  };
  const w = { app } as unknown as ReturnType<typeof world>;
  assert.equal(isStuck(), false);
  await assert.rejects(run(w, "Wait for it.", undefined, 50, 50), /did not stop within 0\.05 s of being stopped, so no further run starts/);
  assert.equal(aborted, true);
  assert.equal(isStuck(), true);
  await assert.rejects(run(w, "Next one."), /a previous task did not stop; no further run starts/);
});
