// E-2229 (GitHub 332): an email ordered for later goes out at its time, once, exactly as ordered, without a model. Mocked: models and mailbox.
import assert from "node:assert/strict";
import { test } from "node:test";
import { missingActionEvidence } from "../../src/brain/verifier.ts";
import { namesATime } from "../../src/email/later.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import { reminderWords } from "../../src/scheduler/words.ts";
import { fakeGmail } from "./fake-gmail.ts";
import { testApp } from "./helpers.ts";

process.env.IMPEX_TIMEZONE = "America/New_York";
const START = Date.parse("2026-12-28T17:00:00Z"), EIGHT = Date.parse("2026-12-29T13:00:00Z"); // Monday noon and Tuesday 8 AM in New York
const MAIL = { to: "dana@example.com", subject: "Agenda", body: "Hi Dana,\nhere is the agenda." };

/** IMPEX on `auto`, whose model sends `input`; `later` runs what is due at that moment. */
function setup(calls: object[], o: { fails?: string[]; mode?: string; answer?: string; two?: boolean } = {}) {
  const clock = { t: START }, g = fakeGmail(), fails = [...(o.fails ?? [])], told: string[] = [], asked: string[] = [];
  const inSent: string[] = [], send = g.gmail.send;
  g.gmail.send = async (m, s) => { const f = fails.shift(); if (f === "lost") { await send(m, s); inSent.push("x1"); throw new Error("Gmail send failed: fetch failed"); } if (f) throw new Error(f); return send(m, s); };
  g.gmail.listIds = async (q) => (q.startsWith("in:sent") ? inSent : []);
  const steps = [...calls.map((input, i) => ({ reply: "", stopReason: "tool_use" as const, toolCalls: [{ id: `c${i}`, name: "tool" in input ? String(input.tool) : "email_send", input: "tool" in input ? (input as unknown as { input: object }).input : input }] })), ...[1, 2, 3].map(() => ({ reply: o.answer ?? "It goes out tomorrow at 8 AM." }))];
  // After a look into his mailbox only the private model goes on.
  const t = testApp({ gemini: steps, groq: steps.slice(calls[0] && "tool" in calls[0] ? 1 : -3) }, { IMPEX_AUTONOMY: o.mode ?? "auto" }, { gmail: g.gmail, now: () => clock.t });
  if (o.two) { // a second account beside the main one, whose own address nobody has asked Gmail for yet
    t.app.vault.create("a long vault passphrase");
    t.app.mailAccounts.add("saunders", { clientId: "id", clientSecret: "secret", refreshToken: "token", scope: "gmail" }, "sales@saunders.test");
  }
  const deliver = async (_j: unknown, text: string) => { told.push(text); };
  return {
    ...t, g, clock, told, asked, jobs: () => t.app.schedule.list(),
    say: async (text: string) => (await t.app.orchestrator.handle(t.app.orchestrator.createSession(), text, { approve: async (r) => { asked.push(JSON.stringify(r.input)); return true; } })),
    later: async (at: number) => { clock.t = at; return runDueJobs(t.app, t.app.schedule, { deliver, signal: new AbortController().signal, now: () => clock.t }); },
    models: () => t.gemini.calls.length + t.groq.calls.length,
  };
}
const ORDER = "Email dana@example.com the agenda tomorrow at 8am.", AT = { ...MAIL, at: "2026-12-29T08:00" };

test("ordered for tomorrow at 8: nothing goes now, at 8 exactly that mail goes once and no model is asked", async () => {
  const s = setup([AT]);
  const r = await s.say(ORDER);
  assert.equal(s.g.calls.sent.length, 0);
  assert.match(r.text, /goes out tomorrow at 8/);
  const [job] = s.jobs();
  assert.equal(job!.nextRunAt, new Date(EIGHT).toISOString());
  assert.equal(reminderWords(job!), 'Email to dana@example.com, "Agenda"');
  await s.later(EIGHT - 60_000);
  assert.equal(s.g.calls.sent.length, 0);
  const before = s.models();
  await s.later(EIGHT);
  await s.later(EIGHT + 3_600_000);
  assert.deepEqual(s.g.calls.sent, [MAIL]);
  assert.equal(s.models(), before);
  assert.deepEqual(s.told, ['Sent: Email to dana@example.com, "Agenda", from michael@gmail.com.']);
  assert.equal(s.jobs().length, 0);
});

test("a mail that would go at once although he named a time is stopped, and goes when the model says that now is meant", async () => {
  const s = setup([MAIL, AT]);
  await s.say(ORDER);
  assert.equal(s.g.calls.sent.length, 0);
  assert.equal(s.jobs().length, 1);
  const now = setup([MAIL, { ...MAIL, at: "now" }]);
  await now.say("Email dana@example.com an invitation to dinner tomorrow at 8");
  assert.equal(now.g.calls.sent.length, 1);
  assert.equal(now.jobs().length, 0);
});

