// Faults seen with made-up people on the live line on 2026-12-31 (`npm run eval:talk:live`): an answer that came twice in
// one bubble (E-2961), a repeating job that ended with "I can't actually send a text message from here" (E-2962), no
// record of how long an answer took (E-2963), and a model's own maker named as IMPEX's (E-2964). Scripted model: no network.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ownOrigin, saidOnce } from "../../src/public/closing.ts";
import { setup, alice, until } from "./public-line-helper.ts";

const X = "Yes, I can see the texts in this chat, and I can search them if you want. You can ask me to forget a text or a topic anytime.";

test("an answer a model wrote twice in a row is said once; what is short, different or asked for stays", () => {
  assert.equal(saidOnce(X + X, "do u read my texts"), X);
  assert.equal(saidOnce(`${X}\n\n${X}`, "do u read my texts"), X);
  assert.equal(saidOnce(`${X} ${X} ${X}`, "do u read my texts"), X, "three times too");
  assert.equal(saidOnce(X, "do u read my texts"), X);
  assert.equal(saidOnce("ha ha ha ha", "tell me a joke"), "ha ha ha ha", "short repeats are speech");
  assert.equal(saidOnce("No, no.No, no.", "sure?"), "No, no.No, no.", "too short to be sure");
  assert.equal(saidOnce(X + X, "say that 2 times"), X + X, "they asked for it twice");
  assert.equal(saidOnce(X + X.replace("anytime", "any time"), "q"), X + X.replace("anytime", "any time"), "not the same words: not ours to cut");
  assert.equal(saidOnce(`${X}\n\nAlso: ${X}`, "q"), `${X}\n\nAlso: ${X}`, "words between them: not a doubled answer");
});

test("asked who made it, IMPEX never passes on a model's own maker as its own", () => {
  const own = /^I'm IMPEX, an AI made by Michael Haber\. .*several other companies/;
  assert.match(ownOrigin("I'm IMPEX, made by Michael Haber (Upstage AI in Korea).", "who made u"), own);
  assert.match(ownOrigin("I was developed by OpenAI.", "Who created you?"), own);
  assert.match(ownOrigin("I am Solar, a language model trained by Upstage.", "what model are you"), own);
  assert.match(ownOrigin("Yes, I'm ChatGPT.", "are you chatgpt"), own);
  const fine = "I'm IMPEX, an AI made by Michael Haber. I'm not a person.";
  assert.equal(ownOrigin(fine, "who made you"), fine);
  const other = "Google was founded by Larry Page and Sergey Brin.";
  assert.equal(ownOrigin(other, "who made google"), other, "a question about somebody else");
  const answer = "Gemini is made by Google, and Claude by Anthropic.";
  assert.equal(ownOrigin(answer, "who makes gemini and claude"), answer);
});

test("the line: a doubled answer arrives once, a wrong maker never, and each turn leaves its time and model in the log without a word of the chat", async (t) => {
  const s = await setup(t, (_r, last) => /who made/.test(last) ? { text: "I'm IMPEX, made by Michael Haber (Upstage AI in Korea)." } : { text: X + X });
  await s.pair(alice);
  assert.deepEqual(await s.say(alice, "do u read my texts"), [X]);
  const got = await s.say(alice, "who made u");
  assert.equal(got.length, 1);
  assert.match(got[0]!, /Michael Haber/);
  assert.doesNotMatch(got[0]!, /Upstage|Korea/);
  const turns = s.logged.filter((x) => x.event === "public_imessage_turn");
  assert.equal(turns.length, 2);
  for (const x of turns) {
    assert.deepEqual(Object.keys(x).sort(), ["event", "model", "ms", "status"]);
    assert.equal(x.status, "done");
    assert.equal(x.model, "m");
    assert.ok(Number.isInteger(x.ms) && (x.ms as number) >= 0);
  }
  assert.doesNotMatch(JSON.stringify(s.logged), /texts|Haber|2025550111/, "no content, no phone");
});

test("a repeating job is told that IMPEX itself texts its answer, so it does not say it cannot text", async (t) => {
  const what = { what: "Send me the news", time: "09:00", repeat: "weekdays" };
  const s = await setup(t, (r, last) => r.messages.at(-1)!.role === "tool" ? { text: last } : /every/.test(last) && !/Do it now/.test(last) ? { tools: [["schedule_job", what]] } : { text: "Three headlines." });
  const a = await s.pair(alice);
  s.platform.state.set(a, "zone", "America/New_York");
  await s.say(alice, "every weekday at 9 send me the news");
  s.clock.ahead = Number(s.accounts.attach((db) => db.prepare("SELECT run_at r FROM jobs WHERE kind = 'routine' AND status = 'queued' ORDER BY created DESC, rowid DESC LIMIT 1").get()!.r)) - Date.now() + 1_000;
  await until(() => s.texts(alice).includes("Three headlines."), "the work", 6000);
  const system = s.asked.at(-1)!.system!;
  assert.match(system, /working on a job in the background/);
  assert.match(system, /IMPEX itself texts your reply to the user/);
  assert.match(system, /never say that you cannot text it to the user/, "only of the text to the user: a job that should text somebody else may still say that it could not");
});

