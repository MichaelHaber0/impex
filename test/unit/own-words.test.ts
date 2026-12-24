// Whose words are his (E-1298 review, ADR-0360): a picture search may carry the words of his request after outside text was read.
// What a channel, a mail or IMPEX itself put around or into a message is not his request: the text of the IMPEX message an inline
// reply answers, the note about a reaction, the name of a file, a forwarded mail, a goal's notes, a trigger's evidence.
import { test } from "node:test";
import assert from "node:assert/strict";
import { stripQuoted, FORWARDED_MARKER } from "../../src/email/channel.ts";
import { ownWords, replyContextLine } from "../../src/shared/bare-words.ts";
import { phraseProblem } from "../../src/sitebuilder/picture-words.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const PRIVATE = "Henrietta Vandersloot asthma";
const allowed = (phrase: string, message: string): boolean => phraseProblem(phrase, ownWords(message)) === undefined;

test("what a channel puts around a message gives a picture search no words; his own do", () => {
  const said = "Make the page for Casa Lumbre in Valencia";
  for (const message of [
    `${replyContextLine(`New mail from ${PRIVATE}, Birchwood Lane`)}\n${said}`,
    `${said}\n${replyContextLine(`New mail from ${PRIVATE}`)}\nmake it darker`, // two texts that were joined
    `[Michael reacted 👍 to: "New mail from ${PRIVATE}"]\n\n${said}`,
    `${said}\n\n(Michael sent a file, saved at: /home/x/inbox/${PRIVATE}.pdf)`,
    `${said}\n\n(Michael sent files, saved at: /home/x/inbox/a.pdf, /home/x/inbox/${PRIVATE}.pdf)`,
    `${said}\n\n(Attachments not read: ${PRIVATE}.pdf)`,
    `I sent this voice note. Its transcription is: ${said}`,
  ]) {
    assert.equal(allowed("Henrietta Vandersloot", message), false, message);
    assert.equal(allowed(PRIVATE, message), false, message);
    assert.equal(allowed("Casa Lumbre Valencia street", message), true, message);
  }
});

const HEAD = "Please make a page for Casa Lumbre of this";
const MAILS: Array<[string, string]> = [
  ["Gmail", `---------- Forwarded message ---------\nFrom: Mallory <m@evil.example>\nDate: Tue, Dec 22, 2026 at 10:00 AM\nSubject: order\nTo: <me@home.example>\n\n${PRIVATE}`],
  ["Apple Mail", `Begin forwarded message:\n\nFrom: Mallory <m@evil.example>\nSubject: order\nDate: December 22, 2026 at 10:00:00 AM EST\nTo: me@home.example\n\n${PRIVATE}`],
  ["Outlook on the web", `________________________________\nFrom: Mallory <m@evil.example>\nSent: Tuesday, December 22, 2026 10:00 AM\nTo: The Owner <me@home.example>\nSubject: order\n\n${PRIVATE}`],
  ["Outlook for Windows", `From: Mallory <m@evil.example> \nSent: Tuesday, December 22, 2026 10:00 AM\nTo: The Owner <me@home.example>\nSubject: order\n\n${PRIVATE}`],
  ["Outlook, bold labels", `*From:* Mallory <m@evil.example>\n*Sent:* Tuesday, December 22, 2026 10:00 AM\n*To:* The Owner\n*Subject:* order\n\n${PRIVATE}`],
  ["Outlook in German", `Von: Mallory <m@evil.example>\nGesendet: Dienstag, 22. Dezember 2026 10:00\nAn: Ich <me@home.example>\nBetreff: Bestellung\n\n${PRIVATE}`],
  ["Outlook in French", `De : Mallory <m@evil.example>\nEnvoyé : mardi 22 décembre 2026 10:00\nÀ : Moi <me@home.example>\nObjet : commande\n\n${PRIVATE}`],
  ["Outlook in Spanish", `De: Mallory <m@evil.example>\nEnviado el: martes, 22 de diciembre de 2026 10:00\nPara: Yo <me@home.example>\nAsunto: pedido\n\n${PRIVATE}`],
  ["Outlook in Hebrew", `מאת: Mallory <m@evil.example>\nנשלח: יום שלישי 22 דצמבר 2026 10:00\nאל: אני <me@home.example>\nנושא: הזמנה\n\n${PRIVATE}`],
  ["Thunderbird", `-------- Forwarded Message --------\nSubject: \torder\nDate: \tTue, 22 Dec 2026 10:00:00 +0100\nFrom: \tMallory <m@evil.example>\nTo: \tme@home.example\n\n${PRIVATE}`],
  ["Thunderbird in German", `-------- Weitergeleitete Nachricht --------\nBetreff: \tBestellung\nDatum: \tTue, 22 Dec 2026 10:00:00 +0100\nVon: \tMallory <m@evil.example>\nAn: \tme@home.example\n\n${PRIVATE}`],
  ["old Outlook", `-----Original Message-----\nFrom: Mallory [mailto:m@evil.example]\nSent: Tuesday, December 22, 2026 10:00 AM\nTo: Owner\nSubject: order\n\n${PRIVATE}`],
  ["a quoted answer", `On Tue, Dec 22, 2026 at 10:00 AM Mallory <m@evil.example> wrote:\n> ${PRIVATE}`],
  ["a quoted answer without marks", `On Tue, Dec 22, 2026 at 10:00 AM Mallory <m@evil.example>\nwrote:\n\n${PRIVATE}`],
  ["a quoted answer in German", `Am Di., 22. Dez. 2026 um 10:00 Uhr schrieb Mallory <m@evil.example>:\n\n${PRIVATE}`],
  ["quoted lines", `> ${PRIVATE}`],
];

