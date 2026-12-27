// E-2226 (GitHub 215): scans and photos of paper are read by a free model that can see. Mocked: the model. Two cases run the real
// pdftoppm and pdftotext and are skipped where they are not installed.
import assert from "node:assert/strict";
import { type spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { syncBuiltinESMExports } from "node:module";
import { test } from "node:test";
import { findModel } from "../../src/models/catalog.ts";
import { FakeProvider } from "../../src/models/providers/fake.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { pdfPages, type DrawnPage } from "../../src/public/media.ts";
import { bmpIsOneColour, windowsPages } from "../../src/shared/windows-pdf.ts";
import { hashPasswordSync } from "../../src/public/passwords.ts";
import { createPlatform } from "../../src/public/platform.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { officeTools } from "../../src/tools/builtin/office.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";
import { createScans, SCAN_PAGES } from "../../src/tools/scan.ts";
import { createApp } from "../../src/app.ts";
import type { AdapterRequest, CatalogEntry, ImagePart, ModelRequest } from "../../src/models/types.ts";
import { fakeGmail, original } from "./fake-gmail.ts";
import { testConfig } from "./helpers.ts";
import { GREY, imagePdf, PRINT } from "./scan-kit.ts";

const noPdf = spawnSync("pdftoppm", ["-v"]).error !== undefined && "pdftoppm is not installed";
const temp = (t: { after(f: () => void): void }) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "impex-scan-")); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const signal = new AbortController().signal;
const page = (n: number): ImagePart => ({ mediaType: "image/jpeg", data: `page-${n}` });
/** A document of `total` pages, as pdfPages gives them. */
const doc = (total: number) => async (_b: Buffer, from: number, count: number) => Array.from({ length: Math.max(0, Math.min(count, total - from + 1)) }, (_, i) => page(from + i));

function model(answer: (req: ModelRequest, n: number) => string = (_r, n) => `text ${n}`) {
  const asked: ModelRequest[] = [];
  return { asked, ask: async (req: ModelRequest) => { asked.push(req); return { text: answer(req, asked.length), stopReason: "end" as const, provider: "groq" as const, model: "seer" }; } };
}

