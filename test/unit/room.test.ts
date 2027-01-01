// Room for a program beside a small service (E-2244): the numbers are given, the restart runs for real in a child process.
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { documentText } from "../../src/public/media.ts";
import { inTurn, ROOM_WAIT, SLOW_FILE } from "../../src/shared/convert.ts";
import { givesBackWhenIdle, MEMORY_SETTINGS, ownMemory, roomBeside, SMALL_FLAGS, tidyUp } from "../../src/shared/room.ts";
import { zipStore } from "./zip-helper.ts";

const MB = 1024 * 1024;
const room = pathToFileURL(join(import.meta.dirname, "../../src/shared/room.ts")).href;

test("E-2244: what is no longer used is cleared away before a file is refused, and only then", () => {
  let own = 150 * MB, tidied = 0;
  const beside = (bytes: number, after: number) => roomBeside(bytes, 180 * MB, () => own, () => { tidied++; own = after; });
  assert.equal(beside(14 * MB, 0), true);
  assert.equal(tidied, 0, "with room nothing is held up");
  own = 163 * MB;
  assert.equal(beside(14 * MB, 134 * MB), true, "a voice note was refused although 29 MB of the memory were finished files");
  own = 163 * MB;
  assert.equal(beside(14 * MB, 160 * MB), false);
  assert.equal(tidied, 2);
});

