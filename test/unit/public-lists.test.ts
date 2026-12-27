// What is said about a person's lists on the public number (E-1859, E-1862); the lists are the to-dos of ADR-0422 (public-plans.test.ts). In the live round "add milk and eggs to my
// shopping list" was answered with "added", and no list existed. Mocked: the models. The accounts database, its sealing and the turn are real.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { AdapterRequest, ToolSpec } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { unbackedClaims } from "../../src/public/claims.ts";
import { createPhones } from "../../src/public/iphone.ts";
import { listsBear } from "../../src/public/lists.ts";
import { createPlatform } from "../../src/public/platform.ts";
import { offerTools } from "../../src/public/tool-offer.ts";
import { LIST_WORDS } from "../../src/shared/list-words.ts";
import { whichItem } from "../../src/shared/lists.ts";

test("half a word is not an item: egg is not veggies, corn is not cornflakes; one or many is the same", () => {
  const at = (list: string[], what: string) => list[whichItem(list.map((text) => ({ text, done: false, added: "" })), what)];
  assert.equal(at(["veggies", "eggs"], "egg"), "eggs"); assert.equal(at(["veggies"], "egg"), undefined); assert.equal(at(["cornflakes", "corn on the cob"], "corn"), "corn on the cob"); assert.equal(at(["cornflakes"], "corn"), undefined);
  assert.equal(at(["1 egg"], "eggs"), "1 egg"); assert.equal(at(["2 lb tomatoes"], "tomato"), "2 lb tomatoes"); assert.equal(at(["email Jo (work)"], "jo (work)"), "email Jo (work)"); assert.equal(at(["有机牛奶"], "牛奶"), "有机牛奶");
});

type Step = { text?: string; tools?: [string, object][] };
function platform(t: TestContext, script: (n: number) => Step) {
  const dir = mkdtempSync(join(tmpdir(), "impex-lists-")), accounts = new Accounts(":memory:", randomBytes(32)), asked: AdapterRequest[] = [];
  const p = createPlatform({
    accounts, dataDir: dir, memoryLimit: 1e12, webFetch: (async () => { throw new Error("nothing is asked outside"); }) as typeof fetch,
    policies: [{ provider: "groq", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 1000, tokensPerDay: 10_000_000 } }],
    candidates: [{ provider: "groq", model: "m", price: { input: 0, output: 0 }, tier: "efficient" as const, context: 128_000, tools: true }],
    providers: () => ({ async complete(req: AdapterRequest) {
      const n = asked.push(structuredClone({ ...req, signal: undefined }) as unknown as AdapterRequest), r = script(n);
      return { text: r.text ?? "", toolCalls: (r.tools ?? []).map(([name, input], i) => ({ id: `c${n}_${i}`, name, input })), model: req.model.id, stopReason: "end", tokens: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0 }, native: undefined };
    } }) as never,
  });
  const account = accounts.createPasswordAccount("u@example.com", "hash", Date.now())!; p.store.provision(account);
  p.chat.phones = createPhones({ state: p.state, send: async () => {} }); // the iMessage line, where claims are checked
  t.after(() => { accounts.close(); rmSync(dir, { recursive: true, force: true }); });
  return { asked, say: (text: string) => p.chat.turn(account, p.store.tenant(account).createConversation("c").id, text) };
}

