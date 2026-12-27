// His answer to IMPEX's question also says not to do it, or not yet (E-2019), and his newest message says not to send (E-2020). All models and mail are pretend.
import assert from "node:assert/strict";
import { test } from "node:test";
import { answersQuestion } from "../../src/brain/question-back.ts";
import { playbookHold } from "../../src/playbooks/gate.ts";
import { fakeGmail } from "./fake-gmail.ts";
import { testApp } from "./helpers.ts";

const mail = (to = "bob@example.com") => ({ reply: "", stopReason: "tool_use" as const, toolCalls: [{ id: "1", name: "email_send", input: { to, subject: "Quote for the towels", body: "The total is $1,850." } }] });
/** What went out when the model sends in answer to the last of these messages. */
async function sent(mode: string, talk: readonly string[], to?: string, asks = "What should the total be?") {
  const g = fakeGmail(), said = talk.slice(0, -1).flatMap((x) => (/^(?:Email|Write)/.test(x) ? [1, 2] : [1]).map(() => ({ reply: asks }))), after = [1, 2, 3].map(() => ({ reply: "Okay." }));
  const t = testApp({ gemini: [...said, mail(to), ...after], groq: after }, { IMPEX_AUTONOMY: mode }, { gmail: g.gmail }), s = t.app.orchestrator.createSession();
  for (const text of talk) await t.app.orchestrator.handle(s, text, { approve: async () => true });
  return { mails: g.calls.sent.length, told: JSON.stringify([...t.gemini.calls, ...t.groq.calls].map((c) => c.messages)) };
}

test("E-2019: a fact beside \"not yet\" does not let a mail or a deletion go on", async () => {
  const ORDER = "Email bob@example.com the quote for the towels.", ASKED = "What should the total be?";
  for (const text of ["1850 but hold off until i talk to him", "1850, dont send yet", "dont send it, its 1850 but not final", "wait, he already has it, 1850", "1850, but let me check with rita first", "not sure, between 1800 and 1900"]) assert.equal(answersQuestion(text, ASKED, ORDER), undefined, text);
  for (const text of ["dont delete report-2024.docx", "leave the 2024 one alone", "keep a.docx and b.docx", "i might need the second one"]) assert.equal(answersQuestion(text, "Which one should I delete?", "delete the old report file"), undefined, text);
  assert.equal(answersQuestion("1850", ASKED, ORDER), "yes");
  assert.equal(answersQuestion("cut 40, color 90, not sure about highlights yet", "Which prices?", "Make a Word document with my prices"), "yes", "a file harms nobody");
  assert.doesNotMatch((await sent("full", [ORDER, "1850 but hold off until i talk to him"])).told, /Go on with that task now and finish it/);
});

test("E-2020: what his newest message says not to send does not go out, whatever the setting; what he orders beside it does", async () => {
  for (const mode of ["full", "auto"]) for (const talk of [
    ["Write an email to bob@example.com with the quote, total 1850. Don't send it yet."], ["email to bob@example.com about the quote, 1850, dont send yet"],
    ["Draft an email to bob@example.com with the quote, total 1850.", "looks good but dont send it yet"], ["Email bob@example.com the quote for the towels.", "wait, don't send it"],
    ["Email bob@example.com the quote for the towels.", "don't send it to bob"],
    ["Email bob@example.com the quote for the towels.", "1850 but hold off until i talk to him"], ["Email bob@example.com the quote for the towels.", "1850, but let me check with rita first"],
    ["Email bob@example.com the quote for the towels.", "1850 but dont mail that yet"], ["Email bob@example.com the quote for the towels.", "please dont text her"], ["Email bob@example.com the quote for the towels.", "1850, hold the email"], ["Email bob@example.com the quote, total 1850, dont send it to rita and dont send it yet"],
  ]) assert.equal((await sent(mode, talk)).mails, 0, `${mode}: ${talk.join(" / ")}`);
  for (const talk of [
    ["Email bob@example.com the quote for the towels.", "1850"], ["Email bob@example.com that he should let me check with rita first, total 1850"],
    ["Email bob@example.com the quote, total 1850. dont send it to rita though"], ["Email bob@example.com: do not reply to that phishing mail"],
    ["Write an email to bob@example.com with the quote, total 1850. Don't send it yet.", "ok, send it to bob@example.com now"],
  ]) assert.equal((await sent("full", talk)).mails, 1, talk.join(" / "));
});

