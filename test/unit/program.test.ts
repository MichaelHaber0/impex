// The sealed box for small programs (ADR-0400, E-1847). Nothing is mocked: every test runs the real engine in its real process.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { boxProcess, programTool, runProgram } from "../../src/tools/builtin/program.ts";
import { NotAttempted } from "../../src/tools/outcome.ts";
import type { ToolContext } from "../../src/tools/registry.ts";

const SUDOKU = "530070000600195000098000060800060003400803001700020006060000280000419005000080079";
const SOLVE = `
const s = [...message].map(Number);
const ok = (i, v) => { const r = i / 9 | 0, c = i % 9; for (let k = 0; k < 9; k++) if (s[r * 9 + k] === v || s[k * 9 + c] === v || s[((r / 3 | 0) * 3 + (k / 3 | 0)) * 9 + (c / 3 | 0) * 3 + k % 3] === v) return false; return true; };
const solve = () => { const i = s.indexOf(0); if (i < 0) return true; for (let v = 1; v < 10; v++) if (ok(i, v)) { s[i] = v; if (solve()) return true; s[i] = 0; } return false; };
solve(); s.join("")`;

test("what is printed and the last value come back; values are shown as a person would write them", async () => {
  const r = await runProgram("print('a', 1, {b: 2}, [3, 'x']); console.log(new Map([['k', 1]]), new Set([1, 2]), 10n, null, undefined); 6 * 7");
  assert.deepEqual([r.out, r.value, r.error], ['a 1 {"b":2} [3,"x"]\n{"k":1} [1,2] 10 null undefined', "42", undefined]);
  assert.equal((await runProgram("const f = () => 1; let x = 5;")).value, undefined, "nothing to show is nothing");
  assert.equal((await runProgram("[1, 2, 3].map((x) => x * 2)")).value, "[2,4,6]");
  assert.equal((await runProgram("const a = {}; a.a = a; a")).value, "[object Object]", "a circle is no crash");
});

test("the user's own message is there as `message`, so a long list need not be copied: a sudoku", async () => {
  const r = await runProgram(SOLVE, { message: SUDOKU });
  assert.equal(r.value, "534678912672195348198342567859761423426853791713924856961537284287419635345286179");
});

test("await and promises finish; one that never does ends as 'nothing came'", async () => {
  assert.equal((await runProgram("const x = await Promise.resolve(20); x + 1")).value, "21");
  assert.equal((await runProgram("async function main() { await null; print('done'); } main();")).out, "done");
  assert.match((await runProgram("await new Promise(() => {})")).error ?? "", /waits for something that never comes/);
});

test("chance is real: two runs differ, and a million dice come out as they should", async () => {
  const code = "Array.from({ length: 12 }, () => 'abcdefghijkmnpqrstuvwxyz23456789'[Math.floor(Math.random() * 32)]).join('')";
  const [a, b] = [await runProgram(code), await runProgram(code)];
  assert.match(a.value!, /^[a-z2-9]{12}$/);
  assert.notEqual(a.value, b.value);
  const share = Number((await runProgram("let n = 0; for (let i = 0; i < 1e6; i++) if (1 + Math.floor(Math.random() * 6) + 1 + Math.floor(Math.random() * 6) === 7) n++; n / 1e6")).value);
  assert.ok(Math.abs(share - 1 / 6) < 0.003, `${share}`);
  assert.match((await runProgram("[crypto.randomUUID(), crypto.getRandomValues(new Uint32Array(4)).length]")).value!, /^\["[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}",4\]$/);
});

test("a file it saves comes back with its text; three at most, and not too large", async () => {
  const r = await runProgram("saveFile('squares.csv', 'n,square\\n' + [1, 2, 3].map((n) => n + ',' + n * n).join('\\n')); saveFile('data.json', { a: 1 })");
  assert.deepEqual(r.files, [{ name: "squares.csv", text: "n,square\n1,1\n2,4\n3,9" }, { name: "data.json", text: '{\n  "a": 1\n}' }]);
  assert.match((await runProgram("for (let i = 0; i < 4; i++) saveFile(i + '.txt', 'x')")).error ?? "", /at most 3 files/);
  assert.match((await runProgram("saveFile('a.txt', 'x'.repeat(400000))")).error ?? "", /too large/);
  assert.deepEqual((await runProgram("saveFile('a.txt', 'one'); saveFile('a.txt', 'two')")).files, [{ name: "a.txt", text: "two" }]);
});