test("a scan is read page by page, always free, private and by a model that sees, and says how it was read", async () => {
  const m = model(), s = createScans(m.ask, { pages: doc(2) });
  const out = await s.pdf(Buffer.from("x"), { signal });
  assert.match(out, /^\[A scan, read from pictures of its pages by groq\/seer: check numbers/);
  assert.match(out, /== Page 1\ntext 1\n\n== Page 2\ntext 2$/);
  assert.equal(m.asked.length, 2);
  for (const r of m.asked) assert.deepEqual([r.mustSee, r.freeOnly, r.privateData, r.messages[0]!.images!.length], [true, true, true, 1]);
});

test("a long scan stops after ten pages and says how to go on; a page that is not there is said", async () => {
  const m = model(), s = createScans(m.ask, { pages: doc(12) });
  assert.match(await s.pdf(Buffer.from("x"), { signal }), /== Page 10\n[\s\S]*go on with from_page 11/);
  assert.equal(m.asked.length, SCAN_PAGES);
  const rest = await s.pdf(Buffer.from("x"), { from: 11, signal });
  assert.match(rest, /== Page 11[\s\S]*== Page 12/);
  assert.doesNotMatch(rest, /go on with/);
  await assert.rejects(s.pdf(Buffer.from("x"), { from: 13, signal }), /has no page 13/);
  const refused = async (windows: boolean) => (await createScans(m.ask, { pages: async () => undefined, windows }).pdf(Buffer.from("x"), { signal }).catch((e: Error) => e.message));
  assert.match(await refused(false), /is a scan[\s\S]*pdftoppm/);
  assert.match(await refused(true), /is a scan[\s\S]*damaged or locked/); // Windows reads it itself: telling him to install something would not open a locked file
  assert.doesNotMatch(await refused(true), /pdftoppm/);
});

test("when the free models give out halfway, the pages read are kept and the stop is said; nothing read is an error", async () => {
  const fails = (at: number) => model((_r, n) => { if (n === at) throw new Error("all free models rest"); return `text ${n}`; });
  const out = await createScans(fails(3).ask, { pages: doc(5) }).pdf(Buffer.from("x"), { signal });
  assert.match(out, /text 2[\s\S]*\[Stopped before page 3: all free models rest\]/);
  await assert.rejects(createScans(fails(1).ask, { pages: doc(5) }).pdf(Buffer.from("x"), { signal }), /all free models rest/);
  await assert.rejects(createScans(model(() => "  ").ask, { pages: doc(1) }).pdf(Buffer.from("x"), { signal }), /gave no text back/);
});

test("pictures: a small one goes as it is, a HEIC or big one is made a JPEG first, anything else is refused", async () => {
  const m = model(), made: number[] = [];
  const s = createScans(m.ask, { smaller: async (b) => { made.push(b.length); return Buffer.from("smaller"); } });
  assert.match(await s.picture(GREY, "receipt.jpg", signal), /^\[Read from a picture by groq\/seer[\s\S]*text 1$/);
  assert.equal(made.length, 0);
  await s.picture(Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.alloc(20)]), "a.heic", signal);
  await s.picture(Buffer.concat([GREY, Buffer.alloc(2_000_000)]), "big.jpg", signal);
  assert.equal(made.length, 2);
  assert.equal(m.asked.at(-1)!.messages[0]!.images![0]!.data, Buffer.from("smaller").toString("base64"));
  await assert.rejects(s.picture(Buffer.from("plain words"), "fake.png", signal), /not a picture I can open/);
  await assert.rejects(createScans(m.ask, { smaller: async () => undefined }).picture(Buffer.concat([GREY, Buffer.alloc(5_000_000)]), "big.jpg", signal), /over 4 MB/);
});

test("pdfPages draws the pages of a scan and ends where the document ends", { skip: noPdf }, async () => {
  const pdf = imagePdf([PRINT, PRINT, PRINT], 16, 16);
  const two = (await pdfPages(pdf, 2, 5))!;
  assert.equal(two.length, 2);
  assert.deepEqual([...Buffer.from((two[0] as ImagePart).data, "base64").subarray(0, 3)], [0xff, 0xd8, 0xff]);
  assert.deepEqual(await pdfPages(pdf, 4, 1), []);
  assert.equal(await pdfPages(Buffer.from("%PDF-1.4 broken"), 1, 1), undefined);
});

/** pdftoppm as a test wants it: `page` says what becomes of page n at its so-manieth try: a full page, a few words on it, an empty one, or the exit code when there is none. */
function drawing(page: (n: number, tryNo: number) => "print" | "words" | "blank" | number, ms = 0) {
  const tries: Array<{ page: number; timeout: number }> = [];
  const run = ((_c: string, args: string[], o: { timeout: number }) => {
    const p = new EventEmitter(), n = Number(args[args.indexOf("-f") + 1]), jpeg = args.includes("-jpeg");
    if (jpeg) tries.push({ page: n, timeout: o.timeout });
    const got = page(n, tries.filter((t) => t.page === n).length);
    // Without -jpeg it writes plain dots: here four of them, white, but for one on a page with something on it.
    if (typeof got === "string") fs.writeFileSync(`${args.at(-1)}.${jpeg ? "jpg" : "ppm"}`, jpeg ? Buffer.concat([PRINT, Buffer.alloc(got === "print" ? 60_000 : 0)]) : Buffer.concat([Buffer.from("P6\n2 2\n255\n"), Buffer.alloc(9, 255), Buffer.alloc(3, got === "blank" ? 254 : 0)]));
    setTimeout(() => p.emit("close", typeof got === "number" ? got : 0), ms);
    return p;
  }) as unknown as typeof spawn;
  return { run, tries };
}
const kinds = (pages: DrawnPage[] | undefined) => pages?.map((p) => (typeof p === "string" ? p : "picture"));

