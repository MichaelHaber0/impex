// What IMPEX says it did or will do is so (E-1884, E-1887): a weekday fits its date, and a reminder it promises is really set.
// What is not so goes back to the model once, before the person reads it. Mocked: the model is a script and Photon a stub; the
// line, the platform, the queue and SQLite are real. No network.
import assert from "node:assert/strict";
import { test } from "node:test";
import { asksToBeReminded, promisesReminder, standsBehind } from "../../src/public/promises.ts";
import { alice, setup, until, type Script } from "./public-line-helper.ts";

const NY = "America/New_York";
/** Tuesday, December 22, 2026, 2:00 PM in New York. */
const AFTERNOON = Date.parse("2026-12-22T19:00:00Z");
const inNewYork = async (t: Parameters<typeof setup>[0], script: Script, o: Parameters<typeof setup>[2] = {}) => {
  const s = await setup(t, script, o);
  s.clock.ahead = AFTERNOON - Date.now();
  const account = await s.pair(alice);
  s.platform.state.set(account, "zone", NY);
  return { ...s, account, reminders: () => s.platform.jobs.waiting<{ text: string }>(account, "reminder").map((r) => `${r.payload.text} ${new Date(r.runAt).toISOString().slice(0, 16)}`) };
};

// ---- E-1884: a weekday that is not its date's own ----

test("E-1884: an answer with a weekday that is not the date's own goes back once, and the person reads the right one only", async (t) => {
  const s = await inNewYork(t, (_r, last) => ({ text: /a Monday, not a Tuesday/.test(last) ? "You can cancel for free until Monday, January 11, 2027." : "You can cancel for free until Tuesday, January 11, 2027." }));
  const from = s.asked.length;
  assert.deepEqual(await s.say(alice, "my appointment is on jan 12, until when is it free to cancel"), ["You can cancel for free until Monday, January 11, 2027."]);
  assert.equal(s.asked.length - from, 2);
  assert.match(s.asked.at(-1)!.messages.at(-1)!.text, /January 11, 2027 is a Monday, not a Tuesday/);
  assert.ok(!s.platform.store.tenant(s.account).messages(s.platform.store.tenant(s.account).conversations()[0]!.id).some((m) => /Tuesday/.test(m.text)), "the wrong one is not kept in the chat");
});

test("E-1884: what stays wrong is said beside it; a day without its year is left to the model", async (t) => {
  const s = await inNewYork(t, (_r, last) => ({ text: /appointment/.test(last) || /January 11/.test(last) ? "Free until Tuesday, January 11, 2027." : "See you on Tuesday, January 11!" }));
  assert.deepEqual(await s.say(alice, "until when is my appointment free to cancel"), ["Free until Tuesday, January 11, 2027.\n\n(January 11, 2027 is a Monday, not a Tuesday.)"]);
});

// ---- E-1887: a reminder that is promised is set ----

