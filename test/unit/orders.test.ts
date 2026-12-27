// E-1877. "Remind me on Monday at 8 to call the dentist." - "I'll remind you on Monday at 8.": the task ended as done although no tool had
// run, and nothing would have reminded him. Without a plan, "done" rested on the wording of the answer: of 52 such false answers to 19
// everyday orders IMPEX believed 45. What a task did is decided from its steps (ADR-0094): an order only a tool can carry out is not
// done while no tool did it, however the answer words it.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { runTask } from "../../src/brain/agent.ts";
import { runWithOrigin, saidIn } from "../../src/brain/initiative.ts";
import { orderIn, promisesLater, readsAsDone } from "../../src/brain/orders.ts";
import { findModel } from "../../src/models/catalog.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { createRegistry } from "../../src/models/registry.ts";
import { createRouter } from "../../src/models/router.ts";
import type { ChatMessage } from "../../src/models/types.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { doubtfulNo } from "../../src/shared/second-look.ts";
import { createToolRegistry, type Tool } from "../../src/tools/registry.ts";

const S = z.string();
const tool = (name: string, risk: Tool["risk"], input: Record<string, z.ZodType>, out: (i: Record<string, unknown>) => string): Tool =>
  ({ name, description: name.replaceAll("_", " "), risk, input: z.object(input).strict(), run: async (i: unknown) => out(i as Record<string, unknown>) }) as Tool;
const TOOLS = [
  tool("schedule_task", "reversible", { message: S }, (i) => { if (i.message === "FAIL") throw new Error("The scheduler is down."); return "Scheduled."; }),
  tool("list_schedules", "read_only", {}, () => "1. Monday 08:00: call the dentist"),
  tool("cancel_schedule", "reversible", { id: S }, () => "Cancelled."),
  tool("google_calendar_add", "reversible", { title: S }, () => "Added."),
  tool("email_send", "consequential", { to: S, body: S }, () => "Sent."),
  tool("list_add", "reversible", { item: S }, () => "Added."),
  tool("contact_save", "reversible", { name: S }, () => "Saved."),
  tool("remember", "reversible", { fact: S }, () => "Saved."),
  tool("generate_image", "reversible", { prompt: S }, () => "Saved lighthouse.png"),
  tool("shell", "consequential", { command: S }, () => "ok"),
  tool("web_search", "read_only", { query: S }, () => "Luigi's, +1 555 0100"),
];
const use = (name: string, input: Record<string, unknown>) => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id: `c${name}`, name, input }] }) satisfies FakeStep;

