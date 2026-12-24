// Earlier talk in the real application on a scripted model (ADR-0387): what reaches the prompt, what the tools give back.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ask, call, rig, say, tmp, type Script } from "../../evals/benchmark/kit.ts";
import { inTaskScope } from "../../src/models/private-data.ts";
import type { ChatMessage } from "../../src/models/types.ts";

const DAY = 86_400_000;
/** A saved chat from some days ago. */
function saved(dataDir: string, id: string, days: number, messages: ChatMessage[]): void {
  const at = new Date(Date.now() - days * DAY).toISOString(), dir = path.join(dataDir, "sessions");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ id, title: id, updatedAt: at, messages: messages.map((m) => ({ at, ...m })) }));
}
const both = (said: string, answer: string, tool?: Partial<ChatMessage>): ChatMessage[] => [{ role: "user", text: said },
  ...(tool ? [{ role: "assistant" as const, text: "", toolCalls: [{ id: "c1", name: "fetch_url", input: {} }] }, { role: "tool" as const, text: "a page", toolCallId: "c1", ...tool }] : []), { role: "assistant", text: answer }];
function world(script: Script = () => say("Okay."), chats: Record<string, ChatMessage[]> = {}, days = 9) {
  const dataDir = tmp("impex-talk-app-");
  for (const [id, messages] of Object.entries(chats)) saved(dataDir, id, days, messages);
  return rig(script, { dataDir });
}
const FLIGHT = { trip: both("my flight to Denver is on the 14th at 7:40 with United", "Have a good trip!") };

test("what he said in an earlier chat is in the prompt when he asks about it, and not when he asks something else", async () => {
  const r = world(undefined, FLIGHT);
  try {
    await ask(r.app, "when do i fly to denver");
    assert.match(r.model.lastSystem, /9 days ago\) Michael: "my flight to Denver is on the 14th at 7:40 with United"/);
    await ask(r.app, "what is 18% of 2,450 plus 300");
    assert.doesNotMatch(r.model.lastSystem, /Denver|Earlier talk/);
  } finally { r.close(); }
});

test("the model knows that earlier conversations are kept, so it need not say that it has no memory of them", async () => {
  const r = world();
  try {
    await ask(r.app, "how far back can you remember what i told you");
    assert.match(r.model.lastSystem, /Past chats are kept: see recall/);
    assert.ok(r.app.tools.get("recall"), "the prompt names no tool that is not there");
  } finally { r.close(); }
});

test("a model with a small window gets it too, in the short form", async () => {
  const r = world(undefined, FLIGHT);
  (r.model as { maxRequestChars?: number }).maxRequestChars = 15_000;
  try {
    await ask(r.app, "when do i fly to denver");
    assert.match(r.model.lastSystem, /my flight to Denver is on the 14th/);
    assert.match(r.model.lastSystem, /the later one counts; `recall`/);
  } finally { r.close(); }
});

test("work that runs on its own is not given earlier talk; carrying on a task is, for what he asked", async () => {
  const r = world(undefined, FLIGHT);
  try {
    const s = r.app.orchestrator.createSession();
    await r.app.orchestrator.handle(s, "when do i fly to denver", { unattended: "a background goal" });
    assert.doesNotMatch(r.model.lastSystem, /7:40/);
    const cut = r.app.orchestrator.createSession();
    cut.messages.push({ role: "user", text: "write to my sister when i fly to denver" }, { role: "assistant", text: "I will." });
    await r.app.orchestrator.handle(cut, "continue", { resume: true, carriedOn: true });
    assert.match(r.model.lastSystem, /7:40 with United/);
  } finally { r.close(); }
});

test("E-1684: an inline reply to an older message gets the talk about that message, not about the last one", async () => {
  const r = world(undefined, { out: [...both("dinner at Umi was 84 dollars, worth it", "Glad you liked it!"), ...both("the roofer from Stonebridge wants 12400 for the whole roof", "Noted.")] });
  try {
    const here = [...both("find me a good sushi place", "Umi on 5th Street: 4.6 stars."), ...both("when can Stonebridge start with the roof", "They told you the 18th.")];
    for (const [quoted, want, not] of [[undefined, /12400/, /84 dollars/], [[{ said: "Umi on 5th Street: 4.6 stars." }], /84 dollars/, /12400/]] as const) {
      const s = r.app.orchestrator.createSession();
      s.messages.push(...here);
      await r.app.orchestrator.handle(s, "how much was that", quoted ? { quoted: [...quoted] } : {});
      assert.match(r.model.lastSystem, want);
      assert.doesNotMatch(r.model.lastSystem, not);
    }
  } finally { r.close(); }
});

