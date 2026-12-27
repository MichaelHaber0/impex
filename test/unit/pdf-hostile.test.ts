// PDFs, and an iPhone's photo, built to cost a lot with few bytes (review of ADR-0451 and 0452): each is read or refused at once, never worked on for minutes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { fillForm, formFields } from "../../src/pdf/form.ts";
import { PdfError, PdfFile, Str, writePdf } from "../../src/pdf/file.ts";
import { heicParts } from "../../src/shared/heic.ts";
import { isSigned, picked } from "../../src/pdf/work.ts";

const start = (root = "", kids = "[3 0 R]") => `%PDF-1.7\n1 0 obj\n<</Type /Catalog /Pages 2 0 R ${root}>>\nendobj\n2 0 obj\n<</Type /Pages /Count 1 /Kids ${kids}>>\nendobj\n`;
const page = (more = "") => `3 0 obj\n<</Type /Page /Parent 2 0 R ${more}>>\nendobj\n`, trailer = "trailer\n<</Root 1 0 R>>\n";
const pdf = (...parts: (string | Buffer)[]) => Buffer.concat(parts.map((p) => (typeof p === "string" ? Buffer.from(p, "latin1") : p)));
const packed = (num: number, dict: string, body: Buffer) => { const z = deflateSync(body); return [`${num} 0 obj\n<<${dict}/Filter/FlateDecode/Length ${z.length}>>\nstream\n`, z, "\nendstream\nendobj\n"]; };
/** Lists whose parts are each other's, `deep` times over: 4^deep ways through a few hundred bytes. */
const shared = (deep: number) => `${Array.from({ length: deep }, (_, i) => `${10 + i} 0 obj\n[${`<</Kids ${11 + i} 0 R>> `.repeat(4)}]\nendobj\n`).join("")}${10 + deep} 0 obj\n[]\nendobj\n`;
/** What it did, or that it refused; any other error is a failure. */
const soon = (work: () => unknown): unknown => {
  const from = performance.now();
  try { return work(); } catch (e) { if (e instanceof PdfError) return "refused"; throw e; } finally { assert.ok(performance.now() - from < 10_000, "took too long"); }
};

test("lists that share their parts end the walk through pages and fields", () => {
  assert.equal(soon(() => new PdfFile(pdf(start("", "10 0 R"), shared(16), trailer))), "refused");
  const f = new PdfFile(pdf(start("/AcroForm <</Fields 10 0 R>>"), page(), shared(17), trailer));
  assert.equal(soon(() => isSigned(f)), "refused");
  assert.equal(soon(() => picked(new PdfFile(pdf(start("/AcroForm <</Fields 10 0 R>>"), page(), shared(17), trailer)), [1])), "refused");
});

test("streams without an end and packs that overlap are not read again and again", () => {
  const open = Array.from({ length: 30_000 }, (_, i) => `${i + 10} 0 obj<</Type/ObjStm/N 1/First 4>>stream\n\n`).join("");
  assert.equal((soon(() => new PdfFile(pdf(start(), page(), open, Buffer.alloc(4 << 20, 32), trailer))) as PdfFile).pages.length, 1);
  const over = Array.from({ length: 3_000 }, (_, i) => `${i + 10} 0 obj<</Type/ObjStm/N 300000/First 4>>stream\n\n`).join("");
  assert.equal(soon(() => new PdfFile(pdf(start(), page(), over, "1 1 ".repeat(300_000), "\nendstream\nendobj\n", trailer))), "refused");
});