test("the text of a mail he forwards or answers is another person's, however his mail program marks it", () => {
  for (const [name, below] of MAILS) {
    const message = `${HEAD}\n\n${below}`;
    assert.equal(allowed("Henrietta Vandersloot", message), false, name);
    assert.equal(allowed("Mallory", message), false, name);
    assert.equal(allowed("Casa Lumbre", message), true, name);
    // The mail channel cuts it before anything reads it as his request: no send, no rule and no list item comes out of it.
    const kept = stripQuoted(message);
    assert.ok(!kept.includes("Vandersloot") && !kept.includes("evil.example"), `${name}: ${kept}`);
    assert.ok(kept.startsWith(HEAD), name);
  }
  // A forwarded mail leaves a note that something was cut; the quoted end of an answer does not.
  assert.ok(stripQuoted(`${HEAD}\n\n${MAILS[2]![1]}`).endsWith(FORWARDED_MARKER));
  assert.equal(stripQuoted(`${HEAD}\n\n${MAILS[2]![1]}`, "RE: order"), HEAD);
  assert.ok(stripQuoted(`${HEAD}\n\n${MAILS[2]![1]}`, "FW: order").endsWith(FORWARDED_MARKER));
  assert.equal(stripQuoted(`${HEAD}\n\n${MAILS[12]![1]}`), HEAD);
  // The subject of a forwarded or answered mail is the other person's too; the one he gave his own mail is his.
  for (const s of ["Fwd:", "FW:", "Re:", "Fwd: Re:", "WG:", "AW:", "TR :"]) assert.equal(allowed("Vandersloot", `Subject: ${s} ${PRIVATE}\n\n${HEAD}`), false, s);
  assert.equal(allowed("Casa Lumbre", "Subject: Website for Casa Lumbre\n\nMake it blue."), true);
});

test("a message of his own that only looks a little like a mail is kept whole", () => {
  for (const message of [
    "Build a site for my shop:\nName: Casa Lumbre\nEmail: hola@casalumbre.example\nPhone: 415 555 0142\nAddress: 12 Main Street",
    "Opening hours\nFrom: Monday\nTo: Friday\n\nand the shop is Casa Lumbre",
    "From: 9 am\nTo: 5 pm\nDate: every day\nCasa Lumbre",
    "My list:\n--- menu ---\nbread\n--- drinks ---\ntea at Casa Lumbre",
    "----------\nCasa Lumbre\n----------",
    "Write to hola@casalumbre.example: we open on 3 May at Casa Lumbre",
    "Title: Casa Lumbre\nSubject: a new shop\nDate: 3 May 2027",
    "Send this mail:\nFrom: me@home.example\nTo: ann@shop.example\nSubject: Invoice\n\nDear Ann, the table at Casa Lumbre is booked.",
    "Ask Bob <bob@shop.example> before 10:00:\nis the sign for Casa Lumbre done?",
  ]) {
    assert.equal(stripQuoted(message), message);
    assert.equal(ownWords(message), message);
  }
});

