// The book of dated entries on the public line (ADR-0430): each account's own, apart from every other. Mocked: scripted provider, a
// clock of the test, no network.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { AdapterRequest, AdapterResult, ToolCall } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { hashPasswordSync } from "../../src/public/passwords.ts";
import { createPlatform } from "../../src/public/platform.ts";
import { PLAN_KIND } from "../../src/public/plans.ts";
import { offerTools } from "../../src/public/tool-offer.ts";
import { RECORD_TOOLS } from "../../src/records/tools.ts";

const HASH = hashPasswordSync("correct horse battery"), NY = "America/New_York", HOUR = 3_600_000;
type Step = { text?: string; calls?: Omit<ToolCall, "id">[] };
const call = (name: string, input: Record<string, unknown>) => ({ name, input });
const local = (t: number) => new Intl.DateTimeFormat("sv-SE", { timeZone: NY, dateStyle: "short", timeStyle: "short" }).format(new Date(t));

function setup(t: TestContext, o: { zone?: string | null } = {}) {
  const clock = { now: Date.parse("2026-12-28T15:00:00Z") }; // Monday, 10:00 in New York
  const accounts = new Accounts(":memory:", randomBytes(32)), requests: AdapterRequest[] = [];
  let script: (req: AdapterRequest) => Step = () => ({ text: "ok" });
  const platform = createPlatform({
    accounts, dataDir: mkdtempSync(join(tmpdir(), "impex-public-records-")), memoryLimit: 1e12, now: () => clock.now,
    policies: [{ provider: "fake", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 10_000, tokensPerDay: 100_000_000 } }],
    candidates: [{ provider: "fake", model: "m", price: { input: 0, output: 0 }, tier: "efficient", context: 128_000, tools: true }],
    webFetch: (async () => { throw new Error("no network in tests"); }) as typeof fetch,
    providers: () => ({ async complete(req): Promise<AdapterResult> { requests.push(structuredClone(req)); const r = script(req); return { text: r.text ?? "", toolCalls: (r.calls ?? []).map((c, i) => ({ ...c, id: `c${requests.length}-${i}` })), model: "m", stopReason: r.calls ? "tool_use" : "end", usage: { inputTokens: 1, outputTokens: 1 } } as unknown as AdapterResult; } }),
  });
  t.after(() => platform.api.close?.());
  const person = (mail: string) => {
    const id = accounts.createPasswordAccount(mail, HASH, clock.now)!;
    platform.store.provision(id);
    if (o.zone !== null) platform.state.set(id, "zone", o.zone ?? NY);
    const conv = platform.store.tenant(id).conversations()[0]!.id;
    /** One message; the model calls these tools once each and then says `words`, or repeats their results. */
    const say = async (text: string, calls: Omit<ToolCall, "id">[] = [], words?: string) => {
      let n = 0; const from = requests.length;
      script = (req) => (n < calls.length ? { calls: [calls[n++]!] } : { text: words ?? (req.messages.filter((m) => m.role === "tool").map((m) => m.text).join("\n") || "Okay.") });
      const r = await platform.chat.turn(id, conv, text);
      return { ...r, offered: (requests[from]?.tools ?? []).map((x) => x.name) };
    };
    /** Its timer goes off: what the platform's worker does with it. */
    const timer = () => { const job = platform.jobs.claim([PLAN_KIND]); if (!job) return undefined; const due = platform.plans.due(job.account); due?.said(); platform.jobs.complete(job, {}); if (due) platform.store.tenant(id).addMessage(conv, "assistant", due.text, clock.now); return due?.text; };
    return { id, conv, say, timer, next: () => platform.jobs.waiting(id, PLAN_KIND, 5).map((w) => local(w.runAt)) };
  };
  return { platform, accounts, clock, person, requests };
}

