// E-2976, seen with a made-up person on live free models on 2026-12-31: a photo that no model could look at was kept, and the
// texts that came after it ("make me a logo") were tied to it, failed with it and got no answer for more than three minutes.
// On the whole line: the real inbox, layer and platform. Mocked: a scripted model (the one that sees fails or rests), stub Photon.
import assert from "node:assert/strict";
import { test } from "node:test";
import { gaveUp, limitText } from "../../src/public/limits.ts";
import { alice, setup, until, wav } from "./public-line-helper.ts";

const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const free = { price: { input: 0, output: 0 }, tier: "efficient" as const, context: 128_000, tools: true };
const two = { candidates: [{ provider: "groq", model: "m", ...free }, { provider: "cloudflare", model: "eyes", ...free, vision: true }] };
const down = () => Object.assign(new Error("Bad Gateway"), { status: 502 });
type S = Awaited<ReturnType<typeof setup>>;
const later = async (s: S, minutes: number) => { s.clock.ahead += minutes * 60_000; await s.settle(); };
const sees = (req: { messages: readonly { images?: readonly unknown[] }[] }) => req.messages.some((m) => m.images?.length);
const photo = async (s: S, id = "pho_att_1") => {
  s.files.set(id, { name: "receipt.png", type: "image/png", bytes: PIXEL });
  const before = s.texts(alice).length;
  await s.send(alice, { type: "attachment", attachmentId: id });
  await until(() => { void s.line.imessageOs.kick(); return s.texts(alice).length > before; }, "a word about the photo");
  await s.settle();
};
const reminders = (s: S, account: string) => s.platform.jobs.waiting<{ text: string }>(account, "reminder").map((j) => j.payload.text);

test("E-2976: a text that comes while a photo waits for a model that sees is answered by itself, and the photo's answer comes later by itself", async (t) => {
  let blind = true;
  const s = await setup(t, (req, last) => {
    if (sees(req)) { if (blind) throw down(); return { text: "It is a receipt for 23.40 dollars." }; }
    return { text: /logo/.test(last) ? "A round loaf with the name under it." : "I have not seen it yet." };
  }, two);
  await s.pair(alice);
  await photo(s);
  assert.deepEqual(s.texts(alice), ["The free AI models that can see pictures didn't answer just now. I've kept your message and will try again in a few minutes."]);
  assert.deepEqual(await s.say(alice, "make me a logo for my bakery, its called sweet crumb"), ["A round loaf with the name under it."], "seen live: no answer for 200 s");
  const alone = s.asked.at(-1)!;
  assert.ok(!sees(alone), "asked without the picture, of a model that need not see");
  assert.match(alone.messages.at(-1)!.text, /^\[IMPEX's note, not the user's words: a picture the user sent before this is still waiting[^\]]*You have not seen it[^\]]*\]\nmake me a logo/, "the model knows that a picture waits unseen");
  assert.deepEqual(await s.say(alice, "how much was it and what would a 20% tip be"), ["I have not seen it yet."], "about the photo: said plainly, not kept in silence");
  assert.equal(s.line.imessageOs.stats().kept, 1, "the photo alone waits");
  await later(s, 3); // its second try, two minutes after the first: the model that sees is still down
  assert.equal(s.texts(alice).length, 3, "not said again at every try");
  blind = false;
  await later(s, 6);
  await until(() => s.texts(alice).length > 3, "the photo's answer");
  assert.equal(s.texts(alice).at(-1), "It is a receipt for 23.40 dollars.");
  const late = s.asked.at(-1)!;
  assert.ok(sees(late));
  assert.match(late.messages.at(-1)!.text, /The user has written since[^\]]*if any of it asks about this picture, answer that now/, "what was asked about it meanwhile is answered with it");
  assert.ok(late.messages.some((m) => /how much was it/.test(m.text)), "and stands in what the model reads");
  assert.deepEqual(s.sent.filter((m) => m.type === "text").slice(-3).map((m) => Boolean(m.parentMessageId)), [false, false, true], "on the phone the late answer hangs on the photo as a reply; the answers to the texts are plain");
  assert.equal(s.line.imessageOs.stats().kept, 0);
});

