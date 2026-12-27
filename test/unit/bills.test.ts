// E-2324 (GitHub 234): the list of what comes due, out of his mail. Mocked: the mailbox, the calendar and the models.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { groupsFor } from "../../src/brain/intent.ts";
import { askedFor } from "../../src/brain/initiative.ts";
import type { Mail } from "../../src/email/gmail.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { whatFor } from "../../src/shared/approval.ts";
import { fakeGmail } from "./fake-gmail.ts";
import { testApp } from "./helpers.ts";

process.env.IMPEX_TIMEZONE = "America/New_York";
const NOW = Date.parse("2026-12-28T17:00:00Z"), DAY = 86_400_000, CONED = "Con Edison <no-reply@coned.example>";
let n = 0;
const mail = (from: string, subject: string, text: string, daysAgo = 1, o: Partial<Mail> = {}): Mail => ({ id: `m${++n}`, threadId: `t${n}`, from, to: "michael@gmail.com", cc: "", subject, date: "", receivedAt: NOW - daysAgo * DAY, text, attachments: [], unread: true, labels: ["INBOX", "UNREAD"], ...o });
const BILL = () => mail(CONED, "Your electricity bill", "Your bill of $84.20 is due January 5, 2027.");

function setup(inbox: Mail[], o: { dataDir?: string; events?: object[]; autonomy?: string; groq?: FakeStep[] } = {}) {
  const clock = { t: NOW }, told: string[] = [], asked: string[] = [];
  const g = fakeGmail({ inbox }), changing = new Proxy(g.gmail, { get(t, k) { asked.push(String(k)); return Reflect.get(t, k); } });
  const fetch = (async () => Response.json({ items: o.events ?? [] })) as unknown as typeof globalThis.fetch;
  const t = testApp({ groq: o.groq ?? [] }, { IMPEX_AUTONOMY: o.autonomy ?? "auto", ...(o.dataDir ? { IMPEX_DATA_DIR: o.dataDir } : {}) }, { gmail: changing, now: () => clock.t, fetch } as never);
  const ctx = { signal: new AbortController().signal, now: () => clock.t, fetch };
  return {
    ...t, g, inbox, clock, told, asked,
    async run(name: string, input: object = {}, more: object = {}) { const out = await t.app.tools.get(name)!.run(input as never, { ...ctx, ...more } as never); return typeof out === "string" ? out : out.text; },
    at: (when: number) => { clock.t = when; return runDueJobs(t.app, t.app.schedule, { deliver: async (_j, text) => { told.push(text); }, signal: ctx.signal, now: () => clock.t }); },
  };
}
const idOf = (text: string, firm: string): string => new RegExp(`\\[(b_\\w+)\\][^\\n]*${firm}`).exec(text)![1]!;

test("one bill, with its day, its sum and where it comes from; nothing in the mailbox is touched", async () => {
  const s = setup([BILL(), mail("Bob Stone <bob@example.com>", "Rent", "Your half of the bill is due January 5, $84.20.")]);
  const out = await s.run("obligations");
  assert.match(out, /^Due in the next 14 days, by his emails:\n- \[b_\w+\] Jan 5 \(in 8 days\): Con Edison, bill, \$84\.20 \(email of Dec 27 from coned\.example\)$/);
  assert.deepEqual([s.g.calls.sent, s.g.calls.drafts, s.g.calls.markRead], [[], [], []]);
  assert.ok(!s.asked.some((k) => /send|draft|mark|modify/i.test(k)), s.asked.join());
  assert.equal(s.g.calls.read.length, 2);
  await s.run("obligations");
  assert.equal(s.g.calls.read.length, 2, "a mail is read once");
  const tool = s.app.tools.get("obligations")!;
  assert.deepEqual([tool.risk, tool.untrustedOutput, tool.privateOutput], ["read_only", true, true]);
});

test("sent twice it is one; a payment settles it; next month's bill of the same sum stays open", async () => {
  const s = setup([BILL(), mail(CONED, "Reminder: your bill", "Your bill of $84.20 is due Jan 5.", 0.5)]);
  assert.equal((await s.run("obligations")).match(/Con Edison/g)!.length, 1);
  s.inbox.push(mail(CONED, "Payment received", "Thank you for your payment of $84.20.", 0.1), mail(CONED, "Your electricity bill", "Your bill of $84.20 is due February 25, 2027.", 0));
  const open = await s.run("obligations", { within_days: 90 });
  assert.doesNotMatch(open, /Jan 5/);
  assert.match(open, /Feb 25/);
  assert.match(await s.run("obligations", { within_days: 90, include_done: true }), /Jan 5 .*looks paid, by a later email/);
});

