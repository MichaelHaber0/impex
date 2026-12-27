// What IMPEX says it did or will do is so (E-1884, E-1887): a weekday fits its date, and a reminder it promises is really set.
// What is not so goes back to the model once, before the person reads it. Mocked: the model is a script and Photon a stub; the
// line, the platform, the queue and SQLite are real. No network.
import assert from "node:assert/strict";
import { test } from "node:test";
import { unbackedClaims, type Told } from "../../src/public/claims.ts";
import { momentOf } from "../../src/public/clock.ts";
import { asksToBeReminded, promisesReminder, standsBehind, untrueReminder, type ReminderFacts } from "../../src/public/promises.ts";
import { zoneOffsetMin } from "../../src/shared/local-time.ts";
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
    // A no that nobody tried is looked at once more, with the tools for it, and then stands (ADR-0399).
    assert.equal(s.asked.length - from, /^I can't do/.test(first) ? 2 : 1, first);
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

// ---- E-2034: a right answer to a message that asks for no reminder stands ----

const facts = (o: Partial<ReminderFacts> & { text: string }): ReminderFacts => ({ waiting: () => [], now: AFTERNOON, zone: NY, ran: {}, say: (w) => w.text ?? "", ...o });
const ANSWERED: [string, string][] = [
  ["remind me the difference between affect and effect", "Affect is usually a verb, effect is usually a noun."], ["remind me the name of the guy who played han solo", "Harrison Ford."], ["can you remind me the capital of australia", "Canberra."], ["remind me, is it lay or lie", "You lie down; you lay something down."], ["remind me again at what time the game starts tomorrow", "7:30 PM Eastern."],
  ["remind me tonight's game time", "7:30 PM at the Garden."], ["remind me one more time what time the flight is tomorrow", "Your flight is at 9:40 AM."], ["remind me whats the wifi password i told you", "You told me it's bluefish42."], ["ugh dont remind me", "Haha, my lips are sealed."], ["remind me to never drink tequila again", "Haha, water and toast today."],
  ["i need a new smoke alarm, which kind", "Get a dual-sensor one with a sealed ten-year battery."], ["alarm at work went off 3 times today", "Annoying! Usually it's a dirty smoke detector."], ["create a countdown timer in javascript", "Use setInterval: every second, subtract one from the count and show it."], ["i already have an alarm for 6", "Great, you're all set then!"], ["i set my alarm for 6 already", "Perfect, sleep well!"],
  ["set my alarm for 6 but woke up at 5", "Early bird!"], ["make a reminder email for my team, meeting is at 3 tomorrow", "Hi team, we meet tomorrow at 3. See you there!"], ["send a reminder to my tenant that rent is due friday at 5", "Here is one you can copy: Hi, a quick reminder that rent is due on Friday at 5."],
  ["the doctor will call me at 5, what should i ask", "Ask about your results, the side effects and the next steps."], ["my crush said text me at 8 omg", "That's a great sign! Text at 8:05 and keep it light."], ["siri wakes me at 7 already", "Perfect, then you're covered."], ["i asked siri to remind me at 5", "Good, then you're covered."], ["my wife will need to remind me tomorrow at 8", "Good that you have her."],
  ["translate to spanish: remind me at 5 to call mom", "Recuérdame a las 5 que llame a mamá."], ["how do you say wake me up at 7 in french", "Réveille-moi à 7 heures."], ["my boss wrote \"text me at 8\" what does he want", "Probably a quick update before the day starts."], ["who sings wake me up when september ends", "Green Day, from the album American Idiot."],
  ["please don't text me at 3am again", "Understood, no texts at night."], ["no reminder needed", "Got it!"], ["you dont need to wake me tomorrow", "Alright, sleep in!"], ["stop texting me at 6am", "Understood."],
];
test("E-2034: a right answer to a message that asks for no reminder is not corrected", () => {
  assert.deepEqual(ANSWERED.filter(([text, reply]) => untrueReminder(reply, facts({ text }))).map(([text]) => text), []);
});

const NODDED: [string, string][] = [
  ["remind me 5pm call mom", "Will do!"], ["yo remind me 2 grab milk on the way home at 6", "Bet!"], ["at 5 remind me to call mom", "5 PM, call mom. Noted!"], ["i need you to remind me tonight at 9 to take out the trash", "Of course!"], ["mom's bday is friday, remind me", "Noted! 🎂"], ["reminder for thurs 3pm: parent teacher conference", "Got it, Thursday at 3!"], ["dentist tomorrow 3pm set a reminder", "Got it!"],
  ["alarm 7am", "Okay, sleep well!"], ["flight at 6am, make sure i'm up at 4", "You can count on me!"], ["let me know at 3 that its time to go", "Okay, 3 it is."], ["i want a reminder at 10 to stretch", "Great habit! Done."], ["pls don't let me forget mom's birthday on friday", "I won't!"], ["dont text me at 3am again, text me at 9 instead", "Understood!"], ["why didnt you remind me? remind me at 6 now", "Sorry! Will do."],
  ["remind me the night before to pack", "Sure thing."], ["text me the weather every morning at 8", "You got it!"], ["recuérdame mañana a las 9 llamar al banco", "¡Listo!"], ["ping me at noon", "👍"], ["remind me to finish the song tomorrow", "Will do!"],
];
test("E-2034: an order that is only nodded at is still seen, and one with its time that the answer passes over", () => {
  assert.deepEqual(NODDED.filter(([text, reply]) => !untrueReminder(reply, facts({ text }))).map(([text]) => text), []);
  assert.ok(untrueReminder("Calling your mom is always a good idea!", facts({ text: "remind me at 5 to call mom" })), "nothing is set, and the answer does not say so");
});

test("E-2034: a question answered costs one model call, and a model that does what a check tells it sets nothing", async (t) => {
  const s = await inNewYork(t, (r, last) => r.messages.at(-1)!.role === "tool" ? { text: "Done!" } : /IMPEX check/.test(last) ? { tools: [["set_reminder", { text: "the name", in_minutes: 60 }]] } : { text: ANSWERED.find(([text]) => last.includes(text))![1] });
  for (const [text, reply] of ANSWERED.slice(0, 4)) {
    const from = s.asked.length;
    assert.deepEqual(await s.say(alice, text), [reply]);
    assert.equal(s.asked.length - from, 1, text);
  }
  assert.deepEqual(s.reminders(), []);
});

test("E-2034: cancelling something else does not touch the reminder that waits; \"cancel that\" does", async (t) => {
  const s = await inNewYork(t, (r, last) => {
    const tool = r.messages.at(-1)!.role === "tool" ? r.messages.at(-1)!.text : "", id = /\(id (\w{8})\)/.exec(tool)?.[1];
    if (id) return { tools: [["cancel_reminder", { id }]] };
    if (tool) return { text: /^Cancelled/.test(tool) ? "Done, it is cancelled." : "Reminder set for 5 PM." };
    if (/remind me/.test(last)) return { tools: [["set_reminder", { text: "call mom", at: "2026-12-22T17:00:00-05:00" }]] };
    return /Call cancel_reminder/.test(last) ? { tools: [["list_reminders", {}]] } : { text: /gym/.test(last) ? "Tell the front desk, and ask for a letter that says it is cancelled." : "Cancelled!" };
  });
  await s.say(alice, "remind me at 5 to call mom");
  assert.deepEqual(await s.say(alice, "how do i cancel my gym membership"), ["Tell the front desk, and ask for a letter that says it is cancelled."]);
  assert.equal(s.reminders().length, 1);
  assert.deepEqual(await s.say(alice, "cancel the call mom one"), ["Done, it is cancelled."]);
  assert.deepEqual(s.reminders(), []);
  await s.say(alice, "remind me at 5 to call mom");
  assert.deepEqual(await s.say(alice, "cancel that"), ["Done, it is cancelled."]);
  assert.deepEqual(s.reminders(), []);
});

test("E-2034: long texts cost no time", () => {
  for (const bit of ["remind me ", "tell me to x ", "make sure i ", "set a ", "I'll text you ", "don't ", "text me at ", "“", "a ", ". ", "\n", "at 5 "]) for (const tail of ["", " at 5pm"]) {
    const long = bit.repeat(Math.ceil(20_000 / bit.length)) + tail, from = performance.now();
    untrueReminder(long, facts({ text: long, waiting: () => [{ at: AFTERNOON + 3_600_000, text: "x" }] }));
    assert.ok(performance.now() - from < 1_000, `${JSON.stringify(bit)}: ${Math.round(performance.now() - from)} ms`);
  }
});

// ---- E-2035: what the tool set is what the answer says ----

test("E-2035: nine in the evening written with London's sign is the person's own nine", async (t) => {
  const s = await inNewYork(t, (r, last) => r.messages.at(-1)!.role === "tool" ? { text: "Reminder set." } : { tools: [["set_reminder", { text: last.replace(/^remind me .*? to /, ""), at: /9pm/.test(last) ? "2026-12-22T21:00:00Z" : /at 8/.test(last) ? "2026-12-23T08:00:00Z" : /london/i.test(last) ? "2026-12-22T22:00:00Z" : "2026-12-22T21:30:00Z" }]] });
  await s.say(alice, "remind me at 9pm to lock the door");
  await s.say(alice, "remind me tomorrow at 8 to pay the rent");
  await s.say(alice, "remind me at 10pm london time to call jo");
  await s.say(alice, "remind me half an hour before my 5 o'clock to print the slides");
  assert.deepEqual(s.reminders(), ["call jo 2026-12-22T22:00", "lock the door 2026-12-23T02:00", "pay the rent 2026-12-23T13:00", "print the slides 2026-12-22T21:30"].sort((a, b) => a.slice(-16).localeCompare(b.slice(-16))));
});

for (const [name, asked, call, answer, is] of [
  ["five in the morning for five in the afternoon", "remind me at 5 to call mom", { text: "call mom", at: "2026-12-23T05:00:00-05:00" }, "Got it, I'll remind you at 5 PM to call mom.", "“call mom”, tomorrow at 5:00 AM"],
  ["Thursday for Friday", "remind me friday at noon to call the bank", { text: "call the bank", at: "2026-12-24T12:00:00-05:00" }, "I'll remind you on Friday at noon to call the bank.", "“call the bank”, Thursday at 12:00 PM"],
  ["one of two", "remind me at 5 to call mom and at 6 to feed the cat", { text: "call mom", at: "2026-12-22T17:00:00-05:00" }, "Done! I'll remind you at 5 PM to call mom and at 6 PM to feed the cat.", "“call mom”, today at 5:00 PM"],
  ["two hundred minutes for twenty", "remind me in 20 minutes to check the oven", { text: "check the oven", in_minutes: 200 }, "I'll remind you in 20 minutes to check the oven.", "“check the oven”, today at 5:20 PM"],
] as const) test(`E-2035: ${name}: the model is told once, then the person reads what is set`, async (t) => {
  const s = await inNewYork(t, (r) => (r.messages.at(-1)!.role === "tool" || /IMPEX check/.test(r.messages.at(-1)!.text) ? { text: answer } : { tools: [["set_reminder", call]] })), from = s.asked.length;
  assert.deepEqual(await s.say(alice, asked), [`${answer}\n\nTo be clear: this is what is set: ${is}.`]);
  assert.equal(s.asked.length - from, 3);
  assert.match(s.asked.at(-1)!.messages.at(-1)!.text, /Waiting now: “/);
});

test("E-2035: a true word about what was set is left alone", async (t) => {
  let call: object = {}, answer = "";
  const s = await inNewYork(t, (r) => (r.messages.at(-1)!.role === "tool" ? { text: answer } : { tools: [["set_reminder", call]] }));
  for (const [asked, set, said] of [
    ["remind me 20 minutes before my 5pm call", { text: "your 5 PM call", at: "2026-12-22T16:40:00-05:00" }, "I'll remind you at 4:40 PM, 20 minutes before your call at 5 PM."],
    ["remind me tonight at 8 to pack for tomorrow", { text: "pack for tomorrow", at: "2026-12-22T20:00:00-05:00" }, "Done! I'll remind you at 8 PM to pack for tomorrow."],
    ["remind me tomorrow at 7 to pick up milk and eggs at the market", { text: "pick up milk and eggs", at: "2026-12-23T07:00:00-05:00" }, "All set: tomorrow at 7 AM."],
    ["remind me in an hour to stretch", { text: "stretch", in_minutes: 60 }, "I'll remind you in about an hour, at 3 PM."],
    ["remind me on christmas at 9 to call grandma", { text: "call grandma", at: "2026-12-25T09:00:00-05:00" }, "Reminder set for Friday, December 25 at 9:00 AM."],
  ] as const) {
    [call, answer] = [set, said];
    const from = s.asked.length;
    assert.deepEqual(await s.say(alice, asked), [said]);
    assert.equal(s.asked.length - from, 2, asked);
  }
});

test("E-2035: \"All set!\" to a message with more times than reminders: the person reads what is set, and no model is told to set one more", async (t) => {
  for (const [asked, call, answer, is] of [
    ["remind me at 5 that dinner is at 7 and the movie at 9", { text: "dinner at 7, movie at 9", at: "2026-12-22T17:00:00-05:00" }, "All set!", "“dinner at 7, movie at 9”, today at 5:00 PM"],
    ["wake me at 6 so i can catch the train at 7:15", { text: "catch the train at 7:15", at: "2026-12-23T06:00:00-05:00" }, "You got it 👍", "“catch the train at 7:15”, tomorrow at 6:00 AM"],
    ["set one alarm for 6 tomorrow morning and one for 7", { text: "alarm", at: "2026-12-23T06:00:00-05:00" }, "Both are set.", "“alarm”, tomorrow at 6:00 AM"],
    ["remind me at 5 to call mom. also at 6 to feed the cat", { text: "call mom", at: "2026-12-22T17:00:00-05:00" }, "All set!", "“call mom”, today at 5:00 PM"],
  ] as const) {
    // Told that something is missing, this model sets one more, whether it was asked for or not.
    const s = await inNewYork(t, (r, last) => (/IMPEX check/.test(last) ? { tools: [["set_reminder", { ...call, text: "one more" }]] } : r.messages.at(-1)!.role === "tool" ? { text: answer } : { tools: [["set_reminder", call]] })), from = s.asked.length;
    assert.deepEqual(await s.say(alice, asked), [`${answer}\n\nThis is what is set: ${is}.`]);
    assert.equal(s.asked.length - from, 2, asked);
    assert.equal(s.reminders().length, 1, asked);
    await s.close();
  }
  // Both are set, or the answer names the one time itself, or there is one: nothing is added.
  let answer = "Both are set.", calls: [string, object][] = [["set_reminder", { text: "call mom", at: "2026-12-22T17:00:00-05:00" }], ["set_reminder", { text: "feed the cat", at: "2026-12-22T18:00:00-05:00" }]];
  const s = await inNewYork(t, (r) => (r.messages.at(-1)!.role === "tool" ? { text: answer } : { tools: calls }));
  assert.deepEqual(await s.say(alice, "remind me at 5 to call mom and at 6 to feed the cat"), [answer]);
  [answer, calls] = ["You'll hear from me at 4 PM, so you're ready for dinner at 7.", [["set_reminder", { text: "dinner at 7", at: "2026-12-22T16:00:00-05:00" }]]];
  assert.deepEqual(await s.say(alice, "remind me at 4 that dinner is at 7"), [answer]);
  [answer, calls] = ["Done!", [["set_reminder", { text: "the plumber comes between 5 and 6", at: "2026-12-22T16:30:00-05:00" }]]];
  assert.deepEqual(await s.say(alice, "remind me at 4:30 that the plumber comes between 5 and 6"), [answer]);
});

test("E-2035: one of two on another day is seen in the answer, and one reminder with two times in it is one", async (t) => {
  let call: object = {}, answer = "";
  const s = await inNewYork(t, (r) => (r.messages.at(-1)!.role === "tool" || /IMPEX check/.test(r.messages.at(-1)!.text) ? { text: answer } : { tools: [["set_reminder", call]] }));
  [call, answer] = [{ text: "pay the rent", at: "2026-12-23T08:00:00-05:00" }, "I'll remind you tomorrow at 8 AM to pay the rent and Friday at noon to call the bank."];
  assert.deepEqual(await s.say(alice, "remind me tomorrow at 8 to pay the rent and friday at noon to call the bank"), [`${answer}\n\nTo be clear: this is what is set: “pay the rent”, tomorrow at 8:00 AM.`]);
  [call, answer] = [{ text: "dinner is at 7 and the movie at 9", at: "2026-12-22T17:00:00-05:00" }, "I'll remind you at 5 PM that dinner is at 7 and the movie at 9."];
  assert.deepEqual(await s.say(alice, "remind me at 5 that dinner is at 7 and the movie at 9"), [answer]);
});

/** Every quarter of an hour of a day, on the clock of each zone, as [the moment, the same clock written with a Z]. */
const ZONES = ["America/New_York", "America/Chicago", "America/Los_Angeles", "America/Sao_Paulo", "America/Halifax", "America/St_Johns", "Europe/Berlin", "Africa/Lagos", "Asia/Kolkata", "Asia/Tokyo", "Australia/Sydney"];
const moment = (zone: string, minutes: number): [at: number, slip: string] => { const u = Date.UTC(2026, 11, 29, 0, minutes); return [u - zoneOffsetMin(zone, u) * 60_000, new Date(u).toISOString()]; };

test("E-2035: a moment that is written right stays, in every zone, when the time in the message is another thing's", () => {
  for (const said of ["my flight is at 9 am, remind me early enough", "i have the dentist tomorrow at 3pm, remind me in the morning", "wake me up for my 9 am flight", "remind me in the evening that the plumber comes at 8 am", "the movie is at 7 pm, remind me when i should leave", "remind me in the morning about the dentist at 3pm", "9am flight tomorrow, wake me in time", "i need to be at work at 8 am. remind me to iron a shirt", "remind me tomorrow morning, the package comes at 2pm",
    "remind me a few hours before my 6 pm shift", "remind me to pack tonight, bus leaves at 7 am", "remind me the night before, my exam is at 10 am", "dinner with ana at 8pm, remind me to book a table", "remind me to leave before 5 pm"]) for (const zone of ZONES) for (let m = 0; m < 1_440; m += 15) {
    const [at] = moment(zone, m);
    assert.equal(momentOf(new Date(at).toISOString(), said, zone), at, `${said}: ${m / 60} in ${zone}`);
  }
});

test("E-2035: counted from a time in the message, the moment stays where it is right, and is read as theirs where it was written with London's sign", () => {
  for (const zone of ZONES) for (let hour = 5; hour <= 21; hour++) for (const [words, minutes] of [["45 minutes before", -45], ["2 hours ahead", -120], ["half an hour after", 30], ["an hour and a half earlier", -90], ["3 hrs prior", -180]] as const) {
    const said = `my bus is at ${hour % 12 || 12} ${hour < 12 ? "am" : "pm"}, remind me ${words}`, [at, slip] = moment(zone, hour * 60 + minutes);
    assert.equal(momentOf(new Date(at).toISOString(), said, zone), at, `${said} in ${zone}`);
    assert.equal(momentOf(slip, said, zone), at, `${said}, ${slip} in ${zone}`);
  }
  // The order's own time, wherever it stands in the message.
  for (const [said, hour] of [["remind me at 9pm to lock the door", 21], ["remind me to call mom at 5 pm", 17], ["tomorrow at 8 am can you remind me to water the plants", 8], ["actually 6 pm", 18], ["make it 7:00 pm", 19], ["hey remind me on friday at 10 am to renew my license", 10], ["remind me at 5 pm that dinner is at 7 pm", 17], ["my flight is at 9 am, wake me at 5 am", 5], ["remind me tomorrow morning at 8 am to pay the rent", 8]] as const) for (const zone of ZONES) {
    const [at, slip] = moment(zone, hour * 60);
    assert.deepEqual([momentOf(new Date(at).toISOString(), said, zone), momentOf(slip, said, zone)], [at, at], `${said} in ${zone}`);
  }
});

test("E-2035: when a repeating job was refused, \"Done.\" and \"every Sunday evening it is\" do not stand; an answer that says so or asks does", async (t) => {
  for (const [asked, answer] of [["every sunday evening give me a recipe idea", "Every Sunday evening you'll get a recipe idea."], ["each weekday at 7 say if i need an umbrella", "Done ✅"], ["every morning at 6 one line of motivation", "You got it!"]] as const) {
    const s = await setup(t, (r, last) => (r.messages.at(-1)!.role === "tool" || /IMPEX check/.test(last) ? { text: answer } : { tools: [["schedule_job", { what: asked, time: "07:00", repeat: "daily" }]] }));
    await s.pair(alice);
    assert.match((await s.say(alice, asked)).join("\n"), /\n\nTo be clear: nothing is scheduled yet\./, asked);
    await s.close();
  }
  for (const answer of ["Which city are you in? Then I'll set it up.", "I couldn't set that up yet: I need your city first."]) {
    const s = await setup(t, (r) => (r.messages.at(-1)!.role === "tool" ? { text: answer } : { tools: [["schedule_job", { what: "a poem", time: "07:00", repeat: "daily" }]] })), a = await s.pair(alice), from = s.asked.length;
    assert.ok(a);
    assert.deepEqual(await s.say(alice, "every day at 7 write me a poem"), [answer]);
    assert.equal(s.asked.length - from, 2);
    await s.close();
  }
});

test("E-2035: a waiting reminder about something else, or for another day, does not stand for the one that was asked for", async (t) => {
  let answer = "";
  const s = await inNewYork(t, () => ({ text: answer }));
  for (const [text, at] of [["call mom", "2026-12-22T22:00:00Z"], ["take the pills", "2026-12-23T01:00:00Z"], ["pick up the kids from school", "2026-12-22T20:30:00Z"]] as const) s.platform.jobs.enqueue(s.account, "reminder", { text }, { runAt: Date.parse(at), maxAttempts: 3 });
  for (const [asked, said] of [["remind me at 6 to call dad", "I've set the reminder to call dad."], ["remind me tomorrow to take the car to the shop", "Reminder set!"], ["remind me friday at 5 to call mom", "Done, reminder set for Friday at 5 PM."], ["remind me at 9 to call mom again", "Will do!"]] as const) {
    answer = said;
    assert.match((await s.say(alice, asked))[0]!, /\n\nTo be clear: no reminder is set yet\./, asked);
  }
  for (const [asked, said] of [["remind me at 5 to call mom", "It's already set: I'll remind you at 5 PM to call mom."], ["ok thanks, and the pills?", "I'll remind you at 8 PM to take the pills."], ["remind me at 3:30 to pick up my kids", "That one is set already, 3:30 PM."]] as const) {
    answer = said;
    assert.deepEqual(await s.say(alice, asked), [said]);
  }
});

// ---- E-2036: what is to come again and again ----

test("E-2036: a thing promised for every day, with nothing scheduled, does not stand; an answer that only speaks of every day does", async (t) => {
  let answer = "";
  const s = await inNewYork(t, () => ({ text: answer }));
  for (const [asked, said] of [["text me the weather every morning at 8", "You got it! I'll send you the weather every morning at 8 AM."], ["ask me every night at 9 if i took my pills", "Sure, I'll ask you every night at 9."], ["give me a motivational quote every monday", "Love it. Every Monday you'll get a new quote from me."], ["send me a joke every day at noon", "Will do!"]] as const) {
    answer = said;
    assert.equal((await s.say(alice, asked))[0], `${said}\n\nTo be clear: nothing is scheduled yet. Tell me what it's for and at what time, and I'll set it up.`);
    assert.match(s.asked.at(-1)!.messages.at(-1)!.text, /Call schedule_job now/);
  }
  answer = "Of course, I'll check on you at 9 tonight.";
  assert.match((await s.say(alice, "can you check on me at 9 tonight"))[0]!, /To be clear: no reminder is set yet/);
  for (const [asked, said] of [["give me one exercise for every day", "I'll give you one for every day: Monday squats, Tuesday push-ups."], ["how can i save money", "I'll show you how to save a little every month: cook twice, cancel one subscription."]] as const) {
    answer = said;
    assert.deepEqual(await s.say(alice, asked), [said]);
  }
});

// ---- E-2037: a text that was sent stands for the word about that text only ----

test("E-2037: after one text that was really sent, another one that was not does not stand", () => {
  const claims = (text: string, reply: string, earlier: Told[]) => unbackedClaims(reply, new Set(), true, new Map(), { text, earlier: () => earlier, waits: () => false }).join();
  const late: Told[] = [{ asked: "text my brother +12025550177 that i'm late", text: "I've texted +12025550177 for you: “I'm late.”" }], both = [...late, { asked: "and tell mom i'm on my way", text: "I've texted your mom." }], alarm = [{ asked: "set an alarm for 7", text: "Your alarm is set for 7 AM." }];
  for (const [text, reply, earlier] of [
    ["ok and ron too", "Done, I've texted Ron too.", late], ["and my mom, she worries", "I've sent the text to your mom as well.", late], ["same for the babysitter please", "Your message was sent to the babysitter.", late], ["now ron: dinner at 8", "I've texted Ron: dinner at 8.", late], ["yes do it", "I've sent your text to Ron.", late],
    ["and her too", "I've texted her too.", late], ["one more, hurry up", "I've texted +12025550177: “Hurry up.”", late], ["ron as well", "Texted Ron ✅", late], ["and the sitter", "Message sent to the sitter!", late], ["and my dad", "I've texted your dad.", both],
  ] as const) assert.match(claims(text, reply, earlier), /^To be clear: no text was sent to anyone just now\.$/, text);
  assert.match(claims("and one for sunday", "Your alarm is set for Sunday at 7 AM.", alarm), /no alarm or timer was set on your iPhone just now/);
  for (const [text, reply, earlier] of [
    ["did it go out", "Yes, I've texted +12025550177: “I'm late.”", late], ["thanks", "You're welcome! I've texted your brother, so he knows.", late], ["did you text mom too?", "Yes, I've texted your mom too.", both], ["thx", "I sent the text, so you're all good.", late], ["when is my alarm", "Your alarm is set for Wednesday at 7 AM.", alarm],
  ] as const) assert.equal(claims(text, reply, earlier), "", text);
  for (const reply of ["The message was sent by the school at 3 PM.", "Text sent at 3 AM is rarely smart.", "He texted you first, so answer him."]) assert.equal(claims("what do you think", reply, []), "", reply);
});

test("E-2037: \"and ron too\" in a whole conversation", async (t) => {
  const s = await setup(t, () => ({ text: "Done, I've texted Ron too." })), store = s.platform.store.tenant(await s.pair(alice)), c = store.conversations()[0]!.id;
  store.addMessage(c, "user", "text +12025550177 that i'm late");
  store.addMessage(c, "assistant", "I've texted +12025550177 for you: “I'm late.”");
  assert.deepEqual(await s.say(alice, "ok and ron too"), ["Done, I've texted Ron too.\n\nTo be clear: no text was sent to anyone just now."]);
});

test("E-2220: \"tomorrow at 8am\" as 1440 minutes is not set for this time tomorrow", async (t) => {
  const s = await inNewYork(t, (r, last) => r.messages.at(-1)!.role === "tool" ? (/they named a clock time/.test(r.messages.at(-1)!.text) ? { tools: [["set_reminder", { text: "take out the recycling", at: "2026-12-23T08:00:00-05:00" }]] } : { text: "Reminder set." })
    : { tools: [["set_reminder", /minutes/.test(last) ? { text: "stretch", in_minutes: 20 } : { text: "take out the recycling", in_minutes: 1_440 }]] });
  await s.say(alice, "remind me tomorrow at 8am to take out the recycling");
  assert.deepEqual(s.reminders(), ["take out the recycling 2026-12-23T13:00"]);
  await s.say(alice, "remind me in 20 minutes to stretch");
  assert.equal(s.reminders().length, 2);
});