test("a page that comes out all but empty is drawn again with more memory; one that stays empty is said to be, and the next ones follow", async () => {
  const more = drawing((_n, tryNo) => (tryNo === 1 ? "blank" : "print"));
  assert.deepEqual(kinds(await pdfPages(Buffer.from("x"), 1, 2, more.run)), ["picture", "picture"]);
  assert.deepEqual(more.tries.map((t) => t.page), [1, 1, 2, 2]);
  const stamp = drawing(() => "words"); // a stamp on a scan that was not drawn, or a page with a few words
  assert.deepEqual(kinds(await pdfPages(Buffer.from("x"), 1, 1, stamp.run)), ["picture"]);
  assert.equal(stamp.tries.length, 3);
  const blank = drawing((n) => (n === 2 ? "blank" : n === 4 ? 99 : "print"));
  assert.deepEqual(kinds(await pdfPages(Buffer.from("x"), 1, 9, blank.run)), ["picture", "empty", "picture"]);
});

test("a page that cannot be drawn is not taken for the end of the document, and all pages together have one time limit", async () => {
  const of = async (from: number, page: (n: number) => "print" | number) => kinds(await pdfPages(Buffer.from("x"), from, 5, drawing(page).run, false));
  assert.deepEqual(await of(1, (n) => (n === 2 ? 1 : "print")), ["picture", "lost"]);
  assert.deepEqual(await of(1, (n) => (n === 3 ? 99 : "print")), ["picture", "picture"], "99: there is no such page");
  assert.deepEqual(await of(11, () => 1), ["lost"]);
  assert.deepEqual(await of(11, () => 99), []);
  assert.equal(await of(1, () => 1), undefined);
  const slow = drawing(() => "print", 60);
  await pdfPages(Buffer.from("x"), 1, 3, slow.run);
  assert.ok(slow.tries[2]!.timeout <= slow.tries[0]!.timeout - 100, JSON.stringify(slow.tries));
});

/** A picture without packing, white but for `ink` dots. */
function bmp(ink: number, wide = 40, high = 50): Buffer {
  const b = Buffer.alloc(54 + wide * high * 4, 255);
  b.write("BM", 0, "latin1"); b.writeUInt32LE(54, 10); b.writeInt32LE(wide, 18); b.writeInt32LE(-high, 22); b.writeUInt16LE(32, 28);
  for (let i = 0; i < ink; i++) b[54 + (i * 7 + 5) * 4] = 0;
  return b;
}

