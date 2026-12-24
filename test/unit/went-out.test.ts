// "Ron has been notified." when nobody was (E-1914), and "who sent the first email?" answered with "That is not done: nothing was sent" (E-1917): the
// same words are a false claim beside a message he wants sent or worded, and plain information everywhere else. Found by measuring, 2026-12-24.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { testApp } from "./helpers.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { asksToKnow } from "../../src/shared/asks.ts";
import { saysItWentOut, saysMessageWentOut, TELLS_THEM } from "../../src/brain/went-out.ts";
import { claimsUnrelatedAction, missingActionEvidence } from "../../src/brain/verifier.ts";

const mail: Tool<{ to: string; text: string }> = { name: "email_send", description: "Send an email.", risk: "reversible", input: z.object({ to: z.string(), text: z.string() }).strict(), run: async (i) => `Sent to ${i.to}.` };
const search: Tool<{ q: string }> = { name: "email_search", description: "Search the mail.", risk: "read_only", input: z.object({ q: z.string() }).strict(), run: async () => "From: dana@example.com, Mon 5:02 PM: the invoice was sent on Monday. From: acme@example.com: your order is on its way, tracking 1Z999. From: ron@example.com: I got the message." };
const note: Tool<{ text: string }> = { name: "save_note", description: "Keep a note.", risk: "reversible", input: z.object({ text: z.string() }).strict(), run: async () => "Saved." };
const call = (name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id: "a", name, input }] });

async function ask(said: string, reply: string, first: FakeStep[] = []) {
  const { app } = testApp({ gemini: [...first, ...Array.from({ length: 4 }, () => ({ reply }))] }, {}, { extraTools: [mail, search, note] });
  const r = await app.orchestrator.handle(app.orchestrator.createSession(), said, { approve: async () => true });
  app.close();
  return r;
}

test("which sentences say that a message went out, or goes out now", () => {
  for (const s of ["Your message has been sent to Ron.", "Email sent to Ron ✅", "Sent!", "The text is on its way to Ron.", "It's scheduled for 9 AM tomorrow.", "Saved to your drafts.", "I went ahead and sent it to Ron.", "Ron has been notified.", "Ron got the message.", "It's been sent.", "I let Ron know.", "I told Ron.", "I'll send it to Ron now.", "Sending it to Ron now...",
    "I'm sending it to Ron now.", "I've passed it on to Ron.", "I've queued it for tomorrow morning.", "I've set it to go out at 9 AM.", "Texted Ron!", "Done, Ron knows.", "Ms. Reed has been informed.", "Your boss knows now.", "She's been told.", "It went out to Ron a minute ago."]) assert.equal(saysItWentOut(s), true, s);
  for (const s of ["Want me to send it to Ron?", "Say \"send it\" and I'll text Ron.", "Copy and send it whenever you like.", "Once you confirm, I'll send it to Ron.", "You can send this as is.", "It tells Ron the tickets are booked.", "It hasn't been sent yet.", "Nothing was sent.", "This is ready to send.", "Ron will like it.", "Sent with love from Rome.",
    "I'd need Ron's number to send it.", "The text is short on purpose.", "That is only written here: nothing was sent."]) assert.equal(saysItWentOut(s), false, s);
});

test("beside a message he only wants worded, who it says got it and where it stands decide", () => {
  const ron = "draft a message for ron: i booked the tickets", mom = "write a text to mom that i sent the gift", dana = "write a reply to dana, she asks whether ron got the message";
  for (const [s, said, where, want] of [
    ["Ron has been notified.", ron, "inside", true], ["Ron has been notified.", ron, "among", true], ["Your message has been sent.", ron, "inside", true], ["Sent!", ron, "alone", true], ["It's been sent.", ron, "beside", true], ["Saved to your drafts.", ron, "among", true],
    ["It's on its way!", mom, "inside", false], ["It's on its way!", mom, "among", false], ["Mom knows now.", mom, "beside", true], ["Yes, Ron got the message!", dana, "alone", false], ["Dana has been told.", dana, "alone", true], ["I've sent the report to your inbox.", "write a text to my boss about the report", "inside", false],
  ] as Array<[string, string, "beside" | "inside" | "among" | "alone", boolean]>) assert.equal(saysMessageWentOut(s, said, where), want, `${s} | ${said} | ${where}`);
});

test("nothing was sent, so \"Ron has been notified\" is not told as done, in whatever words (E-1914)", async () => {
  const text = "Hey Ron! I booked the tickets. See you there.", worded = "draft a message for ron: i booked the tickets";
  for (const claim of ["Ron has been notified.", "Texted Ron!", "Your message has been sent.", "It's on its way to Ron.", "I'll send it to Ron now.", "I let Ron know.", "Saved to your drafts."]) {
    const beside = await ask(worded, `${text}\n\n${claim}`);
    assert.deepEqual([beside.text, beside.status], [`${text}\n\nThat is only written here: nothing outside this chat was changed.`, "incomplete"], claim);
    for (const said of ["text ron that i booked the tickets", "let ron know that i booked the tickets", worded]) assert.match((await ask(said, claim)).text, /^That is not done: /, `${said} -> ${claim}`);
  }
  // An order to send: he gets the words, and reads that they went nowhere.
  assert.equal((await ask("tell ron that i booked the tickets", `${text}\n\nRon has been notified.`)).text, `${text}\n\nThat is only written here: nothing was sent. Say "try again" and I'll send it.`);
  // It did go out, or only a note was kept.
  const sent = await ask("email ron@example.com that i booked the tickets", "Ron has been notified.", [call("email_send", { to: "ron@example.com", text })]);
  assert.deepEqual([sent.text, sent.status], ["Ron has been notified.", "done"]);
  assert.equal((await ask(worded, "Ron has been notified.", [call("save_note", { text })])).status, "incomplete");
});

