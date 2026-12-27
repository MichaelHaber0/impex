// Files the public number could not make before (ADR-0400, E-1846): any text file, calendar events, contacts, QR codes and
// charts. Mocked: the models are scripts and there is no network; the accounts, the gate and the tools are the real ones, and
// the chart is drawn by the ffmpeg of this computer.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { AdapterRequest, ToolSpec } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { clockLine } from "../../src/public/clock.ts";
import { TurnFiles } from "../../src/public/files.ts";
import { makerTools } from "../../src/public/makers.ts";
import { createPlatform } from "../../src/public/platform.ts";
import { offerTools } from "../../src/public/tool-offer.ts";
import { eventFile } from "../../src/shared/cards.ts";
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

const draws = spawnSync("ffmpeg", ["-hide_banner", "-decoders"], { encoding: "utf8" }).stdout?.includes("librsvg") ?? false;
const needs = { skip: draws ? false : "ffmpeg with SVG is not installed" };

test("a chart is a picture", needs, async () => {
  const m = made();
  await m.chart.run({ type: "bar", title: "Sales by month", labels: ["Jan", "Feb & <Mar>"], values: [3, 5.5] }, ctx);
  assert.equal(m.files[0]!.name, "Sales by month.png");
  assert.ok(m.files[0]!.bytes.subarray(0, 4).equals(PNG));
  assert.equal(m.files[0]!.bytes.readUInt32BE(16), 800, "800 pixels wide");
});

test("where no chart can be drawn the answer says what to do instead", async () => {
  const m = made();
  await assert.rejects(async () => m.chart.run({ type: "bar", title: "x", labels: ["a"], values: [1, 2] }, ctx), /as many labels as values/);
  const none = made({ png: async () => undefined });
  assert.match(String(await none.file.run({ filename: "logo.svg", content: `<svg viewBox="0 0 4 2"><rect width="4" height="2"/></svg>` }, ctx)), /SVG file only, .*opens in a browser/);
  await assert.rejects(async () => none.chart.run({ type: "pie", title: "x", labels: ["a", "b"], values: [1, 2] }, ctx), /make_spreadsheet/);
});

// ---- through a whole turn