test("\"no, that's not it\" gets the earlier talk of the question before it", async () => {
  const r = world(undefined, { shop: both("our new supplier for the knives is Kirschner Steel", "Got it.") });
  try {
    const s = r.app.orchestrator.createSession();
    s.messages.push(...both("who delivers the knives for the shop", "That is Bladeworks."), ...both("what is 18% of 2,450", "441."), ...both("and who delivers the knives", "Bladeworks."));
    await r.app.orchestrator.handle(s, "no, that's not it");
    assert.match(r.model.lastSystem, /Kirschner Steel/);
  } finally { r.close(); }
});

test("E-1683: a request answered beside another one is not told again what its own messages say", async () => {
  const r = world(undefined, { trip: FLIGHT.trip });
  try {
    const main = r.app.orchestrator.createSession(), beside = r.app.orchestrator.createSession();
    main.messages.push(...both("my locker number at the gym is 88", "Okay.").map((m) => ({ ...m, at: new Date().toISOString() })));
    r.app.sessions.save(main);
    beside.messages.push(...main.messages.map((m) => ({ ...m })));
    await r.app.orchestrator.handle(beside, "whats my locker number, and when do i fly to denver", { talk: main.id });
    assert.doesNotMatch(r.model.lastSystem, /locker/);
    assert.match(r.model.lastSystem, /7:40 with United/);
  } finally { r.close(); }
});

test("recall searches what was said as well as the notes; an exchange with outside words comes as outside text", async () => {
  const r = world(({ n, results }) => (n % 2 === 0 ? call("recall", { query: n < 2 ? "sushi place" : "locker number" }) : say(`I looked: ${results[0]?.text.slice(0, 20)}`)), {
    food: both("find me a good sushi place near the office", "Umi on 5th Street: 4.6 stars.", { untrusted: true }),
    gym: both("my locker number at the gym is 88", "Okay."),
  });
  try {
    r.app.memory.add("Michael's favourite sushi is salmon nigiri.", "fact");
    const s = r.app.orchestrator.createSession();
    await ask(r.app, "what was the name of the sushi restaurant", s);
    const first = s.messages.find((m) => m.role === "tool")!;
    assert.match(first.text, /\[m_[0-9a-f]{8}\] \(fact\) Michael's favourite sushi/);
    assert.match(first.text, /\[c_[0-9a-f]{10}\] \(outside content\) \([^)]*9 days ago\) Michael: "find me a good sushi place near the office"\n  You: "Umi on 5th Street: 4\.6 stars\."/);
    assert.equal(first.untrusted, true, "what a page may have said taints the task that reads it again");
    const t = r.app.orchestrator.createSession();
    await ask(r.app, "whats my locker number", t);
    const second = t.messages.find((m) => m.role === "tool")!;
    assert.match(second.text, /88/);
    assert.equal(second.untrusted, false, "his own words are not outside text");
  } finally { r.close(); }
});

test("recall with the id of a line opens that exchange, and one from his private data keeps its mark", async () => {
  let id = "";
  const r = world(({ req, n }) => {
    id ||= /\[(c_[0-9a-f]{10})\]/.exec(req.system)?.[1] ?? "";
    return n === 0 ? call("recall", { query: id }) : say("By the 9th of January.");
  }, { mail: [...both("what does the mail from Dana say about the roof", "She wants 4,411.", { untrusted: true, privateData: true }), ...both("the roof has to be done by the 9th of January", "Okay.")] });
  try {
    const s = r.app.orchestrator.createSession();
    await ask(r.app, "when does the roof have to be done", s);
    assert.ok(id, "the prompt names the exchange");
    const got = s.messages.find((m) => m.role === "tool")!;
    assert.match(got.text, /Michael: the roof has to be done by the 9th of January/);
    assert.equal(got.privateData, true);
  } finally { r.close(); }
});