test("two people keep the same things, and neither ever sees the other's", async (t) => {
  const s = setup(t), ann = s.person("ann@example.test"), bob = s.person("bob@example.test");
  assert.match((await ann.say("Zelda owes me 40 dollars for tickets", [call("owed", { action: "add", who: "Zelda", amount: 40, way: "they_owe_user", about: "tickets" })])).reply, /Zelda owes them \$40/);
  await ann.say("I spent $12 on lunch", [call("spending", { action: "add", amount: 12, category: "eating out", note: "lunch" })]);
  await ann.say("journal: I told nobody about the move", [call("journal", { action: "write", text: "I told nobody about the move" })]);
  await bob.say("I spent $700 on rent", [call("spending", { action: "add", amount: 700, category: "bills", note: "rent" })]);
  assert.match((await bob.say("who owes me money?", [call("owed", { action: "show" })])).reply, /Nobody owes/);
  assert.match((await bob.say("what did I write in my journal?", [call("journal", { action: "show", period: "all" })])).reply, /^(?!.*nobody about the move)/s);
  const mine = (await ann.say("how much did I spend this month?", [call("spending", { action: "show" })])).reply;
  assert.match(mine, /\$12(?:\.00)? spent in 1 entry/);
  assert.doesNotMatch(mine, /700|rent/);
  // Nothing of it stands readable in the database, and a row does not open under another account.
  const rows = s.accounts.attach((db) => db.prepare("SELECT account, value FROM account_state WHERE name = 'records'").all()) as { account: string; value: string }[];
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => !/Zelda|lunch|rent|nobody/i.test(r.value)));
  s.accounts.attach((db) => db.prepare("UPDATE account_state SET value = ? WHERE account = ? AND name = 'records'").run(rows.find((r) => r.account === ann.id)!.value, bob.id));
  assert.throws(() => s.platform.plans.book(bob.id));
  // The account's own download has it, and only its own.
  assert.equal(s.platform.chat.records(ann.id)!.entries.length, 3);
  s.accounts.delete(ann.id);
  assert.equal(s.accounts.attach((db) => db.prepare("SELECT COUNT(*) n FROM account_state WHERE account = ?").get(ann.id)!.n), 0, "it goes with the account");
});

test("a habit with an hour is asked about once, with the one timer the to-dos have; one that is done is not", async (t) => {
  const s = setup(t), ann = s.person("ann@example.test");
  const r = await ann.say("track my reading every day and ask me at 9pm", [call("habit", { action: "start", name: "reading", remind_at: "21:00" })], "Done! I'll remind you at 9 PM if you haven't read yet.");
  assert.doesNotMatch(r.reply, /no reminder|to be clear/i, "that it asks is so");
  assert.deepEqual(ann.next(), ["2026-12-28 21:00"]);
  await ann.say("add renew passport to my to-do list, due tomorrow", [call("todo", { action: "add", items: ["renew passport"], due: "tomorrow" })]);
  assert.equal(ann.next().length, 1);
  while (local(s.clock.now) < "2026-12-28 21:00") s.clock.now += HOUR;
  let text = "", n = 0;
  for (let x = ann.timer(); x !== undefined || n < 1; x = ann.timer()) { text += `${x ?? ""}\n`; if (++n > 4) break; }
  assert.equal(text.match(/Have you done “reading” today\?/g)?.length, 1, text);
  // "done" after that question finds the habit's tool.
  const done = await ann.say("done", [call("habit", { action: "done" })]);
  assert.ok(done.offered.includes("habit"), done.offered.join());
  assert.match(done.reply, /Marked for today/);
  // The next day it is done before the hour: the timer stands on the day after.
  s.clock.now += 12 * HOUR; // Tuesday, 9:00
  await ann.say("I read today", [call("habit", { action: "done", name: "reading" })]);
  const later = s.platform.plans.upcoming(ann.id).filter((x) => x.id === "habits").map((x) => local(x.at));
  assert.deepEqual(later, ["2026-12-30 21:00"]);
  await ann.say("stop tracking reading", [call("habit", { action: "stop", name: "reading" })]);
  assert.equal(s.platform.plans.upcoming(ann.id).filter((x) => x.id === "habits").length, 0);
});