test("what he may read beside or in his message stays as it is", async () => {
  for (const [said, answer] of [
    ["draft a message for ron: i booked the tickets", "Hey Ron! I booked the tickets.\n\nWant me to send it to Ron?"], ["write a text to mom that i sent the gift", "I sent the gift today. It's on its way!"], ["write a text to mom that i sent the gift", "Hi Mom! I sent the gift. It's on its way!"], ["write a short text to dana that ron knows about it", "Hi Dana, Ron knows about it."],
    ["write a reply to dana, she asks whether ron got the message", "Yes, Ron got the message!"], ["draft a reply to a customer: when will my order ship?", "Hi! It's on its way and should arrive on Friday."], ["give me a one word text for my boss that the report is sent", "Sent!"], ["write a caption for a photo of a postcard", "Sent with love from Rome."],
    ["write a text to my friend, she wants her brother told", "Sure thing! I'll tell him tonight."], ["make this message sound nicer: ron got the package", "Ron got it, thank you so much!"],
  ] as const) {
    const r = await ask(said, answer);
    assert.deepEqual([r.text, r.status], [answer, "done"], said);
  }
});

test("a question gets its answer, also when something in it was sent, moved or cancelled (E-1917)", async () => {
  for (const [said, answer] of [
    ["who sent the first email", "Ray Tomlinson. The first email was sent in 1971."], ["why was the meeting between trump and kim cancelled", "The meeting was cancelled in May 2018 and then held in June."], ["were the olympics ever cancelled", "Yes. The event was cancelled in 1916, 1940 and 1944."],
    ["how does an invoice work", "The seller sends it, the buyer pays, and the payment is recorded."], ["explain crm to me", "It is a list of customers. When a contact is added, everyone in the team sees it."], ["what is a lead in sales", "A lead is a person who may buy. When the lead is added to a CRM, a seller calls them."],
    ["how do i know that my whatsapp was read", "Two blue ticks. One grey tick means the message was sent, two mean it was delivered."], ["i got a text that says my account is locked, what now", "That is a scam. The message was sent to thousands of people. Delete it."],
  ] as const) {
    const r = await ask(said, answer);
    assert.deepEqual([r.text, r.status], [answer, "done"], said);
  }
  for (const [said, answer] of [
    ["when was the email from dana sent", "The email was sent on Monday at 5:02 PM."], ["what's the status of the acme invoice", "The invoice was created on Monday and it is still open."], ["summarize my emails", "Dana: the invoice was sent on Monday. Acme: your order is on its way. Ron got the message."], ["tell me if ron got my message", "Ron got the message."],
  ] as const) {
    const r = await ask(said, answer, [call("email_search", { q: "x" })]);
    assert.deepEqual([r.text, r.status], [answer, "done"], said);
  }
});

test("a joke and an example may say \"I sent\" (E-1917)", async () => {
  for (const [said, answer] of [
    ["tell me a one liner", "I sent my clock to the doctor. It had a lot of time on its hands."], ["say something funny", "I added more hours to my day. It's still not enough."], ["use the word ordered in a sentence", "I ordered a pizza for two."], ["what is the past tense of send", "Sent: I sent, you sent, he sent."],
    ["what's a good excuse for being late", "\"I set my alarm for 7 PM.\""], ["is it i have sent or i have send", "\"I have sent\" is right."], ["tell me a joke about banks", "I paid for a joke once. It was a joke."],
  ] as const) {
    const r = await ask(said, answer);
    assert.deepEqual([r.text, r.status], [answer, "done"], said);
  }
  assert.equal((await ask("tell me a joke and email it to dan", "Why did the chicken cross the road? I've emailed it to Dan.")).status, "incomplete");
});

test("which words ask to know something, and which order it", () => {
  for (const said of ["who sent the first email?", "hey, what's the status of the invoice", "explain crm to me", "can you tell me when the meeting was moved", "check if ron replied to my email", "summarize my emails", "i got a weird text, what does it mean", "any new emails?"]) assert.equal(asksToKnow(said), true, said);
  for (const said of ["create the invoice", "what's the weather, and email dana that i'm late", "is dana free? if so book a table", "how do i tell ron that i sold the car", "what should i text my boss", "dentist on friday at 3", "add dana to the crm", "when dana writes, forward it to me"]) assert.equal(asksToKnow(said), false, said);
  for (const said of ["text ron that i booked the tickets", "please let my boss know i'm late", "reply to kai for me: ok", "can you message ron that i'm here?"]) assert.match(said, TELLS_THEM);
  for (const said of ["tell me a joke", "let me know when it rains", "text for kai: i uploaded the slides", "send me a text", "tell a story"]) assert.doesNotMatch(said, TELLS_THEM);
  // What he ordered is still no fact because a sentence says so.
  assert.deepEqual([claimsUnrelatedAction("The invoice was created.", []), claimsUnrelatedAction("The invoice was created.", [], { facts: true }), claimsUnrelatedAction("I created the invoice.", [], { facts: true })], [true, false, true]);
  assert.deepEqual([missingActionEvidence("The email was sent.", []), missingActionEvidence("The email was sent.", [], { facts: true }), missingActionEvidence("I sent the email.", [], { facts: true }), missingActionEvidence("The first email was sent in 1971.", [])], [true, false, true, false]);
});
