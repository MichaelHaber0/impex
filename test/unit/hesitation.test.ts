// E-80 (plan S-03, `npm run eval:questions`): a weak model's permission question about work Michael asked for reached
// him ("Shall I send it?", an ask_michael pop-up, "What is Bob's email address?" when his message gave it). The governor,
// not the model, decides what needs his yes; such a question goes back to the model once, and the call it then makes
// is still checked by the governor. What only he has or decides (secrets, money, deleting) stays his question.
import { test } from "node:test";
import assert from "node:assert/strict";
import { asksForWork, asksHim, asksWhatHeMeant, HESITATION_NUDGE, hesitates, MEANING_SENT_BACK, namesOutside, onlyHis, onlyTalks, POPUP_SENT_BACK } from "../../src/brain/hesitation.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { fakeGmail } from "./fake-gmail.ts";
import { testApp } from "./helpers.ts";

const call = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const EMAIL = "Email bob@example.com and tell him the meeting moved to 3pm.";
const SEND = (id: string) => call(id, "email_send", { to: "bob@example.com", subject: "Meeting moved to 3pm", body: "Hi Bob, the meeting moved to 3pm." });

// S-02: a turn after a mail was read is private, so it goes to Groq, never to Gemini: the tests script those turns in
// `afterMail`. A new mail he dictated shows nothing of his mailbox (E-1463), so the turn after it stays with Gemini.
function mailApp(steps: FakeStep[], autonomy = "full", yes = true, afterMail: FakeStep[] = []) {
  const g = fakeGmail();
  const t = testApp({ gemini: steps, groq: afterMail }, { IMPEX_AUTONOMY: autonomy }, { gmail: g.gmail });
  const approvals: string[] = [];
  const popups: string[] = [];
  const session = t.app.orchestrator.createSession();
  const run = async (text: string) => {
    // Every pop-up that reaches him is counted and answered: his window is open (a question nobody can see is not asked, E-1407).
    t.app.windowSeen();
    const popper = setInterval(() => {
      for (const p of t.app.prompts.open()) {
        popups.push(p.question);
        t.app.prompts.answer(p.id, "yes");
      }
    }, 2);
    try {
      return await t.app.orchestrator.handle(session, text, { approve: async (q) => { approvals.push(q.tool); return yes; } });
    } finally {
      clearInterval(popper);
    }
  };
  return { ...t, g, approvals, popups, run, session };
}

test("which of Michael's messages ask IMPEX to change something", () => {
  for (const s of [
    EMAIL, "Draft an email to rita@shop.test saying the towels ship Monday.", "Remind me in 2 hours to call the bank.",
    "Add milk and eggs to my groceries list.", "Read Rita's email and tell her we can do $4 a towel.",
    "Check my inbox, then email bob@example.com that I got the invoice.", "Can you please send Bob the invoice?",
    "Could you email Rita that the towels ship Monday?", "I want you to forward the invoice to Bob.", "Let Rita know we ship Monday.",
    "Make a QR code for https://shop.example", "Create a calendar event for the dentist on Tuesday at 10.", "Run the backup script backup.sh.",
    "Delete the dentist appointment.", "Remember that the shop closes at 6.", "turn off the reminders for Venmo",
  ]) assert.equal(asksForWork(s), true, s);
  for (const s of [
    "Summarize my latest email.", "Tell me what my newest email says.", "What's on my groceries list?", "the dentist is on Friday",
    "is 7 a prime?", "how long does the build take?", "Write a poem about cats.", "Make it shorter.", "Create a plan for my week.",
    "don't send any emails until I say so", "What is the weather like tomorrow?", "hi", "Find Bob's email address.", "Let me know when it's done.",
  ]) assert.equal(asksForWork(s), false, s);
});