test("which orders name a time for the mail itself", () => {
  for (const w of ["Email dana@example.com the agenda tomorrow at 8am", "Send this to bob@example.com on Monday morning", "reply to her tonight at 8 so it arrives in her morning", "tomorrow at 8, email Dana the agenda",
    "in two hours send Bob the report", "send the invoice to Rita next week", "forward this to Kim at 5pm", "mail it to him later today", "email dana@x.com tomorrow saying we are open",
    "Email Bob the quote Friday morning", "send Rosa the recipe tonight after dinner", "email my accountant the receipts first thing Monday", "email Ben the plan at nine thirty", "send Sam the photos in a couple of hours",
    "email grandma happy birthday on the 14th", "send the invoice to Acme on 1/3 at 9", "Email Pat the contract. Not before Monday.", "yes, tomorrow at 8", "not yet, send it tomorrow", "wait until 8 and then email Dana the agenda",
    "schedule a mail to Pat for the 3rd at noon", "tell Pat tomorrow at 8 that the gate is open", "Write Omar that the car is ready. Send it on Saturday.", "send Ana the menu, but wait till 9", `Email Dana: ${"we have a lot to tell you. ".repeat(80)}Send it tomorrow at 8.`]) assert.ok(namesATime(w), w);
  for (const w of ["Email Dana that we meet tomorrow at 8", "email bob@x.com: see you tomorrow", "Send Bob the agenda for tomorrow", "send Dana the notes from Monday", "Email Rita about the meeting on Friday", "send it now",
    "reply to Kim and say I'm free on Monday", "write a poem about tomorrow", "What did I send yesterday?", "email her if she can come at 8",
    "email Dana I'm coming tomorrow", "email Kim the party is on Saturday", "email Leo that lunch is at noon", "send Dana tomorrow's schedule", "forward the 9 am report to Mia", "send Leo the menu for Friday night", "Email Pat the plan. We meet on Friday at 9.",
    "email Ana: the bus leaves at 8 tomorrow. Bring water.", "send Pat the quote, he needs it by Friday", "email Pat to pick me up at 5", "email Pat 3 photos", "email Dana the Friday numbers", "reply that Tuesday works"]) assert.equal(namesATime(w), undefined, w);
  const from = performance.now();
  for (const u of ["send ", "at 8 ", "in the ", "for ", "on monday ", "then ", ", ", "half past ", "in a couple of ", "until ", "1/", ". ", " ", "\n", "january 5 "]) for (const n of [150, 8_000]) namesATime(`send ${u.repeat(n)}`);
  assert.ok(performance.now() - from < 500);
});

test("on the ask level he is asked when he orders it, with the time, and not again when it goes", async () => {
  const s = setup([AT], { mode: "ask" });
  await s.say(ORDER);
  assert.equal(s.asked.length, 1);
  assert.match(s.asked[0]!, /2026-12-29T08:00/);
  await s.later(EIGHT);
  assert.equal(s.asked.length, 1);
  assert.equal(s.g.calls.sent.length, 1);
});

test("cancelled before its time, nothing goes; moved, it goes at the new time", async () => {
  const s = setup([AT]);
  await s.say(ORDER);
  s.app.schedule.move(s.jobs()[0]!.id, EIGHT + 7_200_000);
  await s.later(EIGHT + 60_000);
  assert.equal(s.g.calls.sent.length, 0);
  await s.later(EIGHT + 7_200_000);
  assert.equal(s.g.calls.sent.length, 1);
  const c = setup([AT]);
  await c.say(ORDER);
  c.app.schedule.cancel(c.jobs()[0]!.id);
  await c.later(EIGHT);
  assert.equal(c.g.calls.sent.length, 0);
});

test("called off or moved while the mailbox is slow: it does not go, and a moved one goes at its new time", async () => {
  for (const change of ["cancel", "move"] as const) {
    const s = setup([AT]);
    await s.say(ORDER);
    const id = s.jobs()[0]!.id, slow = s.g.gmail.profile;
    s.g.gmail.profile = async (signal) => { s.g.gmail.profile = slow; if (change === "cancel") s.app.schedule.cancel(id); else s.app.schedule.move(id, EIGHT + 7_200_000); return slow(signal); };
    await s.later(EIGHT);
    assert.equal(s.g.calls.sent.length, 0, change);
    assert.deepEqual(s.told, [], change);
    await s.later(EIGHT + 7_200_000);
    assert.equal(s.g.calls.sent.length, change === "cancel" ? 0 : 1, change);
    assert.equal(s.jobs().length, 0, change);
  }
});