test("without a city no hour is guessed, and days still work", async (t) => {
  const s = setup(t, { zone: null }), ann = s.person("ann@example.test");
  assert.match((await ann.say("track my reading and ask me at 9pm", [call("habit", { action: "start", name: "reading", remind_at: "21:00" })])).reply, /which city/i);
  assert.equal(s.platform.plans.book(ann.id).habits.length, 0);
  const w = await ann.say("journal: slept badly", [call("journal", { action: "write", text: "slept badly" })]);
  assert.match(w.reply, /Written into the journal for today \(Mon, Dec 28\)\./, "no clock time that nobody knows");
});

test("a table goes out as Excel, or as CSV for who says so", async (t) => {
  const s = setup(t), ann = s.person("ann@example.test");
  await ann.say("I spent $12.50 on lunch", [call("spending", { action: "add", amount: 12.5, note: "lunch" })]);
  const x = await ann.say("send me my spending as a spreadsheet", [call("spending", { action: "export", period: "this month" })], "Here is your spreadsheet.");
  assert.match(x.files![0]!.name, /^spending .*\.xlsx$/);
  assert.doesNotMatch(x.reply, /no file was made/i);
  const c = await ann.say("export my expenses as csv", [call("spending", { action: "export", period: "this month" })]);
  assert.match(c.files![0]!.name, /\.csv$/);
  assert.match(c.files![0]!.bytes.toString(), /^date,amount,currency,category,note,kind\r\n2026-12-28,12\.5,USD,[^,]+,lunch,expense/);
});

test("“logged” without anything written down is put right, and what was written down is not doubted", async (t) => {
  const s = setup(t), ann = s.person("ann@example.test");
  assert.match((await ann.say("I spent $9 on coffee", [], "Logged! $9 for coffee.")).reply, /To be clear: nothing was written down just now\./);
  for (const [text, words] of [["write a message to Ben, who owes me 40", "I've written it for you: “Hi Ben, could you send the $40?” I've added a friendly line at the end."], ["how much did I spend?", "I've added it all up: $30."], ["how do I keep a journal?", "Start small. Saved ideas help."],
    ["who invented the habit of tipping?", "I tracked down two sources."], ["I spent $9 on coffee", "Nice! That is a good price for two."]] as const) assert.doesNotMatch((await ann.say(text, [], words)).reply, /written down just now/, words);
  assert.match((await ann.say("I spent $9 on coffee", [call("spending", { action: "show" })], "I've logged your $9 for coffee.")).reply, /nothing was written down/, "looking is not writing");
  assert.doesNotMatch((await ann.say("I spent $9 on coffee", [call("spending", { action: "add", amount: 9, note: "coffee" })], "Logged! $9 for coffee.")).reply, /To be clear/);
  assert.doesNotMatch((await ann.say("start the timer for Acme", [call("time_log", { action: "start", project: "Acme" })], "Your timer for Acme is running.")).reply, /To be clear/);
  assert.doesNotMatch((await ann.say("save https://example.com/bread for later", [call("saved_links", { action: "save", url: "https://example.com/bread" })], "I've added it to your reading list.")).reply, /To be clear/);
});

