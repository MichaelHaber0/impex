// Files the public number could not make before (ADR-0400, E-1846): any text file, calendar events, contacts, QR codes and
// charts. Mocked: the models are scripts and there is no network; the accounts, the gate and the tools are the real ones, and
// the chart is drawn by the ffmpeg of this computer.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { AdapterRequest, ToolSpec } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { TurnFiles } from "../../src/public/files.ts";
import { makerTools } from "../../src/public/makers.ts";
import { createPlatform } from "../../src/public/platform.ts";
import { offerTools } from "../../src/public/tool-offer.ts";
import type { ToolContext } from "../../src/tools/registry.ts";
import { qrPng } from "../../src/tools/builtin/qr-png.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const ctx = {} as ToolContext;
function made(o: { tainted?: boolean; png?: (svg: string) => Promise<Buffer | undefined> } = {}) {
  const files = new TurnFiles();
  const tools = makerTools(files, { tainted: () => o.tainted ?? false, now: () => Date.parse("2026-12-24T12:00:00Z"), ...(o.png ? { png: o.png } : {}) });
  return { files: files.files, ...tools };
}

test("a text file of any usual kind, with the type a phone needs to open it", async () => {
  const m = made();
  await m.file.run({ filename: "My page.html", content: "<!doctype html><title>Hi</title><script>let a = 1</script>" }, ctx);
  await m.file.run({ filename: "people.csv", content: "name,age\nDana,=1+1\n" }, ctx);
  const said = await m.file.run({ filename: "dice.py", content: "print('hi')" }, ctx);
  assert.deepEqual(m.files.map((f) => [f.name, f.mime]), [["My page.html", "text/html"], ["people.csv", "text/csv"], ["dice.py", "text/x-python"]]);
  assert.equal(m.files[1]!.bytes.toString(), "name,age\nDana,=1+1\n", "his own formula stays");
  assert.match(String(said), /^Made dice\.py \(1 KB\)/);
});

test("a kind that is a program for a computer or no text at all is refused, with the tool that does it", async () => {
  const m = made();
  for (const name of ["setup.bat", "x.ps1", "x.exe", "x.mobileconfig", "x.vbs", "noending", "x.webloc"]) await assert.rejects(async () => m.file.run({ filename: name, content: "x" }, ctx), /is not a kind of text file/, name);
  await assert.rejects(async () => m.file.run({ filename: "Report.docx", content: "x" }, ctx), /make_document/);
  await assert.rejects(async () => m.file.run({ filename: "budget.xlsx", content: "x" }, ctx), /make_spreadsheet/);
  await assert.rejects(async () => m.file.run({ filename: "party.ics", content: "x" }, ctx), /make_event/);
  await assert.rejects(async () => m.file.run({ filename: "logo.png", content: "x" }, ctx), /make_qr/);
  assert.equal(m.files.length, 0);
});

test("after web pages were read, a page with scripts or sign-in fields is not made, a plain one is, and a CSV cell is no formula", async () => {
  const m = made({ tainted: true });
  for (const html of ["<form action='https://x.example'>", "<SCRIPT src=x>", "<img src=x onerror=alert(1)>", "<input type=password>", "<meta http-equiv='refresh' content='0;url=x'>", "<a href='javascript:x'>", "<iframe src=x>"]) {
    await assert.rejects(async () => m.file.run({ filename: "a.html", content: html }, ctx), /plain page/, html);
  }
  await m.file.run({ filename: "a.html", content: "<h1>Notes on the article</h1><p>on time = good; formal words</p>" }, ctx);
  await m.file.run({ filename: "a.csv", content: 'name,amount\n=HYPERLINK("https://x.example"),-5\n@x,+3.5\n"=1+1",2\n' }, ctx);
  assert.equal(m.files[1]!.bytes.toString(), 'name,amount\n\'=HYPERLINK("https://x.example"),-5\n\'@x,+3.5\n"\'=1+1",2\n');
});

test("calendar and contact files come with the date in words, so a wrong one can be put right", async () => {
  const m = made();
  const said = String(await m.event.run({ events: [{ title: "Dinner with Dana", start: "2026-12-26T19:00" }] }, ctx));
  assert.match(said, /^Made Dinner with Dana\.ics .*\nSat, Dec 26, 2026, 7:00 PM to 8:00 PM: Dinner with Dana$/s);
  await m.contact.run({ contacts: [{ name: "Dana Lee", phones: ["212 555 0100"] }] }, ctx);
  assert.deepEqual(m.files.map((f) => [f.name, f.mime]), [["Dinner with Dana.ics", "text/calendar"], ["Dana Lee.vcf", "text/vcard"]]);
  await assert.rejects(async () => m.event.run({ events: [{ title: "x", start: "tomorrow at 7" }] }, ctx), /is not a date/);
});

