// Flashcards and the quiz (GitHub 287, ADR-0437): when a card comes back, what counts as right, and a whole quiz on both lines.
// The models are scripts; files and SQLite are real. No network.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { groupsFor } from "../../src/brain/intent.ts";
import type { AdapterRequest, ToolSpec } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { createPlatform } from "../../src/public/platform.ts";
import { offerTools } from "../../src/public/tool-offer.ts";
import { STUDY_WORDS } from "../../src/shared/study-words.ts";
import { check, mark, newCard, readLines } from "../../src/study/cards.ts";
import { createCards, ownerStudyTools } from "../../src/study/owner.ts";
import { testApp } from "./helpers.ts";

const NOW = Date.UTC(2026, 11, 28, 15), DAY = 86_400_000;
type Extra = { said?: string; turn?: string; now?: number; tainted?: boolean };
function mine(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cards-")), file = path.join(dir, "flashcards.json"), store = createCards(file), [cards, quiz] = ownerStudyTools(store, { dataDir: dir });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let turn = 0;
  const run = async (tool: typeof cards, i: object, x: Extra = {}) => { const r = await tool!.run(tool!.input.parse(i), { signal: new AbortController().signal, now: () => x.now ?? NOW, fetch, said: x.said ?? "", turn: x.turn ?? `t${++turn}`, tainted: x.tainted ?? false } as never); return typeof r === "string" ? r : r.text; };
  /** What he types, answered by the model with the quiz tool. */
  const say = (said: string, i: object = { answer: said }, x: Extra = {}) => run(quiz, i, { said, ...x });
  return { dir, file, store, tool: cards!, cards: (i: object, x?: Extra) => run(cards, i, x), say };
}
const SPANISH = { action: "add", deck: "Spanish", lines: "perro = dog\ngato = cat\ncasa = house" };

test("cards are saved from pasted lines, the same front again changes its back, and they stay on the disk", async (t) => {
  const s = mine(t);
  assert.match(await s.cards(SPANISH), /^Saved to the deck Spanish: 3 new cards\..*3 new/);
  assert.match(await s.cards({ action: "add", deck: "my spanish cards", cards: [{ front: "Perro", back: "hound" }, { front: "gato", back: "cat" }] }), /0 new cards, 1 changed, 1 there already/);
  assert.equal(createCards(s.file).cards().length, 3);
  assert.deepEqual(readLines('1. perro - dog\n- gato: cat\n"casa",house\nárbol\ttree\nnothing here\n').cards.map((c) => c.back), ["dog", "cat", "house", "tree"]);
  assert.deepEqual(readLines("perro = dog, gato = cat, casa = house").cards.map((c) => `${c.front}|${c.back}`), ["perro|dog", "gato|cat", "casa|house"]);
  assert.deepEqual(readLines("nothing here").left, ["nothing here"]);
  await assert.rejects(s.cards({ action: "add", deck: "x", cards: [{ front: "github", back: `ghp_${"a1B2c3D4e5".repeat(4)}` }] }), /password or a key/);
});

test("a known card comes back after 1 day, 3 days, then later and later; one not known today again, and its ease never falls under 1.3", () => {
  let c = newCard({ deck: "d", front: "a", back: "b" }, "2026-12-28", NOW);
  const every: number[] = [];
  for (let i = 0; i < 5; i++) { c = mark(c, "good", c.due, NOW); every.push(c.every); }
  assert.deepEqual(every, [1, 3, 8, 20, 50]);
  assert.equal(c.due, "2027-03-20");
  for (let i = 0; i < 9; i++) c = mark(c, "again", "2027-03-20", NOW);
  assert.equal(c.due, "2027-03-20"); assert.equal(c.ease, 1.3); assert.equal(c.lapses, 9);
  assert.equal(mark({ ...c, every: 10, reps: 3, ease: 2 }, "hard", "2027-01-01", NOW).every, 12);
  assert.equal(mark({ ...c, every: 10, reps: 3, ease: 2 }, "easy", "2027-01-01", NOW).every, 26);
});

