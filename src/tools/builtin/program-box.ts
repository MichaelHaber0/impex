// The inside of the sealed box (ADR-0400): one program, one process, one engine of its own. The engine is QuickJS compiled to
// WebAssembly, so the program cannot name anything of this computer: it has the JavaScript language, its own few megabytes and
// what PRELUDE gives it. No function of IMPEX is handed in. Around that stands a second wall: program.ts starts this process
// without an environment and with Node's permission model, so it can read this file and the engine and nothing else, write
// nothing and start nothing. The job comes in as one JSON text and the answer goes out as one, which program.ts checks again.
import { readFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { fileURLToPath, pathToFileURL } from "node:url";

export interface BoxJob { code: string; message: string; ms: number; bytes: number; out: number; files: number; fileChars: number; west: number; seed: number[]; random: string }
export interface BoxResult { out: string; cut: boolean; value?: string; error?: string; files: { name: string; text: string }[] }

/** Runs inside the box before the program: print, console, saveFile, `message` and real chance. It keeps its own copies of what it uses. */
const PRELUDE = `((o) => {
  "use strict";
  const json = JSON.stringify, str = String, { from, isArray } = Array, view = ArrayBuffer.isView, plain = Object.fromEntries, M = Map, S = Set, E = Error;
  // The program may replace every method there is: what limits the size of the answer is taken now, not looked up later.
  const cutTo = Function.prototype.call.bind(String.prototype.slice);
  const out = [], files = new M();
  let left = o.out, cut = false, chars = 0;
  const flat = (_, v) => typeof v === "bigint" ? str(v) : v instanceof M ? plain(v) : v instanceof S || view(v) ? from(v) : v instanceof E ? str(v) : v;
  const show = (v) => { if (typeof v !== "object" || v === null || v instanceof E) return str(v); try { return json(v, flat) ?? str(v); } catch { return str(v); } };
  const print = (...a) => {
    if (left <= 0) { cut = true; return; }
    if (out.length) left--;
    let s = a.map(show).join(" ");
    if (s.length > left) { s = cutTo(s, 0, left); cut = true; }
    out.push(s); left -= s.length;
  };
  let [a, b, c, d] = o.seed, at = 0;
  const next = () => { const t = a + b + d | 0; d = d + 1 | 0; a = b ^ b >>> 9; b = c + (c << 3) | 0; c = (c << 21 | c >>> 11) + t | 0; return t >>> 0; };
  for (let i = 0; i < 16; i++) next();
  const byte = () => at < o.random.length ? parseInt(o.random.slice(at, at += 2), 16) : next() & 255;
  const hex = (n) => from({ length: n }, () => byte().toString(16).padStart(2, "0")).join("");
  Math.random = () => next() / 4294967296;
  globalThis.crypto = {
    getRandomValues(list) { const bytes = new Uint8Array(list.buffer, list.byteOffset, list.byteLength); for (let i = 0; i < bytes.length; i++) bytes[i] = byte(); return list; },
    randomUUID() { return hex(4) + "-" + hex(2) + "-4" + hex(2).slice(1) + "-" + "89ab"[byte() & 3] + hex(2).slice(1) + "-" + hex(6); },
  };
  globalThis.message = o.message;
  globalThis.print = print;
  globalThis.console = { log: print, info: print, warn: print, error: print, debug: print, table: (rows) => isArray(rows) ? rows.forEach((r) => print(r)) : print(rows) };
  globalThis.saveFile = (name, text) => {
    const body = typeof text === "string" ? text : json(text, flat, 2) ?? "", key = cutTo(str(name), 0, 90);
    if (!files.has(key) && files.size >= o.files) throw new E("A program saves at most " + o.files + " files.");
    chars += body.length - (files.get(key) ?? "").length;
    if (chars > o.fileChars) throw new E("The files are too large together (" + o.fileChars + " characters at most).");
    files.set(key, body);
  };
  const end = (value, error) => {
    let shown = value === undefined || typeof value === "function" ? undefined : show(value);
    if (shown !== undefined && shown.length > o.out) { shown = cutTo(shown, 0, o.out); cut = true; }
    const all = json({ out: out.join("\\n"), cut, value: shown, error, files: from(files, ([name, text]) => ({ name, text })) });
    return all.length > 8 * (o.fileChars + 4 * o.out) ? "{}" : all;
  };
  /** How the program ends, its value (the engine wraps it; a promise in it is waited for), and the first words of an error. */
  const watch = (p) => {
    const r = { state: 0 }, first = (v) => { try { return cutTo(str(v), 0, 600); } catch { return ""; } };
    p.then((v) => v.value).then((v) => { r.state = 1; r.value = v; }, (e) => { const x = e instanceof E; r.state = 2; r.name = x ? first(e.name) : "Error"; r.text = first(x ? e.message : e); r.stack = x ? first(e.stack) : ""; });
    return r;
  };
  return { end, watch };
})`;
const NOTHING_HERE = " The box has only the language itself: no modules, files, network, page or timers.";
const MISSING = /\b(?:require|process|fetch|module|exports|window|document|XMLHttpRequest|setTimeout|setInterval|Buffer|Intl|alert|prompt|navigator)\b'? is not defined/;

/** `folder`: where the engine lies (program.ts found it). */
async function run(job: BoxJob, folder: string): Promise<BoxResult> {
  const wasm = readFileSync(join(folder, "quickjs.wasm")), engine = await import(pathToFileURL(join(folder, "dist", "index.js")).href) as typeof import("quickjs-wasi");
  let end = Infinity;
  const vm = await engine.QuickJS.create({ wasm: new Uint8Array(wasm), memoryLimit: job.bytes, maxStackSize: engine.MAX_STACK_SIZE, timezoneOffset: job.west, interruptHandler: () => Date.now() > end });
  const { code, message, out, files, fileChars, seed, random } = job;
  const box = vm.evalCode(`${PRELUDE}(${JSON.stringify({ message, out, files, fileChars, seed, random })})`, "box.js");
  /** The words for what went wrong, with the line of the program. */
  const said = (name: string, text: string, stack: string) => {
    if (/interrupted/.test(text)) return `It took longer than ${job.ms / 1000} seconds and was ended.`;
    if (/out of memory|array buffer|invalid array length/i.test(text)) return `It needed more memory than there is (${Math.round(job.bytes / 1048576)} MB).`;
    if (/stack overflow|call stack/i.test(text)) return "It calls itself too deeply (about 2,000 levels fit). Use a loop.";
    const line = /program\.js:(\d+)/.exec(stack)?.[1], outside = MISSING.test(text) || /\bimport\s*\(|^\s*import\b|\brequire\s*\(/m.test(code);
    return `${name || "Error"}: ${text.slice(0, 500)}${line ? ` (line ${line})` : ""}${outside ? `${text.endsWith(".") ? "" : "."}${NOTHING_HERE}` : ""}`;
  };
  let value = vm.undefined, error: string | undefined;
  writeSync(1, "\n"); // "it starts now": program.ts counts from here too, for a program stuck in one long step of the engine
  end = Date.now() + job.ms;
  try {
    const watch = vm.callFunction(box.getProp("watch"), vm.undefined, vm.evalCode(code, "program.js", engine.EvalFlags.ASYNC));
    while (vm.executePendingJobs(1000) > 0) if (Date.now() > end) throw Object.assign(new Error("interrupted"), { name: "InternalError" });
    const state = Number(vm.dump(watch.getProp("state"))), text = (k: string) => String(vm.dump(watch.getProp(k)));
    if (state === 1) value = watch.getProp("value");
    else error = state === 2 ? said(text("name"), text("text"), text("stack")) : `It waits for something that never comes.${NOTHING_HERE}`;
  } catch (e) {
    const x = e as Error;
    error = said(x.name === "JSException" ? "Error" : x.name, x.message, String(x.stack));
  }
  end = Date.now() + 1000; // what it had printed until then is still worth reading
  const all = vm.callFunction(box.getProp("end"), vm.undefined, value, error === undefined ? vm.undefined : vm.newString(error));
  return JSON.parse(String(vm.dump(all))) as BoxResult;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) { // import.meta.main is not there on Node 24.0 and 24.1 (E-104); program.ts names the real path
  const job = JSON.parse(await text(process.stdin)) as BoxJob;
  const answer = await run(job, process.argv[2]!).catch((e: unknown) => ({ failed: e instanceof Error ? e.message : String(e) }));
  process.stdout.write(JSON.stringify(answer));
}