test("the payment read before its bill, another sum, another firm", async () => {
  const s = setup([mail(CONED, "Payment received", "Thank you for your payment of $84.20.", 0)]);
  await s.run("obligations");
  s.inbox.push(BILL(), mail("Gas <billing@gas.example>", "Bill", "Your bill of $84.20 is due January 5, 2027."), mail(CONED, "Bill", "Your bill of $90.00 is due January 5, 2027."));
  const out = await s.run("obligations");
  assert.match(out, /Con Edison, bill, \$90\.00/);
  assert.match(out, /Gas, bill, \$84\.20/);
  assert.doesNotMatch(out, /Con Edison, bill, \$84\.20/);
});

test("a new bill that thanks for the last payment settles the old one and is listed", async () => {
  const s = setup([mail(CONED, "Your December bill", "Your bill of $84.20 is due Dec 20.", 20), mail(CONED, "Your January bill", "Payment received, thank you: $84.20. Amount due: $91.00. Due date: Jan 5, 2027.")]);
  const out = await s.run("obligations");
  assert.match(out, /Con Edison, bill, \$91\.00/);
  assert.doesNotMatch(out, /84\.20/);
});

const FIRM = (subject: string, text: string, ago: number, from = "Acme Gym <billing@acmegym.example>", o: Partial<Mail> = {}) => mail(from, subject, text, ago, o);
/** Each entry as "open 62.00", "paid 50.00", "off 9.00". */
const states = async (s: ReturnType<typeof setup>) => (await s.run("obligations", { within_days: 90, include_done: true })).split("\n").filter((l) => l.startsWith("- [")).map((l) => `${/looks paid/.test(l) ? "paid" : /cancelled/.test(l) ? "off" : "open"} ${/\$([\d.]+)/.exec(l)?.[1] ?? ""}`).sort();

test("every month's bill is one of its own, whatever number stands on it; two invoices of one day are two", async () => {
  for (const w of ["Account number: 4471-22.", "Invoice number 4471-22.", "Order #447122"]) {
    const s = setup([FIRM("Your December bill", `${w} Your bill of $50.00 is due December 15, 2026.`, 28), FIRM("Payment received", "Thank you for your payment of $50.00.", 14), FIRM("Your January bill", `${w} Your bill of $62.00 is due January 15, 2027.`, 1)]);
    assert.deepEqual(await states(s), ["open 62.00", "paid 50.00"], w);
  }
  assert.deepEqual(await states(setup([FIRM("Invoice #INV-1001", "Invoice #INV-1001 of $50.00 is due January 5, 2027.", 2), FIRM("Invoice #INV-1002", "Invoice #INV-1002 of $50.00 is due January 5, 2027.", 1)])), ["open 50.00", "open 50.00"]);
  assert.deepEqual(await states(setup([FIRM("Your January bill is ready", "Thank you for your payment of $50.00. Your new balance of $50.00 is due January 15, 2027.", 1)])), ["open 50.00"], "its own thanks do not pay it");
});

test("only the firm's own domain, and one that vouches for the mail, changes an entry", async () => {
  const bill = () => FIRM("Your bill", "Your bill #A-77 of $50.00 is due January 5, 2027.", 3), other = "Acme Gym <no-reply@other-place.example>", forged = { authResults: "mx.example; dmarc=fail" };
  assert.deepEqual(await states(setup([bill(), FIRM("Payment received", "Thank you for your payment of $50.00.", 1, other)])), ["open 50.00"]);
  assert.deepEqual(await states(setup([bill(), FIRM("Payment received", "Thank you for your payment of $50.00.", 1, undefined, forged)])), ["open 50.00"]);
  assert.ok((await states(setup([bill(), FIRM("Your bill", "Your bill #A-77 of $1.00 is due February 25, 2027.", 1, undefined, forged)]))).includes("open 50.00"));
  const renewal = () => FIRM("Renewal", "Your membership renews on January 5, 2027 for $50.00.", 3);
  assert.deepEqual(await states(setup([renewal(), FIRM("Your membership has been cancelled", "It is cancelled.", 1, other)])), ["open 50.00"]);
  assert.deepEqual(await states(setup([renewal(), FIRM("Your membership has been cancelled", "It is cancelled.", 1)])), ["off 50.00"]);
});