const PROMISES = [
  "Reminder set for 5 PM.", "Reminder set!", "Reminder's set for 5 PM 👍", "Your reminder is set for tomorrow at 9:00 AM.", "Your reminder is all set.", "The reminder for 5 PM has been scheduled.", "Your 5 PM reminder is in place.",
  "I've set a reminder for 5 PM to call mom.", "I’ve set your reminder.", "I set a reminder for 5 PM.", "I have scheduled a reminder for Monday at 8.", "I've added a reminder for 5 PM.", "I've got a reminder set for 5 PM.", "I just set that reminder for you.",
  "Done — I set a reminder for 45 minutes from now to stretch.", "Done! I'll remind you at 5 PM.", "Got it, I'll remind you to call mom at 5!", "Sure, I will remind you tomorrow at 9.", "I'll remind you on Monday at 8.", "I’ll remind you in 20 minutes.", "Ok i'll remind u at 5",
  "I'll be sure to remind you at 5.", "I'll make sure to remind you at 5.", "I'll make sure you don't forget: reminder at 5 PM is set.", "I'll send you a reminder at 5 PM.", "I'll send a reminder at 5 PM.", "I'll set a reminder for 5 PM.", "I'm setting a reminder for 5 PM.", "Setting a reminder for 5 PM now.",
  "I'll text you at 5 PM.", "I'll text you at 5 to call your mom.", "I'll message you tomorrow at 9 AM.", "I'll ping you at 5.", "I'll nudge you at 3 PM.", "I'll give you a nudge at 3 PM.", "I'll give you a heads-up at 4:45.", "I'll wake you up at 7 AM.", "I'll check in with you at 8 PM.", "I'll check in tomorrow morning to see how it went.",
  "You'll get a reminder at 5 PM.", "You'll get a text from me at 5 PM.", "You'll hear from me at 5 PM.", "Reminder set — you'll get a nudge to stretch in 45 minutes.", "You'll be reminded at 5 PM.", "I'm going to remind you at 5.", "I'll call you at 5 PM.",
  "I can't set alarms, but I'll remind you at 7 AM here.", "All set! I'll remind you at 7 AM.", "Set — I'll remind you tomorrow at 7:00 AM MST to take the trash out.", "Done — \"Take out the trash\" reminder set for tomorrow at 7:00 AM Chicago time.", "No problem, I'll remind you at 5.", "Not to worry, I'll remind you at 5.",
  "I'll message you Sunday night.", "I'll text you the morning of the 5th.", "Moved your reminder to 6 PM.", "I'll reach out tomorrow at 10.", "I'll circle back at 4 PM.", "Your alarm is set for 7 AM.", "Alarm set for 7 AM!", "Timer set for 10 minutes.", "I've set an alarm for 7.",
  "I'll remind you at 5 PM. Anything else?", "I won't let you forget!", "I'll make sure you don't forget.", "I'll remind you every day at 8 AM to drink water.", "Reminders set: 5 PM call mom, 6 PM feed the cat.",
];
const NONE = [
  "Want me to remind you at 5?", "Should I set a reminder for 5 PM?", "When should I remind you?", "What time should I remind you?", "I can remind you at 5 PM if you like.", "I can set a reminder for that.", "Do you want me to set a reminder for 5 PM?",
  "Tell me your city and I'll remind you at 5.", "Tell me your city, then I'll set the reminder.", "Which city are you in? Then I'll set the reminder for 5 PM.", "I'll set that reminder for 5 PM. What city are you in?", "I'll remind you at 5. Is that AM or PM?", "Once I know your city, I'll remind you at 5 PM.", "If you tell me when, I'll remind you.", "Just say when and I'll remind you.",
  "Text me “remind me at 5 to call mom” and I'll remind you.", "Send me the time and I'll set a reminder.", "I'll remind you as soon as you tell me a time.", "I'll set the reminder once you tell me your city.", "Got it. What time should the reminder be set for?",
  "You have no reminders.", "No reminder is set.", "I haven't set a reminder yet.", "I couldn't set the reminder: I need your city.", "I didn't set a reminder.", "The reminder isn't set yet.", "The reminder is not set.", "I can't remind you without a time.", "I won't remind you again.", "I will not remind you about that.",
  "Your reminder was cancelled.", "Cancelled — the “call your mom” reminder is gone.", "Your reminder went off at 5 PM.", "I reminded you at 5 PM.", "Your calendar app will remind you at 5.", "Google Calendar will send you a reminder at 5.", "To set a reminder on your iPhone, open the Reminders app.", "You can set a reminder in the Clock app.",
  "• Set a reminder for two weeks before the trip.", "Reminders – set a reminder like \"order pizza tonight.\"", "• Reminder — I can set a reminder in this chat so you don’t forget.", "He wrote: “I'll remind you at 5.”", "\"I'll text you at 5\" sounds friendlier.",
  "I'll remind you that I'm an AI, not a doctor.", "Let me remind you of the main points.", "Does that remind you of anything?", "I'd set a reminder for 5 PM.", "I would be happy to remind you at 5.", "Happy to remind you: what time?", "Reminder: the rent is due on Friday.", "Bigger jobs run in the background: I text you progress and the result.",
  "I'll get back to you on that.", "Set your alarm 15 minutes earlier than usual.", "To set an alarm, open the Clock app.", "Is your alarm set for 7?", "If your alarm is set for 7, leave by 8.", "I can't set an alarm on your iPhone yet.",
  "I'll text you the PDF comparison once it's ready.", "I'll check the lease for that.", "I'll call it a day.", "Your mom will text you at 5.", "The clinic will call you at 5 PM.", "Costco closes at 5 PM.", "I'll keep that in mind.",
];

test("E-1887: which sentences promise a reminder", () => {
  assert.deepEqual(PROMISES.filter((s) => !promisesReminder(s).length), [], "promises that were not seen");
  assert.deepEqual(NONE.filter((s) => promisesReminder(s).length), [], "taken for promises");
});

