// The public line asked for a fact, and the next message gives it: what the person wanted before goes on, with its tools, its words and its file (E-2016).
// Mocked: the models are scripts and the web is a stub; SQLite is real. No network.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test, type TestContext } from "node:test";
import type { AdapterRequest } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { unbackedClaims } from "../../src/public/claims.ts";
import { createPlatform } from "../../src/public/platform.ts";
import { searchTiming } from "../../src/tools/builtin/web-search.ts";

searchTiming.gapMs = 0;
searchTiming.retryDelayMs = 0;

type Step = { text?: string; tools?: [string, object][] };
const page = `<html>${["one", "two"].map((n) => `<div><a class="result__a" href="https://${n}.example/food">Dog food ${n}</a><a class="result__snippet" href="https://${n}.example/food">Good for older dogs</a></div>`).join("")}</html>`;

function chat(t: TestContext) {
  const accounts = new Accounts(":memory:", randomBytes(32));
  const asked: AdapterRequest[] = [], searched: string[] = [];
  let steps: Step[] = [];
  const platform = createPlatform({
    accounts, dataDir: "/nonexistent", memoryLimit: 1e12, feedback: { mailer: { async send() { return true; } } as never },
    webFetch: (async (u: string | URL | Request) => { searched.push(decodeURIComponent(String(u instanceof Request ? u.url : u)).replaceAll("+", " ")); return new Response(page, { headers: { "content-type": "text/html" } }); }) as typeof fetch,
    policies: [{ provider: "groq", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 10_000, tokensPerDay: 1e9 } }],
    candidates: ["a", "b", "c"].map((model) => ({ provider: "groq", model, price: { input: 0, output: 0 }, tier: "efficient" as const, context: 128_000, tools: true })),
    providers: () => ({ async complete(req: AdapterRequest) {
      asked.push(structuredClone({ ...req, signal: undefined }) as unknown as AdapterRequest);
      const r = steps.length > 1 ? steps.shift()! : steps[0]!;
      return { text: r.text ?? "", toolCalls: (r.tools ?? []).map(([name, input], i) => ({ id: `c${asked.length}_${i}`, name, input })), model: req.model.id, stopReason: "end", tokens: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0 } };
    } }) as never,
  });
  const account = accounts.createPasswordAccount("omar@example.com", "hash", Date.now())!;
  platform.store.provision(account, Date.now());
  const conversation = platform.store.tenant(account).conversations()[0]!.id;
  t.after(() => accounts.close());
  return {
    searched,
    /** What the person reads, the files, and what the model was offered and told in this turn. */
    async say(text: string, ...answers: Step[]) {
      steps = answers;
      const from = asked.length, r = await platform.chat.turn(account, conversation, text, { attachments: [] });
      return { ...r, tools: (asked[from]?.tools ?? []).map((x) => x.name), sent: asked.slice(from).flatMap((q) => q.messages.map((m) => m.text)).join("\n") };
    },
  };
}
const words = ["washing", "drying", "styling", "children", "weekends", "holidays", "vouchers", "tips", "parking", "booking", "refunds", "opening hours"];
const LIST = `# Price list\n\nThe prices you gave me, one line for each service, ready to print.\n\n| Service | Price |\n|-|-|\n| Cut | $40 |\n| Color | $90 |\n\n${words.map((w, i) => `Note ${i + 1} about ${w}: ask at the desk before ${8 + (i % 5)} in the morning.`).join(" ")}`;
const PDF = "make me a price list for my salon as a PDF", WHICH = { text: "Which services and prices should it list?" };