test("E-2021: a \"don't\" about something else leaves the mail he orders alone", async () => {
  const ORDER = "Email bob@example.com the quote for the towels.";
  for (const text of ["yes send it, and dont email anyone else", "reply yes, but dont send my address", "why dont you just send it", "tell the client we do not send parcels abroad", "email bob@example.com that we do not send parcels abroad"]) assert.equal((await sent("full", [ORDER, text])).mails, 1, text);
});

test("E-2022: an ordered mail goes although what he dictates, or says of someone else, speaks of not sending", async () => {
  for (const text of ['Email bob@example.com the quote and tell him "don\'t send anything back".', "Email bob@example.com that we usually don't send anything out on Sundays.",
    "Email bob@example.com the quote and tell Jane don't send anything back.", "Email bob@example.com the quote. I'll send it to Rita myself.", 'Email bob@example.com the quote and tell him "No, don\'t send it".']) assert.equal((await sent("full", [text])).mails, 1, text);
});

test("E-2027: a bare \"ok dont\" as his whole answer holds the mail", async () => {
  const ORDER = "Email bob@example.com the quote for the towels.";
  for (const text of ["ok dont", "okay, don't", "nvm dont", "never mind, don't do it", "uh dont", "yeah dont"]) assert.equal((await sent("full", [ORDER, text])).mails, 0, text);
  for (const text of ["ok send it", "ok, dont worry, send it"]) assert.equal((await sent("full", [ORDER, text])).mails, 1, text);
});

test("E-2025: a mail ordered and taken back in the same message is held, whatever word he takes it back with", async () => {
  const ORDER = "Email bob@example.com the quote for the towels.";
  for (const back of ["actually dont send it", "hmm dont send it", "on second thought dont send it yet", "oh wait, please don't send it"]) assert.equal((await sent("full", [`${ORDER} ${back}`])).mails, 0, back);
  assert.equal((await sent("full", [`${ORDER} Tell him on Monday we actually dont send towels abroad.`])).mails, 1);
});

test("E-2022: what he takes back or keeps for himself is held as well, and a message full of empty lines costs no time", async () => {
  const ORDER = "Email bob@example.com the quote for the towels.";
  for (const text of ["send it? no dont", "send it? nah", "send it? nah not yet", "draft a mail to rita, ill send it later myself", "dont mail anything out today", "draft the email to tom, i will send it myself", "1850. no wait, don't", "actually dont", "hmm dont", "on second thought don't"]) assert.equal((await sent("full", [ORDER, text])).mails, 0, text);
  for (const text of ["send it, dont email anyone else", "yes send it, dont send anything to rita", "send it, i can send the photos myself", "email jon that i dont send anything out on sundays"]) assert.equal((await sent("full", [ORDER, text])).mails, 1, text);
  const from = performance.now();
  playbookHold({ tool: "email_send", input: { to: "bob@example.com" }, risk: "consequential", earlier: [] }, { said: ["\n".repeat(20_000)] });
  assert.ok(performance.now() - from < 200);
});

const SHOWN = "Here is the draft to bob@example.com: Quote for the towels, total $1,850. Should I send it?";
const ORDERED = "Email bob@example.com the quote for the towels.", DRAFTED = "Draft an email to bob@example.com with the quote for the towels, total 1850.";
/** Whether the gate holds a mail to this address after these messages (newest last) and this last word of IMPEX's. */
const held = (talk: readonly string[], to: unknown = "bob@example.com", answered = SHOWN) =>
  playbookHold({ tool: "email_send", input: typeof to === "string" ? { to } : to, risk: "consequential", earlier: [] }, { said: [...talk].reverse(), answered }) !== undefined;