test("E-1887: which messages ask to be reminded", () => {
  for (const s of ["remind me at 5 to call mom", "Remind me to call mom at 5pm", "can you remind me in 20 min", "pls remind me tmrw at 9 abt the dentist", "remnid me tommorow at noon", "set a reminder for 5pm", "set me a reminder to call mom", "reminder at 5 to call mom", "text me at 5 to take my pills", "ping me in 10 min", "wake me up at 7", "don't let me forget to call mom at 5",
    "remind me every day at 8 to drink water", "nudge me in an hour", "i need a reminder for my dentist appt tomorrow at 3", "hey can u remind me 2 call mom at 5", "thanks! and remind me tomorrow to buy milk", "yes please remind me on friday",
    "make it 6 instead of 5 for that reminder", "set an alarm for 7", "set a timer for 10 min for the pasta", "i need an alarm at 6:30"]) assert.ok(asksToBeReminded(s), s);
  for (const s of ["remind me what we talked about", "remind me how to boil eggs", "remind me who wrote Hamlet", "remind me of my wifi name", "remind me why the sky is blue", "remind me when my appointment is", "did you remind me at 5?", "what reminders do i have", "cancel my reminder", "delete the 5pm reminder", "why didn't you remind me", "do you do reminders?", "can you remind me of things",
    "write a text to tom that I'll remind him at 5", "thanks", "what's the weather tomorrow", "you forgot to remind me", "text my mom at 5", "that reminds me of a song", "turn off my 7am reminder",
    "why did you text me at 3am", "my mom will remind me at 5", "is my alarm set?", "how do i set an alarm on my iphone", "cancel my alarm", "what time is my alarm"]) assert.ok(!asksToBeReminded(s), s);
});

test("E-1887: a promise is held against what waits in the queue", () => {
  const at = (iso: string, text?: string) => ({ at: Date.parse(iso), ...(text ? { text } : {}) }), five = [at("2026-12-22T22:00:00Z", "call mom")];
  const stands = (said: string, waiting: { at: number; text?: string }[], zone: string | undefined = NY) => standsBehind(said, { waiting, now: AFTERNOON, zone });
  for (const said of ["I'll remind you at 5 PM.", "I'll remind you at 5.", "I'll remind you today at 5:00 p.m. to call mom.", "Your reminder is set for 17:00.", "I'll remind you in 3 hours.", "I'll remind you in about three hours.", "Reminder set!", "I'll text you later today."]) assert.ok(stands(said, five), said);
  for (const said of ["I'll remind you at 6 PM.", "I'll remind you at 5:30 PM.", "I'll remind you in 20 minutes.", "Your reminder is set for 5 AM.", "I'll remind you at noon."]) assert.ok(!stands(said, five), said);
  assert.ok(stands("I'll remind you at noon.", [at("2026-12-23T17:00:00Z")]) && stands("I'll remind you in half an hour.", [at("2026-12-22T19:30:00Z")]) && stands("I'll remind you at midnight.", [at("2026-12-23T05:00:00Z")]));
  for (const said of ["Reminder set!", "I'll remind you at 5 PM."]) assert.ok(!stands(said, []), `${said} (nothing waits)`);
  assert.ok(standsBehind("I'll remind you at 9 PM.", { waiting: five, now: AFTERNOON }), "whose nine o'clock it is is not known: any reminder will do");
});

const promise = "Got it! I'll remind you at 5 PM to call mom.";
test("E-1887: a reminder that was only promised goes back to the model once, is set, and the person reads what is so", async (t) => {
  const s = await inNewYork(t, (r, last) => {
    if (r.messages.at(-1)!.role === "tool") return { text: "Reminder set: call mom, today at 5:00 PM." };
    return /set_reminder/.test(last) && /only|nothing|no reminder/i.test(last) ? { tools: [["set_reminder", { text: "call mom", at: "2026-12-22T17:00:00-05:00" }]] } : { text: promise };
  });
  assert.deepEqual(await s.say(alice, "remind me at 5 to call mom"), ["Reminder set: call mom, today at 5:00 PM."]);
  assert.deepEqual(s.reminders(), ["call mom 2026-12-22T22:00"]);
});