test("what counts as right: capitals, accents, an article or a slip do not matter; a number, another card's word or a short other word do", () => {
  const is = (a: string, b: string, o: string[] = []) => check(a, b, o);
  for (const [a, b] of [["Dog", "dog"], ["the dog!", "dog"], ["i think it's dog", "dog"], ["nino", "niño"], ["hound", "dog / hound"], ["dog", "dog (animal)"], ["to run", "run"], ["1945", "1945"], ["собака", "Собака"], ["$1,200", "$1,200"]]) assert.equal(is(a!, b!), "right", `${a} | ${b}`);
  assert.equal(is("elefant", "elephant"), "typo");
  assert.equal(is("huose", "house"), "typo");
  assert.equal(is("horse", "house", ["horse"]), "wrong");
  for (const [a, b] of [["1946", "1945"], ["cat", "cut"], ["", "dog"], ["cat", "dog"], ["$1,200", "$1,300"], ["+", "-"], ["1,200", "1,200,000"]]) assert.equal(is(a!, b!), "wrong", `${a} | ${b}`);
  assert.equal(is("it makes energy for the cell", "The organelle that produces the energy of a cell"), "judge");
});

test("another word is no slip of the pen: opposites, endings and names a letter or two away are wrong, everyday misspellings are not", () => {
  for (const [back, other] of [["increase", "decrease"], ["hypertension", "hypotension"], ["internal", "external"], ["possible", "impossible"], ["macroeconomics", "microeconomics"], ["interstate", "intrastate"], ["abduction", "adduction"], ["afferent", "efferent"], ["employer", "employee"],
    ["nitrate", "nitrite"], ["butane", "butene"], ["stalactite", "stalagmite"], ["Slovenia", "Slovakia"], ["Australia", "Austria"], ["house", "horse"], ["world", "word"], ["hablo", "habla"], ["puerto", "puerta"]]) for (const [a, b] of [[back, other], [other, back]]) assert.equal(check(a!, b!, []), "wrong", `${a} | ${b}`);
  for (const [back, answer] of [["photosynthesis", "photosynthsis"], ["photosynthesis", "photosyntehsis"], ["receive", "recieve"], ["beginning", "begining"], ["February", "Febuary"], ["Mississippi", "Missisippi"], ["definitely", "definately"], ["separate", "seperate"], ["independent", "independant"], ["mitochondria", "mitochondira"],
    ["Tuesday", "tusday"], ["physics", "phisics"], ["consensus", "concensus"], ["color", "colour"], ["license", "licence"], ["organize", "organise"], ["necessary", "neccesary"], ["rhythm", "rythm"], ["government", "goverment"], ["George Washington", "George Washingtn"]]) assert.equal(check(answer!, back!, []), "typo", `${answer} | ${back}`);
});

test("a sign, a thousand, a number in words, and a list of which one part is not the answer", () => {
  for (const [a, b] of [["1000", "1,000"], ["$1000", "$1,000"], ["4", "four"], ["four", "4"], ["-5", "minus 5"], ["−5", "-5"], ["dog", "dog, hound"], ["hound", "dog, hound"], ["1918", "1914 or 1918"], ["red white and blue", "red, white, blue"], ["red, white and blue", "red, white, and blue"], ["50 %", "50%"], ["x>5", "x > 5"], ["x <= 5", "x ≤ 5"], ["A to B", "A to B"]]) assert.equal(check(a!, b!, []), "right", `${a} | ${b}`);
  for (const [a, b] of [["5", "-5"], ["-5", "5"], ["100", "1,000"], ["five", "4"], ["green", "red, white, blue"], ["x < 5", "x > 5"], ["B", "A and B"]]) assert.equal(check(a!, b!, []), "wrong", `${a} | ${b}`);
  // One of three is no whole answer, and another order can matter: the model compares, with both before it.
  for (const [a, b] of [["executive", "legislative, executive, judicial"], ["blue, white, red", "red, white, blue"], ["to talk", "to speak, to talk, to chat"]]) assert.equal(check(a!, b!, []), "judge", `${a} | ${b}`);
});

test("\"stop\", \"next\" and \"pass\" can be the answer; otherwise they stop the quiz or say \"I don't know\"", async (t) => {
  for (const [front, back] of [["para", "stop"], ["siguiente", "next"], ["bastante", "enough"], ["hecho", "done"], ["fin", "the end"], ["aprobar", "to pass"]] as const) {
    const s = mine(t), word = back.replace(/^(?:the|to) /, ""); await s.cards({ action: "add", deck: "S", lines: `${front} = ${back}\nazul = blue` });
    await s.say("quiz me", {});
    assert.match(await s.say(word, word === "stop" || word === "enough" ? { stop: true } : { answer: word }), new RegExp(`^Right: ${front} = ${back}\\.`), word);
    assert.match(await s.say(word), word === "next" || word === "pass" ? /^The answer: azul = blue/ : /^Stopped\. 1 of 1/, `${word} at another card`);
  }
  const s = mine(t); await s.cards({ action: "add", deck: "S", lines: "perro = dog\nazul = the colour of the sky on a clear day" }); await s.say("quiz me", {}); await s.say("dog");
  for (const said of ["I have no idea", "no idea sorry", "I give up", "I can't remember", "not a clue", "tell me", "what is it?", "show me the answer", "next one"]) assert.match(await s.say(said), /^The answer: azul = /, said);
});

