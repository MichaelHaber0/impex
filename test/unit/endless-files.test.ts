// Files that never end (E-1767). On 2026-12-23 at 1:02 AM the server's memory limit ended IMPEX in the middle of a quiet
// job. Every tool that looks into files asked the system for a file's size first and then read the file whole. A file
// under /proc reports 0 bytes whatever it holds, and /proc/<pid>/pagemap holds hundreds of gigabytes: a search for words
// on the whole computer opened it and read until the process was gone. Linux only, with the real files; the search runs
// in a process of its own that is ended at 450 MB, so that a relapse cannot take the test run along.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findFilesIn } from "../../src/tools/builtin/pc.ts";
import { walk } from "../../src/tools/builtin/code.ts";
import { readChecked } from "../../src/shell/opened.ts";

const only = process.platform === "linux" && fs.existsSync("/proc/self/pagemap") ? false : "needs Linux's /proc";
const CAP_MB = 450;
const signal = new AbortController().signal;

/** Runs `code` in its own process; resolves with what it printed, or with "ended" when it took more than the cap. */
function underCap(code: string): Promise<{ out: string; end: string }> {
  const src = new URL("../../src/", import.meta.url).href;
  const child = spawn(process.execPath, ["--input-type=module", "-e", `const src = ${JSON.stringify(src)};\n${code}`], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let end = "";
  child.stdout.on("data", (d: Buffer) => { out += d; });
  child.stderr.on("data", (d: Buffer) => { out += d; });
  const watch = setInterval(() => {
    let kb = 0;
    try { kb = Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${child.pid}/status`, "utf8"))?.[1] ?? 0); } catch { return; }
    if (kb / 1024 > CAP_MB) { end = `ended: more than ${CAP_MB} MB`; child.kill("SIGKILL"); }
  }, 10);
  return new Promise((resolve) => child.on("close", (code) => { clearInterval(watch); resolve({ out, end: end || `exit ${code}` }); }));
}

const codeTool = (name: string, input: object) => `
  const { codeTools } = await import(src + "tools/builtin/code.ts");
  const tool = codeTools({ workspace: "/tmp", exec: async () => ({ stdout: "", stderr: "", code: 0 }) }).find((t) => t.name === ${JSON.stringify(name)});
  const r = await tool.run(${JSON.stringify(input)}, { signal: new AbortController().signal, now: Date.now, fetch });
  console.log(typeof r === "string" ? r : r.text);`;

test("E-1767: find_files looks for words past a system file that never ends", { skip: only }, async () => {
  const r = await underCap(`
    const { findFilesIn } = await import(src + "tools/builtin/pc.ts");
    console.log(await findFilesIn("/proc/self", { contains: "no such words anywhere", max: 5, signal: new AbortController().signal, now: Date.now }));`);
  assert.equal(r.end, "exit 0", r.out);
  assert.match(r.out, /^Nothing found in \/proc\/self\./);
});

test("E-1767: code_search, code_outline and read_code give up on a file that never ends", { skip: only }, async () => {
  const search = await underCap(codeTool("code_search", { path: "/proc/self", pattern: "no such words anywhere" }));
  assert.equal(search.end, "exit 0", search.out);
  assert.match(search.out, /No match for/);
  const outline = await underCap(codeTool("code_outline", { path: "/proc/self/pagemap" }));
  assert.equal(outline.end, "exit 0", outline.out);
  assert.match(outline.out, /binary or too large/);
  const read = await underCap(codeTool("read_code", { path: "/proc/self/pagemap" }));
  assert.equal(read.end, "exit 0", read.out);
  assert.match(read.out, /binary, larger than/);
});

test("E-1767: a file that is read whole, as the table reader does, may hold only a little more than it says", { skip: only }, async () => {
  const table = await underCap(`
    const { loadTable } = await import(src + "tools/builtin/data.ts");
    try { loadTable("/proc/self/pagemap"); } catch (e) { console.log("refused:", e.message); }`);
  assert.equal(table.end, "exit 0", table.out);
  assert.match(table.out, /^refused: \/proc\/self\/pagemap holds far more than it says/);
  // One that is being written grows a little while it is read: that is no reason to refuse it.
  assert.ok(readChecked("/proc/self/maps", "utf8").length > 500);
});

test("E-1767: judging a command never reads a script that does not end", { skip: only }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-script-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.symlinkSync("/proc/self/pagemap", path.join(dir, "run.sh"));
  const r = await underCap(`
    const { commandIsThirdParty, setOwnPlaces } = await import(src + "tools/builtin/trust.ts");
    setOwnPlaces([${JSON.stringify(dir)}]); // the system's temporary folder is a stranger's place otherwise, and is not read
    console.log(commandIsThirdParty("bash run.sh", ${JSON.stringify(dir)}));`);
  assert.equal(r.end, "exit 0", r.out);
  assert.match(r.out, /^true/); // a script that cannot be read counts as somebody else's
});

test("E-1767: a search of the whole computer leaves out what the system only pretends to have as files", { skip: only }, async (t) => {
  // The root shows only /proc and /sys here, so that the test does not walk through a whole disk.
  const real = fs.readdirSync;
  t.mock.method(fs, "readdirSync", ((dir: string, o: { withFileTypes: true }) => {
    const all = real(dir, o);
    return path.resolve(String(dir)) === "/" ? all.filter((e) => e.name === "proc" || e.name === "sys") : all;
  }) as typeof fs.readdirSync);
  assert.match(await findFilesIn("/", { name: "pagemap", max: 5, signal, now: Date.now }), /^Nothing found in \/\.$/);
  assert.deepEqual(walk("/", { glob: "pagemap" }).files, []);
  // Asked for by name it is still searched.
  assert.match(await findFilesIn("/proc/self", { name: "status", max: 100, signal, now: Date.now }), /\/proc\/self\/status /);
  assert.ok(walk("/proc/self", { glob: "status" }).files.some((f) => f.abs === "/proc/self/status"));
});

test("E-1767: the start of a file is read by what is there, not by the size it reports", async () => {
  const { readStart } = await import("../../src/shared/read-start.ts");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-start-"));
  const file = path.join(dir, "a.txt");
  try {
    for (const [holds, max, gives, more] of [["", 10, "", false], ["abc", 10, "abc", false], ["abcde", 5, "abcde", false], ["abcdef", 5, "abcde", true], ["x".repeat(200_000), 150_000, "x".repeat(150_000), true]] as const) {
      fs.writeFileSync(file, holds);
      const r = readStart(file, max);
      assert.equal(r.data.toString("utf8"), gives);
      assert.equal(r.more, more, `${holds.length} bytes, at most ${max}`);
    }
    assert.throws(() => readStart(path.join(dir, "missing"), 5), /ENOENT/);
    if (only) return;
    const maps = readStart("/proc/self/maps", 100_000); // reports 0 bytes
    assert.ok(maps.data.length > 500, `${maps.data.length} bytes`);
    assert.deepEqual([readStart("/proc/self/pagemap", 70_000).data.length, readStart("/proc/self/pagemap", 70_000).more], [70_000, true]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