test("nothing found is said so, for a word and for an id", async () => {
  const r = world(({ n }) => (n === 0 ? call("recall", { query: "submarine" }) : n === 1 ? call("recall", { query: "c_0123456789" }) : say("Nothing.")), FLIGHT);
  try {
    const s = r.app.orchestrator.createSession();
    await ask(r.app, "do you know my submarine", s);
    const got = s.messages.filter((m) => m.role === "tool").map((m) => m.text);
    assert.match(got[0]!, /Nothing/i);
    assert.match(got[1]!, /No earlier talk with id c_0123456789/);
  } finally { r.close(); }
});

test("forget ends an exchange by its id, and a forgotten note is not brought back by the chat it came from", async () => {
  let note = "", line = "";
  const r = world(({ n, req }) => {
    line ||= /\[(c_[0-9a-f]{10})\]/.exec(req.system)?.[1] ?? "";
    return n === 0 ? call("forget", { id: line }) : n === 2 ? call("forget", { id: note }) : say("Forgotten.");
  }, { ...FLIGHT, food: both("I hate cilantro, it tastes like soap", "Okay.") });
  try {
    const s = r.app.orchestrator.createSession();
    await ask(r.app, "forget my flight to denver", s);
    assert.match(s.messages.find((m) => m.role === "tool")!.text, /^Forgot/);
    note = r.app.memory.add("Michael hates cilantro because it tastes like soap.", "preference").item.id;
    const t = r.app.orchestrator.createSession();
    await ask(r.app, "forget that I dont like cilantro", t);
    assert.match(t.messages.find((m) => m.role === "tool")!.text, /earlier/);
    await ask(r.app, "when do i fly to denver");
    assert.doesNotMatch(r.model.lastSystem, /7:40/);
    await ask(r.app, "do i like cilantro");
    assert.doesNotMatch(r.model.lastSystem, /tastes like soap/);
  } finally { r.close(); }
});

test("E-1687: what he asked to be forgotten is not told as the last thing he said elsewhere, and recall_past does not find it", async () => {
  let line = "";
  const r = world(({ n, req }) => {
    line ||= /\[(c_[0-9a-f]{10})\][^\n]*knee/.exec(req.system)?.[1] ?? "";
    return n === 0 ? call("forget", { id: line }) : say("Okay.");
  }, { an_hour_ago: [...both("my knee surgery is on the 4th at Mercy", "I hope it goes well!"), ...both("my locker number at the gym is 88", "Noted.")] }, 1 / 24);
  const past = async (query: string) => String(await r.app.tools.get("recall_past")!.run({ query }, { now: () => Date.now(), signal: new AbortController().signal } as never));
  try {
    await ask(r.app, "good morning");
    assert.match(r.model.lastSystem, /knee surgery/, "said an hour ago in another chat");
    assert.match(await past("knee surgery"), /Mercy/);
    r.model.calls = 0;
    const s = r.app.orchestrator.createSession();
    await ask(r.app, "forget my knee surgery", s);
    assert.match(s.messages.find((m) => m.role === "tool")!.text, /^Forgot/);
    await ask(r.app, "good morning");
    assert.doesNotMatch(r.model.lastSystem, /Mercy|goes well/);
    assert.match(r.model.lastSystem, /locker number at the gym is 88/, "the rest of that chat stays");
    assert.match(await past("knee surgery"), /^Nothing/);
    assert.match(await past("locker number"), /88/);
    await ask(r.app, "when is my surgery again");
    assert.doesNotMatch(r.model.lastSystem, /knee/, "nor by what he said to have it forgotten");
  } finally { r.close(); }
});

test("a request handed over as private leaves its mark in the saved chat, so no other chat quotes it", async () => {
  const r = world();
  try {
    const s = r.app.orchestrator.createSession();
    await inTaskScope(true, () => ask(r.app, "the roofer Alba Roofing gets 4,411 on Friday", s));
    assert.equal(s.messages.find((m) => m.role === "user")!.privateData, true);
    await ask(r.app, "what does the roofer Alba Roofing get on friday");
    assert.doesNotMatch(r.model.lastSystem, /4,411/);
    const plain = r.app.orchestrator.createSession();
    await ask(r.app, "good morning", plain);
    assert.equal(plain.messages.find((m) => m.role === "user")!.privateData, undefined);
  } finally { r.close(); }
});