test("E-2976: a photo and a text sent together: the photo waits, the text is answered once, and a reminder in it is set once", async (t) => {
  const s = await setup(t, (req, last) => {
    if (sees(req)) throw down();
    if (req.messages.at(-1)!.role === "tool") return { text: "I'll text you then." };
    return /remind me/.test(last) ? { tools: [["set_reminder", { text: "Call mom", in_minutes: 300 }]] } : { text: "ok" };
  }, two);
  const a = await s.pair(alice);
  s.files.set("pho_att_1", { name: "dog.png", type: "image/png", bytes: PIXEL });
  await s.send(alice, { type: "attachment", attachmentId: "pho_att_1" });
  await s.text(alice, "remind me in 5 hours to call mom");
  await until(() => { void s.line.imessageOs.kick(); return s.texts(alice).length >= 2; }, "the word about the photo and the answer to the text");
  await s.settle();
  assert.deepEqual(s.texts(alice), ["The free AI models that can see pictures didn't answer just now. I've kept your message and will try again in a few minutes.", "I'll text you then."]);
  assert.deepEqual(reminders(s, a), ["Call mom"], "once: the text did not also count in the photo's turn");
  assert.equal(s.line.imessageOs.stats().kept, 1);
  await later(s, 3);
  assert.deepEqual([reminders(s, a), s.texts(alice).length], [["Call mom"], 2], "the photo's next try brings the text back neither");
});