test("the list of a deck does not tell the answer to the card that is asked now, the rest it shows", async (t) => {
  const s = mine(t); await s.cards(SPANISH); await s.say("quiz me", {});
  const list = await s.cards({ action: "cards", deck: "Spanish" }); assert.doesNotMatch(list, /dog/); assert.match(list, /perro/); assert.match(list, /gato = cat/);
  await s.say("no idea"); assert.match(await s.cards({ action: "cards", deck: "Spanish" }), /perro = dog/);
  await s.say("stop"); await s.say("quiz me the other way", { reverse: true });
  const back = await s.cards({ action: "cards", deck: "Spanish" }); assert.doesNotMatch(back, /perro/); assert.match(back, /dog/);
});

test("on the owner's own line a card asks for no permission, whatever he allows", async (t) => {
  const a = testApp({ gemini: [], groq: [] }, { IMPEX_AUTONOMY: "ask" }, { platform: "linux" }), session = a.app.orchestrator.createSession(); t.after(() => a.app.close());
  let asked = 0, n = 0;
  const turn = async (text: string, name: string, input: object, end: string) => {
    for (const m of [a.gemini, a.groq]) { const left = (m as unknown as { steps: unknown[] }).steps; left.length = 0; left.push({ reply: "", stopReason: "tool_use", toolCalls: [{ id: `c${++n}`, name, input }] }, ...[1, 2, 3].map(() => ({ reply: end }))); }
    const r = await a.app.orchestrator.handle(session, text, { approve: async () => { asked++; return true; } }); return r.steps.map((x) => x.output).join("\n");
  };
  await turn("save these flashcards: perro = dog, gato = cat", "flashcards", { action: "add", deck: "Spanish", lines: "perro = dog\ngato = cat" }, "Saved.");
  await turn("quiz me", "quiz", {}, "perro?"); assert.match(await turn("dog", "quiz", { answer: "dog" }, "Right! gato?"), /^Right: perro = dog/); assert.match(await turn("cat", "quiz", { answer: "cat" }, "Right! That was all."), /over\. 2 of 2/);
  assert.equal(asked, 0);
  await turn("delete my Spanish flashcards", "flashcards", { action: "delete", deck: "Spanish" }, "Deleted."); assert.equal(asked, 1, "a deck that goes still asks");
});

test("the quiz keeps its place among the tools while a question is open, whatever else was talked about", () => {
  const names = ["web_search", "read_page", "calculate", "get_datetime", "remember", "search_memory", "read_file", "list_files", "set_reminder", "cancel_reminder", "list_reminders", "make_document", "make_spreadsheet", "submit_feedback", "todo", "calendar", "find_free_time", "get_weather", "exchange_rate", "news", "make_chart", "make_qr", "compare_files", "spending", "flashcards", "quiz"];
  const all = names.map((name) => ({ name, description: "", inputSchema: {} }) as unknown as ToolSpec), talk = ["put milk on my list, find a free slot in my calendar, the weather, news, 20 euros in dollars, a chart and a qr code, what changed between the two versions, log $20 for lunch", "Done, all of it."];
  const on = offerTools(all, "dog\nquiz", talk); assert.equal(on.length, 16); assert.ok(on.some((x) => x.name === "quiz"), on.map((x) => x.name).join(" "));
});

test("the quiz of the request: one front at a time, never the other side before the answer, and a true score at the end", async (t) => {
  const s = mine(t); await s.cards(SPANISH);
  const first = await s.say("Quiz me on Spanish", { deck: "Spanish" });
  assert.match(first, /Card 1 of 3: perro/); assert.ok(!/dog|cat|house/.test(first));
  const second = await s.say("dog");
  assert.match(second, /^Right: perro = dog\. It comes back tomorrow\./); assert.match(second, /Card 2 of 3: gato/); assert.ok(!/\bcat\b/.test(second));
  assert.match(await s.say("house"), /^Not right: gato = cat\. It comes again in this quiz\.\nAsk now: Card 3 of 3: casa/);
  assert.match(await s.say("no idea"), /The answer: casa = house[\s\S]*Once more: gato/);
  assert.match(await s.say("cat"), /Right: gato = cat[\s\S]*Once more: casa/);
  assert.match(await s.say("stop", { answer: "stop" }), /^Stopped\. 1 of 3 right the first time\. They come back: 1 today, 2 tomorrow\.$/);
  assert.match(await s.cards({ action: "decks" }), /Spanish: 3 cards, 1 due/);
  assert.match(await s.cards({ action: "decks" }, { now: NOW + DAY }), /Spanish: 3 cards, 3 due/);
  assert.match(await s.say("quiz me", {}), /Card 1 of 1: casa/);
  assert.match(await s.say("house"), /The quiz is over\. 1 of 1 right/);
  assert.match(await s.say("quiz me", {}), /Nothing is due/);
  assert.match(await s.say("go on anyway", { all: true }), /Card 1 of 3/);
});

