// The Business OS refuses to run where IMPEX can use the computer without asking (ADR-0091): a shell command or a
// click it runs by itself could rewrite the owner's controls, so the two are never on together.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BusinessRuntime } from "../../../src/business-os/runtime.ts";
import { businessApi } from "../../../src/business-os/api.ts";
import { testApp } from "../helpers.ts";
import { addSignups, HOUR, T0, world } from "./kit.ts";

const REASON = "IMPEX can use this computer without asking";

const app = (env: Record<string, string>) =>
  testApp({}, env, { platform: "win32", pcExec: async () => ({ stdout: "", stderr: "", code: 0 }) }).app;

test("unsafe: computer control with autonomy above ask, read again at every step; nothing else is", () => {
  const full = app({ IMPEX_AUTONOMY: "full", IMPEX_PC_CONTROL: "on" });
  assert.match(full.businessOs.unsafe() ?? "", new RegExp(REASON));
  full.settings.set({ autonomy: "auto" });
  assert.match(full.businessOs.unsafe() ?? "", new RegExp(REASON), "auto runs commands unasked too");
  full.settings.set({ autonomy: "ask" });
  assert.equal(full.businessOs.unsafe(), undefined);
  assert.equal(app({ IMPEX_AUTONOMY: "full" }).businessOs.unsafe(), undefined, "no computer control");
});

test("unsafe: no work runs and nothing is queued, the owner is told once, and it runs again when safe", async () => {
  const w = world();
  addSignups(w, 3);
  let reason: string | undefined = REASON;
  w.os.unsafe = () => reason;
  const notes: Array<{ text: string; critical: boolean }> = [];
  const rt = new BusinessRuntime(w.os, { providers: () => ({ marketing: w.mock, sources: [] }), notify: (text, critical) => notes.push({ text, critical }) });
  assert.deepEqual(await rt.tick(T0), { ran: 0, failed: 0 });
  await rt.tick(T0 + HOUR);
  assert.equal(w.ctx.queue.list({ limit: 10 }).length, 0);
  assert.equal(w.mock.sent.length, 0);
  assert.equal(notes.length, 1);
  assert.deepEqual([notes[0]!.critical, notes[0]!.text.includes(REASON)], [true, true]);
  reason = undefined;
  assert.ok((await rt.tick(T0 + 2 * HOUR)).ran > 0);
});

test("unsafe: workers are refused by the policy, the page will not switch a business on and says why", async () => {
  const w = world();
  w.os.unsafe = () => REASON;
  const d = w.os.policy.decide({ business: "acme", kind: "marketing.send", tool: "worker", input: {}, risk: "consequential", origin: "worker" });
  assert.deepEqual([d.decision, d.decision === "deny" && d.rule], ["deny", "unsafe"]);
  assert.equal(w.os.policy.decide({ tool: "write_note", input: {}, risk: "reversible", origin: "owner" }).decision, "allow", "the rest of IMPEX is untouched");
  const api = (route: string, body?: unknown) => businessApi({ os: w.os, providers: () => ({ sources: [] }), setSecret: () => {} }, route, body === undefined ? "GET" : "POST", body);
  const on = await api("/v1/business/acme/settings", { enabled: true });
  assert.equal(on.status, 409);
  assert.match((on.data as { error: string }).error, new RegExp(REASON));
  assert.equal((await api("/v1/business/acme/settings", { enabled: false })).status, 200, "switching off is always possible");
  const shown = (await api("/v1/business")).data as { businesses: Array<{ readiness: string[] }> };
  assert.ok(shown.businesses[0]!.readiness.some((r) => r.includes(REASON)));
});
