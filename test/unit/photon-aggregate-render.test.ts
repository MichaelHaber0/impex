// Offline: fake timers, no Photon. Checks multi-message aggregation, natural stop words, iMessage plain-text rendering
// and the untrusted-attachment inspector.
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { test } from "node:test";
import { createAggregator, isStopInstruction } from "../../src/photon/aggregate.ts";
import { renderReply, splitPlain, toPlainText } from "../../src/photon/render.ts";
import { inspectAttachment, listZip, MAX_ATTACHMENT_BYTES } from "../../src/photon/attachments.ts";

function fakeClock() {
  let now = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let id = 0;
  return {
    now: () => now,
    setTimer: (fn: () => void, ms: number) => { timers.set(++id, { at: now + ms, fn }); return id; },
    clearTimer: (t: unknown) => { timers.delete(t as number); },
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
        if (!next || next[1].at > end) break;
        timers.delete(next[0]); now = next[1].at; next[1].fn();
      }
      now = end;
    },
  };
}

test("four short texts become one request", () => {
  const clock = fakeClock();
  const got: string[] = [];
  const agg = createAggregator({ deliver: (_c, t) => got.push(t), ...clock });
  agg.push("c", "Find stores"); clock.advance(1000);
  agg.push("c", "In New York"); clock.advance(1000);
  agg.push("c", "That sell bedding"); clock.advance(1000);
  agg.push("c", "Get their emails too"); clock.advance(5000);
  assert.deepEqual(got, ["Find stores\nIn New York\nThat sell bedding\nGet their emails too"]);
});

test("a finished sentence waits only briefly; the window is capped so a stream of texts cannot hold work forever", () => {
  const clock = fakeClock();
  const got: { t: string; at: number }[] = [];
  const agg = createAggregator({ deliver: (_c, t) => got.push({ t, at: clock.now() }), ...clock });
  agg.push("c", "What time is it in Tokyo?");
  clock.advance(1300);
  assert.deepEqual(got, [{ t: "What time is it in Tokyo?", at: 1200 }]);
  for (let i = 0; i < 20; i++) { agg.push("c", "and " + i); clock.advance(1000); }
  assert.ok(got[1] && got[1].at - 1300 <= 8000, "held at most 8 s");
});

test("stop, commands and messages during a running task go through at once; stop drops what was being collected", () => {
  const clock = fakeClock();
  const got: string[] = [];
  const agg = createAggregator({ deliver: (_c, t) => got.push(t), ...clock });
  agg.push("c", "email everyone on the list");
  agg.push("c", "Stop!");
  clock.advance(10_000);
  assert.deepEqual(got, ["/stop"], "the half-collected request is never run");
  agg.push("c", "/new");
  agg.push("c", "use the other file", undefined, true);
  assert.deepEqual(got, ["/stop", "/new", "use the other file"]);
  assert.equal(agg.holding("c"), false);
});

test("chats are aggregated separately; an attachment waits for its caption", () => {
  const clock = fakeClock();
  const got: [string, string, number][] = [];
  const agg = createAggregator({ deliver: (c, t, a) => got.push([c, t, a?.files?.length ?? 0]), ...clock });
  agg.push("a", "", { files: ["/x/report.pdf"] });
  agg.push("b", "hello there.");
  clock.advance(1500);
  agg.push("a", "summarize this");
  clock.advance(3000);
  assert.deepEqual(got, [["b", "hello there.", 0], ["a", "summarize this", 1]]);
});

test("only whole-message stop words count as stop", () => {
  for (const t of ["stop", "Stop.", "cancel that", "never mind", "nvm", "don't do it", "STOP NOW!"]) assert.equal(isStopInstruction(t), true, t);
  for (const t of ["stop the server", "cancel my 3pm meeting", "don't stop", "stopwatch"]) assert.equal(isStopInstruction(t), false, t);
});

test("Markdown becomes readable plain text with the same meaning", () => {
  const md = [
    "## Results", "", "**Three** stores found, see [the list](https://ex.com/l).", "",
    "| Store | Email |", "|---|---|", "| Bedly | a@b.co |", "",
    "- one", "* two", "- [x] done", "", "```ts", "const a = **b**;", "```", "<b>bold</b> &amp; `code`", "---", "> quoted",
  ].join("\n");
  assert.equal(toPlainText(md), [
    "Results", "", "Three stores found, see the list: https://ex.com/l.", "",
    "Store · Email", "Bedly · a@b.co", "", "• one", "• two", "☑ done", "",
    "const a = **b**;", "bold & code", "", "quoted",
  ].join("\n"));
  assert.equal(toPlainText("snake_case_name and 2*3*4"), "snake_case_name and 2*3*4", "no false italics");
});

test("short replies stay messages; a very long reply becomes an opening plus the full text as a file", () => {
  assert.deepEqual(renderReply("**Done.**"), { messages: ["Done."] });
  assert.deepEqual(renderReply("   "), { messages: [] });
  const long = Array.from({ length: 200 }, (_, i) => `Paragraph ${i} has some findings worth reading.`).join("\n\n");
  const out = renderReply(long);
  assert.equal(out.messages.length, 1);
  assert.ok(out.messages[0]!.length <= 760);
  assert.match(out.messages[0]!, /full reply is in the attached file/);
  assert.equal(out.file?.text, toPlainText(long));
  for (const part of splitPlain(long, 3000)) assert.ok(part.length <= 3000);
});

