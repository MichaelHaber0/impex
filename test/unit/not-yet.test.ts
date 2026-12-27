// His answer to IMPEX's question also says not to do it, or not yet (E-2019), and his newest message says not to send (E-2020). All models and mail are pretend.
import assert from "node:assert/strict";
import { test } from "node:test";
import { answersQuestion } from "../../src/brain/question-back.ts";
import { playbookHold } from "../../src/playbooks/gate.ts";
import { fakeGmail } from "./fake-gmail.ts";
import { testApp } from "./helpers.ts";

const mail = (to = "bob@example.com") => ({ reply: "", stopReason: "tool_use" as const, toolCalls: [{ id: "1", name: "email_send", input: { to, subject: "Quote for the towels", body: "The total is $1,850." } }] });
/** What went out when the model sends in answer to the last of these messages. */
async function sent(mode: string, talk: readonly string[], to?: string) {
  const g = fakeGmail(), said = talk.slice(0, -1).flatMap((x) => (/^(?:Email|Write)/.test(x) ? [1, 2] : [1]).map(() => ({ reply: "What should the total be?" }))), after = [1, 2, 3].map(() => ({ reply: "Okay." }));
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

test("E-2026: an ordered mail goes though what he dictates in it forbids mails until Monday", async () => {
  for (const text of ['Email bob@example.com the quote and tell him "don\'t send anything until Monday".', "Email bob@example.com the quote and tell Jane don't send anything until Monday."]) assert.equal((await sent("full", [text])).mails, 1, text);
  assert.equal((await sent("full", ["Email bob@example.com the quote. No, don't send any emails until Monday."])).mails, 0);
});
