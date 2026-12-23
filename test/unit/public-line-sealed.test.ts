// What the public iMessage line leaves on the disk (E-1783, E-1784): nothing a person wrote or read there lies in plain text,
// and what they have IMPEX forget is gone from there too. Mocked: scripted models and stub Photon; the databases are real files.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { alice, setup, until, type S, type Script } from "./public-line-helper.ts";

const MINUTE = 60_000;
/** The files of the line that hold these words in plain text. */
const holding = (s: S, words: string) => readdirSync(s.dir).filter((f) => /sqlite/.test(f) && readFileSync(join(s.dir, f)).includes(words));
const line = <T>(s: S, fn: (db: DatabaseSync) => T): T => { const db = new DatabaseSync(join(s.dir, "imessage-os.sqlite")); try { return fn(db); } finally { db.close(); } };
/** What the model is shown of the bubble `text` when the person replies to it. */
async function quotedFor(s: S, text: RegExp): Promise<string> {
  const { id } = s.sent.findLast((m) => m.to === alice && text.test(m.text))!, asked = s.asked.length;
  await s.send(alice, { type: "text", text: "what do you mean" }, { parentMessageId: id });
  await until(() => { void s.line.imessageOs.kick(); return s.asked.length > asked; }, "the model");
  await s.settle();
  return s.asked[asked]!.messages.at(-1)!.text;
}

test("E-1783: a message that waits for a free model is sealed on the disk, and is answered after a restart all the same", async (t) => {
  const script: Script = (_req, last) => ({ text: /hiv test/.test(last) ? "I'm sorry, that is a lot to take in." : "ok" });
  const s = await setup(t, script);
  await s.pair(alice);
  s.platform.gate.coolDown("groq", "m", Date.now() + 30 * MINUTE);
  await s.say(alice, "my hiv test came back positive what do i do");
  assert.equal(s.line.imessageOs.stats().kept, 1);
  assert.deepEqual(holding(s, "hiv test"), []);
  await s.close(true);
  const next = await setup(t, script, { dir: s.dir, key: s.key });
  next.clock.ahead = 31 * MINUTE;
  await until(() => { void next.line.imessageOs.kick(); return next.texts(alice).length > 0; }, "the answer");
  assert.deepEqual(next.texts(alice), ["I'm sorry, that is a lot to take in."]);
});

test("E-1783: a version from before finds a text it can answer in place of the sealed one, and a message that cannot be opened is asked for again", async (t) => {
  const s = await setup(t, () => ({ text: "Could you send that once more?" }));
  await s.pair(alice);
  s.platform.gate.coolDown("groq", "m", Date.now() + 30 * MINUTE);
  await s.say(alice, "what's the capital of peru");
  const row = line(s, (db) => db.prepare("SELECT chat, payload FROM photon_inbox").get() as { chat: string; payload: string }), work = JSON.parse(row.payload);
  assert.equal(work.chat, row.chat);
  assert.match(work.messageId, /^pho_msg_/);
  assert.equal(work.content.type, "text");
  assert.match(work.content.text, /Ask me to send it again/);
  await s.close(true);
  line(s, (db) => db.prepare("UPDATE photon_inbox SET payload = ?").run(JSON.stringify({ ...work, sealed: work.sealed.slice(0, -6) + "AAAAAA" })));
  const next = await setup(t, () => ({ text: "Could you send that once more?" }), { dir: s.dir, key: s.key });
  next.clock.ahead = 31 * MINUTE;
  await until(() => { void next.line.imessageOs.kick(); return next.texts(alice).length > 0; }, "the answer");
  assert.match(next.asked.at(-1)!.messages.at(-1)!.text, /Ask me to send it again/);
  assert.deepEqual(next.texts(alice), ["Could you send that once more?"]);
});

