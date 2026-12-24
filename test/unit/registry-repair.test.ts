import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { createToolRegistry, suggest, levenshtein, type Tool, type ToolContext } from "../../src/tools/registry.ts";

const ctx = (): ToolContext => ({ signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch });
const echo = (name: string, risk: Tool["risk"], input: z.ZodType, group?: string): Tool => ({
  name, description: name, risk, input, ...(group ? { group } : {}), run: async (i) => JSON.stringify(i),
});

const search = echo("code_search", "read_only", z.object({ query: z.string(), context: z.number().int().min(0).max(5).optional() }).strict(), "code");
const send = echo("email_send", "consequential", z.object({ to: z.string() }).strict());
const shell = echo("server_shell", "consequential", z.object({ command: z.string(), timeout_s: z.number().int().min(1).max(1800).optional() }).strict());
const pc = echo("pc_do", "consequential", z.object({ task: z.string() }).strict());
const reg = () => createToolRegistry([search, send, shell, pc]);

test("levenshtein", () => {
  assert.equal(levenshtein("kitten", "sitting"), 3);
  assert.equal(levenshtein("", "abc"), 3);
});

test("unknown tools get suggestions: aliases, substrings, typos", async () => {
  assert.deepEqual(suggest("shell", ["server_shell", "web_search"]), ["server_shell"]);
  assert.deepEqual(suggest("run_command", ["server_shell"]), ["server_shell"]);
  assert.deepEqual(suggest("code_serch", ["code_search", "email_send"]), ["code_search"]);
  const r = await reg().execute({ id: "1", name: "shell", input: {} }, ctx());
  assert.equal(r.isError, true);
  assert.match(r.text, /^Unknown tool: shell\. Did you mean: server_shell\?/);
  assert.match(r.text, /run through pc_do\.$/);
  const g = await reg().execute({ id: "2", name: "search", input: {} }, ctx());
  assert.match(g.text, /code_search \(in the code group: call load_tools with group "code" first/);
});

test("a JSON string input is parsed", async () => {
  const r = await reg().execute({ id: "1", name: "server_shell", input: '{"command":"ls"}' }, ctx());
  assert.deepEqual(r, { text: '{"command":"ls"}', isError: false });
});

test("read-only tools: out-of-range numbers are clamped and unknown keys dropped, with a note", async () => {
  const r = await reg().execute({ id: "1", name: "code_search", input: { query: "x", context: 8, end_index: 3 } }, ctx());
  assert.equal(r.isError, false);
  assert.match(r.text, /^\{"query":"x","context":5\}\n\(/);
  assert.match(r.text, /ignored unknown keys: end_index/);
  assert.match(r.text, /context 8 was out of range, used 5/);
  assert.deepEqual(reg().validate({ id: "1", name: "code_search", input: { query: "x", context: -2 } }), { ok: true, input: { query: "x", context: 0 } });
});

test("tools that act are never repaired; the error lists the accepted keys", async () => {
  const e = await reg().execute({ id: "1", name: "email_send", input: { to: "a@b.c", bcc: "x@y.z" } }, ctx());
  assert.equal(e.isError, true);
  assert.match(e.text, /Accepted: to \(string, required\)$/);
  const s = await reg().execute({ id: "2", name: "server_shell", input: { cmd: "ls", timeout_s: 120000 } }, ctx());
  assert.equal(s.isError, true);
  assert.match(s.text, /Accepted: command \(string, required\), timeout_s \(integer 1-1800\)$/);
});

// Live in three long goals: a free model sent maxChars "8000" and start_line "120" as text, and each time the step was lost.
test("E-1996: a read-only call's number or yes/no sent as text is read as what it says, with a note", async () => {
  const page = echo("page", "read_only", z.object({ url: z.string(), maxChars: z.number().int().min(500).max(20_000).optional(), raw: z.boolean().optional() }).strict());
  const run = (input: unknown) => createToolRegistry([page]).execute({ id: "1", name: "page", input }, ctx());
  const r = await run({ url: "https://x.example/a", maxChars: "8000", raw: "true" });
  assert.equal(r.isError, false, r.text);
  assert.match(r.text, /^\{"url":"https:\/\/x\.example\/a","maxChars":8000,"raw":true\}\n\(/);
  assert.match(r.text, /maxChars was text, read it as a number/);
  assert.match(r.text, /raw was text, read it as true/);
  // read as a number, it is held to the same bounds as one
  assert.match((await run({ url: "u", maxChars: " 90000 " })).text, /^\{"url":"u","maxChars":20000\}\n\(.*maxChars 90000 was out of range, used 20000/);
  // a number inside a list of records
  const table = echo("table", "read_only", z.object({ rows: z.array(z.object({ n: z.number() })) }).strict());
  assert.match((await createToolRegistry([table]).execute({ id: "1", name: "table", input: { rows: [{ n: 1 }, { n: "-2.5" }] } }, ctx())).text, /^\{"rows":\[\{"n":1\},\{"n":-2\.5\}\]\}/);
});

test("E-1996: text that is no plain number stays an error, and a tool that acts is never repaired this way", async () => {
  const page = echo("page", "read_only", z.object({ maxChars: z.number(), raw: z.boolean().optional() }).strict());
  for (const maxChars of ["", " ", "8k", "8,000", "1e3", "0x10", "Infinity", "NaN", "all", "8000 characters", "1".repeat(30), true, ["8000"]]) {
    const r = await createToolRegistry([page]).execute({ id: "1", name: "page", input: { maxChars } }, ctx());
    assert.equal(r.isError, true, JSON.stringify(maxChars));
  }
  assert.equal((await createToolRegistry([page]).execute({ id: "1", name: "page", input: { maxChars: 5, raw: "yes" } }, ctx())).isError, true);
  for (const risk of ["reversible", "consequential"] as const) {
    const pay = echo("pay", risk, z.object({ amount: z.number() }).strict());
    assert.equal((await createToolRegistry([pay]).execute({ id: "1", name: "pay", input: { amount: "100" } }, ctx())).isError, true, risk);
  }
});

test("a made-up tool named like an Object.prototype key is reported, not a crash", async () => {
  for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
    assert.doesNotThrow(() => suggest(name, ["server_shell"]), name);
    const r = await reg().execute({ id: "p", name, input: {} }, ctx());
    assert.equal(r.isError, true);
    assert.match(r.text, new RegExp(`^Unknown tool: ${name.replace(/_/g, "_")}`));
  }
});