test("E-2244: a file waits for room, and the PDF's program gets no more than is free beside what the line takes on itself", { skip: process.platform !== "linux" && "the kernel's numbers are Linux's" }, async (t) => {
  Object.assign(ROOM_WAIT, { ms: 200, look: 20 });
  tidyUp(true);
  await new Promise((r) => setTimeout(r, 100)); // what is given back a moment later would change the numbers
  const limits: number[] = [];
  const run = ((_cmd: string, args: string[]) => {
    const p = new EventEmitter();
    limits.push(Number(/--data=(\d+)/.exec(args.join(" "))?.[1] ?? 0) / MB);
    setImmediate(() => p.emit("close", 1));
    return p;
  }) as unknown as typeof spawn;
  const pdf = { kind: "file" as const, mime: "application/pdf", name: "a.pdf", bytes: Buffer.from("%PDF-1.4") };
  const letter = { kind: "file" as const, mime: "", name: "a.docx", bytes: zipStore({ "word/document.xml": "<w:p><w:t>Hello</w:t></w:p>" }) };
  let looks = 0, free = 0;
  t.mock.method(process, "constrainedMemory", () => { if (++looks === 4) free = 30; return ownMemory() + free * MB; });
  assert.match(JSON.stringify(await documentText(letter, run)), /can't open “a\.docx” right now/, "it is read inside the line itself");
  await documentText(pdf, run);
  assert.equal(limits.length, 1, "it was refused although there was room a moment later");
  if (existsSync("/usr/bin/prlimit")) assert.ok(limits[0]! >= 12 && limits[0]! < 24, `30 MB are free, the line may take on 12, and the program got ${limits[0]}`);
  free = 0;
  assert.match(JSON.stringify(await documentText(pdf, run)), /can't read PDFs right now/);
  assert.equal(limits.length, 1);
  free = 80;
  assert.match(JSON.stringify(await documentText(letter, run)), /Hello/);
});

test("E-2244: a whole collection gives back what a finished file took", async () => {
  const before = process.memoryUsage().arrayBuffers;
  (() => { Buffer.alloc(40 * MB, 1); })();
  tidyUp(true);
  // V8 frees it on a thread of its own: up to 13 ms later (one of three times, measured on 1,200 tries).
  const kept = () => process.memoryUsage().arrayBuffers >= before + 20 * MB;
  for (let i = 0; kept() && i < 200; i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(!kept());
});

test("E-2244: a small service begins again once with the memory settings, as the same process", { skip: process.platform !== "linux" && "only Linux has it" }, async () => {
  const code = `const { withMemorySettings } = await import(${JSON.stringify(room)});
    process.constrainedMemory = () => 180 * 1024 * 1024;
    withMemorySettings(process.env, (w) => console.log("WARNING " + w));
    console.log(JSON.stringify({ pid: process.pid, kept: process.env.KEPT, heap: process.execArgv.includes("--max-old-space-size=99"), flags: process.execArgv.filter((f) => f === "--no-regexp-tier-up").length, last: process.argv.at(-1), ${Object.keys(MEMORY_SETTINGS).map((k) => `${k}: process.env.${k}`).join(", ")} }));`;
  const child: ChildProcess = spawn(process.execPath, ["--max-old-space-size=99", "--input-type=module", "-e", code, "word"], { env: { PATH: process.env.PATH, KEPT: "yes" }, stdio: ["ignore", "pipe", "ignore"] });
  let out = "";
  child.stdout!.on("data", (d) => { out += String(d); });
  await new Promise((r) => child.on("close", r));
  assert.deepEqual(JSON.parse(out), { pid: child.pid, kept: "yes", heap: true, flags: 1, last: "word", ...MEMORY_SETTINGS });
});

test("E-2094: the public service loads nothing of its own before it may begin again", () => {
  const read = (f: string) => readFileSync(join(import.meta.dirname, "../../src", f), "utf8");
  const early = (f: string) => [...read(f).matchAll(/^(?:import|export)\b[^;]*?["']([^"']+)["'];/gm)].map((m) => m[1]!);
  assert.deepEqual(early("public/index.ts"), ["../shared/room.ts"], "imported here, it is loaded twice on a small server");
  assert.deepEqual(early("shared/room.ts").filter((f) => !f.startsWith("node:")), []);
  assert.match(read("public/index.ts"), /withMemorySettings\([\s\S]*await import\("\.\/service\.ts"\);\n$/);
});

test("E-2244: in a small service the largest word patterns take no memory for a moment that ends the line", () => {
  const promises = pathToFileURL(join(import.meta.dirname, "../../src/public/promises.ts")).href;
  const code = `const m = await import(${JSON.stringify(promises)}); const { getHeapStatistics } = await import("node:v8"); const before = getHeapStatistics().peak_malloced_memory;
    for (let i = 0; i < 3; i++) { m.asksToBeReminded("please look at the picture I sent you yesterday"); m.promisesReminder("The picture shows a dog on the beach."); }
    console.log(JSON.stringify({ mb: (getHeapStatistics().peak_malloced_memory - before) / 1048576 }));`;
  const said = JSON.parse(spawnSync(process.execPath, [...SMALL_FLAGS, "--input-type=module", "-e", code], { encoding: "utf8" }).stdout) as { mb: number };
  assert.ok(said.mb < 8, `two patterns took ${said.mb.toFixed(1)} MB`);
});

test("E-2244: no program switches how patterns are translated while it runs: a pattern used before would end it", () => {
  const src = join(import.meta.dirname, "../../src");
  const late = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && /setFlagsFromString\([^)]*regexp/.test(readFileSync(join(src, f), "utf8").replace(/`v8\.setFlagsFromString`/g, "")));
  assert.deepEqual(late, []);
  // A pattern used once before and again after, as in the service: with the flags of its start this goes through.
  const code = `const all = Array.from({ length: 60 }, (_, i) => new RegExp("(?:a" + i + "|b+c" + i + ")\\\\b", "gi")); for (let k = 0; k < 6; k++) for (const r of all) { "a1 bbc2 xyz".replace(r, "_"); "a1 \u65e5".match(r); } console.log("done");`;
  assert.equal(spawnSync(process.execPath, [...SMALL_FLAGS, "-e", code], { encoding: "utf8" }).stdout, "done\n");
});

test("E-2244: slow files do not keep the places in which texts are answered: the queue is short until one is quick again", async (t) => {
  const was = SLOW_FILE.ms;
  t.after(() => { SLOW_FILE.ms = was; });
  SLOW_FILE.ms = 50;
  const held: (() => void)[] = [], started: number[] = [], ended: string[] = [];
  const quick = (n: number) => inTurn(async () => n);
  const slow = Array.from({ length: 12 }, (_, i) => inTurn(async () => { started.push(i); await new Promise<void>((r) => held.push(r)); return i; }).then((v) => { ended.push(v === undefined ? "away" : `read ${v}`); }));
  assert.equal(await quick(1), undefined, "twelve are in it");
  assert.deepEqual([started, ended], [[0], []], "as long as nobody is slow all of them wait");
  while (ended.length < 7) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual([started, ended], [[0], Array(7).fill("away")], "the first is slow: it and four more stay, the others go on without their file");
  assert.equal(await quick(1), undefined, "nor does anybody join");
  for (let i = 0; i < 5; i++) { while (held.length <= i) await new Promise((r) => setTimeout(r, 1)); held[i]!(); }
  await Promise.all(slow);
  assert.deepEqual(ended.slice(7), [0, 1, 2, 3, 4].map((i) => `read ${i}`), "in their order");
  await assert.rejects(inTurn(async () => { throw new Error("broken"); }), /broken/);
  assert.deepEqual(await Promise.all(Array.from({ length: 13 }, (_, i) => quick(i))), [...Array(12).keys(), undefined], "one was quick: twelve again");
});

test("E-2983: memory goes back only when nothing runs, after a quiet while, and only when there is something to give back", () => {
  let busy = true, young = 128 * MB, at = 0, tidied = 0, cpu = 0;
  const idle = givesBackWhenIdle({ busy: () => busy, young: () => young, now: () => at, cpu: () => cpu, tidy: () => { tidied++; young = 1 * MB; }, everyMs: 3_600_000 });
  try {
    at = 60_000;
    assert.equal(idle.look(), false, "a job runs");
    busy = false; at = 70_000;
    assert.equal(idle.look(), false, "the job ended ten seconds ago: the next one may follow at once");
    at = 101_000;
    assert.equal(idle.look(), true);
    assert.equal(idle.look(), false, "nothing is left to give back");
    assert.equal(tidied, 1);
    busy = true; young = 128 * MB; at = 200_000; idle.look(); // the next job
    busy = false; at = 231_000;
    assert.equal(idle.look(), true, "and again after each job");
    // Dive listens, a call runs, a file comes in: no job is counted, but the processor works. Nothing may stand still for it then.
    young = 128 * MB; at = 331_000; cpu += 30_000 * 0.2;
    assert.equal(idle.look(), false, "a fifth of the time at work is not rest");
    at = 362_000; cpu += 100;
    assert.equal(idle.look(), true, "half a minute after that work ended");
    young = 64 * MB; at = 400_000;
    const failing = givesBackWhenIdle({ busy: () => false, young: () => young, now: () => at, cpu: () => 0, quietMs: 0, tidy: () => { throw new Error("no gc here"); }, everyMs: 3_600_000 });
    assert.equal(failing.look(), false, "a computer where it cannot be done goes on as before");
    failing.stop();
  } finally { idle.stop(); }
});

test("E-2983: for real: the room V8 took for new things under work is given back", () => {
  // In a process of its own: the test runner's own memory is not this test's to measure.
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { tidyUp, youngRoom } from ${JSON.stringify(room)};
    let junk = [];
    for (let round = 0; round < 40; round++) { junk = []; for (let i = 0; i < 100000; i++) junk.push({ i, s: "x".repeat(40) + i }); }
    junk = null;
    const before = youngRoom(), rssBefore = process.memoryUsage().rss;
    tidyUp("back");
    console.log(JSON.stringify({ before, after: youngRoom(), rssBefore, rssAfter: process.memoryUsage().rss }));
  `], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const m = JSON.parse(r.stdout) as { before: number; after: number; rssBefore: number; rssAfter: number };
  assert.ok(m.before >= 8 * MB, `work makes the room grow (${Math.round(m.before / MB)} MB)`);
  assert.ok(m.after <= 2 * MB, `and it is small again afterwards (${Math.round(m.after / MB)} MB)`);
  assert.ok(m.rssAfter < m.rssBefore, `the process itself is smaller: ${Math.round(m.rssBefore / MB)} MB before, ${Math.round(m.rssAfter / MB)} after`);
  console.error(`young room ${Math.round(m.before / MB)} -> ${Math.round(m.after / MB)} MB, process ${Math.round(m.rssBefore / MB)} -> ${Math.round(m.rssAfter / MB)} MB`);
});