test("a QR code is a picture made here; what does not fit is said with the limit", async () => {
  const m = made();
  await m.qr.run({ text: "WIFI:T:WPA;S:Home;P:abc12345;;", filename: "wifi" }, ctx);
  assert.equal(m.files[0]!.name, "wifi.png");
  assert.equal(m.files[0]!.mime, "image/png");
  assert.deepEqual(m.files[0]!.bytes, qrPng("WIFI:T:WPA;S:Home;P:abc12345;;", 600));
  await assert.rejects(async () => m.qr.run({ text: "x".repeat(214) }, ctx), /213/);
});

test("a chart is a picture; where none can be drawn the answer says what to do instead", async () => {
  const m = made();
  await m.chart.run({ type: "bar", title: "Sales by month", labels: ["Jan", "Feb & <Mar>"], values: [3, 5.5] }, ctx);
  assert.equal(m.files[0]!.name, "Sales by month.png");
  assert.ok(m.files[0]!.bytes.subarray(0, 4).equals(PNG));
  assert.equal(m.files[0]!.bytes.readUInt32BE(16), 800, "800 pixels wide");
  await assert.rejects(async () => m.chart.run({ type: "bar", title: "x", labels: ["a"], values: [1, 2] }, ctx), /as many labels as values/);
  const none = made({ png: async () => undefined });
  await assert.rejects(async () => none.chart.run({ type: "pie", title: "x", labels: ["a", "b"], values: [1, 2] }, ctx), /make_spreadsheet/);
});

// ---- through a whole turn

type Step = { text?: string; tools?: [string, object][] };
function platform(t: TestContext, script: (req: AdapterRequest, n: number) => Step) {
  const dir = mkdtempSync(join(tmpdir(), "impex-makers-"));
  const accounts = new Accounts(":memory:", randomBytes(32));
  const asked: AdapterRequest[] = [];
  const p = createPlatform({
    accounts, dataDir: dir, memoryLimit: 1e12, webFetch: (async () => { throw new Error("no network in tests"); }) as typeof fetch,
    policies: [{ provider: "groq", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 1000, tokensPerDay: 10_000_000 } }],
    candidates: [{ provider: "groq", model: "m", price: { input: 0, output: 0 }, tier: "efficient" as const, context: 128_000, tools: true }],
    providers: () => ({ async complete(req: AdapterRequest) {
      asked.push(structuredClone({ ...req, signal: undefined }) as unknown as AdapterRequest);
      const r = script(req, asked.length);
      return { text: r.text ?? "", toolCalls: (r.tools ?? []).map(([name, input], i) => ({ id: `c${asked.length}_${i}`, name, input })), model: req.model.id, stopReason: "end", tokens: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0 }, native: null };
    } }) as never,
  });
  const account = accounts.createPasswordAccount("u@example.com", "hash", Date.now())!;
  p.store.provision(account);
  const conversation = p.store.tenant(account).createConversation("c").id;
  t.after(() => { accounts.close(); rmSync(dir, { recursive: true, force: true }); });
  return { asked, say: (text: string) => p.chat.turn(account, conversation, text) };
}
const names = (req: AdapterRequest | undefined) => (req?.tools ?? []).map((x) => x.name);

test("on the public number: 'make me a qr code' is offered the tool, and the picture goes out with the answer", async (t) => {
  const p = platform(t, (_, n) => n === 1 ? { tools: [["make_qr", { text: "https://example.com" }]] } : { text: "Here is your QR code." });
  const r = await p.say("make me a qr code for https://example.com");
  assert.ok(names(p.asked[0]).includes("make_qr"));
  assert.deepEqual(r.files?.map((f) => f.name), ["QR code.png"]);
});

test("each maker is shown only to a message about it, in the words people use", () => {
  const all = ["web_search", "make_document", "make_file", "make_event", "make_contact", "make_qr", "make_chart"].map((name) => ({ name, description: "", inputSchema: {} }) as unknown as ToolSpec);
  const offered = (text: string) => offerTools(all, text).map((s) => s.name).filter((n) => /^make_(?!document)/.test(n));
  for (const [text, tool] of [
    ["make me a qr code for my wifi", "make_qr"], ["turn this list into a csv", "make_file"], ["build me a one page website for my bakery as an html file", "make_file"],
    ["write me a python script that renames files", "make_file"], ["make a calendar invite for dinner friday at 7", "make_event"], ["put my class schedule in an ics file", "make_event"],
    ["make a contact card for Dana Lee 212 555 0100", "make_contact"], ["bar chart of my sales: jan 3, feb 5", "make_chart"], ["graph my weight for the last 5 weeks", "make_chart"], ["pie chart please", "make_chart"],
  ] as const) assert.ok(offered(text).includes(tool), `${text} -> ${offered(text)}`);
  for (const text of ["what's the capital of peru", "write a poem about snow", "how tall is mount everest", "remind me to call mom at 5"]) assert.deepEqual(offered(text), [], text);
});