test("a Windows PC without pdftoppm lets Windows draw the pages (E-2316)", async () => {
  assert.deepEqual([bmpIsOneColour(bmp(0)), bmpIsOneColour(bmp(1)), bmpIsOneColour(Buffer.from("BM"))], [true, false, false]);
  /** No pdftoppm here; Windows draws a page as `page` says and ends with `code`. */
  const pc = (page: (n: number) => "print" | "blank" | undefined, code = 0, slow = 0) => {
    const seen: Array<{ program: string; env: Record<string, string>; timeout: number }> = [];
    const run = ((_c: string, args: string[], o: { env: Record<string, string>; timeout: number }) => {
      const p = new EventEmitter(), program = [_c, ...args].find((a) => /pdftoppm|powershell/.test(a))!;
      seen.push({ program, env: o.env, timeout: o.timeout });
      setTimeout(() => {
        if (program === "pdftoppm") return p.emit("error", new Error("ENOENT"));
        const script = Buffer.from(args.at(-1)!, "base64").toString("utf16le"), number = (name: string) => Number(new RegExp(`^\\$${name} = (\\d+)$`, "m").exec(script)![1]);
        const src = Buffer.from(/FromBase64String\('([^']+)'\)/.exec(script)![1]!, "base64").toString(), from = number("from");
        for (let n = from; n < from + number("count") && page(n); n++) {
          fs.writeFileSync(`${src}-${n}.bmp`, bmp(page(n) === "print" ? 9 : 0));
          fs.writeFileSync(`${src}-${n}.jpeg`, PRINT);
        }
        p.emit("close", code);
      }, program === "pdftoppm" ? slow : 0);
      return p;
    }) as unknown as typeof spawn;
    return { run, seen };
  };
  const good = pc((n) => (n === 2 ? "blank" : n < 4 ? "print" : undefined));
  assert.deepEqual(kinds(await pdfPages(Buffer.from("x"), 1, 9, good.run, true)), ["picture", "empty", "picture"]);
  assert.deepEqual(good.seen.map((s) => s.program), ["pdftoppm", "powershell.exe"]);
  assert.deepEqual(Object.keys(good.seen[1]!.env).filter((k) => /key|token|secret/i.test(k)), []);
  const of = async (code: number, from = 1, page: (n: number) => "print" | undefined = () => undefined) => kinds(await pdfPages(Buffer.from("x"), from, 4, pc(page, code).run, true));
  assert.deepEqual(await of(4, 1, (n) => (n < 3 ? "print" : undefined)), ["picture", "picture", "lost"], "a page Windows cannot draw");
  assert.deepEqual([await of(3), await of(4), await of(4, 11), await of(5, 11)], [undefined, undefined, ["lost"], []]);
  assert.equal(await pdfPages(Buffer.from("x"), 1, 4, pc(() => "print").run, false), undefined, "nowhere else");
  const late = pc(() => "print", 0, 300);
  await pdfPages(Buffer.from("x"), 1, 9, late.run, true); // nine pages: 54 seconds for both programs together
  assert.ok(late.seen[1]!.timeout <= 54_000 - 290, `${late.seen[1]!.timeout}`);
});

test("the pages are kept when a virus scanner still holds one of the pictures: the temp folder is swept, and what cannot go yet is left", async (t) => {
  let dir = "", options: { maxRetries?: number } = {};
  const held = t.mock.method(fs, "rmSync", (p: string, o: object) => { dir = p; options = o; throw Object.assign(new Error("EBUSY: resource busy or locked, rmdir"), { code: "EBUSY" }); });
  syncBuiltinESMExports();
  let pages: DrawnPage[] | undefined;
  try { pages = await pdfPages(Buffer.from("x"), 1, 1, drawing(() => "print").run); } finally { held.mock.restore(); syncBuiltinESMExports(); fs.rmSync(dir, { recursive: true, force: true }); }
  assert.deepEqual(kinds(pages), ["picture"]);
  assert.ok(options.maxRetries! > 0, "it is tried again: a scanner lets go after a moment");
});

test("Windows itself draws a scan (real)", { skip: process.platform !== "win32" && "Windows only" }, async (t) => {
  // GitHub's busy Windows takes 30 s for what takes 3 s on a PC, so the limit here only ends a hang.
  const dir = temp(t), src = path.join(dir, "in.pdf");
  fs.writeFileSync(src, imagePdf([PRINT, GREY, PRINT], 16, 16));
  const pages = (await windowsPages(src, 1, 5, 800, 240_000))!;
  assert.deepEqual(pages.map((p) => (Buffer.isBuffer(p) ? p.subarray(0, 3).toString("hex") : p)), ["ffd8ff", "empty", "ffd8ff"]);
  assert.equal((await windowsPages(src, 3, 1, 800, 240_000))!.length, 1);
  assert.deepEqual(await windowsPages(src, 4, 1, 800, 240_000), []);
  fs.writeFileSync(src, "%PDF-1.4 broken");
  assert.equal(await windowsPages(src, 1, 1, 800, 240_000), undefined);
});