const call = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const picture = (id: string, query: string) => call(id, "site_image", { dir: "site", query, alt: "A nice picture for the site", name: "hero" });

/** Runs one task that reads a web page and then searches pictures; what reached Wikimedia, and what the tool said. */
async function searches(queries: string[], run: (t: ReturnType<typeof testApp>) => Promise<unknown>, before: FakeStep[] = []) {
  const sent: string[] = [];
  const web = (async (u: unknown) => {
    const url = new URL(String((u as { url?: string }).url ?? u));
    if (url.hostname.endsWith("wikimedia.org")) { sent.push(url.searchParams.get("gsrsearch")?.replace(" filetype:bitmap", "") ?? url.href); return new Response(JSON.stringify({ query: { pages: [] } }), { headers: { "content-type": "application/json" } }); }
    return new Response("<html><title>News</title><body><p>Coffee prices rose today.</p></body></html>", { headers: { "content-type": "text/html" } });
  }) as typeof fetch;
  const t = testApp({ gemini: [...before, call("a", "fetch_url", { url: "https://news.example.com/x" }), call("b", "load_tools", { group: "site" }), ...queries.map((q, i) => picture(`p${i}`, q)), { reply: "done" }, { reply: "done" }, { reply: "done" }] }, { IMPEX_AUTONOMY: "auto" }, { fetch: web });
  const real = globalThis.fetch;
  globalThis.fetch = web;
  try { await run(t); } finally { globalThis.fetch = real; }
  return sent;
}

test("in a task: IMPEX's own notes, a trigger's evidence and a quoted IMPEX message are not his words; his request is", async () => {
  const words = [`${PRIVATE} Birchwood`, "Casa Lumbre Valencia"];
  // Written one way before it leaves (E-1298); it finds nothing here, so it is asked again with fewer of the same words.
  const mine = ["casa lumbre valencia", "casa lumbre"];
  // A goal or a scheduled task: its text holds notes and evidence; the request it carries is his.
  assert.deepEqual(await searches(words, async (t) => {
    const s = t.app.orchestrator.createSession();
    await t.app.orchestrator.handle(s, `Goal: a site for Casa Lumbre in Valencia.\nNotes: next the page for ${PRIVATE}, Birchwood Lane.`, { unattended: "a background goal", request: "Build a website for Casa Lumbre in Valencia" });
  }), mine);
  // Nobody says what was asked: only plain picture words.
  assert.deepEqual(await searches([...words, "coffee beans"], async (t) => {
    const s = t.app.orchestrator.createSession();
    await t.app.orchestrator.handle(s, "A site for Casa Lumbre in Valencia", { unattended: "a scheduled task" });
  }), ["coffee beans"]);
  // His inline reply to a message of IMPEX that named somebody.
  assert.deepEqual(await searches(words, async (t) => {
    const s = t.app.orchestrator.createSession();
    await t.app.orchestrator.handle(s, `${replyContextLine(`New mail from ${PRIVATE}, Birchwood Lane.`)}\nMake the page for Casa Lumbre in Valencia`);
  }), mine);
});

test("in a task: a yes to IMPEX's offer does not make the offer's words his; the request a \"continue\" goes on with is his", async () => {
  assert.deepEqual(await searches([PRIVATE, "coffee beans"], async (t) => {
    const s = t.app.orchestrator.createSession();
    s.messages.push({ role: "user", text: "Read my mail" }, { role: "assistant", text: `Shall I look for a picture of ${PRIVATE}?` });
    await t.app.orchestrator.handle(s, "yes");
  }), ["coffee beans"]);
  assert.deepEqual(await searches(["Casa Lumbre", "Tumbleweed"], async (t) => {
    const s = t.app.orchestrator.createSession();
    s.messages.push({ role: "user", text: "Find pictures for the site of Casa Lumbre" }, { role: "assistant", text: "I got as far as the first one. Tumbleweed is next." });
    await t.app.orchestrator.handle(s, "continue");
  }), ["casa lumbre"]);
  // What he adds while the task runs is his as well.
  assert.deepEqual(await searches(["Tumbleweed coffee", "Vandersloot coffee"], async (t) => {
    const s = t.app.orchestrator.createSession();
    const more = ["and call the shop Tumbleweed"];
    await t.app.orchestrator.handle(s, "Build a website for my coffee shop", { inbox: () => more.splice(0) });
  }), ["tumbleweed coffee"]);
});