// Minimal stored (method 0) zip builder for the tests.
function zip(files: [string, Buffer][], opts: { fakeSize?: number } = {}): Buffer {
  const locals: Buffer[] = []; const central: Buffer[] = []; let offset = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(opts.fakeSize ?? data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    locals.push(local, n, data); central.push(c, n); offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

test("attachments are typed by their bytes, programs are refused, archives are checked without extracting", () => {
  const pdf = inspectAttachment(Buffer.from("%PDF-1.7\n..."), "invoice.png", "image/png");
  assert.deepEqual([pdf.ok, pdf.kind, pdf.name, pdf.mismatch], [true, "pdf", "invoice.pdf", true]);
  assert.equal(inspectAttachment(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), "IMG_1.JPG").kind, "jpeg");
  assert.equal(inspectAttachment(Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic")]), "IMG.HEIC").kind, "heic");
  assert.equal(inspectAttachment(Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypM4A ")]), "Audio.m4a").kind, "m4a");
  const code = inspectAttachment(Buffer.from("#!/bin/sh\nrm -rf /\n"), "../../evil.sh");
  assert.deepEqual([code.ok, code.kind, code.name], [true, "text", "evil.sh"], "a script is kept as text, without its path, and never run");
  for (const exe of [Buffer.from("MZ\x90\x00"), Buffer.from("\x7fELF\x02"), Buffer.from([0xcf, 0xfa, 0xed, 0xfe])]) {
    const r = inspectAttachment(exe, "photo.jpg");
    assert.equal(r.ok, false); assert.match(r.reason!, /program/);
  }
  assert.match(inspectAttachment(Buffer.alloc(MAX_ATTACHMENT_BYTES + 1), "big.pdf").reason!, /10 MB/);
  // A name keeps the letters of its language; what a shell or a disk reads as more than a name goes, and it fits every disk.
  const named = (name: string) => inspectAttachment(Buffer.from("%PDF-1.7\n..."), name).name;
  assert.deepEqual(["Müllers Straße.pdf", "快捷方式.pdf", "Mom's Route.pdf", "a\u202Efdp.exe", "$(id);`x`|y.pdf"].map(named), ["Müllers Straße.pdf", "快捷方式.pdf", "Moms Route.pdf", "a_fdp.pdf", "__id___x__y.pdf"]);
  assert.ok(Buffer.byteLength(named(`${"漢".repeat(100)}.pdf`)) <= 200);
  const docx = inspectAttachment(zip([["[Content_Types].xml", Buffer.from("<x/>")], ["word/document.xml", Buffer.from("<w/>")]]), "Plan.docx");
  assert.deepEqual([docx.ok, docx.kind, docx.entries], [true, "docx", 2]);
  assert.equal(inspectAttachment(zip([["a.csv", Buffer.from("a,b")]]), "data.zip").kind, "zip");
  assert.match(inspectAttachment(zip([["../../etc/passwd", Buffer.from("x")]]), "x.zip").reason!, /outside its folder/);
  assert.match(inspectAttachment(zip([["big.bin", deflateRawSync(Buffer.alloc(1000))]], { fakeSize: 500 * 1024 * 1024 }), "b.zip").reason!, /zip bomb/);
  assert.match(listZip(Buffer.from("PK\x03\x04garbage")).bad!, /damaged/);
});

test("rendering keeps code, URLs, addresses and comparisons exactly (independent review, PR 95)", () => {
  assert.equal(toPlainText("See <https://example.com/docs>"), "See https://example.com/docs");
  assert.equal(toPlainText("Write to <owner@example.com>"), "Write to owner@example.com");
  assert.equal(toPlainText("if a < b and c > d then"), "if a < b and c > d then");
  assert.equal(toPlainText("Use Vec<String> here"), "Use Vec<String> here");
  assert.equal(toPlainText("call `__init__` first"), "call __init__ first");
  assert.equal(toPlainText("open https://ex.com/__x__/y now"), "open https://ex.com/__x__/y now");
  assert.equal(toPlainText("[docs](https://ex.com/**a**)"), "docs: https://ex.com/**a**");
  assert.equal(toPlainText(">5 GB free disk needed"), ">5 GB free disk needed");
  assert.equal(toPlainText("AT&amp;lt;T"), "AT&lt;T");
  assert.equal(toPlainText("a **bold** and __under__ word, snake__case__x"), "a bold and under word, snake__case__x");
});

test("while IMPEX waits for an answer, 'cancel it' is the answer, not a stop; plain 'stop' still stops", () => {
  const clock = fakeClock();
  const got: string[] = [];
  const agg = createAggregator({ deliver: (_c, t) => got.push(t), ...clock });
  agg.push("c", "cancel it", undefined, "asking");
  agg.push("c", "stop", undefined, "asking");
  agg.push("c", "cancel that", undefined, "busy");
  assert.deepEqual(got, ["cancel it", "/stop", "/stop"]);
});