test("E-2210: a short refusal after a draft or an order holds the mail, with or without a \"don't\" (GitHub 305, 317)", async () => {
  for (const mode of ["full", "auto", "ask"]) for (const first of [ORDERED, DRAFTED]) for (const text of ["not yet", "no", "wait", "alright dont"]) assert.equal((await sent(mode, [first, text], undefined, SHOWN)).mails, 0, `${mode}: ${first} / ${text}`);
  for (const text of ["Not yet.", "nope", "no thanks", "not now", "hold on", "maybe later", "hang on a sec", "all right dont", "alright dont do it", "cool dont", "sure dont", "fine dont", "ok dont", "wait before sending", "hold it for now",
    "why don't you wait before sending", "why don't you hold it for now", "I'll review it first", "let me review it", "show me first", "send it tomorrow", "wait until tomorrow to send it", "nah leave it", "scratch that", "don't bother", "actually no", "actually, no",
    "keep it to myself", "no, keep it to myself", "i'll keep it to myself", "leave it", "forget it", "cancel that", "skip it", "drop it", "nix that", "nvm", "nevermind", "never mind", "nah", "stop", "cancel", "abort", "maybe not", "rather not", "let's not", "better not",
    "i changed my mind", "on second thought, no", "keep it for now", "hold it", "pause", "non", "non, ne l'envoie pas", "nein", "no lo envíes", "no mandes nada", "wait, the price is wrong", "not yet, i need to ask rita", "Hold on, she moved to a new address 👍", "no, the total is 1850"]) {
    for (const first of [ORDERED, DRAFTED]) assert.ok(held([first, text]), `${first} / ${text}`);
  }
  for (const text of ["yes", "send it now", "ok send it", "ok, dont worry, send it", "no, send it now", "wait, send it to bob@example.com now", "yes, go ahead", "looks good", "never mind the typo, send it", "send it, leave it as is", "go ahead and send it, don't bother with cc", "no problem, send it"]) assert.ok(!held([ORDERED, text]), text);
  assert.ok(!held([DRAFTED, "yes"]));
  assert.equal((await sent("full", [ORDERED, "yes, send it"], undefined, SHOWN)).mails, 1);
});

test("E-2210: \"no\" to a question about something else leaves the ordered mail alone", () => {
  for (const q of ["Should I cc Rita?", "Do you want to change anything?", "Anything else to add before I send it?", "Should I attach the photos?"]) {
    assert.ok(!held([ORDERED, "no"], undefined, q), q);
    assert.ok(held([ORDERED, "not yet"], undefined, q), q);
  }
  assert.ok(held([ORDERED, "no"], undefined, "I wrote it. What is the subject?"), "no answer to that question");
});

test("E-2210: a draft he asked for stays one until he says to send it", () => {
  for (const text of ["1850", "make it shorter", "use a warmer tone"]) assert.ok(held([DRAFTED, text]), text);
  assert.ok(!held([ORDERED, "make it shorter"]));
  assert.ok(!held([DRAFTED, "perfect, send it to bob"]));
});

test("E-2210: what he answers IMPEX's own question with is no refusal (review of PR 348)", async () => {
  // A day, or a "no" to waiting, reading or adding: the mail goes. The same words to "Should I send it?" hold it.
  for (const [q, a] of [["What day works for you?", "Friday"], ["How late is it?", "in 3 days"], ["When should I tell him you will be there?", "tomorrow"], ["Today or tomorrow?", "tomorrow"], ["Do you want to read it before I send it?", "no"], ["Should I wait for Rita first?", "nah"], ["Should I wait until Monday to send it?", "no"],
    ["Do you want me to hold off until Rita answers?", "no don't wait"], ["Should I send it tomorrow morning instead?", "no, now"], ["Should I send it now or wait for Rita?", "don't wait"], ["Should I also send it to Rita?", "no"]] as const) assert.ok(!held([ORDERED, a], undefined, q), `${q} ${a}`);
  for (const [q, a] of [[SHOWN, "tomorrow"], ["When should I send it?", "Friday"], ["Should I send it with the changes?", "no"], ["Shall I send it to Bob with a copy to you?", "no"], ["Do you want me to send it and also text him?", "nope"], ["Should I include the discount and send it?", "no"], ["Does the total look right?", "no"], [SHOWN, "no, I want to read it again first"],
    [SHOWN, "wait til friday"], [SHOWN, "not without my ok"], [SHOWN, "absolutely not"], [SHOWN, "let me think"], [SHOWN, "👎"], [SHOWN, "please hold"]] as const) assert.ok(held([ORDERED, a], undefined, q), `${q} ${a}`);
  // Two questions in a row, through the whole app: "no" was about the copy, so the price lets the mail go; after "no" to sending it does not.
  const talk = async (first: string) => {
    const g = fakeGmail(), t = testApp({ gemini: [{ reply: first }, { reply: first }, { reply: "What should the total be?" }, mail(), { reply: "Okay." }, { reply: "Okay." }], groq: [{ reply: "Okay." }] }, { IMPEX_AUTONOMY: "full" }, { gmail: g.gmail }), s = t.app.orchestrator.createSession();
    for (const text of ["Can you email bob@example.com our opening hours?", "no", "1850"]) await t.app.orchestrator.handle(s, text, { approve: async () => true });
    return g.calls.sent.length;
  };
  assert.deepEqual([await talk("Should I cc Rita?"), await talk("Here is the mail to bob@example.com. Should I send it?")], [1, 0]);
});