test("E-2976: a turn with a photo that did something before the model failed is not kept and not run again", async (t) => {
  let calls = 0;
  const s = await setup(t, (req) => {
    if (!sees(req)) return { text: "ok" };
    if (calls++ === 0) return { tools: [["set_reminder", { text: "pay this", in_minutes: 300 }]] }; // the person's own words: after a picture nothing else is taken
    throw down();
  }, two);
  const a = await s.pair(alice);
  s.files.set("pho_att_1", { name: "bill.png", type: "image/png", bytes: PIXEL });
  await s.send(alice, { type: "attachment", attachmentId: "pho_att_1" });
  await s.text(alice, "remind me in 5 hours to pay this");
  await until(() => { void s.line.imessageOs.kick(); return s.texts(alice).length > 0; }, "an answer");
  await s.settle();
  assert.match(s.texts(alice).join("\n"), /^Reminder set: “pay this”, in 5 hours\.\n\nI couldn't finish the rest of your message\./, "what was done is said");
  assert.doesNotMatch(s.texts(alice).join("\n"), /kept your message/);
  await later(s, 20);
  assert.deepEqual([reminders(s, a), s.line.imessageOs.stats().kept, s.texts(alice).length], [["pay this"], 0, 1], "one reminder, and nothing is asked again");
});

test("E-2976: both models that see are at their limit: the photo waits for them, and a text kept for its own reason does not wait for eyes", async (t) => {
  let textsDown = false;
  const s = await setup(t, (req) => {
    if (sees(req)) return { text: "A red pixel." };
    if (textsDown) throw down();
    return { text: "Four." };
  }, { candidates: [{ provider: "groq", model: "m", ...free }, { provider: "cloudflare", model: "eyes", ...free, vision: true }, { provider: "cloudflare", model: "eyes2", ...free, vision: true }] });
  await s.pair(alice);
  for (const m of ["eyes", "eyes2"]) s.platform.gate.coolDown("cloudflare", m, s.now() + 180 * 60_000); // 429 from both: they rest for three hours
  await photo(s);
  assert.deepEqual(s.texts(alice), ["The free AI models that can see pictures are busy right now. I've kept your message and will answer as soon as one is free."]);
  textsDown = true; // the model for texts fails once, just now
  await s.text(alice, "what is 2+2");
  await until(() => { void s.line.imessageOs.kick(); return s.line.imessageOs.stats().kept === 2; }, "the text is kept too");
  await s.settle();
  textsDown = false;
  await later(s, 3); // the text's own next try
  await until(() => s.texts(alice).includes("Four."), "the text's answer, hours before a model that sees is free");
  assert.equal(s.line.imessageOs.stats().kept, 1, "the photo still waits for eyes");
  assert.ok(s.asked.every((r) => !sees(r)), "and no model was asked to look meanwhile");
  await later(s, 180);
  await until(() => s.texts(alice).at(-1) === "A red pixel.", "the photo's answer");
  assert.equal(s.line.imessageOs.stats().kept, 0);
});

test("E-2976: stop drops a waiting photo; \"cancel that\" after another answer is about that answer and leaves the photo", async (t) => {
  const s = await setup(t, (req, last) => {
    if (sees(req)) throw down();
    if (req.messages.at(-1)!.role === "tool") return { text: "Done." };
    if (/\nremind me/.test(last)) return { tools: [["set_reminder", { text: "Call mom", in_minutes: 300 }]] }; // behind the note about the photo
    return { text: /cancel that/.test(last) ? "Which one do you mean?" : "ok" };
  }, two);
  await s.pair(alice);
  await photo(s);
  assert.deepEqual(await s.say(alice, "nvm"), ["Stopped."], "right after the word that it is kept, it is about the photo");
  assert.equal(s.line.imessageOs.stats().kept, 0);
  await photo(s, "pho_att_2");
  assert.equal(s.line.imessageOs.stats().kept, 1);
  assert.deepEqual(await s.say(alice, "remind me in 5 hours to call mom"), ["Done."]);
  assert.deepEqual(await s.say(alice, "cancel that"), ["Which one do you mean?"], "about the reminder: a model reads it, and \"Stopped.\" would be untrue");
  assert.equal(s.line.imessageOs.stats().kept, 1, "the photo was not dropped unseen");
  assert.deepEqual(await s.say(alice, "stop"), ["Stopped."], "the plain word still stops everything");
  assert.equal(s.line.imessageOs.stats().kept, 0);
});

test("E-2976: a photo that is given up is called a photo, not \"your last message\"", async (t) => {
  // The fifth try, asked of the turn itself: on the line each of these tries waits in real time for a model that rests.
  const s = await setup(t, (req) => { if (sees(req)) throw down(); return { text: "Hi!" }; }, two);
  const a = await s.pair(alice), conversation = s.line.imessage.conversation(a)!;
  const fifth = (text: string) => s.platform.chat.turn(a, conversation, text, { keep: true, attachments: [{ kind: "image", mime: "image/png", bytes: PIXEL, name: "receipt.png" }], waited: { since: s.now() - 50 * 60_000, times: 5 } });
  assert.deepEqual(await fifth(""), { reply: "I couldn't get a look at the picture you sent, sorry. Send it again if you still need it.", limited: "no-answer" });
  assert.equal((await fifth("what does this say?")).reply, "I couldn't get a look at the picture you sent with “what does this say?”, sorry. Send it again if you still need it.");
  assert.equal(gaveUp("hello"), "I couldn't get an answer to “hello”, sorry. Send it again if you still need it.", "a text is still called what it is");
  assert.equal(limitText("no-answer", { now: 0, kept: true }), "My free AI models didn't answer just now. I've kept your message and will try again in a few minutes.");
});

test("E-2976: three texts sent with a photo are each read once, in the order they were written, and the wait is said once", async (t) => {
  const s = await setup(t, (req, last) => { if (sees(req)) throw down(); return { text: `Read: ${last.split("]\n").at(-1)!.replace(/\n/g, " / ")}` }; }, two);
  await s.pair(alice);
  s.files.set("pho_att_1", { name: "receipt.png", type: "image/png", bytes: PIXEL });
  await s.send(alice, { type: "attachment", attachmentId: "pho_att_1" });
  for (const words of ["one", "two", "three"]) await s.text(alice, words);
  await until(() => { void s.line.imessageOs.kick(); return s.texts(alice).some((x) => /three/.test(x)); }, "the answers");
  await s.settle();
  const said = s.texts(alice);
  assert.equal(said.filter((x) => /kept your message/.test(x)).length, 1, "the wait is said once");
  assert.deepEqual(said.filter((x) => x.startsWith("Read: ")).flatMap((x) => x.slice(6).split(" / ")), ["one", "two", "three"], "each once, in order, whichever way they were put together");
  assert.equal(s.line.imessageOs.stats().kept, 1, "only the photo waits");
});

test("E-2976: a photo's late answer does not come between a question of IMPEX's and the person's yes", async (t) => {
  let blind = true;
  const s = await setup(t, (req, last) => {
    if (sees(req)) { if (blind) throw down(); return { text: "A receipt." }; }
    return { text: /book a table/.test(last) ? "Shall I book the 7 PM table?" : /\nyes$/.test(last) ? "Booked." : "ok" };
  }, two);
  await s.pair(alice);
  await photo(s);
  blind = false; // a model that sees is back; the photo's next try is two minutes away
  assert.deepEqual(await s.say(alice, "book a table for tonight"), ["Shall I book the 7 PM table?"]);
  await later(s, 3);
  assert.deepEqual([s.texts(alice).length, s.line.imessageOs.stats().kept], [2, 1], "its time has come, and it waits: the person may be answering");
  assert.deepEqual(await s.say(alice, "yes"), ["Booked."]);
  assert.ok(!s.asked.at(-1)!.messages.some((m) => /A receipt/.test(m.text)), "the yes stands next to its question");
  await later(s, 1);
  await until(() => s.texts(alice).at(-1) === "A receipt.", "the photo's answer, after the yes");
  assert.deepEqual([s.texts(alice).length, s.line.imessageOs.stats().kept], [4, 0]);
});

test("E-2976: a question nobody answers holds a photo's answer back for five minutes, not longer", async (t) => {
  let blind = true;
  const s = await setup(t, (req) => { if (sees(req)) { if (blind) throw down(); return { text: "A receipt." }; } return { text: "Shall I book the 7 PM table?" }; }, two);
  await s.pair(alice);
  await photo(s);
  blind = false;
  assert.deepEqual(await s.say(alice, "book a table for tonight"), ["Shall I book the 7 PM table?"]);
  await later(s, 4);
  assert.equal(s.texts(alice).length, 2);
  await later(s, 2);
  await until(() => s.texts(alice).at(-1) === "A receipt.", "the photo's answer");
});

test("E-2976: answers that each end in a question do not put a photo's answer off again and again", async (t) => {
  let blind = true;
  const s = await setup(t, (req) => { if (sees(req)) { if (blind) throw down(); return { text: "A receipt." }; } return { text: "I could not look at it yet. Can you tell me what it says?" }; }, two);
  await s.pair(alice);
  await photo(s);
  blind = false;
  for (let i = 0; i < 5 && s.texts(alice).at(-1) !== "A receipt."; i++) {
    await s.text(alice, "can u see it now");
    await s.settle();
    await later(s, 2);
  }
  await until(() => s.texts(alice).includes("A receipt."), "the photo's answer, though they write every two minutes");
});

test("E-2976: a second photo waits with the first and both are looked at together; a restart loses neither", async (t) => {
  let blind = true;
  const script = (req: Parameters<typeof sees>[0]) => { if (sees(req)) { if (blind) throw down(); return { text: "A receipt and a dog." }; } return { text: "Hi!" }; };
  const s = await setup(t, script, two);
  await s.pair(alice);
  await photo(s);
  s.files.set("pho_att_2", { name: "dog.png", type: "image/png", bytes: PIXEL });
  await s.send(alice, { type: "attachment", attachmentId: "pho_att_2" });
  await until(() => { void s.line.imessageOs.kick(); return s.line.imessageOs.stats().kept === 2; }, "the second photo is kept too");
  await s.settle();
  assert.equal(s.texts(alice).length, 1, "said once, not for every photo");
  await s.close(true);
  const next = await setup(t, script, { ...two, dir: s.dir, key: s.key });
  for (const [id, name] of [["pho_att_1", "receipt.png"], ["pho_att_2", "dog.png"]] as const) next.files.set(id, { name, type: "image/png", bytes: PIXEL });
  assert.deepEqual(await next.say(alice, "hey"), ["Hi!"], "after a restart a text is still answered by itself");
  assert.match(next.asked.at(-1)!.messages.at(-1)!.text, /a picture the user sent before this is still waiting/);
  assert.equal(next.line.imessageOs.stats().kept, 2);
  blind = false;
  await later(next, 6);
  await until(() => next.texts(alice).at(-1) === "A receipt and a dog.", "one answer for both photos");
  assert.deepEqual([next.asked.at(-1)!.messages.at(-1)!.images?.length, next.line.imessageOs.stats().kept], [2, 0]);
});

test("E-2976: a voice note sent while a photo waits is heard and answered by itself", async (t) => {
  const s = await setup(t, (req) => { if (sees(req)) throw down(); return { text: "Rex." }; }, two);
  await s.pair(alice);
  await photo(s);
  s.files.set("pho_att_v1", { name: "note.wav", type: "audio/wav", bytes: wav("what is") });
  await s.send(alice, { type: "voice", attachmentId: "pho_att_v1" });
  await until(() => { void s.line.imessageOs.kick(); return s.texts(alice).length > 1; }, "the answer to the voice note");
  await s.settle();
  assert.deepEqual([s.texts(alice).at(-1), s.speech.heard, s.line.imessageOs.stats().kept], ["Rex.", 1, 1]);
});