test("E-2965: \"Done.\" after a background job was started is not corrected with \"no file was made\"", async (t) => {
  const s = await setup(t, async (r) => {
    if (r.messages.some((m) => /Do step|Do it now/.test(m.text))) return new Promise(() => {});
    return r.messages.at(-1)!.role === "tool" ? { text: "Done. I started it in the background and will text you here when the PDF is ready. Say \"status\" anytime to check progress." }
      : { tools: [["start_job", { goal: "Research the 3 best budget robot vacuums and send a PDF", steps: ["Find them", "Write the PDF"] }]] };
  });
  const a = await s.pair(alice);
  const got = (await s.say(alice, "research the 3 best budget robot vacuums, compare them and send me a pdf. take ur time, do it in the background")).join("\n");
  assert.match(s.line.work.status(a)!, /vacuums/, "the job runs");
  assert.match(got, /started it in the background/);
  assert.doesNotMatch(got, /no file was made/);
});

// E-2966, seen live twice on 2026-12-31: IMPEX had just listed what it knows as bullet points, "forget all of that" came, four
// models called forget_memory, and each was told "I have nothing saved about that". The words of the note stood on three lines.
const gus = (answer: string, more?: string) => async (t: import("node:test").TestContext) => {
  const s = await setup(t, (r, last) => {
    if (r.messages.at(-1)!.role === "tool") return { text: "ok" };
    if (/^remember that/.test(last)) return { tools: [["remember", { text: "I'm Gus, I live in Denver and work nights at a hospital." }]] };
    if (/peanuts/.test(last)) return { tools: [["remember", { text: "My daughter Ana is allergic to peanuts." }]] };
    if (/what do u know/.test(last)) return { text: answer };
    if (/forget all/.test(last)) return { tools: [["forget_memory", {}]] };
    return { text: "Got it." };
  });
  const a = await s.pair(alice);
  await s.say(alice, "im gus, i live in denver and work nights at a hospital");
  await s.say(alice, "remember that");
  if (more) await s.say(alice, more);
  await s.say(alice, "what do u know about me");
  const got = (await s.say(alice, "forget all of that")).join("\n");
  return { got, notes: s.platform.store.tenant(a).memories().map((m) => m.text) };
};
test("E-2966: \"forget all of that\" after a list of what IMPEX knows deletes what the list said", async (t) => {
  const r = await gus("Here's what I have on file:\n\n- Name: Gus\n- Location: Denver\n- Work: nights at a hospital\n\nThat's it so far. Anything you want me to add, just tell me and I'll remember it.")(t);
  assert.match(r.got, /^Deleted: “im gus, i live in denver and work nights at a hospital”/);
  assert.deepEqual(r.notes, []);
});
test("E-2966: a list about two notes takes both, each by its own lines, and a note the list did not name stays", async (t) => {
  const r = await gus("Here's what I have:\n\n• Name: Gus\n• Home: Denver\n• Work: nights at a hospital\n• Ana, your daughter, is allergic to peanuts", "my daughter ana is allergic to peanuts, remember that")(t);
  assert.match(r.got, /^Deleted/);
  assert.deepEqual(r.notes, []);
  const kept = await gus("Here's what I have:\n\n• Name: Gus\n• Home: Denver\n• Work: nights at a hospital", "my daughter ana is allergic to peanuts, remember that")(t);
  assert.equal(kept.notes.length, 1, "the list said nothing of Ana");
  assert.match(kept.notes[0]!, /Ana is allergic to peanuts/);
});

test("E-2970: \"each message is sent to the company whose model answers it\" is about privacy, not a text IMPEX claims to have sent", async (t) => {
  const privacy = "No, other people can't see what you send here.\n\nA few things to know:\n• Stored on IMPEX: Your messages are stored encrypted on IMPEX's server until you delete them.\n• Sent to the AI model provider: Each message is sent to the company whose AI model answers it. Some of those companies may keep messages.\n• Every message is sent to the provider of the model that answers.";
  const s = await setup(t, (_r, last) => ({ text: /other ppl/.test(last) ? privacy : "Done, the message was sent to your mom." }));
  await s.pair(alice);
  assert.doesNotMatch((await s.say(alice, "can other ppl see what i send here")).join("\n"), /To be clear/);
  assert.match((await s.say(alice, "text my mom that im late")).join("\n"), /To be clear: no text was sent to anyone\./, "a text IMPEX did not send is still corrected");
});