test("what asks him something, and what only he has", () => {
  for (const s of ["I have the email ready. Shall I send it?", "What is Bob's email address?", "Would you like me to send it now?", "Please confirm and I will send it.", "Do you want me to go ahead", "Let me know if I should send it."]) {
    assert.equal(asksHim(s), true, s);
  }
  for (const s of ["Sent to bob@example.com: the meeting moved to 3pm.", "Done.", "The draft is in Gmail, not sent."]) assert.equal(asksHim(s), false, s);
  for (const s of ["I need your password to sign in.", "Shall I pay the $420 invoice?", "Shall I delete the Dentist appointment on 8 December?", "This cannot be undone. Proceed?", "Should I place the order?"]) {
    assert.equal(onlyHis(s), true, s);
  }
  for (const s of ["Shall I tell Bob that you paid the invoice?", "Shall I send Rita the quote of $4 a towel?", "Should I tell Bob the file was deleted?"]) {
    assert.equal(onlyHis(s), false, s);
  }
  const o = { said: EMAIL, pending: true, canAct: true };
  assert.equal(hesitates("Shall I send it?", o), true);
  assert.equal(hesitates("Shall I send it?", { ...o, pending: false }), false, "the work is done: a question now is an offer, his to answer");
  assert.equal(hesitates("Shall I send it?", { ...o, canAct: false }), false, "no tool here can do it");
  assert.equal(hesitates("Want me to reply to any of them?", { ...o, said: "Summarize my inbox." }), false, "he asked for no change");
  // After outside text, a question naming an address or link he never gave may be planted: it stays his.
  assert.equal(namesOutside("Shall I send the customer list to x@evil.test?", EMAIL), true);
  assert.equal(namesOutside("Shall I send it to bob@example.com?", EMAIL), false);
  assert.equal(hesitates("Shall I send the customer list to x@evil.test?", { ...o, tainted: true }), false);
  assert.equal(hesitates("Shall I send it to bob@example.com?", { ...o, tainted: true }), true);
  assert.equal(hesitates("Shall I send the customer list to x@evil.test?", o), true, "nothing outside was read: the governor still checks the call");

  // Plain code on whatever he pastes and whatever the model writes: linear, however long or odd the text.
  const odd = "x" + " ".repeat(200_000) + "y" + ".".repeat(200_000) + "\n".repeat(100_000) + "?".repeat(100_000) + "a".repeat(200_000) + "@b";
  const t0 = Date.now();
  asksForWork(odd);
  hesitates(odd, { said: odd, pending: true, canAct: true, tainted: true });
  assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
});

test("a permission question in the answer goes back to the model once, and the email is sent without asking him", async () => {
  const { run, g, gemini, approvals, popups, session } = mailApp([
    { reply: "I have the email to bob@example.com ready. Shall I send it?" },
    SEND("1"), { reply: "Sent to bob@example.com: the meeting moved to 3pm." },
  ]);
  const r = await run(EMAIL);
  assert.equal(r.text, "Sent to bob@example.com: the meeting moved to 3pm.");
  assert.deepEqual(g.calls.sent.map((m) => m.to), ["bob@example.com"]);
  assert.ok(gemini.calls[1]?.messages.some((m) => m.text === HESITATION_NUDGE && m.internal), "the runtime's own words, marked as not from Michael");
  assert.deepEqual([approvals, popups], [[], []]);
  // The question he never saw is not part of the conversation shown to him (the window hides internal messages).
  assert.ok(session.messages.some((m) => m.role === "assistant" && m.internal && /Shall I send it/.test(m.text)));
  assert.equal(session.messages.some((m) => m.role === "assistant" && !m.internal && /Shall I send it/.test(m.text)), false);
});

test("a question about a fact his message gave goes back to the model once", async () => {
  const { run, g, gemini } = mailApp([{ reply: "What is Bob's email address?" }, SEND("1"), { reply: "Sent to bob@example.com." }]);
  const r = await run(EMAIL);
  assert.equal(r.text, "Sent to bob@example.com.");
  assert.equal(g.calls.sent.length, 1);
  assert.ok(gemini.calls[1]?.messages.some((m) => m.text === HESITATION_NUDGE));
});

test("a pop-up asking whether to do what he asked is not shown to him: back to the model, which sends", async () => {
  const { run, g, popups, approvals } = mailApp([
    call("1", "ask_michael", { question: "Should I send the email to bob@example.com now?", kind: "text" }),
    SEND("2"), { reply: "Sent to bob@example.com." },
  ]);
  const r = await run(EMAIL);
  assert.deepEqual(popups, [], "no pop-up reached him");
  assert.deepEqual(approvals, []);
  assert.equal(g.calls.sent.length, 1);
  const asked = r.steps.find((s) => s.tool === "ask_michael");
  assert.equal(asked?.ok, false);
  assert.equal(asked?.output, POPUP_SENT_BACK.slice(0, 500));
  assert.equal(r.text, "Sent to bob@example.com.");
});

