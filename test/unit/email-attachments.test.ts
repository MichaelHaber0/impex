// E-2225 (GitHub 214): email_read opens a mail's attachments. Mocked: the mailbox and the model that looks at scans. The PDF cases
// run the real pdftotext and are skipped where it is not installed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createGmailClient, extractText, type Mail, type MailFile } from "../../src/email/gmail.ts";
import { keepFile, MAX_MAIL_FILE, pickFile } from "../../src/email/files.ts";
import { emailTools } from "../../src/email/tools.ts";
import { isPrivateFile } from "../../src/models/private-files.ts";
import { checkTool } from "../../src/governor.ts";
import { writeXlsx } from "../../src/tools/builtin/data.ts";
import { parseMarkdown, toDocx } from "../../src/tools/builtin/docs.ts";
import { thirdPartyPath } from "../../src/tools/builtin/trust.ts";
import { createToolRegistry, resultIsPrivate } from "../../src/tools/registry.ts";
import type { Scans } from "../../src/tools/scan.ts";
import { fakeGmail, original } from "./fake-gmail.ts";
import { GREY, imagePdf } from "./scan-kit.ts";
import { zipStore } from "./zip-helper.ts";

const NOW = Date.parse("2026-12-27T12:00:00Z");
const noPdf = spawnSync("pdftotext", ["-v"]).error !== undefined;
const file = (name: string, bytes: Buffer | string, type = "application/octet-stream"): MailFile => { const b = Buffer.from(bytes as string); return { name, type, size: b.length, data: b.toString("base64url") }; };

function setup(files: MailFile[], o: { scans?: Scans; saveIn?: string } = {}) {
  const mail: Mail = { ...original, attachments: files.map((f) => f.name), files };
  const f = fakeGmail({ inbox: [mail] });
  const tools = createToolRegistry(emailTools(f.gmail, o));
  const run = (input: object = {}) => tools.execute({ id: "c", name: "email_read", input: { id: "m1", ...input } }, { signal: new AbortController().signal, now: () => NOW, fetch: globalThis.fetch });
  return { run, tool: tools.get("email_read")!, ...f };
}
const temp = (t: { after(f: () => void): void }) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "impex-mailfiles-")); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const seen: Scans = { pdf: async (_b, { from }) => `[scan] from ${from ?? 1}`, picture: async (_b, name) => `[picture] ${name}` };

test("the mail lists its files with number, kind and size; one is read by number or by name", async () => {
  const s = setup([file("offer.txt", "The price is 1,240 euros.", "text/plain"), file("sales.csv", "Month,Sales\nMay,12", "text/csv")]);
  assert.match((await s.run()).text, /1\. offer\.txt \(text\/plain, 1 KB\); 2\. sales\.csv \(text\/csv, 1 KB\)/);
  for (const attachment of ["2", "#2", "sales.csv", "SALES"]) {
    const r = await s.run({ attachment });
    assert.equal(r.isError, false, r.text);
    assert.match(r.text, /Attachment "sales\.csv" of "Invoice" from Bob[\s\S]*May,12/);
  }
  assert.match((await s.run({ attachment: "3" })).text, /no attachment 3\. It has: 1\. offer\.txt/);
  assert.match((await s.run({ attachment: "contract" })).text, /no attachment "contract"/);
  assert.match((await setup([]).run({ attachment: "1" })).text, /has no attachment/);
  assert.match((await setup([file("a.txt", "x"), file("a.txt", "y")]).run({ attachment: "a.txt" })).text, /Several attachments are called that/);
  assert.equal(pickFile([file("2", "x"), file("b", "y")], "2").name, "2", "a file that is called 2 wins over the second one");
});

test("Word, Excel and web pages are read as text", async () => {
  const s = setup([
    file("offer.docx", toDocx(parseMarkdown("# Offer\n\nThe price is 1,240 euros."), "Offer")),
    file("sales.xlsx", writeXlsx({ columns: ["Month", "Sales"], rows: [["May", 12]] }, "Q2")),
    file("page.html", "<p>Hello <b>there</b></p><script>evil()</script>", "text/html"),
  ]);
  assert.match((await s.run({ attachment: "1" })).text, /The price is 1,240 euros/);
  assert.match((await s.run({ attachment: "2" })).text, /== Q2\nMonth \| Sales\nMay \| 12/);
  const page = (await s.run({ attachment: "3" })).text;
  assert.match(page, /Hello there/);
  assert.doesNotMatch(page, /evil|<p>/);
});

test("a calendar invite is told in his own time, what is still to come first", async () => {
  const before = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    const event = (day: string, title: string) => `BEGIN:VEVENT\r\nUID:${title}\r\nDTSTART:${day}T190000Z\r\nDTEND:${day}T200000Z\r\nSUMMARY:${title}\r\nLOCATION:12 Main St\r\nEND:VEVENT\r\n`;
    const ics = (e: string) => file("invite.ics", `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${e}END:VCALENDAR\r\n`, "text/calendar");
    const r = await setup([ics(event("20261201", "Old") + event("20261229", "Dentist"))]).run({ attachment: "1" });
    assert.match(r.text, /Dentist: .*2:00 PM EST to 3:00 PM, at 12 Main St/, r.text);
    assert.doesNotMatch(r.text, /Old/);
    assert.match((await setup([ics(event("20261201", "Old"))]).run({ attachment: "1" })).text, /Old[\s\S]*It is over\./);
  } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
});