test("E-2016: an answer to IMPEX's question keeps the tools of what was asked before it, however long it is and after two questions", async (t) => {
  // "boston" kept get_weather, a whole sentence lost it: only messages up to 60 characters were read with the talk before them.
  const s = chat(t);
  assert.ok((await s.say("what's the weather tomorrow", { text: "Which city should I look at?" })).tools.includes("get_weather"));
  assert.ok((await s.say("I'll be in Boston in the morning and then drive up to Portland in the afternoon", { text: "Portland in Oregon or in Maine?" })).tools.includes("get_weather"));
  assert.ok((await s.say("the one in Maine", { text: "And do you want it for the whole day or only the evening?" })).tools.includes("get_weather"));
  assert.ok((await s.say("evening", { text: "38 and clear in the evening." })).tools.includes("get_weather"));
  assert.ok(!(await s.say("thanks! who wrote the odyssey?", { text: "Homer." })).tools.includes("get_weather"), "answered: the next question is one of its own");
});

test("E-2016: a file that was ordered before IMPEX's question is made from the reply, like one ordered in the message itself", async (t) => {
  const s = chat(t);
  await s.say(PDF, WHICH);
  const r = await s.say("cut 40, color 90", { text: LIST });
  assert.deepEqual(r.files?.map((f) => f.name), ["Price list.pdf"]);
  assert.match(r.reply, /The whole of it is in Price list\.pdf\.$/);
  // Asked twice, answered twice; a third question is no document.
  const two = chat(t);
  await two.say("make a spreadsheet of what my salon charges", { text: "What does a cut cost?" });
  assert.equal((await two.say("40", { text: "And color?" })).files, undefined);
  assert.deepEqual((await two.say("90", { text: LIST })).files?.map((f) => f.name), ["Price list.xlsx"]);
  // Something else, or something that only may be the answer, is answered in the chat.
  for (const text of ["never mind that. explain how hair dye works", "my cat is sick, she won't eat"]) {
    const other = chat(t);
    await other.say(PDF, WHICH);
    assert.equal((await other.say(text, { text: LIST })).files, undefined, text);
  }
});

test("E-2016: a file that is only said to be there is corrected, whatever the words, also after a question", async (t) => {
  const none = /To be clear: no file was made\. Text “make the file” and I'll make it\.$/;
  for (const text of ["Here is your price list as a PDF: price-list.pdf", "Done! Your PDF is ready.", "Your price list is ready: [price-list.pdf](price-list.pdf)", "I've put together the PDF with both prices."]) {
    const s = chat(t);
    assert.match((await s.say(`${PDF}: cut 40, color 90`, { text })).reply, none, text);
    await s.say(PDF, WHICH);
    assert.match((await s.say("cut 40, color 90", { text })).reply, none, `after a question: ${text}`);
  }
  // Made, asked back, offered, declined, or something to copy: nothing to correct.
  const s = chat(t);
  assert.doesNotMatch((await s.say(`${PDF}: cut 40, color 90`, { tools: [["make_document", { filename: "prices", format: "pdf", markdown: LIST }]] }, { text: "Done! Your PDF is ready." })).reply, none);
  assert.doesNotMatch((await s.say("is the pdf ready?", { text: "Yes, your PDF is ready." })).reply, none, "it was sent before");
  for (const text of ["Which services and prices should it list?", "I can't make a PDF of that. Do you want it as text?", "Shall I make the PDF now?", "Here are the prices, you can copy them into a spreadsheet: cut 40, color 90"]) {
    assert.doesNotMatch((await chat(t).say(PDF, { text })).reply, none, text);
  }
  assert.doesNotMatch((await chat(t).say("what is a pdf?", { text: "A PDF is a file that looks the same everywhere. It is ready to print." })).reply, none, "no file was asked for");
});