test("a scan says which page is empty and which could not be drawn, and asks no model about them", async () => {
  const m = model(), read = (pages: DrawnPage[], from = 1) => createScans(m.ask, { pages: async () => pages }).pdf(Buffer.from("x"), { from, signal });
  const out = await read(["empty", page(2), "lost"]);
  assert.match(out, /== Page 1\n\[Nothing is on this page, or its picture could not be drawn here\.\]\n\n== Page 2\ntext 1\n\[Page 3 could not be drawn here[\s\S]*go on with from_page 4; from_page 3 would try it once more\.\]$/);
  assert.equal(m.asked.length, 1);
  await assert.rejects(read(["lost"], 11), /Page 11 of this PDF could not be drawn/);
  await assert.rejects(read(["empty", "empty"]), /came out empty/);
  assert.equal(m.asked.length, 1);
});

test("a slow reading stops in time to keep what it has, and says where to go on", async () => {
  let now = 0;
  const m = model(() => { now += 4 * 60_000; return "words"; });
  const out = await createScans(m.ask, { pages: doc(9), now: () => now }).pdf(Buffer.from("x"), { signal });
  assert.match(out, /== Page 3\nwords\n\[Stopped before page 4[\s\S]*go on with from_page 4\.\]$/);
});

test("read_document: a scanned PDF and a photo are looked at, marked private; a PDF with text asks no model", { skip: noPdf }, async (t) => {
  const dir = temp(t), m = model();
  let text = "";
  const tools = createToolRegistry(officeTools({ exec: async () => ({ code: 0, stdout: text, stderr: "" }), platform: "linux", scans: createScans(m.ask) }));
  const run = (input: object) => tools.execute({ id: "1", name: "read_document", input }, { signal, now: () => 0, fetch: globalThis.fetch });
  const scan = path.join(dir, "scan.pdf"), photo = path.join(dir, "photo.JPG");
  fs.writeFileSync(scan, imagePdf([PRINT, PRINT], 16, 16));
  fs.writeFileSync(photo, GREY);
  for (const [file, pages] of [[scan, 2], [photo, 1]] as const) {
    m.asked.length = 0;
    const r = await run({ path: file });
    assert.equal(r.isError, false, r.text);
    assert.equal(r.private, true);
    assert.equal(m.asked.length, pages);
  }
  assert.match((await run({ path: scan, from_page: 2 })).text, /== Page 2\n/);
  m.asked.length = 0;
  text = "The words of the PDF";
  const plain = await run({ path: scan });
  assert.equal(plain.text, text);
  assert.equal(plain.private, undefined);
  assert.equal(m.asked.length, 0);
  assert.match((await run({ path: path.join(dir, "gone.png") })).text, /gone\.png/);
  assert.match((await run({ path: path.join(dir, "a.exe") })).text, /reads \.docx/);
});

test("the router: mustSee goes to a model that can see, and with none it says so instead of dropping the picture", async (t) => {
  const dir = temp(t), base = findModel("groq", "openai/gpt-oss-120b")!;
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const { vision: _v, ...rest } = base;
  const blind: CatalogEntry = { ...rest, provider: "groq" }, sees: CatalogEntry = { ...rest, provider: "nvidia", id: "seer", vision: true };
  const make = (candidates: CatalogEntry[]) => {
    const groq = new FakeProvider("groq", [{ reply: "guess" }]), nvidia = new FakeProvider("nvidia", [{ reply: "read" }]);
    return { groq, router: createRouter({ candidates, usage: createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger }), logger, timeoutMs: 1000, dailyBudgetUsd: 0, registry: createRegistry([groq, nvidia]), maxRateLimitWaitMs: 0, retry: { attempts: 0, delayMs: 0 }, sleep: async () => {} }) };
  };
  const req = { system: "s", messages: [{ role: "user" as const, text: "copy", images: [page(1)] }], maxTokens: 10, sessionId: "s", mustSee: true, freeOnly: true };
  const both = make([blind, sees]);
  assert.equal((await both.router.complete(req)).text, "read");
  assert.equal(both.groq.calls.length, 0);
  const none = make([blind]);
  await assert.rejects(none.router.complete(req), /No free model that can look at pictures/);
  assert.equal(none.groq.calls.length, 0);
});