type Step = { text?: string; tools?: [string, object][] };
function platform(t: TestContext, script: (req: AdapterRequest, n: number) => Step, memoryLimit = 1e12) {
  const dir = mkdtempSync(join(tmpdir(), "impex-makers-"));
  const accounts = new Accounts(":memory:", randomBytes(32));
  const asked: AdapterRequest[] = [];
  const p = createPlatform({
    accounts, dataDir: dir, memoryLimit, webFetch: (async () => { throw new Error("no network in tests"); }) as typeof fetch,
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
  return { asked, say: (text: string, o: Parameters<typeof p.chat.turn>[3] = {}) => p.chat.turn(account, conversation, text, o) };
}
const names = (req: AdapterRequest | undefined) => (req?.tools ?? []).map((x) => x.name);

test("a file's made-up address (\"sandbox:/qr.png\", seen live) is taken out of the answer", async (t) => {
  const p = platform(t, (_, n) => n === 1 ? { tools: [["make_qr", { text: "https://example.com" }]] } : { text: "Here: [code.png](sandbox:/code.png). Again: sandbox:/code%201.png" });
  assert.equal((await p.say("make a qr code for example.com")).reply, "Here: code.png. Again:");
});

test("on the public number: 'make me a qr code' is offered the tool, and the picture goes out with the answer", async (t) => {
  const p = platform(t, (_, n) => n === 1 ? { tools: [["make_qr", { text: "https://example.com" }]] } : { text: "Here is your QR code." });
  const r = await p.say("make me a qr code for https://example.com");
  assert.ok(names(p.asked[0]).includes("make_qr"));
  assert.deepEqual(r.files?.map((f) => f.name), ["QR code.png"]);
});

test("on the public number a program runs on the user's own list and file, and hands them a file", async (t) => {
  const p = platform(t, (_, n) => n === 1 ? { tools: [["run_program", { code: "const l = [...new Set(message.split(/\\n/).slice(1).map((x) => x.trim()).filter(Boolean))].sort(); saveFile('guests.csv', l.join('\\n')); print(l.length + ' names');" }]] } : { text: "Two of them were there twice." });
  const r = await p.say("remove the duplicates and sort this list:\nDana\nSam\nDana\nAvi", { attachments: [{ kind: "file", mime: "text/plain", name: "more.txt", bytes: Buffer.from("Zoe\nSam") }] });
  assert.ok(names(p.asked[0]).includes("run_program"));
  assert.match(p.asked[1]!.messages.at(-1)!.text, /^Made guests\.csv [^\n]+\nPrinted:\n4 names$/);
  assert.deepEqual(r.files?.map((f) => [f.name, f.mime, f.bytes.toString()]), [["guests.csv", "text/csv", "Avi\nDana\nSam\nZoe"]]);
});

test("a server without room says so instead of running the program", async (t) => {
  const p = platform(t, (_, n) => n === 1 ? { tools: [["run_program", { code: "1 + 1" }]] } : { text: "Two." }, 60 * 1024 * 1024);
  await p.say("run this code: 1 + 1");
  assert.match(p.asked[1]!.messages.at(-1)!.text, /no room for a program/);
});

test("run_program is shown for what needs exact work, and not for talk", () => {
  const all = ["web_search", "run_program"].map((name) => ({ name, description: "", inputSchema: {} }) as unknown as ToolSpec);
  const offered = (text: string) => offerTools(all, text).some((s) => s.name === "run_program");
  for (const text of ["solve this sudoku: 53..7....", "simulate rolling 2 dice 10000 times", "generate 10 strong random passwords", "pick a random winner from this list: Ana, Bo, Cy", "how many r's are in strawberry", "sort these names alphabetically", "remove duplicates from this list",
    "run this python code: print(2**100)", "what is the 100th prime number", "convert this csv to json", "secret santa for 6 people", "make a round robin schedule for 8 teams", "how many days until july 4", "mortgage payment table for 400k at 6% over 30 years", "what are the odds of two people sharing a birthday in a group of 23",
    "decode this base64: aGk=", "count the words in this text", "flip a coin 100 times", "write an algorithm for tic tac toe"]) assert.ok(offered(text), text);
  for (const text of ["hey how are you", "what's the weather in miami", "write a happy birthday text for my mom", "who won the game last night", "remind me to call mom at 5", "translate good morning to french"]) assert.ok(!offered(text), text);
});

test("watching for something is offered the repeating job, in the words people use", () => {
  const all = ["web_search", "schedule_job", "list_jobs", "cancel_job"].map((name) => ({ name, description: "", inputSchema: {} }) as unknown as ToolSpec);
  const offered = (text: string) => offerTools(all, text).some((s) => s.name === "schedule_job");
  for (const text of ["track the price of the ps5 pro for me", "tell me when the ps5 pro drops under 500", "keep an eye on bitcoin", "let me know when it's back in stock", "text me if apple stock goes under 200", "notify me as soon as tickets for hamilton go on sale", "watch the price of flights to rome", "monitor this page for changes", "ping me once the new iphone is out",
    "can you keep checking if the dmv has an opening", "alert me when it's going to rain", "keep track of the lakers scores for me", "price alert for airpods under 150"]) assert.ok(offered(text), text);
  for (const text of ["track my package 1Z999AA10123456784", "tell me if this sounds right: we was there", "what should i watch tonight", "tell me when the civil war started", "let me know what you think", "i watched the game", "how do i keep track of time", "text me the recipe", "is it going to rain tomorrow", "who sings watch me", "apple watch bands under 20 dollars"]) assert.ok(!offered(text), text);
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

test("a meeting \"tomorrow at 3pm\" goes into a file as it was said: nobody has to name their city first (E-1853)", () => {
  // Live, 2026-12-24: the model asked for the city, because the line about the clock told it to before anything at a clock time.
  assert.match(clockLine(Date.parse("2026-12-24T10:00:00Z"), undefined), /ask which city they are in and call set_timezone, but not for a calendar file/);
  assert.match(made().event.description, /time as the user said it, so no city or time zone is needed/);
  const ics = String(eventFile({ events: [{ title: "Meeting", start: "2026-12-25T15:00" }] }, Date.parse("2026-12-24T10:00:00Z")).bytes);
  assert.match(ics, /DTSTART:20261225T150000\r\n/);
});

// ---- drawings, moving pictures and sounds (E-1857)

test("a drawing goes out with its picture: a chat shows no SVG", needs, async () => {
  const m = made();
  const said = await m.file.run({ filename: "logo.svg", content: `<svg viewBox="0 0 40 20"><rect width="40" height="20" fill="navy"/><text x="4" y="14" fill="white">Dana's</text></svg>` }, ctx);
  assert.deepEqual(m.files.map((f) => [f.name, f.mime]), [["logo.svg", "image/svg+xml"], ["logo.png", "image/png"]]);
  assert.deepEqual([m.files[1]!.bytes.readUInt32BE(16), m.files[1]!.bytes.readUInt32BE(20)], [1024, 512]);
  assert.match(String(said), /^Made logo\.svg .*\nMade logo\.png /);
  await assert.rejects(async () => made().file.run({ filename: "a.svg", content: `<svg><g><rect width="5" height="5"/></svg>` }, ctx), /<g> is not closed/, "one that shows nothing is written again");
  const page = made(); // for a browser: it may hold more than a picture can
  await page.file.run({ filename: "clock.svg", content: `<svg><circle r="5"/><script>tick()</script></svg>` }, ctx);
  assert.deepEqual(page.files.map((f) => f.name), ["clock.svg"]);
});

test("a kind of file that another tool makes is refused with that tool's name", async () => {
  const m = made();
  for (const [name, tool] of [["a.gif", /make_animation/], ["a.mp4", /make_animation/], ["a.mp3", /make_sound/], ["a.wav", /make_sound/], ["a.pptx", /make_slides/]] as const) await assert.rejects(async () => m.file.run({ filename: name, content: "x" }, ctx), tool, name);
});

test("on the public number: a GIF and a sound are offered, made and sent", needs, async (t) => {
  const p = platform(t, (_, n) => n === 1 ? { tools: [["make_animation", { filename: "ball.gif", seconds: 1, width: 100, height: 100, code: "function frame(t) { return `<circle cx=\"50\" cy=\"${t * 100}\" r=\"9\" fill=\"red\"/>`; }" }]] }
    : n === 3 ? { tools: [["make_sound", { filename: "tune.mp3", tracks: ["C4 E4 G4:2"] }]] } : { text: "Here it is." });
  const gif = await p.say("make a gif of a bouncing ball");
  assert.ok(names(p.asked[0]).includes("make_animation"));
  assert.match(p.asked[1]!.messages.at(-1)!.text, /^Made ball\.gif .*\n1 seconds, 20 pictures of 100 x 100\./);
  assert.deepEqual(gif.files?.map((f) => [f.name, f.mime]), [["ball.gif", "image/gif"]]);
  const tune = await p.say("make me a short ringtone");
  assert.ok(names(p.asked[2]).includes("make_sound"));
  assert.deepEqual(tune.files?.map((f) => [f.name, f.mime]), [["tune.mp3", "audio/mpeg"]]);
});

test("moving pictures and sounds are shown to a message that asks for one, and not for talk", () => {
  const all = ["web_search", "make_animation", "make_sound", "make_file", "run_program"].map((name) => ({ name, description: "", inputSchema: {} }) as unknown as ToolSpec);
  const offered = (text: string) => offerTools(all, text).map((s) => s.name);
  for (const text of ["make a gif of a bouncing ball", "can u make an animated heart", "create a short video of a rocket taking off", "animate my name", "make me a cartoon of a cat", "an mp4 of snow falling please", "turn this into a gif", "i want a video that says happy birthday mia"]) assert.ok(offered(text).includes("make_animation"), text);
  for (const text of ["make an mp3 of rain sounds", "create a ringtone for me", "make me a beat", "white noise for my baby", "i need a beep sound at 440 hz", "compose a little melody", "make a jingle for my bakery", "give me 5 minutes of ocean sounds", "a metronome at 120 bpm", "make some lofi music"]) assert.ok(offered(text).includes("make_sound"), text);
  for (const text of ["that sounds good", "sounds like a plan", "video call mom at 5", "why won't my video play", "what should i watch tonight", "i beat him at chess", "how tall is mount everest", "the music last night was great", "who sings this song", "my phone makes no noise"]) assert.deepEqual(offered(text).filter((n) => /animation|sound/.test(n)), [], text);
  for (const text of ["make a wordsearch for kids about animals i can print", "make me a crossword about space", "bingo cards for 10 people"]) assert.ok(offered(text).includes("run_program"), text);
  for (const text of ["make me a timer page that i can open", "build me a little game", "make an app to track my water", "code a calculator", "make a quiz page about space for my class"]) assert.ok(offered(text).includes("make_file"), text);
});