test("E-1783: a message an older version left in plain text is still answered", async (t) => {
  const s = await setup(t, () => ({ text: "Lima." }));
  await s.pair(alice);
  s.platform.gate.coolDown("groq", "m", Date.now() + 30 * MINUTE);
  await s.say(alice, "what's the capital of peru");
  await s.close(true);
  line(s, (db) => {
    const { chat, messageId } = JSON.parse(String(db.prepare("SELECT payload FROM photon_inbox").get()!.payload));
    db.prepare("UPDATE photon_inbox SET payload = ?, held_until = NULL").run(JSON.stringify({ chat, messageId, content: { type: "text", text: "what's the capital of peru" } }));
  });
  const next = await setup(t, () => ({ text: "Lima." }), { dir: s.dir, key: s.key });
  await until(() => { void next.line.imessageOs.kick(); return next.texts(alice).length > 0; }, "the answer");
  assert.match(next.asked.at(-1)!.messages.at(-1)!.text, /capital of peru/);
  assert.deepEqual(next.texts(alice), ["Lima."]);
});

test("E-1784: what IMPEX texted is no longer in plain text on the disk once it is sent, and a reply to an old bubble is still understood", async (t) => {
  const script: Script = (_req, last) => ({ text: /migraine/.test(last) ? "Rest in a dark room for an hour." : "ok" });
  const s = await setup(t, script);
  await s.pair(alice);
  await s.say(alice, "what helps with a migraine");
  await s.settle();
  s.clock.ahead = 11 * MINUTE; // the log is emptied now and then
  await s.settle();
  assert.deepEqual(holding(s, "dark room"), []);
  assert.deepEqual(holding(s, "migraine"), []);
  assert.match(await quotedFor(s, /dark room/), /inline reply to IMPEX's earlier message: "Rest in a dark room for an hour\."/);
  // The version before kept it as it was sent.
  await s.close(true);
  line(s, (db) => db.prepare("UPDATE photon_outbox SET preview = 'Rest in a dark room for an hour.', note = NULL WHERE provider_id = ?").run(s.sent.find((m) => /dark room/.test(m.text))!.id));
  const next = await setup(t, script, { dir: s.dir, key: s.key });
  next.sent.push(...s.sent);
  assert.deepEqual(holding(next, "dark room"), []);
  assert.match(await quotedFor(next, /dark room/), /inline reply to IMPEX's earlier message: "Rest in a dark room for an hour\."/);
});

for (const [words, others] of [["forget everything you know about me", false], ["forget that my sister is allergic to peanuts", true]] as const) {
  test(`E-1784: after "${words}" nothing that was texted brings it back, not even a reply to the bubble that says what was deleted`, async (t) => {
    const s = await setup(t, (req, last) => req.messages.at(-1)!.role === "tool" ? { text: /peanuts/.test(last) ? "No nuts for her, then." : "ok" }
      : /^forget/.test(last) ? { tools: [["forget_memory", { about: "sister allergic to peanuts" }]] }
      : /^my sister/.test(last) ? { tools: [["remember", { text: last }]] }
      : { text: /what did i say/.test(last) ? "Your sister is allergic to peanuts." : /tall/.test(last) ? "It is 330 metres tall." : "ok" });
    await s.pair(alice);
    await s.say(alice, "how tall is the eiffel tower");
    await s.say(alice, "my sister is allergic to peanuts");
    await s.say(alice, "what did i say about her");
    assert.match(await quotedFor(s, /^Your sister/), /earlier message: "Your sister is allergic to peanuts\."/);
    const said = (await s.say(alice, words)).join("\n");
    assert.match(said, /^Deleted: /);
    assert.deepEqual(holding(s, "peanuts"), [], "also not in the log the database writes ahead");
    for (const bubble of [/^Your sister/, /^No nuts/, /^Deleted: /]) assert.doesNotMatch(await quotedFor(s, bubble), /inline reply|sister|nuts/, String(bubble));
    assert.equal(/330 metres/.test(await quotedFor(s, /^It is 330/)), others, "what has nothing to do with it stays, unless everything goes");
  });
}
