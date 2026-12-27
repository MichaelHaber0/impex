// Files strangers send to the public line (E-1500, E-1501): the service may use 180 MB in all (deploy/impex-public.service),
// so a small file that unpacks to millions of tags or words must not cost it that. The reading runs for real, in a child
// process with a small heap; pdftotext and ffmpeg are stubs. No network.
import assert from "node:assert/strict";
import { spawnSync, type spawn, type SpawnOptions } from "node:child_process";
import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { inspectAttachment } from "../../src/photon/attachments.ts";
import { documentText, MEDIA_LIMITS, toJpeg, toVoiceNote } from "../../src/public/media.ts";
import { ROOM_WAIT } from "../../src/shared/convert.ts";
import { MEMORY_SETTINGS, SMALL_FLAGS, smallServiceStart, tidyUp } from "../../src/shared/room.ts";
import { zipStore } from "./zip-helper.ts";

ROOM_WAIT.ms = 0; // a file that does not fit is refused at once here
const media = pathToFileURL(join(import.meta.dirname, "../../src/public/media.ts")).href;
const MB = 1024 * 1024, UNPACKED = 6 * MB - 1000; // the most one file's parts may unpack to
const repeat = (s: string) => s.repeat(Math.floor(UNPACKED / s.length));

/** Reads the file in a process that may keep 48 MB of objects: what `documentText` said, or how the process ended. */
function readWithSmallHeap(name: string, bytes: Buffer): { text?: string; error?: string } | string {
  const dir = mkdtempSync(join(tmpdir(), "impex-doc-"));
  try {
    writeFileSync(join(dir, name), bytes);
    const code = `const { documentText } = await import(${JSON.stringify(media)}); const { readFileSync } = await import("node:fs");
      const r = await documentText({ kind: "file", mime: "", name: ${JSON.stringify(name)}, bytes: readFileSync(${JSON.stringify(join(dir, name))}) }); console.log(JSON.stringify({ ...r, ...(r.text ? { text: r.text.slice(0, 200) } : {}) }));`;
    const r = spawnSync(process.execPath, ["--max-old-space-size=48", "--input-type=module", "-e", code], { encoding: "utf8", timeout: 60_000 });
    return r.status === 0 ? JSON.parse(r.stdout.trim().split("\n").at(-1)!) : `ended with ${r.signal ?? r.status}: ${/heap out of memory/.exec(r.stderr)?.[0] ?? r.stderr.slice(-300)}`;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const cell = '<row><c r="A1" t="inlineStr"><is><t>hello</t></is></c></row>';
const HOSTILE: [string, string, Record<string, string>][] = [
  ["a workbook of two million empty tags", "a.xlsx", { "xl/workbook.xml": repeat("<a>"), "xl/worksheets/sheet1.xml": cell }],
  ["a workbook of a quarter million sheets", "a.xlsx", { "xl/workbook.xml": repeat('<sheet name="x"/>'), "xl/worksheets/sheet1.xml": cell }],
  ["one row of a million and a half cells", "a.xlsx", { "xl/workbook.xml": "<workbook/>", "xl/worksheets/sheet1.xml": "<row>" + repeat("<c/>") }],
  ["seven hundred thousand empty shared words", "a.xlsx", { "xl/workbook.xml": "<workbook/>", "xl/sharedStrings.xml": repeat("<si></si>"), "xl/worksheets/sheet1.xml": cell }],
  ["half a million empty rows", "a.xlsx", { "xl/workbook.xml": "<workbook/>", "xl/worksheets/sheet1.xml": repeat("<row></row>") }],
  ["a row of two hundred cells that each name one word of two million letters", "a.xlsx", { "xl/workbook.xml": "<workbook/>", "xl/sharedStrings.xml": `<si><t>${"w".repeat(2 * MB)}</t></si>`, "xl/worksheets/sheet1.xml": `<row>${'<c t="s"><v>0</v></c>'.repeat(200)}</row>` }],
  ["the same with a word in two parts of a hundred thousand Chinese letters (E-1753)", "a.xlsx", { "xl/workbook.xml": "<workbook/>", "xl/sharedStrings.xml": `<si>${`<t>${"漢".repeat(99_999)}</t>`.repeat(2)}</si>`, "xl/worksheets/sheet1.xml": `<row>${'<c t="s"><v>0</v></c>'.repeat(200)}</row>` }],
  ["a Word file of two million empty tags", "a.docx", { "word/document.xml": repeat("<a>") }],
  ["a million coded letters", "a.docx", { "word/document.xml": repeat("&#65;") }],
  ["a slide of a million coded letters", "a.pptx", { "ppt/slides/slide1.xml": repeat("&lt;") }],
];
// Beside the text lies some noise, as a picture would: packed a hundred to one or more, the line refuses a file as a bomb.
const noise = { "[Content_Types].xml": "<Types/>", "docProps/thumbnail": randomBytes(75_000).toString("base64") };
for (const [what, name, files] of HOSTILE) {
  test(`E-1500: ${what} is read within the memory the line has`, () => {
    const file = zipStore({ ...files, ...noise });
    assert.ok(inspectAttachment(file, name).ok, "the line's own check of received files lets it through");
    const r = readWithSmallHeap(name, file);
    assert.equal(typeof r, "object", String(r));
  });
}

test("E-1500: ordinary files are read as before: sheet names, empty and far cells, coded letters, a long file's beginning", async () => {
  const doc = async (name: string, files: Record<string, string>) => { const r = await documentText({ kind: "file", mime: "", name, bytes: zipStore(files) }); return r && "text" in r ? r.text : r; };
  assert.equal(await doc("a.xlsx", {
    "xl/workbook.xml": '<workbook><sheets><sheet name="Q1 &amp; Q2" sheetId="1"/><sheet name="Notes" sheetId="2"/></sheets></workbook>',
    "xl/sharedStrings.xml": "<sst><si><t>Name</t></si><si/><si><r><t>Tom </t></r><r><t>&#38; Ann</t></r></si></sst>",
    "xl/worksheets/sheet1.xml": '<sheetData><row><c r="A1" t="s"><v>0</v></c><c r="C1"><v>7</v></c></row><row><c r="B2" t="s"><v>2</v></c></row></sheetData>',
    "xl/worksheets/sheet2.xml": '<row><c r="A1" t="inlineStr"><is><t>5 &lt; 6</t></is></c></row>',
  }), "== Q1 & Q2\nName |  | 7\n | Tom & Ann\n== Notes\n5 < 6");
  assert.equal(await doc("a.docx", { "word/document.xml": "<w:p><w:t>Caf&#233; &amp; bar</w:t></w:p><w:p><w:t>&#x1F600;</w:t></w:p>" }), "== word/document.xml\nCafé & bar\n😀");
  const most = MEDIA_LIMITS.textFileChars, long = String(await doc("a.docx", { "word/document.xml": "<w:p><w:t>A line of the report &amp; more.</w:t></w:p>".repeat(most / 20) }));
  assert.match(long, /^== word\/document\.xml\nA line of the report & more\.\n/); assert.match(long, /only its beginning was read\.\]$/); assert.ok(Math.abs(long.length - most) < 100, String(long.length));
});

/** A pdftotext or ffmpeg that notes how it was started and fails when told, or by itself after `ms`. */
function fakeRun(ms?: number) {
  const started: { cmd: string; args: string[]; o: SpawnOptions; end: (code?: number) => void }[] = [];
  const run = ((cmd: string, args: string[], o: SpawnOptions) => {
    const p = new EventEmitter();
    started.push({ cmd, args, o, end: (code = 1) => { p.emit("close", code); } });
    if (ms !== undefined) setTimeout(() => p.emit("close", 1), ms);
    return p;
  }) as unknown as typeof spawn;
  return { started, run };
}
const soon = () => new Promise((r) => setTimeout(r, 20));
const pdf = { kind: "file" as const, mime: "application/pdf", name: "a.pdf", bytes: Buffer.from("%PDF-1.4") };

test("E-1501: PDFs wait for each other and for pictures and voice notes: one conversion at a time, twelve at most with those that wait, the rest are told", async () => {
  const { started, run } = fakeRun();
  const all = [documentText(pdf, run), toJpeg(Buffer.from("heic"), run), ...Array.from({ length: 13 }, () => documentText(pdf, run))];
  await soon();
  assert.equal(started.length, 1, "twelve people sending a PDF at once started one program");
  for (let i = 0; i < 15; i++) { started[i]?.end(); await soon(); }
  assert.equal(started.length, 12, "one runs and eleven wait; the rest are turned away at once");
  for (const r of await Promise.all(all.filter((_, i) => i !== 1))) assert.match(JSON.stringify(r), /error/);
});

test("E-1501: the programs that open strangers' files get little memory, none of the service's keys, and go first when memory runs out", async () => {
  process.env.IMPEX_TEST_SECRET = "a key of the service";
  try {
    const { started, run } = fakeRun();
    for (const [name, most, start] of [["pdftotext", 24, () => documentText(pdf, run)], ["ffmpeg", 96, () => toJpeg(Buffer.from("heic"), run)], ["ffmpeg", 80, () => toVoiceNote(Buffer.from("wav"), run)]] as const) {
      const done = start(); await soon();
      const { cmd, args, o, end } = started.at(-1)!, all = [cmd, ...args].join(" ");
      end(); await done;
      assert.match(all, new RegExp(`\\b${name} -`));
      assert.ok(o.env && Object.keys(o.env).some((k) => /^path$/i.test(k)), `${name} finds its files`); assert.ok(!("IMPEX_TEST_SECRET" in o.env!), `${name} is told no key`);
      assert.ok(o.killSignal === "SIGKILL" && o.timeout! <= 30_000, `${name} is ended for good when its time is over: one waiting for memory does not hear a polite request`);
      if (!existsSync("/usr/bin/prlimit")) continue;
      const data = Number(/--data=(\d+)/.exec(all)?.[1]) / MB;
      assert.ok(data > 0 && data <= most, `${name} may have ${data} MB of its own; the whole service has 180`);
      assert.match(all, /^choom -n 1000 -- /, "the kernel takes this program before the line");
    }
  } finally { delete process.env.IMPEX_TEST_SECRET; }
});

test("E-1502: a program that would not fit beside the service is not started: the sender is told, and the line stays", { skip: process.platform !== "linux" && "the kernel's numbers are Linux's" }, async (t) => {
  tidyUp(true); // what the tests before left behind would be cleared away and make room
  const own = Number(/RssAnon:\s+(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))![1]) * 1024;
  let may = own + 15 * MB; // what the service may use in all
  t.mock.method(process, "constrainedMemory", () => may);
  const { started, run } = fakeRun(5);
  assert.match(JSON.stringify(await documentText(pdf, run)), /can't read PDFs right now/);
  assert.equal(await toJpeg(Buffer.from("heic"), run), undefined);
  assert.equal(await toVoiceNote(Buffer.from("wav"), run), undefined);
  assert.equal(started.length, 0, "a program that needs more than is left ends the whole service on the server");
  for (may of [own + 200 * MB, 0]) { // room enough; no limit known
    await documentText(pdf, run);
    assert.ok(started.pop(), "with room it is read");
  }
});

test("E-1502: a service with little memory takes the settings for it, the ones the shipped file has", () => {
  const shipped = readFileSync(join(import.meta.dirname, "../../deploy/impex-public-memory.conf"), "utf8");
  const env = Object.fromEntries([.../^Environment=(.*)$/m.exec(shipped)![1]!.matchAll(/(\w+)=(\S+)/g)].map((m) => [m[1]!, m[2]!]));
  assert.deepEqual(env, MEMORY_SETTINGS, "the file and the service say the same");
  assert.deepEqual(smallServiceStart({ A: "1", B: undefined, MALLOC_MMAP_THRESHOLD_: "131072" }, ["--x"], 180 * MB), { env: { A: "1", ...MEMORY_SETTINGS }, flags: ["--x", ...SMALL_FLAGS] }, "an older file on the server is corrected");
  assert.equal(smallServiceStart(env, SMALL_FLAGS, 180 * MB), undefined, "with them it does not begin again");
  assert.deepEqual(smallServiceStart(env, [], 180 * MB)?.flags, SMALL_FLAGS, "a unit with the memory values still lacks the flag");
  assert.deepEqual([smallServiceStart({}, [], 0), smallServiceStart({}, [], 2 ** 64)], [undefined, undefined], "nor on a machine without a limit");
  assert.match(shipped, /^OOMPolicy=continue$/m, "a program the kernel ends does not take the line with it");
});