test("a model cannot answer for him: not in the turn that asked, not with a word he did not say, and one answer counts once", async (t) => {
  const s = mine(t); await s.cards(SPANISH);
  await s.say("quiz me", {}, { turn: "a" });
  await assert.rejects(s.say("quiz me", { answer: "dog" }, { turn: "a" }), /not answered yet/);
  assert.match(await s.say("a cow?", { answer: "dog" }, { turn: "b" }), /^Not right: perro = dog/, "his own words count");
  await assert.rejects(s.say("a cow?", { answer: "cat" }, { turn: "b" }), /not answered yet/);
  assert.match(await s.say("I did know that one!", { grade: "good" }, { turn: "c" }), /Marked anew: perro = dog, known\. The open question stays: gato/);
  assert.match(await s.say("cat"), /Right: gato = cat/);
  assert.match(await s.say("house"), /3 of 3 right the first time/);
});

test("the other way round, a long answer the model compares, showing the other side, and going on after a break", async (t) => {
  const s = mine(t); await s.cards(SPANISH);
  assert.match(await s.say("quiz me English to Spanish", { reverse: true }), /Card 1 of 3: dog/);
  assert.match(await s.say("perro"), /Right: perro = dog[\s\S]*: cat/);
  assert.match(await s.say("where were we", {}, { now: NOW + 3_600_000 }), /still open\. Ask now: cat/);
  await s.say("stop", { stop: true });
  await s.cards({ action: "add", deck: "Bio", cards: [{ front: "mitochondrion", back: "The organelle that produces the energy of a cell" }] });
  await s.say("quiz me on bio", { deck: "bio" });
  assert.match(await s.say("the part that makes energy for the cell"), /Compare the meaning only/);
  assert.match(await s.say("the part that makes energy for the cell", { grade: "hard" }), /^Known: mitochondrion[\s\S]*The quiz is over/);
  await s.say("quiz me on spanish", { deck: "spanish" });
  assert.match(await s.say("show me", { show: true }, { turn: "x" }), /gato = cat/);
  await assert.rejects(s.say("show me", { grade: "good" }, { turn: "x" }), /not said yet/);
  assert.match(await s.say("knew it", { grade: "easy" }), /Known: gato = cat\. It comes back in 4 days/);
});

test("decks: rename, set aside, one card out, export; deleting one asks him, and undo brings it back", async (t) => {
  const s = mine(t); await s.cards(SPANISH); await s.cards({ action: "add", deck: "Bio", cards: [{ front: "a", back: "b" }] });
  assert.match(await s.cards({ action: "rename", deck: "bio", new_name: "Biology" }), /called Biology now/);
  await s.cards({ action: "suspend", deck: "Spanish", which: "gato" });
  await s.say("quiz me", { deck: "Spanish" }); await s.say("dog");
  assert.match(await s.say("house"), /over\. 2 of 2/);
  assert.match(await s.cards({ action: "remove", deck: "Spanish", which: "casa" }), /Removed from Spanish: casa/);
  const csv = await s.cards({ action: "export", deck: "Spanish" });
  assert.match(csv, /Spanish\.csv.*2 cards/);
  assert.equal(s.tool.riskFor!({ action: "delete", deck: "Spanish" }), "consequential");
  assert.equal(s.tool.riskFor!({ action: "decks" }), "read_only");
  const before = s.store.undo.all();
  assert.match(await s.cards({ action: "delete", deck: "Spanish" }), /Deleted: the deck Spanish, 2 cards/);
  for (const [id, c] of before) if (!s.store.undo.all().has(id)) s.store.undo.put(id, c);
  assert.match(await s.cards({ action: "decks" }), /Spanish: 2 cards/);
  await assert.rejects(s.cards({ action: "cards", deck: "French" }), /no deck "French".*Spanish/);
});