test("what never ends is ended, with what it had printed; IMPEX goes on", async () => {
  const t0 = Date.now(), quick = { ms: 700 };
  const loop = await runProgram("print('started'); while (true) {}", quick);
  assert.equal(loop.out, "started");
  assert.match(loop.error!, /took longer than 0\.7 seconds/);
  assert.match((await runProgram("async function f() { while (true) await null; } f()", quick)).error!, /took longer/);
  assert.match((await runProgram("/^(a+)+$/.test('a'.repeat(40) + 'b')", quick)).error!, /took longer/);
  assert.match((await runProgram("function f() { return f() + 1; } f()", quick)).error!, /calls itself too deeply/);
  assert.match((await runProgram("while (true) print('y'.repeat(1e6))", quick)).error ?? "took longer", /took longer/, "one long step after the other: the engine looks at the clock too seldom");
  assert.ok(Date.now() - t0 < 14_000, `${Date.now() - t0} ms`);
  assert.equal((await runProgram("1 + 1")).value, "2");
});

test("what fills the memory is ended, and the memory is given back", async () => {
  const before = process.memoryUsage().rss;
  for (const bomb of ["const a = []; while (true) a.push(new Array(1000).fill('x'.repeat(100)));", "let s = 'x'; while (true) s += s;", "while (true) print('y'.repeat(1e6));", "const a = new Uint8Array(1e9); a.length"]) {
    const r = await runProgram(bomb, { ms: 3000 });
    assert.ok(r.error || r.cut, `${bomb} -> ${JSON.stringify(r).slice(0, 200)}`);
    assert.ok(r.out.length <= 4_000);
  }
  const grown = (process.memoryUsage().rss - before) / 1048576;
  assert.ok(grown < 120, `${grown} MB more`);
});

test("much output is cut and said; the program's end is still seen", async () => {
  const r = await runProgram("for (let i = 0; i < 5000; i++) print('line ' + i); 'end'");
  assert.equal(r.cut, true);
  assert.equal(r.out.length, 4_000);
  assert.equal(r.value, "end");
});

test("nothing of the computer is inside: no Node, no network, no files, no way out through constructors", async () => {
  const r = await runProgram(`
    const names = ["process", "require", "fetch", "module", "Deno", "Bun", "XMLHttpRequest", "WebSocket", "WebAssembly", "navigator", "window", "document", "setTimeout", "Worker", "std", "os", "scriptArgs"];
    const seen = names.filter((n) => typeof globalThis[n] !== "undefined");
    const up = (() => { try { return typeof (print.constructor("return this")().process); } catch (e) { return "refused"; } })();
    const err = (() => { try { null.x; } catch (e) { return typeof e.constructor.constructor("return process") === "function" ? (() => { try { return String(e.constructor.constructor("return process")()); } catch (x) { return x.name; } })() : "none"; } })();
    [seen.join(), up, err]`);
  assert.equal(r.value, '["","undefined","ReferenceError"]');
  assert.match((await runProgram("const fs = require('fs'); fs.readFileSync('/etc/passwd')")).error!, /only the language itself/);
  assert.match((await runProgram("await import('node:fs')")).error!, /only the language itself/);
  assert.match((await runProgram("import fs from 'fs'; 1")).error!, /only the language itself/);
});

