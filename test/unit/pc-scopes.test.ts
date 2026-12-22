// ADR-0254: a job on Michael's own computer may touch only the scopes he left on. Mocked: the PC is a stub fetch.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pcBridgeTool } from "../../src/bridge.ts";
import { createPcControl } from "../../src/pc-control.ts";
import { inTaskScope } from "../../src/models/private-data.ts";
import { MACHINE_GROUPS, SCOPES, SCOPE_FREE, scopeOf, scopeRefusal } from "../../src/pc-scopes.ts";
import { NotAttempted } from "../../src/tools/outcome.ts";
import { testApp } from "./helpers.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-pc-scopes-"));
const ctx = () => ({ signal: new AbortController().signal }) as never;

test("by default every scope is on, as computer control always was", () => {
  const c = createPcControl({ dataDir: tmp() });
  assert.deepEqual(c.activeScopes(), [...SCOPES]);
  assert.equal(c.gate(), undefined);
});

test("his own words revoke and allow a scope; it is kept across a restart and listed on request", () => {
  const dir = tmp();
  const c = createPcControl({ dataDir: dir });
  assert.match(String(c.command("revoke pc shell")), /no longer includes shell/);
  assert.ok(!c.activeScopes().includes("shell"));
  assert.ok(!createPcControl({ dataDir: dir }).activeScopes().includes("shell"), "kept across a restart");
  assert.match(String(c.command("pc permissions")), /- shell: off/);
  assert.match(String(c.command("what can you do on my pc")), /- files: allowed/);
  assert.match(String(c.command("allow pc shell")), /includes shell/);
  assert.deepEqual(c.activeScopes(), [...SCOPES]);
  assert.match(String(c.command("turn off my computer browser access")), /no longer includes browser/);
});

test("a sentence that only mentions a scope is an ordinary request, never the switch", () => {
  const c = createPcControl({ dataDir: tmp() });
  for (const t of ["please revoke pc shell access for the intern tomorrow when we meet", "revoke the shell", "what is pc files", "allow pc shell for 2 hours please and also open the app", "stop the files"]) assert.equal(c.command(t), undefined, t);
  assert.deepEqual(c.activeScopes(), [...SCOPES]);
});

test("allowing a scope for a while turns it off again by itself; a scope already on for good is said to be so", () => {
  let now = Date.parse("2026-12-13T10:00:00Z");
  const c = createPcControl({ dataDir: tmp(), now: () => now });
  assert.match(String(c.command("allow pc shell for 2 hours")), /already allowed with no time limit/);
  c.command("revoke pc shell");
  assert.match(String(c.command("allow pc shell for 2 hours")), /for the next 2 hours, then it turns itself off/);
  assert.ok(c.activeScopes().includes("shell"));
  now += 119 * 60_000;
  assert.ok(c.activeScopes().includes("shell"));
  now += 2 * 60_000;
  assert.ok(!c.activeScopes().includes("shell"), "the window has ended");
  assert.match(String(c.command("pc permissions")), /- shell: off/);
  assert.match(String(c.command("allow pc files for 5000 hours")), /between 1 minute and 24 hours|already allowed/);
});

test("with every scope off nothing is sent and the reason is plain", () => {
  const c = createPcControl({ dataDir: tmp() });
  for (const s of SCOPES) c.command(`revoke pc ${s}`);
  assert.match(c.gate()!, /Every part of computer control is switched off/);
  c.command("allow pc files");
  assert.equal(c.gate(), undefined);
});

test("a tool belongs to a scope by name; tools that do not touch the computer belong to none", () => {
  assert.equal(scopeOf("run_command"), "shell");
  assert.equal(scopeOf("read_file"), "files");
  assert.equal(scopeOf("screenshot"), "screen");
  assert.equal(scopeOf("browser__navigate"), "browser");
  assert.equal(scopeOf("web_search"), undefined);
  assert.equal(scopeOf("remember"), undefined);
  assert.equal(scopeRefusal(undefined, "run_command"), undefined, "no scopes sent: as before");
  assert.equal(scopeRefusal(["files"], "read_file"), undefined);
  assert.match(scopeRefusal(["files"], "run_command")!, /did not allow "shell".*allow pc shell/);
  assert.equal(scopeRefusal(["files"], "web_search"), undefined);
});

// ---- the bridge ----------------------------------------------------------------------------------------------------

function pc(legacy = false) {
  const bodies: Array<Record<string, unknown>> = [];
  const enc = new TextEncoder();
  const f = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(url instanceof Request ? url.url : url));
    if (u.pathname === "/v1/messages") {
      const body = JSON.parse(String(init!.body)) as Record<string, unknown>;
      bodies.push(body);
      if (legacy && (body.scopes || body.via)) return Response.json({ error: `Unrecognized key(s) in object: '${body.scopes ? "scopes" : "via"}'` }, { status: 400 });
      if (legacy) return Response.json({ session: "s", reply: { text: "Done on the old PC.", status: "done", stopReason: "end", steps: [] } });
      return new Response(new ReadableStream({ start(c) { c.enqueue(enc.encode(`${JSON.stringify({ type: "session", session: "s" })}\n${JSON.stringify({ type: "reply", reply: { text: "Done.", status: "done", stopReason: "end", steps: [] } })}\n`)); c.close(); } }), { headers: { "content-type": "application/x-ndjson" } });
    }
    return Response.json({ pending: [] });
  };
  return { bodies, fetch: f as typeof fetch };
}