test("E-1887: an order that is only nodded at (\"Will do!\") goes back too; one that asks back or says no does not", async (t) => {
  let first = "Will do! 👍";
  const s = await inNewYork(t, (r, last) => {
    if (r.messages.at(-1)!.role === "tool") return { text: "Set for 5:00 PM." };
    return /IMPEX check/.test(last) ? { tools: [["set_reminder", { text: "call mom", at: "2026-12-22T17:00:00-05:00" }]] } : { text: first };
  });
  assert.deepEqual(await s.say(alice, "remind me at 5 to call mom"), ["Set for 5:00 PM."]);
  assert.equal(s.reminders().length, 1);
  for (first of ["You got it! Anything else?", "I won't let you forget!"]) {
    const from = s.asked.length;
    assert.deepEqual(await s.say(alice, "remind me at 7 to walk the dog"), ["Set for 5:00 PM."], `${first} is neither a question about the reminder nor a no`);
    assert.equal(s.asked.length - from, 3);
  }
  for (first of ["Is that 5 AM or 5 PM?", "I can't do that right now.", "Your iPhone is not connected yet. Text me “connect my iPhone” first."]) {
    const from = s.asked.length;
    assert.deepEqual(await s.say(alice, "remind me at 6 to feed the cat"), [first]);
    assert.equal(s.asked.length - from, 1, first);
  }
});

test("E-1887: when the model insists, the person reads that no reminder is set", async (t) => {
  const s = await inNewYork(t, () => ({ text: promise }));
  const from = s.asked.length;
  const [said] = await s.say(alice, "remind me at 5 to call mom");
  assert.match(said!, /^Got it! I'll remind you at 5 PM to call mom\.\n\nTo be clear: no reminder is set yet\./);
  assert.equal(s.asked.length - from, 2, "once, not again and again");
  assert.deepEqual(s.reminders(), []);
});

test("E-1887: a true word about a reminder of an earlier message costs no second call and gets no correction", async (t) => {
  const s = await inNewYork(t, (r, last) => r.messages.at(-1)!.role === "tool" ? { text: "Set for 5:00 PM." } : /remind me/.test(last) ? { tools: [["set_reminder", { text: "call mom", at: "2026-12-22T17:00:00-05:00" }]] } : { text: "You're welcome! I'll remind you at 5 PM." });
  await s.say(alice, "remind me at 5 to call mom");
  const from = s.asked.length;
  assert.deepEqual(await s.say(alice, "thanks!"), ["You're welcome! I'll remind you at 5 PM."]);
  assert.equal(s.asked.length - from, 1);
});

test("E-1887: a promise nobody asked for is kept or left out: the interview tomorrow", async (t) => {
  const s = await inNewYork(t, (_r, last) => ({ text: /IMPEX check/.test(last) ? "Good luck tomorrow, you've got this!" : "Good luck! I'll check in with you tomorrow at 6 PM to hear how it went." }));
  assert.deepEqual(await s.say(alice, "my interview is tomorrow, wish me luck"), ["Good luck tomorrow, you've got this!"]);
});

test("E-1887: a text for somebody else may promise what it likes", async (t) => {
  const s = await inNewYork(t, () => ({ text: "Hey Tom, I'll remind you on Monday at 8 about the meeting!" }));
  const from = s.asked.length;
  assert.deepEqual(await s.say(alice, "write a text to tom that i will remind him on monday at 8 about the meeting"), ["Hey Tom, I'll remind you on Monday at 8 about the meeting!"]);
  assert.equal(s.asked.length - from, 1);
});

test("E-1887: what a text that was just sent says is no promise of IMPEX's own", async (t) => {
  const s = await inNewYork(t, (r) => r.messages.at(-1)!.role === "tool" ? { text: "Sent. It says: I'll call you at 5 PM." } : { tools: [["iphone_send_text", { to: "+12025550177", message: "I'll call you at 5 PM." }]] }, { phoneWaitMs: 50 });
  const from = s.asked.length, at = new Date().toISOString();
  s.platform.state.set(s.account, "iphone", { code: "K7Q2M9", parts: { reach: { sentAt: at, worksSince: at } } });
  await s.text(alice, "send +12025550177 a text that i'll call him at 5");
  await until(() => { void s.line.imessageOs.kick(); return s.texts(alice).some((x) => /^Sent\./.test(x)); }, "the answer");
  assert.equal(s.asked.length - from, 2);
  assert.doesNotMatch(s.texts(alice).at(-1)!, /no reminder/);
});