test("few packed bytes do not become many values or free numbers", () => {
  const list = packed(9, "/Type/ObjStm/N 1/First 5", Buffer.from(`20 0 [${"/a".repeat(3 << 20)}]`));
  assert.equal(soon(() => picked(new PdfFile(pdf(start(), page("/Annots 20 0 R"), ...list, trailer)), [1])), "refused");
  const before = start() + page(), zeros = pdf(before, ...packed(9, "/Type/XRef/Size 15000000/W[1 0 0]/Root 1 0 R", Buffer.alloc(15_000_000)), `startxref\n${before.length}\n%%EOF`);
  assert.equal((soon(() => new PdfFile(zeros)) as PdfFile).pages.length, 1, "the table is not believed, the file itself is");
  const big = `1${"0".repeat(300)}`, endless = pdf(before, `9 0 obj\n<</Type/XRef/W[0 0 0]/Index[${big} ${big}0]/Root 1 0 R/Length 3>>\nstream\nabc\nendstream\nendobj\nstartxref\n${before.length}\n%%EOF`);
  assert.equal((soon(() => new PdfFile(endless)) as PdfFile).pages.length, 1);
});

test("a long value that every page inherits is not written out for each of them without end", () => {
  const f = new PdfFile(pdf(`%PDF-1.7\n1 0 obj\n<</Type /Catalog /Pages 2 0 R>>\nendobj\n2 0 obj\n<</Type /Pages /Kids [${"<<>>".repeat(3_000)}]/Resources <</X [${"0 ".repeat(200_000)}]>>>>\nendobj\n`, trailer));
  assert.equal(soon(() => writePdf(f.pages.map((p) => ({ from: f, page: p })))), "refused");
});

test("a font size of the file's own choice does not keep a filled field busy, and a shared value is not kept whole for each field", () => {
  const kids = Array.from({ length: 1_000 }, (_, i) => i), f = new PdfFile(pdf(start("/AcroForm <</Fields [10 0 R] /DA (/Helv 99999999999999999999 Tf 0 g)>>"), page(),
    `10 0 obj\n<</FT/Tx/Ff 4096/T (p)/V (\xfe\xff${"ab".repeat(1 << 19)})/Kids [${kids.map((i) => `${1000 + i} 0 R`).join(" ")}]>>\nendobj\n`, ...kids.map((i) => `${1000 + i} 0 obj\n<</T (f${i}) /Rect [0 0 100 20]>>\nendobj\n`), trailer));
  assert.ok(formFields(f).every((x) => x.value.length <= 2_000));
  assert.deepEqual(soon(() => fillForm(f, [{ name: "p.f1", value: `hello ${"x".repeat(3_900)}` }])), [`p.f1: hello ${"x".repeat(3_900)}`]);
});

test("texts keep their escapes, brackets and line ends", () => {
  const f = new PdfFile(pdf(start(), page("/A (a(b)c\\)\\(\\\\\\101\\7x\\n\\\r\nz\\q) /B <4a4> /C ()"), trailer)), d = f.pages[0]!.dict, said = (k: string) => (d.get(k) as Str).bytes;
  assert.deepEqual([said("A"), said("B"), said("C")], ["a(b)c)(\\A\x07x\nzq", "J@", ""]);
  const again = new PdfFile(picked(f, [1])).pages[0]!.dict;
  assert.equal((again.get("A") as Str).bytes, said("A"));
});

test("an iPhone's photo that names its pieces thousands of times is given up at once", () => {
  const box = (type: string, ...b: Buffer[]) => { const c = Buffer.concat(b), h = Buffer.alloc(8); h.writeUInt32BE(c.length + 8); h.write(type, 4, "latin1"); return Buffer.concat([h, c]); };
  const items = Buffer.concat(Array.from({ length: 3_000 }, (_, i) => Buffer.from([i >> 8, i & 255, 0, 0, 255, 255]))), from = performance.now();
  assert.equal(heicParts(Buffer.concat([box("ftyp", Buffer.alloc(60)), box("meta", Buffer.alloc(4), box("pitm", Buffer.alloc(6)), box("iloc", Buffer.from([0, 0, 0, 0, 0, 0, 3_000 >> 8, 3_000 & 255]), items), box("iinf", Buffer.alloc(6)), box("iprp", box("ipco")))])), undefined);
  assert.ok(performance.now() - from < 2_000);
});