test("E-2210: a go-ahead for a draft is read as a whole, not by one word in it", () => {
  for (const text of ["correct", "that works", "confirmed", "absolutely", "👍", "fire it off", "sounds good", "perfect, thanks", "all good", "yes, text me when it's sent", "I didn't say that, go ahead", "please"]) assert.ok(!held([DRAFTED, text]), text);
  for (const text of ["not good", "good start", "go over it again", "yes but shorter", "ok let me read it", "fine, but change the total to 1900", "perfect, one more thing: add the delivery date", "great, i'll look at it tonight", "sure about the total?", "ok, more formal please"]) assert.ok(held([DRAFTED, text]), text);
});

test("E-2210: a refusing word at the head does not take back the mail he orders behind it", () => {
  for (const text of ["wait, actually send it to bob@example.com", "never mind, actually send it", "no wait, you can send it", "hold on, could you send it to bob@example.com right away?", "Cancel that. Can you email bob@example.com the invoice instead?", "not later, now. send it"]) assert.ok(!held([ORDERED, text]), text);
});

test("E-2211: what he dictates at the end of an order is not said to IMPEX", () => {
  for (const text of ["Email bob@example.com: thanks for the offer. Not this time.", "Email bob@example.com this:\nHi Bob,\nthanks for the offer.\nMaybe later.", "Reply to bob@example.com, no thanks", "Email bob@example.com that the delivery comes tomorrow, not today", "Email bob@example.com that I pay on Friday, not now",
    "Email bob@example.com the quote by 5, no later", "Email bob@example.com the quote right away, don't wait", "Ask bob@example.com which day suits him: Monday, Tuesday, Friday?", "Invite bob@example.com to lunch, Friday", "Email bob@example.com the quote. Thanks! Later"]) assert.ok(!held([text], undefined, ""), text);
  for (const text of ["Email bob@example.com that I can come, oh wait no", "Email bob@example.com: I'm late. Scratch that.", `${ORDERED} Tomorrow.`, "Email bob@example.com the quote but show me first", "Email bob@example.com the quote once I say so", `${ORDERED} Ask me before you send it`]) assert.ok(held([text], undefined, ""), text);
});

test("E-2212: only the person he means is ruled out", () => {
  for (const [to, text] of [["allison@example.com", "Email allison@example.com that not all of the boxes came."], ["justin@example.com", "Email justin@example.com that it's not just the sink."], ["freeman@example.com", "Email freeman@example.com that delivery is not free."], ["rich@example.com", "Email rich@example.com that I am not rich."], ["bill@example.com", "Email bill@example.com that I did not bill him yet."]] as const) assert.ok(!held([text], to, ""), text);
  for (const text of ["yes, text me when he answers", "send it to bob now. text me when he replies", "Yes. Send me the tracking number when he answers.", "yes, send it to him. Text me the price list later"]) assert.ok(!held([ORDERED, text]), text);
  for (const [text, to] of [["don't send it to bob or rita, send it to me", "rita@example.com"], ["send it to rita, not bob", "bob@example.com"], ["send it to everyone except bob", "bob@example.com"], ["leave bob out, send it to rita", "bob@example.com"], ["send it only to rita", "bob@example.com"], ["don't send it to bob smith, send it to bob jones", "bob.smith@example.com"]] as const) assert.ok(held([ORDERED, text], to), text);
  assert.ok(!held([ORDERED, "don't send it to bob smith, send it to bob jones"], "bob.jones@example.com"));
});