test("the public number: a scanned PDF is looked at like pictures, its first pages only, and says so", { skip: noPdf }, async () => {
  const setup = (vision: boolean) => {
    const accounts = new Accounts(":memory:", randomBytes(32)), requests: AdapterRequest[] = [];
    const platform = createPlatform({
      accounts, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "impex-scan-line-")), memoryLimit: 1e12,
      policies: [{ provider: "fake", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 10_000, tokensPerDay: 100_000_000 } }],
      candidates: [{ provider: "fake", model: "m", price: { input: 0, output: 0 }, tier: "efficient", context: 128_000, tools: true, ...(vision ? { vision: true } : {}) }],
      webFetch: (async () => { throw new Error("no network in tests"); }) as typeof fetch,
      providers: () => ({ async complete(req) { requests.push(structuredClone(req)); return { text: "It is a letter.", toolCalls: [], model: "m", stopReason: "end", tokens: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0 }, native: null }; } }),
    });
    const id = accounts.createPasswordAccount("a@example.test", hashPasswordSync("correct horse battery"), Date.now())!;
    platform.store.provision(id);
    const conv = platform.store.tenant(id).conversations()[0]!.id;
    return { requests, send: (pages: number, more: Buffer[] = []) => platform.chat.turn(id, conv, "what does this say?", { attachments: [{ kind: "file", mime: "application/pdf", name: "letter.pdf", bytes: imagePdf([...Array(pages).fill(PRINT), ...more], 16, 16) }] }) };
  };
  const line = setup(true);
  const long = await line.send(3);
  assert.equal(line.requests[0]!.messages.at(-1)!.images?.length, 2);
  assert.match(long.reply, /first 2 pages only/);
  const short = await line.send(1);
  assert.equal(line.requests.at(-1)!.messages.at(-1)!.images?.length, 1);
  assert.doesNotMatch(short.reply, /only/);
  const half = await line.send(1, [Buffer.from("no picture")]);
  assert.equal(line.requests.at(-1)!.messages.at(-1)!.images?.length, 1, "an empty page is not shown to the model");
  assert.match(half.reply, /first page only/);
  const blind = setup(false);
  assert.match((await blind.send(1)).reply, /has no text in it that I can read/);
  assert.equal(blind.requests[0]?.messages.at(-1)!.images, undefined);
});

test("his setup, strict privacy: the photo in a mail goes to Groq's seeing model and to nobody else", async () => {
  const pics: string[] = [];
  const config = testConfig({ IMPEX_MAX_WAIT_MIN: "0" });
  const make = (id: "gemini" | "groq") => ({ id, async complete(req: AdapterRequest) {
    const shown = req.messages.some((m) => m.images?.length), used = req.messages.some((m) => m.role === "tool");
    if (shown) pics.push(`${id}/${req.model.id}`);
    return { model: req.model.id, tokens: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 }, native: null,
      ...(shown ? { text: "RECEIPT total 12.40", stopReason: "end" as const } : used || !req.tools?.length ? { text: "The receipt says 12.40.", stopReason: "end" as const }
        : { text: "", stopReason: "tool_use" as const, toolCalls: [{ id: "c1", name: "email_read", input: { id: "m1", attachment: "1" } }] }) };
  } });
  const mail = { ...original, attachments: ["receipt.jpg"], files: [{ name: "receipt.jpg", type: "image/jpeg", size: GREY.length, data: GREY.toString("base64url") }] };
  const app = createApp(config, { claudeSeal: null, gmail: fakeGmail({ inbox: [mail] }).gmail, adapters: [make("gemini"), make("groq")], stderr: { write: () => true }, sleep: async () => {} });
  const s = app.orchestrator.createSession();
  await app.orchestrator.handle(s, "what does the receipt attached to Bob's mail say?");
  app.close();
  assert.deepEqual(pics, ["groq/qwen/qwen3.8-27b"]);
  assert.match(s.messages.find((m) => m.role === "tool")!.text, /Read from a picture by [^\n]*\n[^\n]*RECEIPT total 12\.40/);
});