test("after reading mail a question or a denial of his is no order", async () => {
  for (const [said, as, does] of [
    ["did I pay the acme bill?", "paid", false], ["which bills do I have to pay this week?", "paid", false], ["I haven't paid the acme bill yet", "paid", false], ["don't let me forget the acme bill", "set_aside", false], ["what do I owe? don't forget the gym bill", "ignore_sender", false], ["when is that bill due next?", "later", false],
    ["can you mark the acme bill as paid?", "paid", true], ["I paid the gym bill", "paid", true], ["what do I owe? the acme bill is paid.", "paid", true], ["please snooze the acme bill", "later", true], ["ignore the acme bill", "set_aside", true], ["stop showing me the acme bill", "set_aside", true],
  ] as const) {
    const s = setup([FIRM("Your bill", "Your bill of $50.00 is due January 5, 2027.", 3)]);
    await s.run("obligations");
    assert.equal(await s.run("obligation_set", { as, which: ["acme"] }, { tainted: true, said }).then(() => true, () => false), does, `${said} / ${as}`);
  }
});

test("days, kinds and order; what is unsure stands apart", async () => {
  const s = setup([BILL(), mail("Namely <no-reply@namely.example>", "Renewal", "impex.example will auto-renew on Dec 31 for $12.00."), mail("Shop <shipping@shop.example>", "Shipped", "Estimated delivery: Dec 30. Order #112-4455"),
    mail(`Norton <norton.billing77@${"gmail"}.com>`, "Invoice", "Your renewal of $499.99 will be charged on Dec 30.")]);
  const out = await s.run("obligations", { within_days: 7 });
  assert.match(out, /Dec 30 \(in 2 days\): Shop, arrives, no\. 112-4455[^\n]*\n[^\n]*Dec 31 \(in 3 days\): Namely, renews, \$12\.00, paid automatically/);
  assert.doesNotMatch(out, /Con Edison/);
  assert.match(out, /\n\nMaybe:\n[^\n]*Norton[^\n]*from gmail\.com\); maybe: it came from a private address/);
  assert.match(await s.run("obligations", { kind: "bill" }), /Con Edison/);
});

test("paid, put off, set aside and never again outlive a restart", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-bills-"));
  const box = [BILL(), mail("Gym <billing@gym.example>", "Renewal", "Your membership renews on Jan 3 for $30.00."), mail("Water <billing@water.example>", "Bill", "Your bill of $20.00 is due Jan 4."), mail("Box <billing@box.example>", "Bill", "Your bill of $9.00 is due Jan 6.")];
  const s = setup(box, { dataDir: dir }), out = await s.run("obligations");
  assert.match(await s.run("obligation_set", { as: "paid", which: [idOf(out, "Water")] }), /^Water \$20\.00: marked as paid in this list\.$/);
  await s.run("obligation_set", { as: "set_aside", which: ["the gym renewal"] });
  await s.run("obligation_set", { as: "later", which: ["Con Edison"], days: 3 });
  await s.run("obligation_set", { as: "ignore_sender", which: ["Box"] });
  const again = setup([...box, mail("Box <billing@box.example>", "Bill", "Your bill of $9.00 is due Jan 9.", 0)], { dataDir: dir });
  assert.match(await again.run("obligations"), /^Nothing due in the next 14 days/);
  again.clock.t = NOW + 3 * DAY;
  assert.match(await again.run("obligations"), /Con Edison/);
  await assert.rejects(again.run("obligation_set", { as: "paid", which: ["the landlord"] }), /Nothing in the list/);
});

test("after reading mail only his own words change the list", async () => {
  const s = setup([BILL()]);
  await s.run("obligations");
  await assert.rejects(s.run("obligation_set", { as: "paid", which: ["Con Edison"] }, { tainted: true }), /only when Michael names it himself/);
  await assert.rejects(s.run("obligation_set", { as: "paid", which: ["Con Edison"] }, { tainted: true, said: "what bills do I have?" }), /names it himself/);
  assert.match(await s.run("obligation_set", { as: "paid", which: ["Con Edison"] }, { tainted: true, said: "mark the con edison bill paid" }), /marked as paid/);
});