test("called off when Gmail already has it: he is told that it went all the same", async () => {
  const s = setup([AT]);
  await s.say(ORDER);
  const id = s.jobs()[0]!.id, send = s.g.gmail.send;
  s.g.gmail.send = async (m, signal) => { assert.equal(s.app.schedule.cancel(id), true); return send(m, signal); };
  await s.later(EIGHT);
  assert.equal(s.g.calls.sent.length, 1);
  assert.match(s.told[0]!, /^Sent: .*too late to hold it back/);
});

test("sent earlier than planned on his word: at its time he hears when it went, and it does not go again", async () => {
  const s = setup([AT, { ...MAIL, at: "now" }]);
  await s.say(ORDER);
  await s.later(EIGHT);
  assert.equal(s.g.calls.sent.length, 1);
  assert.match(s.told[0]!, /^Sent: .* It went out Mon, Dec 28, 12:00.PM.* already\./);
});

test("a rule he set since then holds it, and he is told why with the text", async () => {
  const s = setup([AT]);
  await s.say(ORDER);
  s.app.directives.add({ said: "Don't send any email this week", actions: ["email"] });
  await s.later(EIGHT);
  assert.equal(s.g.calls.sent.length, 0);
  assert.equal(s.jobs().length, 0);
  assert.match(s.told[0]!, /^Not sent: Email to dana@example\.com, "Agenda"\. It is held, because it goes against your standing rule 1: [\s\S]*here is the agenda/);
});

test("while IMPEX is stopped it waits, and goes after the resume with a word about it", async () => {
  const s = setup([AT]);
  await s.say(ORDER);
  s.app.halt.halt("test", "test");
  await s.later(EIGHT);
  assert.equal(s.g.calls.sent.length, 0);
  assert.equal(s.jobs().length, 1);
  s.app.halt.resume("test");
  await s.later(EIGHT + 3_600_000);
  assert.equal(s.g.calls.sent.length, 1);
  assert.match(s.told[0]!, /later than planned/);
});

test("over twelve hours late it does not go by itself: he is asked, with the text", async () => {
  const s = setup([AT]);
  await s.say(ORDER);
  await s.later(EIGHT + 13 * 3_600_000);
  assert.equal(s.g.calls.sent.length, 0);
  assert.match(s.told[0]!, /Tell me if it should still go out[\s\S]*here is the agenda/);
  assert.equal(s.jobs().length, 0);
});

test("Gmail busy: tried again and sent; refused: told at once; never back: told after the last try", async () => {
  const busy = setup([AT], { fails: ["Gmail send failed: HTTP 429 slow down", "Gmail send failed: HTTP 429 slow down"] });
  await busy.say(ORDER);
  for (const min of [0, 2, 13]) await busy.later(EIGHT + min * 60_000);
  assert.equal(busy.g.calls.sent.length, 1);
  assert.equal(busy.told.length, 1);
  const no = setup([AT], { fails: ["Gmail send failed: HTTP 400 Invalid To header"] });
  await no.say(ORDER);
  await no.later(EIGHT);
  assert.match(no.told[0]!, /^Not sent: .*HTTP 400[\s\S]*here is the agenda/);
  assert.equal(no.jobs().length, 0);
  const down = setup([AT], { fails: Array(9).fill("Gmail send failed: HTTP 429 slow down") });
  await down.say(ORDER);
  for (let min = 0; min <= 120; min++) await down.later(EIGHT + min * 60_000);
  assert.equal(down.told.length, 1);
  assert.match(down.told[0]!, /^Not sent/);
  assert.equal(down.jobs().length, 0);
});

test("a send whose answer was lost is looked up in SENT and never goes twice, also when IMPEX comes back a day later", async () => {
  for (const back of [2 * 60_000, 26 * 3_600_000]) {
    const s = setup([AT], { fails: ["lost"] });
    await s.say(ORDER);
    await s.later(EIGHT);
    assert.equal(s.told.length, 0);
    await s.later(EIGHT + back);
    assert.equal(s.g.calls.sent.length, 1);
    assert.match(s.told[0]!, /^Sent: /);
    assert.equal(s.jobs().length, 0);
  }
});

test("a time that is over or unreadable sends nothing and schedules nothing; the same order twice is one mail", async () => {
  for (const at of ["2026-12-27T08:00", "when it suits", "2030-01-01T08:00"]) {
    const s = setup([{ ...MAIL, at }]);
    await s.say(ORDER);
    assert.equal(s.g.calls.sent.length + s.jobs().length, 0, at);
  }
  const twice = setup([AT, { ...AT, at: "2026-12-29T09:00" }]);
  await twice.say(ORDER);
  assert.equal(twice.jobs().length, 1);
});