test("E-2016: which answers say that a file is there, and which are right without one", () => {
  const notes = (reply: string, file: string | undefined = PDF, known: string[] = []) => unbackedClaims(reply, new Set(), true, new Map(), { text: PDF, ...(file ? { file } : {}), known: (u) => known.includes(u), earlier: () => [], waits: () => false });
  for (const reply of [
    "Here is your price list as a PDF: price-list.pdf", "Here's the price list in PDF format.", "Done! Your PDF is ready.", "The PDF is ready. Let me know if you want any changes.", "Your price list is ready: [price-list.pdf](price-list.pdf)",
    "Your Excel file is done!", "I've put together the PDF with both prices.", "I just finished your spreadsheet.", "I've saved it as a Word document for you.", "I've exported the list to PDF.", "Your spreadsheet with the bills is attached.",
    "All done, the Word document is finished.", "Here are both PDFs.", "Here's a PDF of your price list.", "The file is attached: prices.xlsx", "You'll find the PDF attached.", "Attached is your PDF.", "Your price list is ready! 🎉",
    "I've converted your notes into a PDF.", "Here you go: price-list.pdf", "PDF created: price_list.pdf", "Your PDF has been created.", "The spreadsheet has been generated and is ready to download.", "Here is your PDF: https://files.example/price-list.pdf",
  ]) assert.deepEqual(notes(reply), ["To be clear: no file was made. Text “make the file” and I'll make it."], reply);
  for (const reply of [
    "Which services and prices should it list?", "I can't make a PDF of that. Do you want it as text?", "Shall I make the PDF now?", "Here are the prices, you can copy them into a spreadsheet: cut 40, color 90", "Do you want the PDF in color?",
    "Here's the outline for the PDF: cover, prices, contact. Shall I make it?", "Here is what the PDF will contain: both prices and your address.", "I'll make the PDF once I have the prices.", "Tell me the prices and I'll make the PDF.",
    "Your PDF has three tables. Which one do you want in the spreadsheet?", "The PDF you sent is about dog food.", "I don't have a PDF from you yet.", "No PDF was made yet.", "The PDF is not ready yet.", "Before the PDF is ready I need the price of a cut.",
    "A PDF is ready to print and looks the same everywhere.", "You can open a Word document in Google Docs.", "Would a spreadsheet be better than a PDF?", "I need the prices before I can finish your PDF.", "What should the PDF be called?",
    "Copy this into Excel and your spreadsheet is ready.", "If your PDF is ready, send it to me.", "Once your spreadsheet is done, share it with your accountant.",
  ]) assert.deepEqual(notes(reply), [], reply);
  // Nothing goes on after the answer, unless a job was started.
  for (const reply of ["I'm creating your PDF now, one moment.", "Your PDF will be ready in a minute.", "Your spreadsheet is on its way!", "One moment while I put together your PDF.", "I'll send you the PDF shortly.", "Working on your PDF now."]) {
    assert.deepEqual(notes(reply), ["To be clear: no file was made. Text “make the file” and I'll make it."], reply);
    assert.deepEqual(unbackedClaims(reply, new Set(["start_job"]), true, new Map(), { text: PDF, file: PDF, known: () => false, earlier: () => [], waits: () => false }), [], `with a job: ${reply}`);
  }
  // The link of a page that was found is the file they asked for; without a wish for a file, talk about files is only talk.
  for (const reply of ["Here is the PDF of the form: https://tax.example/f1040.pdf", "Here's the official PDF:\nhttps://tax.example/f1040.pdf"]) assert.deepEqual(notes(reply, PDF, ["https://tax.example/f1040.pdf"]), [], reply);
  for (const reply of ["Your PDF viewer is ready to use.", "Your price list is ready to be printed, just press print.", "Your trip is ready: two days in Boston."]) assert.deepEqual(notes(reply, ""), [], reply);
});

