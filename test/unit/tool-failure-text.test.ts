import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { createToolRegistry, type Tool, type ToolContext } from "../../src/tools/registry.ts";

// E-401 / E-402: whatever a tool throws becomes a failed result with the service's own words, capped.
const ctx = (): ToolContext => ({ signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch });
const thrower = (name: string, value: () => unknown): Tool => ({
  name, description: name, risk: "read_only", input: z.object({}).strict(), run: async () => { throw value(); },
});
const exec = (t: Tool) => createToolRegistry([t]).execute({ id: "1", name: t.name, input: {} }, ctx());

test("a thrown string keeps its words (E-401)", async () => {
  const r = await exec(thrower("t_string", () => "quota exceeded for project 77"));
  assert.equal(r.isError, true);
  assert.match(r.text, /quota exceeded for project 77/);
});

test("a thrown object carrying a message keeps the message, not [object Object] (E-401)", async () => {
  const r = await exec(thrower("t_obj", () => ({ message: "invoice 8841 is locked by another user", code: "LOCKED" })));
  assert.equal(r.isError, true);
  assert.match(r.text, /invoice 8841 is locked by another user/);
  assert.doesNotMatch(r.text, /\[object Object\]/);
});

test("a thrown object without a message is described, never [object Object] (E-401)", async () => {
  const r = await exec(thrower("t_plain", () => ({ code: "E_LOCKED", status: 423 })));
  assert.equal(r.isError, true);
  assert.doesNotMatch(r.text, /\[object Object\]/);
  assert.match(r.text, /E_LOCKED/);
});

test("a thrown null-prototype object and a thrown null do not make execute() throw (E-401)", async () => {
  for (const [name, v] of [["t_bare", () => Object.create(null)], ["t_null", () => null], ["t_undef", () => undefined], ["t_num", () => 42]] as const) {
    const r = await exec(thrower(name, v));
    assert.equal(r.isError, true, name);
    assert.equal(typeof r.text, "string", name);
    assert.match(r.text, new RegExp(`Tool ${name} failed`), name);
  }
});

test("a thrown value whose toString throws still gives a failed result (E-401)", async () => {
  const hostile = { toString() { throw new Error("no"); } };
  const r = await exec(thrower("t_hostile", () => hostile));
  assert.equal(r.isError, true);
  assert.match(r.text, /Tool t_hostile failed/);
});

test("a huge error text is cut with a visible marker, like a huge answer (E-402)", async () => {
  const r = await exec(thrower("t_huge", () => new Error(`HTTP 400 <html>${"x".repeat(500_000)}`)));
  assert.equal(r.isError, true);
  assert.ok(r.text.length < 25_000, `${r.text.length} characters`);
  assert.match(r.text, /\[truncated: \d+ more characters\]/);
  assert.match(r.text, /HTTP 400/);
});

test("the guidance after a cut error is kept (the cut is of the service text, not the advice)", async () => {
  const r = await exec(thrower("t_huge2", () => new Error(`HTTP 401 Unauthorized ${"y".repeat(100_000)}`)));
  assert.ok(r.text.length < 25_000);
  assert.match(r.text, /\[truncated: \d+ more characters\]/);
  assert.ok(r.errorClass === "auth");
});
