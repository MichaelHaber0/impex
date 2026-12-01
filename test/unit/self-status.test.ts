// Self-knowledge (ADR-0078): live state, known issues, and latest updates, searchable.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { searchSelf, selfStatusReport } from "../../src/self/status.ts";
import { testApp } from "./helpers.ts";

const root = path.resolve(import.meta.dirname, "../..");
const live = { where: "the Oracle server", uptimeH: 3, connections: [{ name: "brevo", status: "connected" }, { name: "canva", status: "sign_in" }], jobs: { total: 4, triggers: 1 }, goals: 0, health: "The server: all good." };

test("the overview: right now, known issues, and latest updates", () => {
  const r = selfStatusReport(root, live);
  assert.match(r, /^Right now: the Oracle server, up 3 h\. 4 scheduled jobs \(1 trigger\), 0 background goals running\. Waiting for Michael's sign-in: canva\./);
  assert.match(r, /The server: all good\./);
  assert.match(r, /Known issues and limits:[\s\S]*WhatsApp Cloud API.*Outbound messaging remains paused/);
  assert.match(r, /Latest updates \(newest first\):\n- 20\d\d-\d\d-\d\d /);
});

test("a topic finds everything IMPEX knows about it, across status, changelog and decisions", () => {
  const w = searchSelf(root, "whatsapp");
  assert.ok(w.some((l) => l.startsWith("impex-status.md:") && /WhatsApp Cloud API.*legacy listener is disabled/i.test(l)));
  assert.match(selfStatusReport(root, live, "time limit"), /What I know about "time limit":[\s\S]*no time limit/i);
  assert.match(selfStatusReport(root, live, "zebra stripes"), /Nothing in my status/);
});

test("in the app, self_status sees its real state and IMPEX is told to use it", async () => {
  const { app } = testApp({});
  const out = String(await app.tools.get("self_status")!.run({}, { signal: new AbortController().signal } as never));
  assert.match(out, /^Right now: /);
  const { SYSTEM_PROMPT } = await import("../../src/orchestrator.ts");
  assert.match(SYSTEM_PROMPT, /call self_status/);
});