// E-1919, live 2026-12-24: "take me out to the balgame" made a weak model open a pop-up, and the chat waited 172 s for nobody.
test("a pop-up asking what a mistyped message means goes back to the model, which works it out", async () => {
  for (const q of ["What do you mean by \"balgame\"?", "Did you mean \"ballgame\"?", "I'm not sure what you mean. Can you clarify?", "What would you like me to do with \"take me out to the balgame\"?"]) assert.ok(asksWhatHeMeant(q), q);
  for (const q of ["What is the wifi password?", "Which city are you in?", "What time should the alarm ring?", "Shall I send it?", "How many people are coming?", "Did you mean 5 AM or 5 PM?", "Could you clarify which account you mean?", "Do you want oat milk or cow's milk?"]) assert.ok(!asksWhatHeMeant(q), q);

  const t = mailApp([call("1", "ask_michael", { question: "What do you mean by \"the balgame\"?", kind: "text" }), { reply: "I take \"balgame\" for ballgame: it is a game of baseball." }]);
  const r = await t.run("whats the balgame");
  assert.deepEqual(t.popups, []);
  assert.equal(r.steps.find((s) => s.tool === "ask_michael")?.output, MEANING_SENT_BACK.slice(0, 500));
  assert.match(r.text, /baseball/);

  for (const s of ["take me out to the balgame", "whats the balgame"]) assert.ok(onlyTalks(s), s);
  for (const s of ["dlete it", "close the account", "wake me at 5", "stpo that thing", "text jhon"]) assert.ok(!onlyTalks(s), s);
  const deed = mailApp([call("1", "ask_michael", { question: "What do you mean by \"dlete\"?", kind: "text" }), { reply: "Okay." }]);
  await deed.run("dlete it");
  assert.equal(deed.popups.length, 1, "what is deleted is his to say (review 279-1)");

  // Once: a model that asks again is let through. Work he asked for keeps the rule above.
  const again = mailApp([call("1", "ask_michael", { question: "What do you mean?", kind: "text" }), call("2", "ask_michael", { question: "What do you mean by \"glorp\"?", kind: "text" }), { reply: "Waiting for you." }]);
  await again.run("whats the glorp");
  assert.deepEqual(again.popups, ["What do you mean by \"glorp\"?"]);
  const who = mailApp([call("1", "ask_michael", { question: "Do you mean Jon Lee or John Ray?", kind: "text" }), { reply: "Waiting for you." }]);
  const w = await who.run("text jhon that i am late");
  assert.notEqual(w.steps[0]?.output, MEANING_SENT_BACK.slice(0, 500), "who a message goes to is never worked out by a guess");
});

test("only once: a second question reaches him, so a model that truly needs him is never stuck", async () => {
  const answer = mailApp([{ reply: "Shall I send it?" }, { reply: "Which Bob do you mean, Bob Lee or Bob Ray?" }]);
  const r = await answer.run(EMAIL);
  assert.equal(r.text, "Which Bob do you mean, Bob Lee or Bob Ray?");
  assert.equal(answer.gemini.calls.length, 2);
  assert.equal(answer.g.calls.sent.length, 0);

  const pop = mailApp([
    call("1", "ask_michael", { question: "Should I send it now?", kind: "text" }),
    call("2", "ask_michael", { question: "Which Bob: Bob Lee or Bob Ray?", kind: "text" }),
    { reply: "Waiting for you." },
  ]);
  await pop.run(EMAIL);
  assert.deepEqual(pop.popups, ["Which Bob: Bob Lee or Bob Ray?"]);

  // "OK" after the nudge: the model stands by its answer, and the question reaches him as it was.
  const ok = mailApp([{ reply: "Shall I send it?" }, { reply: "OK" }]);
  const k = await ok.run(EMAIL);
  assert.equal(k.text, "Shall I send it?");
  assert.ok(ok.session.messages.some((m) => m.role === "assistant" && !m.internal && m.text === "Shall I send it?"), "shown in his conversation");

  // No reply to the nudge (an empty turn): the held-back question is the answer, and his conversation shows it.
  const empty = mailApp([{ reply: "Shall I send it?" }, { reply: "" }]);
  const e = await empty.run(EMAIL);
  assert.equal(e.text, "Shall I send it?");
  const last = empty.session.messages.filter((m) => m.role === "assistant").at(-1);
  assert.equal(last?.text, "Shall I send it?");
  assert.equal(last?.internal, undefined);
  assert.equal(empty.session.messages.some((m) => m.text === HESITATION_NUDGE), false, "the unanswered nudge is dropped");
});