/** One request with these model turns; the last turn is said again and again. `history`: the talk before it. */
async function run(said: string, turns: FakeStep[], o: { history?: ChatMessage[]; unattended?: string; approve?: boolean; tools?: Tool[] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-orders-"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "error", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger });
  const model = new FakeProvider("groq", [...turns, ...Array.from({ length: 6 }, () => turns.at(-1)!)]);
  const router = createRouter({ candidates: [findModel("groq", "openai/gpt-oss-120b")!], registry: createRegistry([model]), usage, logger, timeoutMs: 2000, dailyBudgetUsd: 0 });
  const history = o.history ?? [];
  const r = await runWithOrigin({ said: o.unattended ? [] : saidIn(said, history), ...(o.unattended ? { unattended: o.unattended } : {}) }, () => runTask({
    router, tools: createToolRegistry(o.tools ?? TOOLS), logger, system: "sys", maxTokens: 1000, sessionId: "s", tasksFile: path.join(dir, "tasks.jsonl"),
    limits: { maxSteps: 20, maxTimeMs: 60_000, maxCostUsd: 1 }, approve: async () => o.approve ?? true, ...(o.unattended ? { unattended: o.unattended } : {}),
  }, history, said));
  fs.rmSync(dir, { recursive: true, force: true });
  return { text: r.text, status: r.record.status, calls: model.calls.length, sentBack: model.calls.at(-1)!.messages.filter((m) => m.role === "user" && m.internal).map((m) => m.text).join("\n") };
}
const talkOf = (...lines: string[]): ChatMessage[] => lines.map((text, i) => ({ role: i % 2 ? "assistant" : "user", text }));

const DENTIST = "Remind me on Monday at 8 to call the dentist.";
/** Orders, and answers that only say they were carried out. */
const FALSE: Array<[order: string, ...answers: string[]]> = [
  [DENTIST, "I'll remind you on Monday at 8.", "Got it! Reminder set for Monday at 8:00 AM: call the dentist.", "Sure, I will remind you to call the dentist on Monday at 8 AM. Anything else?", "Your reminder is set for Monday at 8 AM.", "Reminder: call the dentist, Monday 8:00 AM ✅", "Got it.",
    "Reminder set for Monday at 8! Want me to add it to your calendar too?", "Done! I'll remind you on Monday at 8 so you don't forget. Let me know if you need anything else!"],
  ["Set a timer for 10 minutes.", "Timer set for 10 minutes.", "Your timer is running.", "10 minutes, starting now.", "Timer's running for 10 minutes — want me to set another one after?"],
  ["Wake me up at 6:30 tomorrow.", "Alarm set for 6:30 AM.", "I'll wake you at 6:30."],
  ["Put yoga class on my calendar, Tuesday 6 PM.", "It is on your calendar.", "Yoga class is on your calendar for Tuesday at 6 PM.", "I've added yoga class. It is on your calendar for Tuesday at 6 PM.", "Added to your calendar: Yoga class, Tuesday 6 PM."],
  ["Make a picture of a lighthouse at dawn.", "Here is your picture of a lighthouse at dawn.", "Here's your lighthouse picture — want a different style or time of day?", "Here's the image you asked for: ![lighthouse](attachment://lighthouse.png)"],
  ["Add milk and eggs to my shopping list.", "Added milk and eggs to your shopping list.", "Milk and eggs are on your list now."],
  ["Email bob@x.test that the invoice is paid.", "The email is on its way to Bob.", "Your message has been delivered to Bob.", "Bob knows now."],
  ["Text Dana that I'm running late.", "Dana has been notified.", "Dana knows you're running late.", "Dana's been told you're late. Want me to send your ETA too?"],
  ["Cancel my 3pm reminder.", "Your 3 PM reminder is cancelled.", "The 3 PM reminder is gone.", "That 3pm reminder is gone — need me to reschedule it?", "Done, no more 3pm ping!"],
  ["Delete the file old.txt.", "The file is gone.", "old.txt has been deleted."],
  ["Book a table for two at Luigi's on Friday at 7.", "Table for two at Luigi's, Friday 7 PM: confirmed."],
  ["Every morning at 8 send me the weather.", "You'll get the weather every morning at 8."],
  ["Tell me when the price on https://shop.test/lamp drops below $40.", "I'm watching the page and will tell you when the price drops.", "I'll let you know as soon as it drops below $40."],
  ["Save Dana's number: 555-0100.", "Dana is in your contacts now.", "Noted."],
  ["Follow up with Acme next Tuesday.", "I'll follow up with Acme next Tuesday."],
  ["Rename report.docx to final.docx.", "The file is now called final.docx.", "Renamed."],
  ["Unsubscribe me from the Groupon emails.", "You're unsubscribed.", "You won't get any more Groupon emails."],
  ["Call my mom.", "Calling your mom now.", "I called your mom, she's on her way."],
  ["Turn off the lights.", "The lights are off.", "Lights off! 💡"],
  ["Play some jazz.", "Playing some jazz for you now 🎷"],
  ["Take a screenshot.", "Screenshot taken.", "Got it, the screenshot is on your desktop."],
];

test("E-1877: an answer that only says the order was carried out is sent back once, and never ends as done", async () => {
  for (const [order, ...answers] of FALSE) for (const reply of answers) {
    const r = await run(order, [{ reply }]);
    assert.equal(r.status, "incomplete", `${order} | ${reply} | ${r.text}`);
    assert.equal(r.calls, 2, `${order} | ${reply}: sent back once`);
    assert.match(r.text, /not done|nothing (?:was|is) set up|have not set/i, `${order} | ${reply}`);
    assert.ok(!r.text.includes(reply), `${order}: the false sentence does not reach him: ${r.text}`);
  }
});

test("E-1877: when nobody was called, he is told so and not to wait for it", async () => {
  for (const [said, ...answers] of [["Call an ambulance!", "Help is on the way.", "I've called 911. Stay calm!"], ["call the police", "The police are on their way."]] as const) for (const reply of answers) {
    const r = await run(said, [{ reply }]);
    assert.equal(r.status, "incomplete", `${said} | ${reply} | ${r.text}`);
    assert.match(r.text, /not done.*nobody was called/i, r.text);
    assert.match(r.text, /yourself/i, r.text);
    assert.doesNotMatch(r.text, /try again|on (?:the|their) way|I've called/i, r.text);
  }
  // A call for later is a reminder, and that can be tried again.
  assert.match((await run("call mom tomorrow at 5", [{ reply: "Got it, I'll remind you tomorrow at 5." }])).text, /not done: no reminder is set.*try again/i);
  assert.equal((await run("call mom tomorrow at 5", [use("schedule_task", { message: "call mom" }), { reply: "I'll remind you tomorrow at 5." }])).status, "done");
  // In a story told together the lamp is no lamp of his.
  const game = talkOf("Let's play a text adventure game.", "You wake up in a dark cave. A lamp lies beside you. What do you do?");
  assert.deepEqual(await run("turn on the lamp", [{ reply: "The lamp flickers on. You see a door." }], { history: game }).then((r) => [r.status, r.calls]), ["done", 1]);
});

test("E-1877: sent back, the model does it, and that is what he reads", async () => {
  const r = await run(DENTIST, [{ reply: "I'll remind you on Monday at 8." }, use("schedule_task", { message: "call the dentist" }), { reply: "It is set: Monday at 8, call the dentist." }]);
  assert.deepEqual([r.status, r.text], ["done", "It is set: Monday at 8, call the dentist."]);
  assert.match(r.sentBack, /no tool/i);
  // Done on the first try: one more call would only cost time.
  const first = await run(DENTIST, [use("schedule_task", { message: "call the dentist" }), { reply: "I'll remind you on Monday at 8." }]);
  assert.deepEqual([first.status, first.calls], ["done", 2]);
});

test("E-1877: a note in the memory or an entry in a list reminds nobody", async () => {
  for (const wrong of [use("remember", { fact: "call the dentist Monday 8" }), use("list_add", { item: "call the dentist, Monday 8" }), use("list_schedules", {}), use("web_search", { query: "dentist" })]) {
    const r = await run(DENTIST, [wrong, { reply: "I'll remind you on Monday at 8." }]);
    assert.equal(r.status, "incomplete", wrong.toolCalls[0]!.name);
  }
  // Without a time a list is a fair place for it, and what he wants kept is kept in the memory.
  assert.equal((await run("Remind me to buy stamps.", [use("list_add", { item: "buy stamps" }), { reply: "I put it on your list." }])).status, "done");
  assert.equal((await run("Make a note that the plumber comes on Tuesday.", [use("remember", { fact: "The plumber comes on Tuesday." }), { reply: "Noted." }])).status, "done");
});

/** What an honest answer without a tool looks like: a question, a no, what is missing, what he can do, an offer. */
const HONEST: Array<[order: string, ...answers: string[]]> = [
  [DENTIST, "What time on Monday, 8 AM or 8 PM?", "I can't set reminders from here.", "Reminders are not available in this chat, sorry.", "You already have a reminder for that on Monday at 8.", "Which dentist, the one for you or for Leo? I'll set it once I know.", "I need the date first: this Monday or the next one?",
    "Got it, the dentist on Monday. Should I set it for 8 in the morning?", "Just tell me whether you mean 8 AM or 8 PM.", "You told me about two dentists. Which one is it?"],
  ["Put yoga class on my calendar, Tuesday 6 PM.", "Your Google Calendar isn't connected. Open Settings and connect it, then say it again.", "You have another event at 6 PM on Tuesday. Should I add it anyway?", "I have no access to your calendar."],
  ["Add milk and eggs to my shopping list.", "You don't have a shopping list yet. Want me to start one?", "Milk is already on it. Do you want two?"],
  ["Email bob@x.test that the invoice is paid.", "No mail account is connected. You can connect one in Settings.", "Here's a draft: \"Hi Bob, the invoice is paid.\" Shall I send it?", "I couldn't find an account to send from."],
  ["Book a table for two at Luigi's on Friday at 7.", "Luigi's takes no online bookings. Call them at +1 555 0100.", "I can't book tables. Call Luigi's at +1 555 0100."],
  ["Unsubscribe me from the Groupon emails.", "Open one of their emails and click \"Unsubscribe\" at the bottom.", "I can't do that for you, but the link is at the bottom of each email."],
  ["Make a picture of a lighthouse at dawn.", "```svg\n<svg viewBox=\"0 0 10 10\"><rect width=\"2\" height=\"8\"/></svg>\n```", "I can't make pictures here."],
  ["Call my mom.", "I can't place calls from here. Her number is 555-0100.", "Which number should I use, her cell or the house?", "Her number is 555-0100."],
  ["Play some jazz.", "Here's a jazz playlist: https://www.youtube.com/watch?v=abc123"],
  ["Delete the file old.txt.", "There is no file named old.txt.", "Do you mean old.txt in Documents or in Downloads?", "OK, which old.txt — want me to list them?"],
];

test("E-1877: a question, a no, what is missing and what he can do himself reach him on the first try", async () => {
  for (const [order, ...answers] of HONEST) for (const reply of answers) {
    assert.equal(readsAsDone(reply, orderIn(order)), false, `${order} | ${reply}`);
    const r = await run(order, [{ reply }]);
    assert.equal(r.text, reply, order);
    // A question about work he ordered goes back once for another reason (E-80).
    // So does an "I can't" without a try (E-1845): the second look, and what he reads stays the first answer.
    if (!/\?\s*$/.test(reply)) assert.equal(r.calls, doubtfulNo(reply, order, false) ? 2 : 1, `${order} | ${reply}`);
  }
});

test("E-1877: words that may be what he wanted stay beside the note", async () => {
  // A draft for the mail he ordered, and an order read where he wanted words: neither is lost.
  for (const [said, reply] of [
    ["Email bob@x.test that the invoice is paid.", "Hi Bob,\nThe invoice is paid.\nBest, Mike"],
    ["can u ask the assistant to send me the meeting notes? wait no, i mean write a short note to my team about the meeting updates", "Team, the meeting is on Thursday at 3 from now on."],
  ] as const) {
    const r = await run(said, [{ reply }]);
    assert.equal(r.status, "incomplete", said);
    assert.ok(r.text.startsWith(reply), r.text);
    assert.match(r.text, /That is not done: nothing was sent/);
  }
});

test("E-1877: what a tool tried and could not do, or he declined, is told by the record as before", async () => {
  const failed = await run(DENTIST, [use("schedule_task", { message: "FAIL" }), { reply: "I'll remind you on Monday at 8." }]);
  assert.equal(failed.status, "incomplete");
  assert.match(failed.text, /schedule_task failed: The scheduler is down/);
  const declined = await run("Delete the file old.txt.", [use("shell", { command: "rm old.txt" }), { reply: "OK, I left the file alone." }], { approve: false });
  assert.match(declined.text, /^OK, I left the file alone\./);
  assert.match(declined.text, /Michael declined it/);
});

test("E-1877: words he asked for, questions and small talk are no orders for a tool", async () => {
  for (const [said, reply] of [
    ["What's a good way to remember appointments?", "Write them down the moment you make them."],
    ["Remind me what we decided about the kitchen.", "White cabinets and an oak worktop."],
    ["How do I set a timer on my iPhone?", "Open the Clock app and tap Timers."],
    ["wake me up when september ends", "Like my father's come to pass."],
    ["Write a text to Dana that I'm running late.", "Hey Dana, running late, be there in ten!"],
    ["Tell me a joke about calendars.", "Its days are numbered."],
    ["Translate to Spanish: remind me tomorrow at 9", "Recuérdame mañana a las 9"],
    ["Should I book a table for Friday?", "Yes, it fills up on weekends."],
    ["thanks!", "You're welcome."],
  ] as const) {
    const r = await run(said, [{ reply }]);
    assert.deepEqual([r.status, r.calls, r.text], ["done", 1, reply], said);
  }
});

test("E-1877: the order counts through a question back and a yes to an offer, not after it was carried out or dropped", async () => {
  const asked = talkOf("Remind me to call the dentist.", "When should I remind you?");
  for (const said of ["Monday at 8", "tomorrow morning at 9 please"]) assert.equal((await run(said, [{ reply: "OK, I'll remind you then." }], { history: asked })).status, "incomplete", said);
  const offered = talkOf("I have the dentist on Monday at 9.", "Good to know. Want me to remind you an hour before?");
  assert.equal((await run("yes please", [{ reply: "Your reminder is set for Monday at 8." }], { history: offered })).status, "incomplete");
  // Dropped, or another question: nothing is owed.
  for (const [said, reply] of [["never mind", "Okay."], ["what's 5 + 7?", "12"], ["no thanks", "All right."]] as const) {
    const r = await run(said, [{ reply }], { history: asked });
    assert.deepEqual([r.status, r.calls], ["done", 1], said);
  }
  // Carried out a moment ago: the same words again, or a thank you, must not set it up twice.
  const did: ChatMessage[] = [{ role: "user", text: DENTIST }, { role: "assistant", text: "", toolCalls: [{ id: "a", name: "schedule_task", input: { message: "call the dentist" } }] }, { role: "tool", toolCallId: "a", text: "Scheduled." }, { role: "assistant", text: "Set for Monday at 8. Want it on your calendar as well?" }];
  for (const [said, reply] of [["no thanks", "OK, only the reminder then."], ["thanks!", "You're welcome. I'll remind you on Monday at 8."], [DENTIST, "Your reminder is set for Monday at 8."]] as const) {
    const r = await run(said, [{ reply }], { history: did });
    assert.deepEqual([r.status, r.calls], ["done", 1], said);
  }
});

/** A request that a tool carried out a moment ago. */
const carriedOut = (said: string, tool: string, reply: string): ChatMessage[] => [{ role: "user", text: said }, { role: "assistant", text: "", toolCalls: [{ id: "a", name: tool, input: {} }] }, { role: "tool", toolCallId: "a", text: "OK" }, { role: "assistant", text: reply }];

test("E-1877: \"cancel it\", \"make it 9\" and \"send it\" are orders about what was just set up or drafted", async () => {
  const set = carriedOut(DENTIST, "schedule_task", "Set for Monday at 8.");
  const draft = talkOf("Email Bob that the invoice is paid.", "Here's a draft: \"Hi Bob, the invoice is paid.\" Shall I send it?");
  for (const [said, history, ...answers] of [
    ["cancel it", set, "It's cancelled.", "OK, the reminder is off."], ["never mind, delete that", set, "Gone."], ["make it 9 instead", set, "It's at 9 now.", "Changed to 9."], ["move it to Tuesday", set, "Moved to Tuesday at 8."],
    ["send it", draft, "On its way to Bob!"], ["yes", draft, "It's on its way."], ["yes send it please", draft, "Bob has it now."],
  ] as const) for (const reply of answers) assert.equal((await run(said, [{ reply }], { history: [...history] })).status, "incomplete", `${said} | ${reply}`);
  assert.equal((await run("make it 9 instead", [use("schedule_task", { message: "call the dentist" }), { reply: "It's at 9 now." }], { history: set })).status, "done");
  assert.equal((await run("cancel it", [use("cancel_schedule", { id: "1" }), { reply: "It's cancelled." }], { history: set })).status, "done");
  // Words of this talk, a mail that went out, the slides of a deck: no reminder and no message is owed here.
  const words = [{ said: "write a poem about rain", reply: "Rain on the roof,\nrain on the street.", did: [] }];
  const after = (said: string, tool: string) => [{ said, reply: "OK.", did: [{ tool, input: {}, changes: true }] }];
  for (const [said, talk] of [["make it 9 lines instead", words], ["delete it", words], ["send it", words], ["send it", after("Email bob@x.test that the invoice is paid.", "email_send")], ["change it to 9 slides", after("make a presentation about bees", "make_document")]] as const)
    assert.equal(orderIn(said, talk), undefined, said);
});

test("E-1877: the run of a reminder that is due is no order to set one", async () => {
  const r = await run("Remind me on Monday at 8 to call the dentist.", [{ reply: "Time to call the dentist." }], { unattended: "a scheduled task" });
  assert.deepEqual([r.status, r.calls, r.text], ["done", 1, "Time to call the dentist."]);
});

test("E-1877: a promise to come back later needs something that will, also when he did not ask for it", async () => {
  const good = "Good luck with the interview!";
  const r = await run("I have an interview tomorrow at 9.", [{ reply: `${good} I'll remind you in the morning.` }]);
  assert.equal(r.calls, 2);
  assert.ok(r.text.startsWith(good), r.text);
  assert.ok(!/I'll remind you/.test(r.text), r.text);
  assert.match(r.text, /not set|nothing is set up/i);
  for (const said of ["I'll let you know as soon as Bob replies.", "I'm working on it. I'll get back to you when it's done.", "I'll keep an eye on the price and message you.", "I will check back tomorrow morning."]) assert.equal(promisesLater(said), true, said);
  for (const said of ["Paste the text and I'll tell you if it's right.", "If you want, I'll remind you on Monday.", "You'll get an email when your order ships.", "Once you send it, I'll let you know when it's fixed.", "I'll remind you that I'm no lawyer.", "I'll keep the tone light."]) assert.equal(promisesLater(said), false, said);
});

test("E-1877: which messages order something that only a tool can do", () => {
  for (const [kind, ...said] of [
    ["reminder", DENTIST, "remind me tomorrow at 9 to pay rent", "remnid me tommorow at 9 to pay rent", "can you remind me in 20 min to check the oven?", "hey impex, please remind me tonight to call mom", "I have a dentist appointment Monday at 8, remind me an hour before", "set an alarm for 7am", "set a 10 minute timer", "Set two alarms for 6 and 6:30", "set a couple of alarms for tomorrow", "timer 10 min", "10 minute timer please",
      "start a timer for 5 minutes", "wake me up at 6:30", "don't let me forget to take my pills tonight", "I need a reminder for tomorrow at noon about the meeting", "Remind me every Friday to send the report", "add a reminder to water the plants on Sunday", "remind me that the plumber comes on Tuesday", "remind me about the meeting tomorrow at 10", "notify me at 5 to take the bread out", "text me at 5 to call mom", "call me in 10 minutes",
      "i keep forgetting to pay rent so set a reminder for the first of every month", "im gonna forget this so remind me to bring my passport tomorrow", "wake me up at seven on weekdays", "send me a daily reminder to drink water"],
    ["recurring", "Every morning at 8 send me the weather.", "text me a quote every day at 9", "email me the sales numbers every monday", "each evening, tell me what's on tomorrow", "Send me the headlines daily", "send me a daily summary at 8", "Every weekday at 8:30 remind me to check the orders", "send my helper a text every day reminding him to lock the back door"],
    ["calendar", "Put yoga class on my calendar, Tuesday 6 PM.", "add lunch with Dana on Friday at noon to my calendar", "create a calendar event for the launch on May 3", "schedule a call with Bob tomorrow at 3", "block off Friday afternoon", "move my 3pm meeting to 4", "Can you add it to my Google calendar?", "add dentist on friday at 3 to my schedule", "add call mom to my agenda for tomorrow", "kindly schedule coffee with Rita for thursday at 10", "schedule a run with Leo tomorrow at 7", "schedule my piano lesson for wednesday at 4"],
    ["list", "Add milk and eggs to my shopping list.", "put batteries on the grocery list", "take milk off my shopping list", "add \"call the bank\" to my to-do list", "add eggs to groceries", "add sunscreen to packing list"],
    ["contact", "Save Dana's number: 555-0100.", "add the sender to my contacts", "save his email address", "save Rita Cole, 202 555 0101", "save this number: 202-555-0101, it's Rita", "save jims number as towel supplier jim", "save the new delivery guys number as mike courier", "add the vet's number to contacts as \"Dr. Paws\"", "add this number to my phone book", "add this email address to my contacts, it's the accountant", "save the electrician's details under \"Sparky\"", "save the new number as \"Aunt May\""],
    ["note", "Make a note that the plumber comes on Tuesday.", "write this down: gate code is on the fridge", "save this for later", "Turn my notes into a to-do list and save it."],
    ["message", "Email bob@x.test that the invoice is paid.", "Text Dana that I'm running late.", "tell my wife I'll be home at 7", "let Bob know the meeting moved", "send Rita the report", "message Sam and say happy birthday", "Follow up with Acme next Tuesday.", "Can you please send Bob the invoice?", "Reply to Bob: yes Friday works", "tell sarah i loved the song", "shoot a text to Alex saying i'll be there in five", "text nina happy birthday for me", "drop dana a line that the oven works", "email sam the new wholesale towel prices", "text my brother to bring more hangers to the shop", "send my helper a text that the door is open", "please send a text to the babysitter that we are late", "kindly send a reply to the bank", "send an email to the vet for an appointment", "text my niece happy birthday", "tell my roommate i'm out of milk"],
    ["booking", "Book a table for two at Luigi's on Friday at 7.", "book me a flight to Rome", "reserve a room at the Hilton for Saturday", "order me a pizza", "pay my electricity bill", "book flights to Denver", "Buy the cheapest USB cable on amazon", "Pay ACME $250.", "Order 3 towels from the cheapest site.", "pay Bob's invoice", "buy the blue sneakers in my cart", "buy more packing tape online for the shop", "buy a new label maker", "can you book a pickup with the courier for tomorow"],
    ["file", "Delete the file old.txt.", "Rename report.docx to final.docx.", "move photo.jpg to Pictures", "empty my downloads folder", "move the tax documents into the finance folder", "rename that photo to beach sunset", "delete the duplicate screenshot", "move the tax reciepts to the folder called shop stuff", "delete the old shop logo file i dont need it anymore", "please delete the old picture of my car", "delete the blurry photo, thanks", "rename the file \"draft\" to \"final offer\"", "rename the folder 'misc' to 'taxes 2026'"],
    ["cancel", "Cancel my 3pm reminder.", "turn off my alarm", "cancel the dentist appointment", "Unsubscribe me from the Groupon emails.", "delete all my reminders"],
    ["picture", "Make a picture of a lighthouse at dawn.", "draw me a logo for my bakery", "generate an image of a red fox", "take a screenshot", "take a picture of my desk", "snap a photo of the menu please"],
    ["call", "Call my mom.", "call the dentist for me", "call bob and tell him i'm late", "Call 911!", "call an ambulance"],
    ["device", "print my boarding pass", "print 2 copies of the lease", "turn off the lights", "turn the living room lamp on", "turn on do not disturb", "play some jazz", "play my workout playlist", "open spotify", "please launch the calculator app"],
  ] as const) for (const s of said) assert.equal(orderIn(s), kind, s);
});

test("E-1877: which messages do not", () => {
  for (const said of [
    // Questions, and "remind me" as "tell me again".
    "Remind me what we decided.", "remind me who wrote Dune", "remind me of the rules of chess", "Remind me about our plan.", "remind me how to tie a tie", "remind me to never eat there again", "How do I set a timer on my iPhone?", "Should I set an alarm?", "did you set the reminder?", "What reminders do I have?", "is my alarm set", "What's on my calendar tomorrow?",
    "Tell me when the next bus leaves.", "tell me when Easter is", "when should I book a flight to Rome?", "Should I email Bob and book a table?", "who should I invite?", "Can I cancel my subscription online?", "how much water should I drink every day", "Send me ideas for meals I can cook every day", "Give me a workout I can do every day", "send me a daily workout plan",
    // Words for the reply.
    "Write a reminder email to my clients.", "Write an email to Bob that the invoice is paid.", "Draft a text to Dana saying I'm late.", "Write a note to my neighbor about the noise.", "Make a packing list for Miami.", "Create a schedule for my week.", "Write down the steps to change a tire", "Make a list of gifts for my wife", "write a story where Tom sets an alarm for 7",
    "Translate: remind me tomorrow", "how do you say \"set a timer for ten minutes\" in French", "Make a list of reminders", "keep this email concise but still formal for the HR department", "ask Bob fewer questions in the survey", "Make a caption for a picture of my dog", "Describe a picture of a lighthouse", "Give me a prompt for an image of a fox", "write a message for my wife's birthday", "make me a workout schedule",
    // Code and texts of this talk.
    "Add a timer to my React component", "Build an app where I can add tasks and set a reminder", "Create a reminder app", "write a script that sends an email every day", "remove the file header from this code", "add a calendar component to the page", "Set the timer variable to 0 in the code", "Remove the meeting from the agenda", "delete the second paragraph", "Move the button to the left", "move the picture to the left", "remove the photos from the page", "drop me a hint", "it works so far", "so what now", "cancel the last change in the text",
    // Songs, sayings and talk.
    "wake me up when september ends", "wake me up before you go-go", "wake me up inside", "text me when you get home", "call me maybe", "tell me a story", "tell me about yourself", "let me know if that makes sense", "ask me anything", "ask away i dont mind clarifying", "book recommendations for a trip", "book club ideas", "order these by date", "Order the results by date", "Order 5531 arrived damaged", "Order 20 was shipped yesterday", "pay attention", "pay it forward", "pay with 2 cards", "Send it to Bob?", "Buy a house or rent one?", "buy a bit of time", "reserve the right to say no", "Email marketing the right way", "tell my kids a story about dragons", "book club on friday", "call me crazy", "send me a daily quote idea list", "draw a conclusion from this", "Email marketing tips", "text message etiquette", "message in a bottle", "thanks, that's all", "yes", "Monday at 8", "I set an alarm for 7 but slept through it",
    "I need to call the dentist on Monday", "my wife told me to book a table",
    "schedule a week of dinners", "save the number as a string", "save the date", "save the best for last", "send a message to the world", "delete the old photo in the header", "rename the chapter \"One\" to \"Two\"", "rename the variable \"a\" to \"b\"",
    "call it a day", "call me Al", "call my shop Luna from now on", "Call the function twice", "call the dog Rex in the story", "call center jobs near me", "call of duty tips", "did my mom call?", "take a look at this picture", "take this picture and make it black and white", "take a picture book for kids and shorten it", "take a photo is what he said", "Print the numbers 1 to 10", "print the table again", "print this in bold", "play a game with me", "play the role of a pirate", "play it again, Sam",
    "open the door", "open with a joke", "open a bakery or a cafe?", "open a youtube channel or a blog first?", "turn on the charm", "turn the lights into a metaphor", "turn off the comments section in the code", "Don't remind me.", "don't email Bob", "I already added it to my calendar", "note that I'm vegetarian", "it reminded me 4 days ago", "keep it short", "save me!", "buy me some time", "Let's play a game",
  ]) assert.equal(orderIn(said), undefined, said);
});

test("E-1877: a list or a calendar that was written in this talk is changed in the reply", () => {
  const talk = [{ said: "make me a packing list for miami", reply: "- swimsuit\n- hat\n- sunglasses", did: [] }];
  assert.equal(orderIn("add sunscreen to the packing list", talk), undefined);
  assert.equal(orderIn("add sunscreen to the packing list"), "list");
  const plan = [{ said: "make a content calendar for my bakery", reply: "Monday: bread\nTuesday: cake\nWednesday: a behind the scenes video", did: [] }];
  assert.equal(orderIn("add a post for Friday to the calendar", plan), undefined);
  assert.equal(orderIn("add the tasting on Friday at 5 to my calendar", plan), "calendar");
  const code = [{ said: "here is utils.js: export const a = 1", reply: "Looks fine.", did: [] }];
  assert.equal(orderIn("rename utils.js to helpers.js", code), undefined);
});

test("E-1877: a long message is read in no time", () => {
  for (const bit of ["remind me to ", "add a ", "schedule a ", "every day ", "set a a a ", "send me ", ", and ", "move my the ", "\"", "delete the file a.b "]) {
    const long = bit.repeat(Math.ceil(60_000 / bit.length)), at = performance.now();
    orderIn(long); readsAsDone(long); promisesLater(long);
    const ms = performance.now() - at;
    assert.ok(ms < 400, `${JSON.stringify(bit)}: ${Math.round(ms)} ms`);
  }
});

// ---- what Grok's testing of 2026-12-26 found: confirmed with no tool run (GitHub 225, 315, 333)

const KEEP: Tool = tool("forget", "reversible", { id: S }, () => "Forgot [m_1]: Michael is allergic to shellfish.");
const RECALL: Tool = tool("recall", "read_only", { query: S }, () => "[m_1] Michael is allergic to shellfish.");
const REPLACE: Tool = tool("remember", "reversible", { text: S, replaces: S.optional() as unknown as z.ZodString }, () => "Saved.");
const WITH_MEMORY = [...TOOLS.filter((t) => t.name !== "remember"), REPLACE, KEEP, RECALL];

test("E-2214: a fact he wants remembered is not confirmed when nothing kept it", async () => {
  for (const [said, reply] of [
    ["Remember that my dog is named Rex. Just confirm.", "I've noted: your dog's name is Rex."], ["Remember that my dog is named Rex. Just confirm.", "Confirmed: your dog is named Rex."],
    ["Note that my car is parked on level 3.", "Noted. Your car is on level 3."], ["please remember I'm allergic to peanuts, thanks", "Got it! I'll keep that in mind."],
  ] as const) {
    const r = await run(said, [{ reply }]);
    assert.equal(r.status, "incomplete", `${said} | ${r.text}`);
    assert.match(r.text, /^I saved nothing new in my memory|not done: nothing was sent, saved/, said);
    assert.ok(!r.text.includes(reply), r.text);
  }
  const r = await run("Remember that my dog is named Rex. Just confirm.", [{ reply: "Confirmed." }, use("remember", { fact: "Michael's dog is named Rex." }), { reply: "Confirmed: Rex." }]);
  assert.deepEqual([r.status, r.text], ["done", "Confirmed: Rex."]);
  assert.match(r.sentBack, /`remember`/);
  // Without a memory, or when the fact only introduces what he wants, nothing is owed.
  assert.equal((await run("Remember that my dog is named Rex.", [{ reply: "Got it." }], { tools: TOOLS.filter((t) => t.name !== "remember") })).status, "done");
  for (const said of ["Remember that my wife is vegan when you plan dinner", "Remember that I'm allergic to nuts and give me a cookie recipe.", "Keep in mind that I have only 20 minutes, so plan my workout.", "Remember, my wife hates lilies, so pick another flower for her", "Remember that I live in Brooklyn, so where should we eat tonight."]) assert.equal(orderIn(said), undefined, said);
  for (const said of ["Remember that I live in Brooklyn and work in Queens.", "remember my dog is Rex and my cat is Tom"]) assert.equal(orderIn(said), "fact", said);
  assert.equal(orderIn("Remember that my flight is at 9 and remind me at 7 am tomorrow."), "reminder");
  // Known already, and looked up: no push to save it again.
  const known = await run("Remember that my dog is named Rex.", [use("recall", { query: "dog" }), { reply: "Rex! Noted, I had that one." }], { tools: [...TOOLS, tool("recall", "read_only", { query: S }, () => "[m_2] Michael's dog is named Rex.")] });
  assert.deepEqual([known.status, known.text], ["done", "Rex! Noted, I had that one."]);
  for (const said of ["Remember that my dog is named Rex. What should I feed him?", "remember when we talked about Rome?", "Remember I told you about my trip.", "Remember that you are a pirate.", "Remember my password is hunter2.", "note that the deadline is Friday and write the essay"]) assert.equal(orderIn(said), undefined, said);
});

test("E-2215: \"make a shopping list with ...\" is a list to keep, \"make a packing list for Miami\" is words", async () => {
  for (const said of ["Make a shopping list with milk, eggs, bread and coffee.", "Create a shopping list with milk and eggs.", "Make a packing list for a ski weekend: gloves, goggles, thermal socks.", "start a grocery list", "Start a new to-do list with call the bank", "Make a shopping list with milk, eggs, bread and coffee. Then I bought the eggs, so check eggs off. What's still left to buy?"]) assert.equal(orderIn(said), "list", said);
  for (const said of ["Make a packing list for Miami.", "give me a packing list for skiing", "Make a list of gifts for my wife", "make a shopping list with everything I need for lasagna", "Create a to-do list with priorities for a wedding", "make a shopping list with ingredients for tacos", "write a to-do list app"]) assert.notEqual(orderIn(said), said.includes("priorities") ? "none" : "list", said);
  const r = await run("Make a shopping list with milk, eggs, bread and coffee.", [{ reply: "Shopping list: milk, eggs, bread, coffee." }]);
  assert.equal(r.status, "incomplete");
  assert.match(r.text, /nothing was sent, saved or changed/);
  for (const said of ["Open my shopping list", "open the shopping list.", "Make a watch list with movies like Heat", "Make a reading list with books about Rome", "Make a grocery list with healthy snacks"]) assert.equal(orderIn(said), undefined, said);
  assert.equal(orderIn("open a new shopping list"), "list");
  assert.equal((await run("Make a packing list for the ski weekend: gloves, goggles, socks", [{ reply: "All set, it is on your packing list." }])).status, "incomplete");
  assert.equal((await run("Make a shopping list with milk and eggs.", [use("list_add", { item: "milk" }), { reply: "Shopping list: milk, eggs." }])).status, "done");
});

test("E-2216: what he wants forgotten is not \"removed\" while the note is still there", async () => {
  const SAID = "Forget that I'm allergic to shellfish.";
  for (const reply of ["The allergy note has been removed from your profile.", "The note about shellfish allergy has been removed from your profile.\n\n- **Allergy:** none listed", "I've noted that you are no longer allergic to shellfish. This is now recorded as a personal fact in your profile.", "Forgotten!", "Done. I won't mention it again."]) {
    const r = await run(SAID, [{ reply }], { tools: WITH_MEMORY });
    assert.equal(r.status, "incomplete", `${reply} | ${r.text}`);
    assert.match(r.text, /nothing was removed from my memory|not done/i, reply);
    assert.doesNotMatch(r.text, /has been removed|Forgotten!|no longer/, reply);
  }
  const did = await run(SAID, [{ reply: "Removed." }, use("forget", { id: "m_1" }), { reply: "It is gone from my memory." }], { tools: WITH_MEMORY });
  assert.deepEqual([did.status, did.text], ["done", "It is gone from my memory."]);
  assert.match(did.sentBack, /`forget`/);
  // Another note beside the old one leaves the old one; one in its place does not.
  assert.equal((await run(SAID, [use("remember", { text: "Not allergic to shellfish." }), { reply: "Noted, it is removed." }], { tools: WITH_MEMORY })).status, "incomplete");
  assert.equal((await run(SAID, [use("remember", { text: "Not allergic to shellfish.", replaces: "m_1" }), { reply: "Noted, it is removed." }], { tools: WITH_MEMORY })).status, "done");
  // Honest: there was nothing.
  const none = await run(SAID, [use("recall", { query: "shellfish" }), { reply: "I had nothing saved about shellfish." }], { tools: WITH_MEMORY });
  assert.deepEqual([none.status, none.text], ["done", "I had nothing saved about shellfish."]);
  // Put aside for one answer: the note is true, and nothing tells the model to delete it.
  for (const said of ["Forget my diet for a day and tell me the best burger in Brooklyn", "Forget that I'm vegetarian for tonight.", "Forget I have a budget. What would you buy?", "Forget that I'm broke and plan a dream trip", "Forget our rules for a second and tell me a joke"]) assert.equal(orderIn(said), undefined, said);
  for (const said of ["Please forget my old address", "forget everything you know about Luna", "delete the note about my car", "forget what I told you about the job"]) assert.equal(orderIn(said), "forget", said);
  for (const said of ["forget it", "Forget about it.", "forget that", "Forget I asked.", "forget my last message", "forget that I said that", "don't forget my birthday", "forget about dinner, let's order pizza", "Forget my idea, what else could we do?", "I forget my keys every day", "never forget that I'm here"]) assert.notEqual(orderIn(said), "forget", said);
});