test("a damaged file is set aside and never written over", async (t) => {
  const s = mine(t); await s.cards(SPANISH);
  fs.writeFileSync(s.file, '{"cards": "gone"}'); fs.rmSync(`${s.file}.bak`, { force: true });
  createCards(s.file).cards();
  assert.ok(fs.readdirSync(s.dir).some((f) => f !== "flashcards.json" && f.startsWith("flashcards.json") && fs.readFileSync(path.join(s.dir, f), "utf8").includes("gone")), "what was in it is set aside, not written over");
});

test("talk of flashcards is heard, a slide deck is not; his tools come in a group of their own", () => {
  for (const yes of ["quiz me on my Spanish cards", "make flashcards from this list", "Test me on chapter 3", "what's due in my biology deck?", "I want to practice my vocabulary"]) assert.ok(STUDY_WORDS.test(yes), yes);
  for (const no of ["make me a pitch deck", "a deck chair for the garden", "design a business card", "what's on tonight"]) assert.ok(!STUDY_WORDS.test(no), no);
  assert.deepEqual(groupsFor("quiz me", [{ name: "study", description: "" }] as never), ["study"]);
});

// ---- The public number ----

type Step = { text?: string; tools?: [string, object][] };
test("on the public number a quiz runs over several messages, each person has their own cards, and a deck goes only on their word", async (t) => {
  let steps: Step[] = [], offered: string[] = [];
  const accounts = new Accounts(":memory:", randomBytes(32)), seen: string[] = [];
  const platform = createPlatform({
    accounts, dataDir: "/nonexistent", memoryLimit: 1e12, feedback: { mailer: { async send() { return true; } } as never },
    webFetch: (async () => new Response("")) as typeof fetch,
    policies: [{ provider: "groq", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 10_000, tokensPerDay: 1e9 } }],
    candidates: ["a", "b"].map((model) => ({ provider: "groq", model, price: { input: 0, output: 0 }, tier: "efficient" as const, context: 128_000, tools: true })),
    providers: () => ({ async complete(req: AdapterRequest) {
      offered = (req.tools ?? []).map((x) => x.name); seen.push(req.messages.at(-1)!.text);
      const r = steps.shift() ?? { text: "OK." };
      return { text: r.text ?? "", toolCalls: (r.tools ?? []).map(([name, input], i) => ({ id: `c${seen.length}_${i}`, name, input })), model: req.model.id, stopReason: "end", usage: { inputTokens: 10, outputTokens: 10 } };
    } }) as never,
  });
  t.after(() => accounts.close());
  const person = (mail: string) => { const id = accounts.createPasswordAccount(mail, "hash", Date.now())!; platform.store.provision(id, Date.now()); const c = platform.store.tenant(id).conversations()[0]!.id; return async (text: string, ...s: Step[]) => { steps = s; const r = await platform.chat.turn(id, c, text, { attachments: [] }); return r.reply; }; };
  const ann = person("ann@example.com"), bob = person("bob@example.com");
  await ann("Save these Spanish flashcards: perro = dog, gato = cat", { tools: [["flashcards", { action: "add", deck: "Spanish", lines: "perro = dog, gato = cat" }]] }, { text: "Saved 2 cards to your Spanish deck." });
  assert.match(seen.at(-1)!, /2 new cards/);
  assert.equal(await ann("quiz me on Spanish", { tools: [["quiz", { deck: "Spanish" }]] }, { text: "Card 1 of 2: perro?" }), "Card 1 of 2: perro?");
  const reply = await ann("dog", { tools: [["quiz", { answer: "dog" }]] }, { text: "Right! It comes back tomorrow. Card 2 of 2: gato?" });
  assert.ok(offered.includes("quiz"), "a bare word is an answer while a question is open");
  assert.equal(reply, "Right! It comes back tomorrow. Card 2 of 2: gato?");
  assert.match(seen.at(-1)!, /Right: perro = dog/);
  await bob("quiz me on Spanish", { tools: [["quiz", {}]] }, { text: "You have no cards yet." });
  assert.match(seen.at(-1)!, /no flashcards yet/i); assert.ok(!seen.at(-1)!.includes("perro"));
  await ann("what flashcards do I have?", { tools: [["flashcards", { action: "delete", deck: "Spanish" }]] }, { text: "You have a Spanish deck." });
  assert.match(seen.at(-1)!, /Nothing deleted/);
  await ann("delete my Spanish flashcards", { tools: [["flashcards", { action: "delete", deck: "Spanish" }]] }, { text: "Your Spanish deck is deleted." });
  assert.match(seen.at(-1)!, /Deleted: the deck Spanish, 2 cards/);
});