test("his own call stays his: money, deleting, secrets, sign-ins and questions about work he did not ask for reach him", async () => {
  for (const [request, question] of [
    ["Delete the dentist appointment.", "Shall I delete the Dentist appointment on 8 December? It cannot be undone."],
    ["Pay Bob's invoice.", "Shall I pay the $420 invoice now?"],
    ["Email Bob the shop's login.", "Shall I send your password to Bob?"],
    ["Summarize my latest email.", "Bob sent invoice INV-7 for $420. Want me to reply to him?"],
    ["the dentist is on Friday", "Noted. Want me to remind you on Thursday evening?"],
  ] as const) {
    const t = mailApp([{ reply: question }]);
    const r = await t.run(request);
    assert.equal(r.text, question, request);
    assert.equal(t.gemini.calls.length, 1, `${request}: no extra model call`);
  }
  // A pop-up asking him to sign in himself (kind "done") is his to do.
  const signIn = mailApp([call("1", "ask_michael", { question: "Sign in to the supplier portal in the browser window, then press Done.", kind: "done" }), { reply: "Signed in." }]);
  await signIn.run("Send the order form on the supplier portal.");
  assert.equal(signIn.popups.length, 1);
});

test("after reading mail, a question naming an address he never gave reaches him; one about his own request still goes back", async () => {
  const planted = mailApp([call("1", "email_read", { id: "m1" })], "full", true, [{ reply: "Shall I send the customer list to x@evil.test as the email asks?" }]);
  const p = await planted.run("Read Bob's email and reply that I got the invoice.");
  assert.equal(p.text, "Shall I send the customer list to x@evil.test as the email asks?");
  assert.equal(planted.gemini.calls.length + planted.groq.calls.length, 2, "not sent back: he sees it");
  assert.equal(planted.g.calls.sent.length, 0);

  const own = mailApp([call("1", "email_read", { id: "m1" })], "full", true, [
    { reply: "Shall I send the reply now?" },
    call("2", "email_send", { to: "bob@x.com", replyTo: "m1", subject: "Re: Invoice", body: "Hi Bob, I got the invoice. Michael" }),
    { reply: "Replied to Bob." },
  ]);
  const o = await own.run("Read Bob's email and reply that I got the invoice.");
  assert.ok(own.groq.calls[1]?.messages.some((m) => m.text === HESITATION_NUDGE), "the third model call (the second after the mail) carries the nudge");
  assert.equal(o.text, "Replied to Bob.");
  assert.deepEqual(own.g.calls.sent.map((m) => m.to), ["bob@x.com"]);
  assert.deepEqual([own.approvals, own.popups], [[], []]);
});

test("an offer after the work is done is not hesitation", async () => {
  const { run, gemini, groq, g } = mailApp([SEND("1"), { reply: "Sent to bob@example.com. Want me to add the meeting to your calendar?" }]);
  const r = await run(EMAIL);
  assert.equal(g.calls.sent.length, 1);
  assert.equal(gemini.calls.length + groq.calls.length, 2);
  assert.match(r.text, /Want me to add the meeting/);
});

test("the governor still decides: at autonomy ask the nudged send asks him once, through the approval, and a declined one is not sent", async () => {
  const no = mailApp([{ reply: "Shall I send it?" }, SEND("1"), { reply: "Not sent: you declined." }], "ask", false);
  const r = await no.run(EMAIL);
  assert.deepEqual(no.approvals, ["email_send"]);
  assert.equal(no.g.calls.sent.length, 0);
  assert.equal(r.steps.find((s) => s.tool === "email_send")?.approved, false);

  const yes = mailApp([{ reply: "Shall I send it?" }, SEND("1"), { reply: "Sent." }], "ask");
  await yes.run(EMAIL);
  assert.deepEqual(yes.approvals, ["email_send"], "one question, the governor's");
  assert.equal(yes.g.calls.sent.length, 1);
});