test("every scope on: nothing new is sent (an older PC keeps working); some off: the allowed scopes travel with the job and are audited by name", async () => {
  const dir = tmp();
  const control = createPcControl({ dataDir: dir });
  const a = pc();
  const tool = pcBridgeTool({ token: "t".repeat(24), fetch: a.fetch, control });
  await tool.run({ task: "take a screenshot" }, ctx());
  assert.equal("scopes" in a.bodies[0]!, false);
  control.command("revoke pc shell");
  await tool.run({ task: "list my downloads" }, ctx());
  assert.deepEqual(a.bodies[1]!.scopes, ["files", "apps", "input", "screen", "browser"]);
  const last = control.recent(1)[0]!;
  assert.deepEqual(last.scopes, ["files", "apps", "input", "screen", "browser"]);
  assert.ok(!JSON.stringify(last).includes("downloads"), "the audit keeps no words");
});

test("a PC that cannot enforce the limit is not sent the job at all; one with no limit set still gets the plain request", async () => {
  const control = createPcControl({ dataDir: tmp() });
  const old = pc(true);
  const tool = pcBridgeTool({ token: "t".repeat(24), fetch: old.fetch, control });
  assert.match(String(((await tool.run({ task: "just do it on the old pc" }, ctx())) as { text: string }).text), /Done on the old PC/);
  control.command("revoke pc shell");
  await assert.rejects(() => tool.run({ task: "do it again please" }, ctx()), (e: Error) => e instanceof NotAttempted && /has not been updated to enforce that/.test(e.message));
  assert.equal(old.bodies.at(-1)!.scopes !== undefined, true, "it tried with the limit, and did not retry without it");
  assert.equal(old.bodies.filter((b) => !b.scopes && !b.via).length, 1, "only the first, unlimited job was ever sent plain");
  assert.match(control.recent(1)[0]!.outcome, /PC cannot enforce scopes/);
});

test("E-1370: a job sent from a task that holds private data says so, and the PC's task holds it from the start", async () => {
  const a = pc();
  const tool = pcBridgeTool({ token: "t".repeat(24), fetch: a.fetch });
  await tool.run({ task: "open the notes app" }, ctx());
  await inTaskScope(true, () => tool.run({ task: "put the customer list in a note" }, ctx()));
  assert.deepEqual(a.bodies.map((b) => b.private), [undefined, true]);
});

// ---- on the PC -----------------------------------------------------------------------------------------------------

test("on the PC a tool outside the job's scopes is refused in code, for the model and for its sub-agents alike", async () => {
  const ran: string[] = [];
  const { z } = await import("zod");
  const t = (name: string, risk: "read_only" | "reversible") => ({ name, description: `Stand-in for ${name}.`, risk, input: z.object({}).strict(), run: async () => { ran.push(name); return "ok"; } });
  const { app } = testApp({}, {}, { extraTools: [t("run_command", "reversible"), t("read_file", "read_only"), t("remember_it", "read_only")] });
  const c = { signal: new AbortController().signal, now: () => 0, fetch, sessionId: "job1" };
  app.pcScopes.set("job1", ["files"]);
  const refused = await app.tools.execute({ id: "1", name: "run_command", input: {} }, c);
  assert.equal(refused.isError, true);
  assert.match(refused.text, /did not allow "shell"/);
  assert.equal((await app.tools.execute({ id: "2", name: "read_file", input: {} }, c)).isError, false);
  assert.equal((await app.tools.execute({ id: "3", name: "remember_it", input: {} }, c)).isError, false, "a tool that does not touch the computer is not scoped");
  assert.deepEqual(ran, ["read_file", "remember_it"], "the refused tool never ran");
  // Another conversation, and the same one once its scopes are cleared, are not limited.
  assert.equal((await app.tools.execute({ id: "4", name: "run_command", input: {} }, { ...c, sessionId: "other" })).isError, false);
  app.pcScopes.set("job1", undefined);
  assert.equal((await app.tools.execute({ id: "5", name: "run_command", input: {} }, c)).isError, false);
});

test("review finding: every tool that touches this computer has a scope, so revoking one cannot be gone around", () => {
  const { app } = testApp({ gemini: [] }, { IMPEX_PC_CONTROL: "on", IMPEX_SELF_IMPROVE: "on" } as never);
  const open = app.tools.manifest().filter((e: { name: string; group?: string | null }) => e.group && (MACHINE_GROUPS as readonly string[]).includes(e.group) && !scopeOf(e.name) && !(SCOPE_FREE as readonly string[]).includes(e.name)).map((e: { name: string }) => e.name);
  assert.deepEqual(open, [], "add these to BY_TOOL in src/pc-scopes.ts");
  for (const tool of ["process_start", "read_document", "write_document", "download_file", "install_repo", "data_table"]) {
    assert.match(scopeRefusal(["screen"], tool) ?? "", /did not allow/, tool);
  }
  assert.match(scopeRefusal(["screen"], "filesystem__read_text_file") ?? "", /"apps"/, "a connected program's tool is not scope-free");
  assert.equal(scopeRefusal(["screen"], "calculate"), undefined);
});