test("the process around the engine is walled in too: it reads its own file and the engine, writes nothing, starts nothing, has no settings", async () => {
  const dir = mkdtempSync(join(tmpdir(), "impex-box-")), script = join(dir, "try.mjs");
  const tries = `const fs = process.getBuiltinModule("node:fs"); const t = (f) => { try { f(); return "done"; } catch (e) { return e.code; } };
    console.log(JSON.stringify([t(() => fs.readFileSync(${JSON.stringify(join(process.cwd(), "package.json"))})), t(() => fs.readdirSync(${JSON.stringify(process.cwd())})), t(() => fs.writeFileSync(${JSON.stringify(join(dir, "x"))}, "x")),
      t(() => process.getBuiltinModule("node:child_process").spawnSync("id")), t(() => new (process.getBuiltinModule("node:worker_threads").Worker)("1", { eval: true })), Object.keys(process.env)]));`;
  writeFileSync(script, tries);
  try {
    const { args, env } = boxProcess(script, join(process.cwd(), "node_modules", "quickjs-wasi"));
    const r = spawnSync(process.execPath, args, { env, encoding: "utf8" });
    const [readRepo, listRepo, write, start, thread, names] = JSON.parse(r.stdout) as [string, string, string, string, string, string[]];
    assert.deepEqual([readRepo, listRepo, write, start, thread], Array(5).fill("ERR_ACCESS_DENIED"), r.stderr);
    // Windows gives every process these names of the computer and its user (libuv adds what is missing); IMPEX's settings are never among them.
    const windows = process.platform === "win32" ? ["SYSTEMROOT", "HOMEDRIVE", "HOMEPATH", "LOGONSERVER", "PATH", "SYSTEMDRIVE", "TEMP", "USERDOMAIN", "USERNAME", "USERPROFILE", "WINDIR"] : [];
    assert.deepEqual(names.filter((n) => !windows.includes(n.toUpperCase())), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a mistake is said with its line, so that the next try can fix it", async () => {
  assert.match((await runProgram("let a = 1;\nlet b = a.foo.bar;")).error!, /^TypeError: .*\(line 2\)/);
  assert.match((await runProgram("let a = ;")).error!, /^SyntaxError: /);
  assert.match((await runProgram("throw new Error('no solution')")).error!, /^Error: no solution/);
});

test("today is the user's day: the clock of the box goes by the zone it is given", async () => {
  const hours = async (zone: string) => Number((await runProgram("new Date().getHours()", { zone })).value);
  const inZone = (zone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "2-digit", hourCycle: "h23" }).format(new Date()));
  assert.equal(await hours("Asia/Tokyo"), inZone("Asia/Tokyo"));
  assert.equal(await hours("America/New_York"), inZone("America/New_York"));
});

test("one program at a time, a few wait, more are turned away; a stopped turn ends its program", async () => {
  const many = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => runProgram(`${i} + 0`)));
  const done = many.filter((x) => x.status === "fulfilled").length;
  assert.ok(done >= 4 && done < 8, `${done} ran`);
  assert.match(String((many.at(-1) as PromiseRejectedResult).reason), /busy/);
  const stop = new AbortController(), t0 = Date.now();
  const long = runProgram("while (true) {}", { ms: 5000, signal: stop.signal });
  setTimeout(() => stop.abort(), 200);
  await assert.rejects(long, /stopped/);
  assert.ok(Date.now() - t0 < 2500);
});

test("the engine is taken from the folder it is found in, also when IMPEX's own folder only links to it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "impex-box-")), box = join(realpathSync(dir), "program-box.ts");
  try {
    copyFileSync(join(process.cwd(), "src/tools/builtin/program-box.ts"), box); // no node_modules near it
    const { args, env } = boxProcess(box, realpathSync(join(process.cwd(), "node_modules", "quickjs-wasi")));
    const job = { code: "6 * 7", message: "", ms: 2000, bytes: 16 * 1024 * 1024, out: 100, files: 1, fileChars: 100, west: 0, seed: [1, 2, 3, 4], random: "00" };
    const r = spawnSync(process.execPath, args, { env, encoding: "utf8", input: JSON.stringify(job) });
    assert.equal((JSON.parse(r.stdout) as { value?: string }).value, "42", r.stdout + r.stderr);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the tool: result in words, files handed on, no room on the server, an engine that is not installed", async () => {
  const saved: string[] = [], ctx = { signal: new AbortController().signal, now: Date.now } as unknown as ToolContext;
  const tool = programTool({ message: () => "b\na\nb", save: (name, text) => { saved.push(`${name}: ${text}`); return `Made ${name}.`; } });
  assert.equal(tool.contained, true);
  assert.deepEqual([tool.riskFor!({ code: "print(1)" }), tool.riskFor!({ code: "saveFile('a.txt', '1')" })], ["read_only", "reversible"], "a program that only shows something changes nothing");
  assert.equal(await tool.run({ code: "const l = [...new Set(message.split('\\n'))].sort(); saveFile('list.txt', l.join(' ')); print(l.length); l" }, ctx), 'Made list.txt.\nPrinted:\n2\nResult: ["a","b"]');
  assert.deepEqual(saved, ["list.txt: a b"]);
  assert.equal(await tool.run({ code: "let x = 1;" }, ctx), "The program ran and showed nothing. Print what the user should know.");
  await assert.rejects(async () => tool.run({ code: "nope()" }, ctx), (e: Error) => e instanceof NotAttempted && /^The program stopped: ReferenceError: .*nope/.test(e.message));
  await assert.rejects(async () => programTool({ room: () => false }).run({ code: "1" }, ctx), /Try again in a minute/);
  await assert.rejects(async () => runProgram("1", { engine: "no-such-engine" }), /not installed/);
});