test("an appointment that stands in his calendar already is said to", async () => {
  const s = setup([mail("Smile Dental <office@smile.example>", "Appointment confirmation", "Your appointment is on Friday, January 8 at 9:30 AM.")], { events: [{ id: "e1", summary: "Teeth", start: { dateTime: "2027-01-08T09:30:00-05:00" }, end: { dateTime: "2027-01-08T10:00:00-05:00" } }] });
  assert.match(await s.run("obligations"), /Jan 8, 9:30 AM \(in 11 days\): Smile Dental, appointment .*already on his calendar as "Teeth"/);
});

test("reminders: off until he asks, once for each, and off again; the summary of the day names what is near", async () => {
  const s = setup([BILL(), mail("Water <billing@water.example>", "Bill", "Your bill of $20.00 is due Dec 29.")]);
  assert.equal(s.app.schedule.list().length, 0);
  assert.match(await s.run("obligation_set", { as: "reminders_on", days: 3 }), /^On: every day at 9:00 AM/);
  await s.at(Date.parse("2026-12-29T14:00:30Z"));
  await s.at(Date.parse("2026-12-30T14:00:30Z"));
  assert.deepEqual(s.told.map((t) => t.replace(/ \(email.*$/gm, "")), ["Due soon, by your emails:\n- Dec 29 (today): Water, bill, $20.00"]);
  await s.at(Date.parse("2027-01-02T14:00:30Z"));
  assert.match(s.told[1]!, /Jan 5 \(in 3 days\): Con Edison/);
  assert.equal(s.told.length, 2);
  assert.match(await s.run("obligation_set", { as: "reminders_off" }), /are off/);
  s.clock.t = Date.parse("2027-01-04T14:00:30Z");
  assert.match(s.app.bills.today().join(), /Jan 5 \(tomorrow\): Con Edison, bill, \$84\.20/);
});

test("many mails: the rest is read by the next look, and that is said", async () => {
  const s = setup(Array.from({ length: 70 }, (_, i) => mail(`Firm${i} <billing@firm${i}.example>`, "Bill", `Your bill of $${i + 1}.00 is due Jan 5.`)));
  assert.match(await s.run("obligations"), /10 more emails were not read yet/);
  assert.doesNotMatch(await s.run("obligations"), /not read yet/);
});

test("his words bring the tools, and count as asking for the reminders", () => {
  const groups = ["schedule", "email", "bills"].map((name) => ({ name, description: "", tools: [] }));
  for (const w of ["what's due this week?", "what bills do I have", "when does my subscription renew", "did I pay the electric bill?", "mark the water bill paid", "what do I owe", "any packages coming", "my packages"]) assert.ok(groupsFor(w, groups).includes("bills"), w);
  for (const w of ["remind me tomorrow to call Bob", "write a poem", "email Dana the quote"]) assert.ok(!groupsFor(w, groups).includes("bills"), w);
  for (const w of ["remind me 3 days before bills are due", "brief me 15 minutes before every meeting"]) assert.ok(askedFor("schedule", [w]), w);
});

test("the question before a change says which bill and what would happen to it, not an id", async () => {
  const questions: string[] = [], calls = (id: string, name: string, input: object): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
  const s = setup([FIRM("Your bill", "Your bill of $50.00 is due January 5, 2027.", 3)], { autonomy: "ask", groq: [calls("1", "obligations", {}), calls("2", "obligation_set", { as: "paid", which: ["acme"] }), { reply: "Okay, I left it." }, { reply: "Okay, I left it." }] });
  await s.app.orchestrator.handle(s.app.orchestrator.createSession(), "what bills are due? I paid the gym bill", { approve: async (r) => (questions.push(whatFor(r)), false) });
  assert.deepEqual(questions, ["OK to change your list of bills (mark as paid: Acme Gym $50.00 due 2027-01-05)?"]);
  const id = idOf(await s.run("obligations"), "Acme"), tool = s.app.tools.get("obligation_set")!;
  const says = (input: object) => whatFor({ tool: "obligation_set", input, risk: "reversible", reason: "", named: tool.inHisWords!(input as never) });
  assert.match(says({ as: "paid", which: [id] }), /\(mark as paid: Acme Gym \$50\.00 due 2027-01-05\)/);
  assert.equal(says({ as: "ignore_sender", which: ["acme"] }), "OK to change your list of bills (list nothing from this firm any more: Acme Gym $50.00 due 2027-01-05)?");
  assert.equal(says({ as: "later", which: ["no such firm"], days: 5 }), "OK to change your list of bills (put off for 5 days: no such firm)?");
  assert.equal(says({ as: "reminders_on" }), "OK to change your list of bills (remind you each day at 9:00 AM of what comes due within 3 days)?");
});