test("a whole turn: added today, there in another conversation, and \"added\" without a list is corrected", async (t) => {
  const p = platform(t, (n) => [{ tools: [["todo", { action: "add", list: "shopping", items: ["milk", "eggs"] }]] }, { text: "Milk and eggs are on your shopping list." }, { tools: [["todo", { action: "show", list: "shopping" }]] }, { text: "1. milk\n2. eggs" }, { text: "I've added butter to your shopping list." }][n - 1] as Step);
  assert.equal((await p.say("add milk and eggs to my shopping list")).reply, "Milk and eggs are on your shopping list.");
  assert.equal((await p.say("whats on my shopping list")).reply, "1. milk\n2. eggs"); assert.match(p.asked[3]!.messages.map((m) => m.text).join("\n"), /groceries:\n- milk\n- eggs/);
  assert.match((await p.say("put butter on there too, on the shopping list")).reply, /^I've added butter to your shopping list\.\n\nTo be clear: no list was changed just now\./);
});

test("the claim is judged by the lists: true from yesterday stands, looking alone adds nothing", async (t) => {
  const p = platform(t, (n) => [{ tools: [["todo", { action: "add", list: "shopping", items: ["milk"] }]] }, { text: "Done." }, { text: "Yes, I added milk to your shopping list." }, { tools: [["todo", { action: "show" }]] }, { text: "I've added butter to your shopping list." }][n - 1] as Step);
  await p.say("add milk to my shopping list");
  assert.equal((await p.say("did you put the milk on my list")).reply, "Yes, I added milk to your shopping list.");
  assert.match((await p.say("put butter on my shopping list")).reply, /no list was changed just now/);
});

test("claims about a list need the list", () => {
  const none = new Set<string>(), did = new Set(["todo"]);
  for (const s of ["I've added milk to your shopping list.", "Added milk and eggs to your grocery list.", "Milk is now on your list.", "Done! I put butter on your shopping list.", "I crossed milk off your list.", "Milk and eggs have been added to your grocery list."]) { assert.equal(unbackedClaims(s, none).length, 1, s); assert.equal(unbackedClaims(s, did).length, 0, s); }
  for (const s of ["Here is a shopping list for lasagna: noodles, ricotta, sauce.", "Would you like me to add milk to your shopping list?", "I can add that to your list.", "Your list has 5 names, sorted from A to Z.", "I've added a list of sources at the end.", "Things to put on your packing list: passport, charger.", "Milk is already on your list."]) assert.deepEqual(unbackedClaims(s, none), [], s);
});

test("the words that mean a list that stays, and those that do not", () => {
  const yes = ["add milk to my shopping list", "put batteries on the list", "whats on my to-do list", "what do i still need to buy", "cross off eggs", "tick off call mom", "got the milk, take it off the list", "new packing list: passport, charger, socks", "clear my grocery list", "remove bread from the list", "add call the bank to my todos", "start a movie watchlist", "what's left on my list", "grocery list", "we need milk and paper towels", "were out of eggs", "add dune to my watch list", "my bucket list: see japan", "show me all my lists", "undo that, put it back on my list"];
  const no = ["what is 17 percent of 80", "write a poem", "how do i sort a python array", "remind me to call mom at 5", "whats the weather", "translate this to spanish", "who won the game", "how are you", "draw a cat", "the guests arrive at 8", "explain quantum physics", "is it going to rain", "listen to this", "tell me a joke", "what did craig say"];
  assert.deepEqual(yes.filter((s) => !LIST_WORDS.test(s)), []); assert.deepEqual(no.filter((s) => LIST_WORDS.test(s)), []);
  const at = performance.now(); for (const s of ["add a to my ", "cross it off ", "what do i need ", "my new list "]) LIST_WORDS.test(s.repeat(1_600)); assert.ok(performance.now() - at < 200, String(performance.now() - at));
  const all = ["web_search", "todo"].map((name) => ({ name, description: "", inputSchema: {} }) as unknown as ToolSpec), offered = (s: string, recent: string[] = []) => offerTools(all, s, recent).map((x) => x.name);
  assert.deepEqual(offered("add milk to my shopping list"), ["web_search", "todo"]); assert.deepEqual(offered("and eggs", ["add milk to my shopping list", "Milk is on it."]), ["web_search", "todo"]); assert.deepEqual(offered("whats the weather"), ["web_search"]);
});

test("a word about a list is judged by the lists themselves, item by item (review of PR 254)", () => {
  const item = (text: string, done = false) => ({ text, done });
  const lists = { groceries: [item("milk"), item("oat bread"), item("mac and cheese"), item("butter", true)], "to-do": [item("call Dana")] };
  for (const honest of ["Yes, I added milk to your shopping list yesterday.", "Milk and oat bread are on your shopping list.", "I've added mac and cheese to your list.", "I put milk, bread and mac and cheese on your shopping list.", "I crossed butter off your shopping list.",
    "I've removed eggs from your shopping list.", "Butter has been crossed off your list.", "**Milk** is now on your shopping list!", "I've added 2 milk to your shopping list."]) assert.equal(listsBear(lists, honest), true, honest);
  for (const wrong of ["I've removed milk from your shopping list.", "I crossed milk off your shopping list.", "I've added milk and eggs to your shopping list.", "Milk has been removed from your list.", "I've added milk to your to-do list.", "I've added butter to your shopping list.",
    "I've added it to your shopping list.", "I've added milk to your list. I also removed oat bread from your list.", "Milk and eggs are now on your shopping list.", "Done."]) assert.equal(listsBear(lists, wrong), false, wrong);
});

for (const [asked, reply] of [
  ["take milk off my shopping list", "I've removed milk from your shopping list."],
  ["got the milk, cross it off my shopping list", "I crossed milk off your shopping list."],
  ["add milk and eggs to my shopping list", "I've added milk and eggs to your shopping list."],
] as const) test(`no tool ran, so it is corrected: ${reply}`, async (t) => {
  const p = platform(t, (n) => [{ tools: [["todo", { action: "add", list: "shopping", items: ["milk"] }]] } as Step, { text: "Done." }][n - 1] ?? { text: reply });
  await p.say("add milk to my shopping list");
  assert.match((await p.say(asked)).reply, /no list was changed just now/);
});