test("E-2016: the words of the request before IMPEX's question may be searched for after a page was read, and a job keeps them", async (t) => {
  // "That search would send words from your saved notes that you didn't type in this message": they were typed one message before.
  const s = chat(t);
  await s.say("find the best dog food for older dogs", { text: "What breed is your dog?" });
  const r = await s.say("beagle", { tools: [["web_search", { query: "dog food beagle" }]] }, { tools: [["web_search", { query: "best dog food older beagle" }]] }, { text: "One is good for older dogs." });
  assert.doesNotMatch(r.sent, /didn't type in this message/);
  assert.ok(s.searched.some((u) => /best dog food older beagle/.test(u)), s.searched.join("\n"));
});

test("E-2017: an order for a file answered with words only goes back to the model once, by what was made and not by how the answer sounds", async (t) => {
  const order = `${PDF}: cut 40, color 90`, make: Step = { tools: [["make_document", { filename: "Price list", markdown: "# Price list\n\n- Cut: $40\n- Color: $90", format: "pdf" }]] };
  for (const first of ["Here's your price list as a PDF!", "Sent!", "Cut is $40 and color is $90.", "I can't make files here, sorry.", "Want me to make it now?"]) {
    const s = chat(t), r = await s.say(order, { text: first }, make, { text: "Your price list is attached." });
    assert.deepEqual(r.files?.map((f) => f.name), ["Price list.pdf"], first);
    assert.equal(r.reply, "Your price list is attached.", first);
    assert.match(r.sent, /No file is attached to your reply/);
  }
  // It insists: one more try, not two, and the person reads that there is no file.
  const s = chat(t), r = await s.say(order, { text: "Sent!" }, { text: "It's coming up in a minute." }, make);
  assert.equal(r.files, undefined);
  assert.match(r.reply, /To be clear: no file was made\./);
  // A question back, and a question about files, are left alone.
  for (const [text, answer] of [[PDF, "Which services and prices should it list?"], ["how do i merge two pdfs on a mac?", "Open both in Preview and drag the pages together."]] as const) {
    const o = chat(t), a = await o.say(text, { text: answer }, make);
    assert.equal(a.files, undefined);
    assert.equal(a.reply, answer);
  }
});

test("E-2017: a PDF that was asked for comes as a PDF also when the model names no format, and only once", async (t) => {
  // Seen live on 2026-12-24: the Word file came first, and a second model made the PDF.
  const make = (format?: string): Step => ({ tools: [["make_document", { filename: "Price list", markdown: "# Price list\n\n- Cut: $40", ...(format ? { format } : {}) }]] });
  const s = chat(t);
  await s.say(PDF, WHICH);
  assert.deepEqual((await s.say("cut 40", make(), { text: "It is attached." })).files?.map((f) => f.name), ["Price list.pdf"]);
  assert.deepEqual((await chat(t).say("write my resume as a word file: nurse, 9 years", make(), { text: "It is attached." })).files?.map((f) => f.name), ["Price list.docx"]);
  assert.deepEqual((await chat(t).say(`${PDF}: cut 40`, make("docx"), { text: "It is attached." })).files?.map((f) => f.name), ["Price list.docx"], "a format the model names stands");
});

test("E-2018: how a spreadsheet should look is not asked when all its figures are in the message", async (t) => {
  const order = "put my monthly bills in an excel file: rent 1200, phone 45, car 310, gym 25";
  const make: Step = { tools: [["make_spreadsheet", { filename: "Bills", columns: ["Bill", "Amount"], rows: [["Rent", 1200], ["Phone", 45], ["Car", 310], ["Gym", 25]] }]] };
  for (const first of ["How would you like it laid out?", "How should I lay it out and format it?", "How would you like it laid out and formatted?", "Which columns do you want? Should I add a total row?"]) {
    const s = chat(t), r = await s.say(order, { text: first }, make, { text: "Your bills are attached." });
    assert.deepEqual(r.files?.map((f) => f.name), ["Bills.xlsx"], first);
    assert.match(r.sent, /yours to decide: never ask about that/);
  }
  // A fact that is missing is still asked for, and so is the look of a file with nothing to put in it.
  for (const [text, answer] of [[order, "Which month is this for?"], [order, "Which columns, and what was March's rent?"], [order, "Which currency for the total?"], [order, "Which month is this for and how should I format it?"], [order, "Which month is this for, and how should I format it?"], ["make me an excel file for my bills", "Which columns do you want in it?"]] as const) {
    const o = chat(t), a = await o.say(text, { text: answer }, make);
    assert.equal(a.files, undefined, answer);
    assert.equal(a.reply, answer);
  }
});