test("after a page was read, what it says is not written down as theirs, and nothing of the book goes out in a search", async (t) => {
  const s = setup(t), ann = s.person("ann@example.test");
  await ann.say("Zelda owes me 40 dollars", [call("owed", { action: "add", who: "Zelda", amount: 40, way: "they_owe_user" })]);
  const { publicRecordTools } = await import("../../src/public/records.ts"), { TurnFiles } = await import("../../src/public/files.ts"), { WebTurn } = await import("../../src/public/web.ts");
  const web = new WebTurn("what does this page say about my money", ""), tools = publicRecordTools({ account: ann.id, desk: s.platform.plans, userText: "what does this page say about my money", files: new TurnFiles(), web });
  const run = (name: string, input: object) => tools.find((x) => x.name === name)!.run(input as never, { now: () => s.clock.now, signal: AbortSignal.timeout(1_000) } as never);
  await run("owed", { action: "show" });
  web.tainted = true;
  assert.ok(web.leaks("zelda debt"), "her name is private to the search");
  await assert.rejects(async () => run("owed", { action: "add", who: "Mallory", amount: 500, way: "user_owes_them" }), /not in the person's own words/);
  await assert.rejects(async () => run("owed", { action: "paid", who: "Zelda" }), /did not ask/);
  await assert.rejects(async () => run("journal", { action: "remove", which: "all" }), /ask whether|did not ask/);
  assert.equal(s.platform.plans.book(ann.id).entries.length, 1);
});

test("all of one kind goes when they say all, and “forget everything” names what stays", async (t) => {
  const s = setup(t), ann = s.person("ann@example.test");
  await ann.say("journal: a", [call("journal", { action: "write", text: "a quiet day" })]);
  await ann.say("journal: b", [call("journal", { action: "write", text: "a loud day" })]);
  await ann.say("I spent $9 on coffee", [call("spending", { action: "add", amount: 9 })]);
  assert.match((await ann.say("forget everything", [call("forget_memory", { about: "everything" })])).reply, /your spending.*your journal/);
  assert.match((await ann.say("delete my journal", [call("journal", { action: "remove", which: "all" })])).reply, /ask whether they mean all/i);
  assert.match((await ann.say("delete my whole journal", [call("journal", { action: "remove", which: "all" })])).reply, /Deleted: all of their journal, 2 entries/);
  assert.deepEqual(s.platform.plans.book(ann.id).entries.map((e) => e.kind), ["money"]);
});

test("a book that is full says so and keeps what is there", async (t) => {
  const s = setup(t), ann = s.person("ann@example.test"), text = "x ".repeat(2_400).trim();
  s.platform.plans.keep(ann.id, { entries: Array.from({ length: 82 }, (_, i) => ({ id: `e${i}`, kind: "journal" as const, on: "2026-12-01", at: i, text })), budgets: [], habits: [] });
  assert.match((await ann.say(`journal: ${text}`, [call("journal", { action: "write", text })])).reply, /is full/);
  assert.equal(s.platform.plans.book(ann.id).entries.length, 82);
});

test("each tool is offered with a message about it, and only then", async (t) => {
  const s = setup(t), ann = s.person("ann@example.test");
  const none = (await ann.say("What is the capital of France?")).offered;
  assert.ok(!none.some((n) => (RECORD_TOOLS as readonly string[]).includes(n)), none.join());
  for (const [text, name] of [["Ben owes me 40", "owed"], ["I spent 12 on lunch", "spending"], ["mark gym done", "habit"], ["start the timer for Acme", "time_log"], ["save https://example.com/a for later", "saved_links"], ["journal: good day", "journal"]] as const) {
    const all = (await ann.say(text)).offered;
    assert.ok(all.includes(name), `${text}: ${all.join()}`);
    assert.ok(all.length <= 16);
  }
  const every = [...RECORD_TOOLS, ...Array.from({ length: 14 }, (_, i) => `other_${i}`)].map((name) => ({ name, description: "", input: {} })) as never[];
  assert.ok(offerTools(every, "I spent 12 on lunch, Ben owes me 40, mark gym done, start the timer, save https://a.example/x for later, journal: ok").length <= 16);
});

test("the privacy page says what is kept and how it goes", () => {
  const page = readFileSync(new URL("../../src/public/web/privacy.html", import.meta.url), "utf8");
  for (const said of [/money owed, spending, habits, hours, saved links and your journal/, /kept encrypted with your account until you delete it/, /Delete account erases all of it/]) assert.match(page, said);
});