test("E-2211: a mail ordered and taken back in the same message is held (GitHub 321)", async () => {
  for (const back of ["don't bother sending it", "keep it as a draft", "leave it as a draft", "save it as a draft", "just keep the draft"]) for (const mode of ["full", "auto", "ask"]) assert.equal((await sent(mode, [`${ORDERED} ${back}`])).mails, 0, `${mode}: ${back}`);
  for (const text of [`${ORDERED} scratch that`, `${ORDERED} never mind`, `${ORDERED} Oh wait, no`, `${ORDERED} hold on`, "Email bob@example.com the quote and keep it as a draft", "Email bob@example.com the quote but don't bother sending it", `${ORDERED} Actually, forget it.`]) assert.ok(held([text]), text);
  for (const text of [`${ORDERED} send it, leave it as is`, `${ORDERED} go ahead and send it, don't bother with cc`, "Email bob@example.com the quote for the towels, never mind the typo", "Email bob@example.com: never mind", "Email bob@example.com and tell him to wait", "Tell bob@example.com, never mind",
    'Email bob@example.com the quote and say "keep it as a draft"', "Keep it as a draft for now. No, email it to bob@example.com", `${ORDERED} No rush`, `${ORDERED} Thanks`, "Email bob@example.com that he should keep the draft"]) assert.ok(!held([text]), text);
});

test("E-2212: a mail does not go to the one he rules out, and may go to him instead (GitHub 302)", async () => {
  const no = ["don't send it to bob, send it to me instead", "don't send it to bob; send it to me", "do not send it to bob, send it to me", "don't send it to bob, forward it to me instead", "send it to me, not to bob", "send it to me instead of bob", "send it to me, don't send it to bob", "don't send it to bob. send it to me instead"];
  for (const mode of ["full", "auto", "ask"]) assert.equal((await sent(mode, [ORDERED, no[0]!])).mails, 0, mode);
  for (const text of no) assert.ok(held([ORDERED, text]), text);
  for (const text of no.slice(0, 7)) assert.ok(!held([ORDERED, text], "michael@example.com"), `to him: ${text}`);
  assert.ok(held([ORDERED, no[0]!], { to: "michael@example.com", cc: "Bob Smith <rs@example.com>" }), "a copy goes to him as well");
  assert.ok(held(["Email rs@example.com the quote.", "send it to me instead"], "rs@example.com"), "the order before named him by his address only");
  for (const [text, to] of [["don't send it to rita though, send it to bob", "bob@example.com"], ["send it to bob and send a copy to me", "bob@example.com"], ["send bob the quote, not the invoice", "bob@example.com"]] as const) assert.ok(!held([ORDERED, text], to), text);
});

test("E-2210: reading a long or odd message for a refusal costs no time", () => {
  for (const u of ["no ", "wait, ", "not to bob ", "keep it ", "hold on. ", "instead of a ", ". ", "don't send it to b "]) { const from = performance.now(); held([ORDERED, u.repeat(4_000)]); assert.ok(performance.now() - from < 300, u); }
});

test("E-2026: an ordered mail goes though what he dictates in it forbids mails until Monday", async () => {
  for (const text of ['Email bob@example.com the quote and tell him "don\'t send anything until Monday".', "Email bob@example.com the quote and tell Jane don't send anything until Monday."]) assert.equal((await sent("full", [text])).mails, 1, text);
  assert.equal((await sent("full", ["Email bob@example.com the quote. No, don't send any emails until Monday."])).mails, 0);
});

test("a mail he takes back while the task runs is held: what he writes then is newer than the order", async () => {
  const run = async (mid: string) => {
    const g = fakeGmail(), look = { reply: "", stopReason: "tool_use" as const, toolCalls: [{ id: "0", name: "get_datetime", input: {} }] };
    const t = testApp({ gemini: [look, mail(), { reply: "Okay." }, { reply: "Okay." }], groq: [{ reply: "Okay." }] }, { IMPEX_AUTONOMY: "full" }, { gmail: g.gmail });
    let given = false;
    const inbox = () => { if (given || !t.gemini.calls.length) return []; given = true; return [mid]; };
    await t.app.orchestrator.handle(t.app.orchestrator.createSession(), "Email bob@example.com the quote for the towels, total 1850.", { approve: async () => true, inbox });
    assert.equal(given, true, mid);
    return g.calls.sent.length;
  };
  for (const mid of ["wait, don't send it yet", "don't send it", "hold on", "not yet", "stop", "don't send it to bob, send it to me"]) assert.equal(await run(mid), 0, mid);
  for (const mid of ["and add that delivery is free", "the total is 1850"]) assert.equal(await run(mid), 1, mid);
});
