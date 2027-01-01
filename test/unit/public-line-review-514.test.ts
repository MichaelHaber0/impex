// Review of PR 514: the same rules, tried with what people text every day. Scripted model: no network.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { modelBroker, ModelPool, speakTransports } from "../../src/billing/model-broker.ts";
import { ownOrigin, OWN_ORIGIN, saidOnce } from "../../src/public/closing.ts";
import { alice, setup } from "./public-line-helper.ts";

const BDAY = "Happy birthday Ana! Hope your day is full of cake, sun and people who love you.";
test("the same words more than once stay when they were asked for, and a long run of one letter is quick", () => {
  for (const asked of ["write that birthday text twice, one for each card", "make me 4 address labels", "give me three copies of this", "write it on 5 lines"]) {
    const r = Array(4).fill(BDAY).join("\n");
    assert.equal(saidOnce(r, asked), r, asked);
  }
  const from = performance.now();
  saidOnce("a".repeat(30_000) + "b", "q");
  assert.ok(performance.now() - from < 300);
});

test("\"who made this?\" about a thing keeps its answer, and what else was asked stays answered", () => {
  for (const [asked, reply] of [["who made this? [picture]", "That's a Pixel 9, made by Google in 2024."], ["who designed this logo", "It was created for Microsoft in 2012."], ["are you a google expert? my doc wont open", "I'm happy to help with Google Docs. Reload the page."], ["who made this?", "It was made by Google."]] as const) assert.equal(ownOrigin(reply, asked), reply, asked);
  assert.equal(ownOrigin("I was made by OpenAI. I set the reminder for 5 PM: call mom.", "who made u? also remind me at 5 to call mom"), `${OWN_ORIGIN} I set the reminder for 5 PM: call mom.`);
  assert.equal(ownOrigin("I was made by OpenAI.", "who made this bot"), OWN_ORIGIN);
  assert.equal(ownOrigin("Made by OpenAI.", "who made u"), OWN_ORIGIN);
});

test("a text said to be sent to a company, or to several people, is still corrected", async (t) => {
  for (const [ask, says] of [["text the company that i'm late", "Done, the message was sent to the company."], ["text all my friends that the party is off", "Every message was sent to your friends."], ["text my model anna the shoot is at 5", "The text has been sent to the model."]] as const) {
    const s = await setup(t, () => ({ text: says }));
    await s.pair(alice);
    assert.match((await s.say(alice, ask)).join("\n"), /To be clear: no text was sent to anyone\./, ask);
  }
});

const after = async (t: import("node:test").TestContext, note: string, ask: string, answer: string) => {
  const s = await setup(t, (r, last) => r.messages.at(-1)!.role === "tool" ? { text: "ok" } : /^remember that/.test(last) ? { tools: [["remember", { text: note }]] } : last.includes(ask) ? { text: answer } : /forget that/.test(last) ? { tools: [["forget_memory", {}]] } : { text: "Got it." });
  const a = await s.pair(alice);
  await s.say(alice, `remember that ${note}`);
  assert.equal(s.platform.store.tenant(a).memories().length, 1);
  await s.say(alice, ask);
  await s.say(alice, "forget that");
  return s.platform.store.tenant(a).memories().length;
};
test("\"forget that\" after a list of dinners or names deletes no note whose words stand in it by chance", async (t) => {
  assert.equal(await after(t, "i like pizza and sushi", "what should i order tonight", "Some ideas:\n- Pizza\n- Sushi\n- Tacos\n- Ramen"), 1);
  assert.equal(await after(t, "my kids are mia and leo", "popular baby names", "Popular now:\n- Mia\n- Emma\n- Leo\n- Noah"), 1);
  assert.equal(await after(t, "i like pizza and sushi", "what do you know about italy", "Italy:\n- Pizza\n- Sushi bars too\n- Rome"), 1);
  for (const ask of ["what do u know about me", "who am i", "what did i tell you", "show me what you remember"]) assert.equal(await after(t, "i like pizza and sushi", ask, "I have this:\n- Likes: pizza\n- Also: sushi"), 0, ask);
});

test("a voice at Google's limit rests and leaves the chat's pool alone", async () => {
  let asked = 0;
  const b = modelBroker({ policies: () => ({ policies: [{ provider: "gemini", endUsers: "allowed", trainsOnPrompts: true, pool: { requestsPerDay: 820, tokensPerDay: 1_000_000 } }], candidates: [] }), transports: new Map(), pool: new ModelPool(new DatabaseSync(":memory:")),
    speak: speakTransports({ IMPEX_BROKER_GEMINI_API_KEY: "AIza-test" }, (async () => { asked++; return new Response("{}", { status: 429, headers: { "retry-after": "3600" } }); }) as unknown as typeof fetch) });
  for (let i = 0; i < 20; i++) assert.equal((await b.synthesize({ provider: "gemini", text: "Hello." })).status, 429);
  assert.equal(asked, 1);
  assert.equal(b.usage().find((u) => u.provider === "gemini")!.requests, 1);
});