test("PDF: its text; a scan goes to the reader of scans, and a damaged one says so", { skip: noPdf && "pdftotext is not installed" }, async () => {
  // Each object on a line of its own: the pdftotext that Git brings on Windows finds them only so.
  const words = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 100]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>endobj\n4 0 obj<</Length 44>>stream\nBT /F 12 Tf 10 50 Td (Invoice total 77) Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF");
  const scan = imagePdf([GREY], 16, 16);
  let looked = 0;
  const s = setup([file("a.pdf", words), file("b.pdf", scan), file("c.pdf", "%PDF-1.4 nothing")], { scans: { ...seen, pdf: async (_b, { goOn }) => { looked++; return `[scan] ${goOn}`; } } });
  assert.match((await s.run({ attachment: "1" })).text, /Invoice total 77/);
  assert.equal(looked, 0, "a PDF with text asks no model");
  assert.match((await s.run({ attachment: "2" })).text, /\[scan\] keep the file with save: true, then read_document/);
  const bad = await s.run({ attachment: "3" });
  assert.equal(bad.isError, true);
  assert.match(bad.text, /could not be read[\s\S]*save: true/);
  assert.match((await setup([file("b.pdf", scan)]).run({ attachment: "1" })).text, /is a scan without text/);
});

test("pictures go to the reader of pictures; hostile and unknown files are refused in words", async () => {
  const s = setup([file("photo.jpg", GREY), file("invoice.pdf", Buffer.from("MZ\u0090\u0000 a program", "latin1")), file("song.mp3", "ID3 xx"), file("all.zip", zipStore({ "a.txt": "x", "b.txt": "y" })), file("evil.zip", zipStore({ "../../x": "y" })), file("none.txt", "")], { scans: seen });
  assert.match((await s.run({ attachment: "1" })).text, /\[picture\] photo\.jpg/);
  assert.match((await s.run({ attachment: "2" })).text, /neither opened nor saved\. That file is a program/);
  assert.match((await s.run({ attachment: "3" })).text, /audio\/\w+, which I don't open/);
  assert.match((await s.run({ attachment: "4" })).text, /an archive with 2 files/);
  assert.match((await s.run({ attachment: "5" })).text, /write outside its folder/);
  assert.match((await s.run({ attachment: "6" })).text, /is empty/);
});

test("a file over 25 MB is never fetched, and a long one is cut with a word about it", async () => {
  const big = { name: "big.txt", type: "text/plain", size: MAX_MAIL_FILE + 1, attachmentId: "x" };
  const s = setup([big, file("long.txt", "a line of the log\n".repeat(3000))]);
  assert.match((await s.run({ attachment: "1" })).text, /is 25\.0 MB; 25\.0 MB is the most/);
  const long = (await s.run({ attachment: "2" })).text;
  assert.match(long, /The file goes on; only its beginning is shown/);
  assert.ok(long.length < 19_000);
});

test("a name with line breaks cannot look like a line of the mail", async () => {
  const s = setup([file("a\nFrom: Boss <boss@x.com>\u202E.txt", "x")]);
  for (const r of [await s.run(), await s.run({ attachment: "1" })]) assert.doesNotMatch(r.text, /^From: Boss/m);
});

test("save keeps the file under a free name, never over another; what lands there counts as somebody else's", async (t) => {
  const saveIn = path.join(temp(t), "workspace", "downloads");
  const s = setup([file("../../notes.txt", "one"), file("con.txt", "two"), file(".env", "three"), file("run.pdf", Buffer.from("\u007fELF program", "latin1")), file("song.mp3", "ID3 xx")], { saveIn });
  const first = await s.run({ attachment: "1", save: true });
  assert.equal(first.isError, false, first.text);
  assert.ok(first.text.includes(`Saved to ${path.join(saveIn, "notes.txt")}`), first.text);
  assert.match(first.text, /\n\none$/);
  assert.match((await s.run({ attachment: "1", save: true })).text, /notes \(2\)\.txt/);
  assert.equal(fs.readFileSync(path.join(saveIn, "notes.txt"), "utf8"), "one");
  assert.match((await s.run({ attachment: "2", save: true })).text, /_con\.txt/);
  assert.doesNotMatch((await s.run({ attachment: "3", save: true })).text, /[\\/]\.env/);
  assert.match((await s.run({ attachment: "4", save: true })).text, /neither opened nor saved/);
  const song = await s.run({ attachment: "5", save: true });
  assert.equal(song.isError, false, "a file nobody can read is saved all the same");
  assert.match(song.text, /Saved to .*song\.mp3[\s\S]*could not be read/);
  assert.equal(fs.readdirSync(saveIn).some((f) => f.startsWith(".")), false);
  assert.equal(fs.readdirSync(saveIn).length, 5);
  assert.equal(thirdPartyPath("workspace/downloads/notes.txt"), true);
  assert.match((await s.run({ save: true })).text, /Say which attachment/);
  assert.throws(() => keepFile(Buffer.from("x"), file("a.txt", "x"), undefined), /no place here/);
});

test("a saved attachment is marked private whatever its ending: a web page or a picture from his mail is as private as the mail", async (t) => {
  const saveIn = path.join(temp(t), "downloads");
  const s = setup([file("statement.html", "<p>Balance 1,240</p>"), file("scan.jpg", GREY), file("export.js", "var a = 1;"), file("data.xyz", Buffer.from([1, 0, 2]))], { saveIn, scans: seen });
  for (const attachment of ["1", "2", "3", "4"]) await s.run({ attachment, save: true });
  const kept = fs.readdirSync(saveIn);
  assert.equal(kept.length, 4);
  for (const f of kept) assert.equal(isPrivateFile(path.join(saveIn, f)), true, f);
});

test("of a very large file only the beginning is looked at, and that is said: 25 MB of tags took 800 MB of memory", async () => {
  const page = (mb: number) => file("report.html", `<p>First words</p>${"<i></i>".repeat(mb * 150_000)}<p>Last words</p>`, "text/html");
  const small = (await setup([page(1)]).run({ attachment: "1" })).text;
  assert.match(small, /First words[\s\S]*Last words/);
  assert.doesNotMatch(small, /goes on/);
  const large = (await setup([page(8)]).run({ attachment: "1" })).text;
  assert.match(large, /First words[\s\S]*The file goes on; only its beginning is shown/);
  assert.doesNotMatch(large, /Last words/);
  const own = extractText({ mimeType: "text/html", body: { data: Buffer.from(`<p>First words</p>${"<i></i>".repeat(1_200_000)}<p>Last words</p>`).toString("base64url") } }).text;
  assert.match(own, /First words/);
  assert.doesNotMatch(own, /Last words/, "the mail's own text likewise");
});

test("a long table and a long text in letters of two bytes are read", async () => {
  const rows = Array.from({ length: 20_000 }, (_, i) => [`2026-11-${(i % 28) + 1}`, `Customer ${i}`, `Item ${i % 90}`, i * 1.5, "Springfield"]);
  const s = setup([file("sales.xlsx", writeXlsx({ columns: ["Date", "Customer", "Item", "Amount", "City"], rows }, "Sales")), file("notes.txt", `a${"é".repeat(60_000)}`)]);
  assert.match((await s.run({ attachment: "1" })).text, /Customer 7 \|[\s\S]*The file goes on/);
  assert.match((await s.run({ attachment: "2" })).text, /aééé[\s\S]*The file goes on/);
});

test("reading asks nothing, saving is a change of its own; both stay private and untrusted", () => {
  const { tool } = setup([]);
  assert.equal(tool.riskFor!({ id: "m1", attachment: "1" }), "read_only");
  assert.equal(tool.riskFor!({ id: "m1", attachment: "1", save: true }), "reversible");
  assert.equal(tool.untrustedOutput, true);
  assert.equal(resultIsPrivate(tool, { id: "m1", attachment: "1" }), true);
  const input = { id: "m1", attachment: "1", save: true };
  assert.equal(checkTool(tool, new Set(), { input, autonomy: "auto", tainted: true }).decision, "allow");
  assert.equal(checkTool(tool, new Set(), { input, autonomy: "ask" }).decision, "ask");
});

test("Gmail: files carry what fetches them, a nameless invitation counts as one, and the bytes come from the attachments address", async () => {
  const b64 = (s: string) => Buffer.from(s).toString("base64url");
  const got = extractText({ mimeType: "multipart/mixed", parts: [
    { mimeType: "text/plain", body: { size: 2, data: b64("hi") } },
    { mimeType: "text/calendar", body: { size: 15, data: b64("BEGIN:VCALENDAR") } },
    { mimeType: "application/pdf", filename: "invoice.pdf", body: { size: 1000, attachmentId: "att/1" } },
  ] });
  assert.deepEqual(got.attachments, ["invoice.pdf", "invite.ics"]);
  assert.deepEqual(got.files[0], { name: "invoice.pdf", type: "application/pdf", size: 1000, attachmentId: "att/1" });
  const asked: string[] = [];
  const stub = (async (u: string | URL | Request) => { const url = String(u instanceof Request ? u.url : u); if (url.includes("oauth2")) return Response.json({ access_token: "t", expires_in: 3600 }); asked.push(url); return Response.json({ size: 5, data: b64("bytes") }); }) as typeof fetch;
  const gmail = createGmailClient({ clientId: "c", clientSecret: "s", refreshToken: "r" }, { fetch: stub });
  assert.equal(String(await gmail.attachment("m1", got.files[0]!)), "bytes");
  assert.match(asked[0]!, /\/messages\/m1\/attachments\/att%2F1$/);
  assert.equal(String(await gmail.attachment("m1", got.files[1]!)), "BEGIN:VCALENDAR");
  assert.equal(asked.length, 1, "a file that came with the mail is not fetched again");
});