test("a mail for later is no proof that one went out", () => {
  const step = [{ tool: "email_send", input: AT }];
  assert.equal(missingActionEvidence("I sent the email to dana@example.com.", step), true);
  assert.equal(missingActionEvidence("I've scheduled the email to dana@example.com for tomorrow at 8.", step), false);
  assert.equal(missingActionEvidence("I sent the email to dana@example.com.", [{ tool: "email_send", input: { ...MAIL, at: "now" } }]), false);
});

test("\"email me tomorrow at 9\": with \"me\" for the address, and with his own address after a look into the mailbox, it is kept for 9 (E-2319)", async () => {
  const said = "Email me tomorrow at 9 am: buy milk.", nine = { subject: "Buy milk", body: "Buy milk", at: "2026-12-29T09:00" };
  const look = { tool: "email_search", input: { query: "in:sent" } };
  for (const calls of [[{ to: "me", ...nine }], [look, { to: "me", ...nine }], [look, { to: "michael@gmail.com", ...nine }]]) {
    const s = setup(calls);
    await s.say(said);
    assert.deepEqual(s.jobs().map((j) => [j.nextRunAt, j.mail?.mail.to]), [["2026-12-29T14:00:00.000Z", "michael@gmail.com"]], JSON.stringify(calls));
    await s.later(Date.parse("2026-12-29T14:00:00Z"));
    assert.deepEqual(s.g.calls.sent.map((m) => m.to), ["michael@gmail.com"]);
  }
  const other = setup([look, { to: "eve@example.com", ...nine }]);
  await other.say(said);
  assert.equal(other.jobs().length, 0, "after outside text only to himself");
});

test("\"email me tomorrow at 9\": once the mail waits for its time he is told so, not that no reminder is set (E-2319)", async () => {
  const milk = { to: "michael@gmail.com", subject: "Buy milk", body: "Buy milk", at: "2026-12-29T09:00" };
  for (const said of ["Email me tomorrow at 9 am: buy milk.", "email me tomorrow at 9 to buy milk", "Remind me by email tomorrow at 9 to buy milk"]) for (const answer of ["It goes out tomorrow at 9 AM.", "I've scheduled the email for tomorrow at 9 AM."]) {
    const s = setup([milk], { answer }), r = await s.say(said);
    assert.equal(s.jobs().length, 1, said);
    assert.deepEqual([r.text, r.status, s.models()], [answer, "done", 2], said);
  }
  // Without a mail, with one that goes now, or with one to somebody else, nothing of his comes at nine.
  for (const [said, calls] of [["Email me tomorrow at 9 am: buy milk.", []], ["Remind me tomorrow at 9 to call Dana", [AT]], ["Text me tomorrow at 9: buy milk", [milk]]] as const) {
    assert.match((await setup([...calls], { answer: "Done, it comes tomorrow at 9 AM." }).say(said)).text, /That is not done: (?:no reminder is set|nothing was sent)/, said);
  }
});

test("a mail to \"me\" is asked about, written down and believed with his address, which the main account sends (E-2319)", async () => {
  const answer = "Email sent to michael@gmail.com.";
  for (const two of [false, true]) for (const mode of ["ask", "auto"]) {
    const s = setup([{ to: "me", subject: "Buy milk", body: "Buy milk" }], { answer, mode, two }), r = await s.say("Email me: buy milk");
    assert.deepEqual(s.g.calls.sent.map((m) => m.to), ["michael@gmail.com"]);
    assert.deepEqual([r.text, r.status, s.models()], [answer, "done", 2]);
    assert.equal((r.steps[0]!.input as { to: string }).to, "michael@gmail.com");
    assert.deepEqual(s.asked.map((q) => (JSON.parse(q) as { to: string }).to), mode === "ask" ? ["michael@gmail.com"] : []);
  }
});

test("\"to my own address\", \"to my inbox\": the address the model writes there is known as his, as with \"me\" (E-2319)", async () => {
  const look = { tool: "email_search", input: { query: "from:bob" } }, mail = { to: "michael@gmail.com", account: "main", subject: "Bob's invoice", body: "The invoice of Bob: 40 dollars." };
  for (const said of ["Forward Bob's last mail to my own address", "Send Bob's invoice to my inbox", "Find Bob's invoice and mail it to my gmail", "Email me the sum of Bob's last invoice"]) {
    const s = setup([look, mail], { two: true, answer: "Done." });
    await s.say(said);
    assert.deepEqual(s.g.calls.sent.map((m) => m.to), ["michael@gmail.com"], said);
  }
});
