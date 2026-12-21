// E-1031 (E-327): data_table, the biggest tool spec, was called with a string for `steps` and with an unknown op, two failed
// calls of 53 in the workflow task. A near miss on a read-only tool (a JSON string where an array or object belongs) is put
// right with a note, and a call that still fails ends with a worked example, in the error only, never in the always-sent spec.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { createToolRegistry, type Tool, type ToolContext } from "../../src/tools/registry.ts";
import { dataTools } from "../../src/tools/builtin/data.ts";

const ctx = (): ToolContext => ({ signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch });
const echo = (name: string, risk: Tool["risk"], input: z.ZodType, extra: Partial<Tool> = {}): Tool => ({
  name, description: name, risk, input, run: async (i) => JSON.stringify(i), ...extra,
});

test("E-1031: a read-only call's JSON string for an array or object is parsed, with a note", async () => {
  const t = echo("lookup", "read_only", z.object({ rows: z.array(z.object({ a: z.number() })), opts: z.object({ n: z.number() }).optional() }).strict());
  const r = await createToolRegistry([t]).execute({ id: "1", name: "lookup", input: { rows: '[{"a":1}]', opts: '{"n":2}' } }, ctx());
  assert.equal(r.isError, false, r.text);
  assert.match(r.text, /^\{"rows":\[\{"a":1\}\],"opts":\{"n":2\}\}/);
  assert.match(r.text, /rows was text, read it as a list/);
});

test("E-1031: text that is not valid JSON, or the wrong shape, is still an error", async () => {
  const t = echo("lookup", "read_only", z.object({ rows: z.array(z.number()) }).strict());
  const reg = createToolRegistry([t]);
  assert.equal((await reg.execute({ id: "1", name: "lookup", input: { rows: "not json" } }, ctx())).isError, true);
  assert.equal((await reg.execute({ id: "2", name: "lookup", input: { rows: '{"a":1}' } }, ctx())).isError, true);
});

test("E-1031: a tool that acts is never repaired this way", async () => {
  const t = echo("sender", "consequential", z.object({ to: z.array(z.string()) }).strict());
  const r = await createToolRegistry([t]).execute({ id: "1", name: "sender", input: { to: '["a@b.c"]' } }, ctx());
  assert.equal(r.isError, true);
});

test("E-1031: a failed call shows the tool's worked example after the accepted fields", async () => {
  const t = echo("lookup", "read_only", z.object({ q: z.string() }).strict(), { inputExample: '{"q":"tea"}' });
  const r = await createToolRegistry([t]).execute({ id: "1", name: "lookup", input: { q: 5 } }, ctx());
  assert.equal(r.isError, true);
  assert.match(r.text, /Accepted: q \(string, required\)\. Example: \{"q":"tea"\}$/);
  assert.equal(createToolRegistry([t]).specs()[0]!.description, "lookup", "the example never joins the always-sent spec");
});

test("E-1031: data_table takes steps written as JSON text, and an unknown op gets its example", async () => {
  const reg = createToolRegistry(dataTools({ workspace: "/nonexistent-e1031" }));
  const ok = await reg.execute({ id: "1", name: "data_table", input: { csv: "a,b\n1,x\n2,y", steps: '[{"op":"limit","n":1}]' } }, ctx());
  assert.equal(ok.isError, false, ok.text);
  assert.match(ok.text, /limit: 2 → 1 rows/);
  const bad = await reg.execute({ id: "2", name: "data_table", input: { csv: "a\n1", steps: [{ op: "total", column: "a" }] } }, ctx());
  assert.equal(bad.isError, true);
  assert.match(bad.text, /Example: \{"file":"customers.csv"/);
});

test("E-1031 review: a list sent as text inside a list of records is read too (data_table steps[0].by)", async () => {
  const reg = createToolRegistry(dataTools({ workspace: "/nonexistent-e1031" }));
  const r = await reg.execute({ id: "1", name: "data_table", input: { csv: "email,n\na@x.test,1\na@x.test,2\nb@x.test,3", steps: [{ op: "dedupe", by: '["email"]' }] } }, ctx());
  assert.equal(r.isError, false, r.text);
  assert.match(r.text, /dedupe: 3 → 2 rows/);
  assert.match(r.text, /steps\.0\.by was text, read it as a list/);
});
