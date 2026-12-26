// E-1305: what became of a text Photon took. Mocked: Photon is a stub (for the channel tests a stub fetch read by the real
// SDK) and the clock is the test's own; the ledger, the channel and the notifier are the real ones. No network, no phone.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { groupsFor } from "../../src/brain/intent.ts";
import { createPhotonDelivery, type DeliveryNotice } from "../../src/photon/delivery.ts";
import { createPhotonOutbox, type SubmitResult } from "../../src/photon/outbox.ts";
import { setup } from "./photon-kit.ts";

process.env.IMPEX_TIMEZONE = "America/New_York"; // the times in a notice are the owner's
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const START = Date.parse("2026-12-14T13:00:00Z"); // Monday, 8:00 AM in New York

/**
 * The owner's sending code on a fresh ledger. `photon.says` is what Photon answers when asked about a message. With `takesBack`
 * Photon can take a text back like it does for the real line: `unsend` is what it answers, `gone` are the texts that are away.
 * `hiccups`: that many requests to take a text back fail before Photon does anything. `sealed`: the ledger seals each note for its
 * own row, as the public line's does.
 */
function sender(t: TestContext, o: { elsewhere?: boolean; takesBack?: boolean; sealed?: boolean } = {}) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  let clock = START, wroteAt: number | undefined;
  const notes = { seal: (note: string, key: string) => `${key}|${note}`, open: (sealed: string, key: string) => sealed.startsWith(key + "|") ? sealed.slice(key.length + 1) : undefined };
  const outbox = createPhotonOutbox(db, () => clock, o.sealed ? { notes } : {});
  const photon: {
    says: Record<string, SubmitResult>; down: boolean; refuses?: number; asked: string[]; sent: number; texts: string[]; keys: Set<string>;
    slow: number; slowLook: number; deletedIs: "deletedAt" | "MESSAGE_NOT_FOUND"; unsend: "works" | "accepted" | "refused" | "no answer" | "error 503" | "error 408"; takenBack: string[]; gone: Set<string>; hiccups: number;
  } = { says: {}, down: false, asked: [], sent: 0, texts: [], keys: new Set(), slow: 0, slowLook: 0, deletedIs: "deletedAt", unsend: "works", takenBack: [], gone: new Set(), hiccups: 0 };
  const warnings: string[] = [];
  const notices: DeliveryNotice[] = [];
  const start = () => createPhotonDelivery({
    outbox, uploadText: async () => "a", warn: (event) => { warnings.push(event); },
    submit: async (_chat, content, key) => {
      if (photon.down) throw new Error("fetch failed");
      if (photon.refuses) throw Object.assign(new Error("refused"), { status: photon.refuses });
      photon.texts.push(content.type === "text" ? content.text : content.type);
      photon.keys.add(key);
      return { status: "dispatched", id: "m" + ++photon.sent };
    },
    lookup: async (_chat, id) => {
      photon.asked.push(id);
      clock += photon.slowLook;
      if (photon.down) throw new Error("fetch failed");
      if (photon.gone.has(id) && photon.deletedIs !== "deletedAt") throw Object.assign(new Error("not found"), { status: 404, body: { code: photon.deletedIs } });
      if (photon.says[id]?.status === "404") throw Object.assign(new Error("not found"), { status: 404, body: "404 page not found" });
      return { ...(photon.says[id] ?? { status: "dispatched" }), ...(photon.gone.has(id) ? { deleted: true } : {}) };
    },
    wroteAt: () => wroteAt,
    ...(o.takesBack ? { takeBack: async (_chat: string, id: string) => {
      photon.takenBack.push(id);
      clock += photon.slow;
      if (photon.hiccups-- > 0) throw Object.assign(new Error("unavailable"), { status: 503 });
      if (photon.unsend === "refused") throw Object.assign(new Error("refused"), { status: 409 });
      if (photon.unsend !== "accepted") photon.gone.add(id);
      if (photon.unsend === "no answer") throw new Error("fetch failed");
      if (photon.unsend.startsWith("error")) throw Object.assign(new Error("unavailable"), { status: Number(photon.unsend.slice(6)) });
    } } : {}),
  });
  let delivery = start();
  /** Lets `ms` go by with the line's own work every 30 seconds. */
  const pass = async (ms: number) => {
    for (const end = clock + ms; clock < end;) {
      clock += 30_000;
      await delivery.retryPending(60_000);
      await delivery.takeBackLost();
      await delivery.confirmRecent();
      await delivery.noticeUndelivered(async (n) => { notices.push(n); }, o.elsewhere);
    }
  };
  /** Sends a text; `says` is what Photon answers about it from now on. */
  const send = async (text: string, says?: SubmitResult, chat = "chat") => {
    if (says) photon.says["m" + (photon.sent + 1)] = says;
    await delivery.sendText(chat, text);
  };
  /** IMPEX is not running for this long, and then starts anew on the same ledger. */
  const off = (ms: number) => { clock += ms; delivery = start(); };
  /** He writes something in the chat. */
  const writes = () => { wroteAt = clock; };
  /** The texts whose words the ledger still holds in full. */
  const kept = () => (db.prepare("SELECT content FROM photon_outbox WHERE content IS NOT NULL ORDER BY rowid").all() as { content: string }[]).map((r) => (JSON.parse(r.content) as { text: string }).text);
  return { outbox, get delivery() { return delivery; }, photon, warnings, notices, pass, send, off, writes, kept };
}
const DELIVERED = { status: "delivered" };

// ---- Photon is asked until it gives its last word ----

test("a text the phone confirms only hours later ends as delivered", async (t) => {
  const s = sender(t);
  await s.send("hello");
  await s.pass(3 * HOUR); // his phone was off
  s.photon.says.m1 = DELIVERED;
  await s.pass(2 * HOUR);
  assert.deepEqual(s.outbox.counts(), { delivered: 1 });
});

test("Photon is asked often at first and ever more rarely, not every 30 seconds for days", async (t) => {
  const s = sender(t);
  await s.send("hello");
  await s.pass(2 * MIN);
  assert.ok(s.photon.asked.length >= 3, `a normal confirmation (within a minute) is seen soon: ${s.photon.asked.length}`);
  await s.pass(DAY);
  assert.ok(s.photon.asked.length <= 40, `${s.photon.asked.length} questions about one text in a day`);
});

test("one round asks about 60 texts at most, the newest first, so many open ones do not hold up the retries", async (t) => {
  const s = sender(t);
  for (let i = 0; i < 100; i++) { await s.send("text " + i); s.off(1); }
  await s.delivery.confirmRecent();
  assert.deepEqual([s.photon.asked.length, s.photon.asked[0]], [60, "m100"]);
  await s.delivery.confirmRecent();
  assert.equal(new Set(s.photon.asked).size, 100, "the others come next");
});

test("Photon's last word is kept with its reason, and a confirmation after it still counts", async (t) => {
  const s = sender(t);
  await s.send("hello");
  s.photon.says.m1 = { status: "accepted", acceptanceCode: "delivery_confirmation_timed_out" };
  await s.pass(5 * MIN);
  assert.deepEqual(s.outbox.counts(), { accepted: 1 });
  assert.equal(s.outbox.unconfirmed()[0]?.failure, "delivery_confirmation_timed_out");
  s.photon.says.m1 = DELIVERED;
  await s.pass(HOUR);
  assert.deepEqual(s.outbox.counts(), { delivered: 1 });
});

test("a text whose delivery nobody can confirm is not asked about again, and it is no reason for a notice", async (t) => {
  for (const code of ["delivery_confirmation_unavailable", "delivery_confirmation_not_applicable"]) {
    const s = sender(t);
    await s.send("hello", { status: "accepted", acceptanceCode: code });
    await s.pass(5 * MIN);
    await s.send("later", DELIVERED);
    await s.pass(5 * MIN);
    const asked = s.photon.asked.length;
    await s.pass(DAY);
    assert.equal(s.photon.asked.length, asked, code);
    assert.deepEqual(s.outbox.counts(), { accepted: 1, delivered: 1 });
    assert.deepEqual(s.notices, []);
  }
});

test("a text Photon itself lost track of is not called failed: its reason is kept and he is told that it is not confirmed", async (t) => {
  const s = sender(t);
  await s.send("Your report is ready.", { status: "failed", failureCode: "message_submission_unknown" });
  await s.pass(MIN);
  await s.send("Another update.", DELIVERED);
  await s.pass(2 * HOUR);
  assert.deepEqual(s.outbox.counts(), { delivered: 1, dispatched: 1 });
  assert.deepEqual(s.outbox.reasons(), [{ code: "message_submission_unknown", n: 1 }]);
  assert.deepEqual(s.notices.map((n) => n.title), ["iMessage delivery: 1 text not confirmed"]);
});

test("a reason belongs to the state it came with: a text that went out on the second try has none left", async (t) => {
  const s = sender(t);
  s.photon.down = true;
  await s.send("Your report is ready.");
  assert.deepEqual(s.outbox.reasons(), [{ code: "no_answer", n: 1 }]);
  s.photon.down = false;
  await s.pass(2 * MIN);
  assert.deepEqual(s.outbox.counts(), { dispatched: 1 });
  assert.deepEqual(s.outbox.unconfirmed().map((r) => r.failure), [undefined]);
});

test("while Photon does not answer, one question a round is enough, it is logged once, and nothing is forgotten", async (t) => {
  const s = sender(t);
  for (const text of ["one", "two", "three"]) await s.send(text);
  s.photon.down = true;
  await s.pass(2 * MIN);
  assert.equal(s.photon.asked.length, 4, "four rounds, one unanswered question each: a dead connection takes 20 seconds to give up");
  assert.deepEqual(s.warnings, ["photon_lookup_failed"]);
  s.photon.down = false;
  s.photon.says = { m1: DELIVERED, m2: DELIVERED, m3: DELIVERED };
  await s.pass(3 * MIN);
  assert.deepEqual(s.outbox.counts(), { delivered: 3 });
});

// ---- What the owner is told ----

const ASK_AGAIN = "Ask me again for anything that is missing.", SWITCH_OFF = ` Don't want these notices? Say "no iMessage delivery notices".`;

test("a text that was never confirmed is told once, an hour later, as not confirmed and not as lost", async (t) => {
  const s = sender(t);
  await s.send("Your report is ready.");
  await s.pass(30 * MIN);
  await s.send("Another update.", DELIVERED);
  await s.pass(29 * MIN);
  assert.deepEqual(s.notices, [], "a late confirmation is still likely");
  await s.pass(2 * DAY);
  assert.deepEqual(s.notices, [{
    failed: false, elsewhere: false, title: "iMessage delivery: 1 text not confirmed",
    text: `I don't know if this text reached you:\n- 8:00 AM: "Your report is ready."\n${ASK_AGAIN}${SWITCH_OFF}`,
  }]);
});

test("a phone that is off makes no notice: nothing was confirmed since, and everything arrives when it is back", async (t) => {
  const s = sender(t);
  await s.send("one");
  await s.pass(HOUR);
  await s.send("two");
  await s.pass(20 * HOUR);
  s.photon.says = { m1: DELIVERED, m2: DELIVERED };
  await s.pass(DAY);
  assert.deepEqual(s.notices, []);
  assert.deepEqual(s.outbox.counts(), { delivered: 2 });
});

test("at most one notice a day, and it names every text since the last one", async (t) => {
  const s = sender(t);
  await s.send("first");
  await s.pass(30 * MIN);
  await s.send("ok", DELIVERED);
  await s.pass(90 * MIN); // told at 9:00
  assert.equal(s.notices.length, 1);
  await s.send("second");
  await s.pass(30 * MIN);
  await s.send("third");
  await s.pass(30 * MIN);
  await s.send("ok", DELIVERED);
  await s.pass(21 * HOUR);
  assert.equal(s.notices.length, 1, "still the same day");
  await s.pass(2 * DAY);
  assert.deepEqual(s.notices.slice(1).map((n) => [n.title, n.text]), [[
    "iMessage delivery: 2 texts not confirmed",
    `I don't know if these texts reached you:\n- Mon 10:00 AM: "second"\n- Mon 10:30 AM: "third"\n${ASK_AGAIN}${SWITCH_OFF}`,
  ]]);
});

test("a text Photon could not deliver is told at once with the reason, also on a day that had a notice", async (t) => {
  const s = sender(t);
  await s.send("first");
  await s.pass(30 * MIN);
  await s.send("ok", DELIVERED);
  await s.pass(2 * HOUR);
  assert.equal(s.notices.length, 1);
  await s.send("Your report is ready.", { status: "failed", failureCode: "recipient_unreachable" });
  await s.pass(MIN);
  assert.deepEqual(s.notices.slice(1), [{
    failed: true, elsewhere: false, title: "iMessage delivery: 1 text failed",
    text: `This text did not reach you:\n- 10:30 AM: "Your report is ready." (recipient unreachable)\n${ASK_AGAIN}`,
  }]);
  assert.equal(s.photon.sent, 3, "nothing was sent again");
});

test("a line on which nothing arrives any more is told through his other channels, once a day", async (t) => {
  const s = sender(t, { elsewhere: true });
  await s.send("ok", DELIVERED);
  await s.pass(HOUR);
  await s.send("one");
  await s.pass(HOUR);
  await s.send("two");
  await s.pass(4 * HOUR);
  assert.deepEqual(s.notices, []);
  await s.pass(2 * HOUR);
  assert.deepEqual(s.notices, [{
    failed: false, elsewhere: true, title: "iMessage delivery: 2 texts not confirmed",
    text: `iMessage may be down: nothing I texted since 9:00 AM was confirmed as delivered. I don't know if these texts reached you:\n- 9:00 AM: "one"\n- 10:00 AM: "two"\n${ASK_AGAIN}${SWITCH_OFF}`,
  }]);
  await s.pass(DAY);
  assert.equal(s.notices.length, 1, "told once");
});

test("a text that failed is told on another channel as long as nothing has arrived on the line since", async (t) => {
  const s = sender(t, { elsewhere: true });
  const failed = { status: "failed", failureCode: "sender_unavailable" };
  await s.send("one", failed);
  await s.pass(MIN);
  assert.deepEqual(s.notices.map((n) => [n.title, n.elsewhere]), [["iMessage delivery: 1 text failed", true]]);
  await s.send("two", failed);
  await s.send("three", DELIVERED);
  await s.pass(HOUR);
  assert.deepEqual(s.notices.slice(1).map((n) => [n.title, n.elsewhere]), [["iMessage delivery: 1 text failed", false]], "the line works again");
});

test("a dead line is said to be down only since the last text that did arrive", async (t) => {
  const s = sender(t, { elsewhere: true });
  await s.send("first");
  await s.pass(30 * MIN);
  await s.send("ok", DELIVERED);
  await s.pass(90 * MIN); // told at 9:00: the next notice comes a day later at the earliest
  await s.send("second");
  await s.pass(30 * MIN);
  await s.send("ok", DELIVERED);
  await s.pass(30 * MIN);
  await s.send("third");
  await s.pass(HOUR);
  await s.send("fourth");
  await s.pass(DAY);
  assert.equal(s.notices.length, 2);
  assert.equal(s.notices[1]!.title, "iMessage delivery: 3 texts not confirmed");
  assert.match(s.notices[1]!.text, /^iMessage may be down: nothing I texted since Mon 11:00 AM was confirmed as delivered\. I don't know if these texts reached you:\n- Mon 10:00 AM: "second"\n/);
});

test("without another channel a dead line stays quiet, and the texts are told on the line once it works again", async (t) => {
  const s = sender(t);
  await s.send("one");
  await s.pass(HOUR);
  await s.send("two");
  await s.pass(30 * HOUR);
  assert.equal(s.notices.length, 0);
  await s.send("back again", DELIVERED);
  await s.pass(MIN);
  assert.equal(s.notices.length, 1);
  assert.match(s.notices[0]!.text, /^I don't know if these texts reached you:\n- Mon 8:00 AM: "one"\n- Mon 9:00 AM: "two"\n/);
});

test("a text Photon never answered for is given up after its tries and told like one that was not confirmed", async (t) => {
  const s = sender(t);
  s.photon.down = true;
  await s.send("Your report is ready.");
  await s.pass(30 * MIN);
  s.photon.down = false;
  await s.send("Another update.", DELIVERED);
  await s.pass(HOUR);
  assert.deepEqual(s.outbox.counts(), { delivered: 1, unknown: 1 });
  assert.match(s.notices[0]?.text ?? "nothing was told", /^I don't know if this text reached you:\n- 8:00 AM: "Your report is ready\."/);
});

test("a text Photon refuses only on a later try is told as failed; one it refuses at once is the sender's to report", async (t) => {
  const s = sender(t);
  s.photon.refuses = 422;
  await assert.rejects(s.send("refused at once"), /did not accept/);
  s.photon.refuses = undefined;
  s.photon.down = true;
  await s.send("Your report is ready.");
  s.photon.down = false;
  s.photon.refuses = 403;
  await s.pass(10 * MIN);
  assert.deepEqual(s.notices.map((n) => n.text), [`This text did not reach you:\n- 8:00 AM: "Your report is ready." (http 403)\n${ASK_AGAIN}`]);
});

test("a text that was not out when IMPEX went off for a day is not sent late, and it is told", async (t) => {
  const s = sender(t);
  s.photon.down = true;
  await s.send("Your report is ready.");
  s.off(DAY);
  s.photon.down = false;
  await s.send("Good morning.", DELIVERED);
  await s.pass(HOUR);
  assert.equal(s.photon.sent, 1, "only the new text went out");
  assert.deepEqual(s.notices.map((n) => n.text), [`I don't know if this text reached you:\n- Mon 8:00 AM: "Your report is ready."\n${ASK_AGAIN}${SWITCH_OFF}`]);
});

test("one last look comes before a notice: a text confirmed a moment ago is not told", async (t) => {
  const s = sender(t);
  await s.send("Your report is ready.");
  await s.send("Another update.", DELIVERED);
  await s.pass(59 * MIN);
  s.photon.says.m1 = DELIVERED;
  await s.pass(DAY);
  assert.deepEqual(s.notices, []);
});

// ---- A text that may be lost is taken back and sent once more ----

test("a text nobody confirms within a minute is taken back and sent once more", async (t) => {
  const s = sender(t, { takesBack: true });
  await s.send("Your report is ready.");
  await s.pass(30_000);
  assert.deepEqual([s.photon.takenBack, s.photon.sent], [[], 1], "a normal confirmation comes within half a minute");
  s.photon.says.m2 = DELIVERED;
  await s.pass(MIN);
  assert.deepEqual(s.photon.takenBack, ["m1"]);
  assert.deepEqual(s.photon.texts, ["Your report is ready.", "Your report is ready."]);
  assert.equal(s.photon.keys.size, 2, "with the first key Photon would only give the first text back");
  await s.send("Another update.", DELIVERED);
  await s.pass(2 * DAY);
  assert.deepEqual(s.outbox.counts(), { cancelled: 1, delivered: 2 });
  assert.deepEqual(s.outbox.reasons(), [{ code: "sent_again", n: 1 }]);
  assert.deepEqual([s.photon.sent, s.notices], [3, []], "it arrived, so there is nothing to tell");
});

test("a text that is confirmed in time stays, also when the word comes at the last moment", async (t) => {
  const s = sender(t, { takesBack: true });
  await s.send("hello");
  await s.pass(30_000);
  s.photon.says.m1 = DELIVERED;
  await s.pass(HOUR);
  assert.deepEqual([s.photon.takenBack, s.photon.sent, s.outbox.counts()], [[], 1, { delivered: 1 }]);
});

test("nobody has the same text twice: the second copy waits until Photon says that the first is gone", async (t) => {
  const s = sender(t, { takesBack: true });
  s.photon.unsend = "accepted"; // Photon does it later
  await s.send("Your report is ready.");
  await s.pass(2 * MIN);
  assert.deepEqual([s.photon.takenBack, s.photon.sent], [["m1"], 1]);
  s.photon.says.m1 = DELIVERED; // it had arrived after all, and is now taken away from him
  await s.pass(30_000);
  s.photon.gone.add("m1");
  s.photon.says.m2 = DELIVERED;
  await s.pass(3 * MIN);
  assert.deepEqual([s.photon.texts.length, s.outbox.counts()], [2, { cancelled: 1, delivered: 1 }]);
});

test("a text that cannot be taken back is never sent again: Photon is asked once, and he is told as before", async (t) => {
  for (const unsend of ["refused", "accepted"] as const) {
    const s = sender(t, { takesBack: true });
    s.photon.unsend = unsend;
    await s.send("Your report is ready.");
    await s.pass(10 * MIN);
    await s.send("Another update.", DELIVERED);
    await s.pass(DAY);
    assert.deepEqual([s.photon.takenBack, s.photon.sent, s.outbox.counts()], [["m1"], 2, { delivered: 1, dispatched: 1 }], unsend);
    assert.deepEqual(s.notices.map((n) => n.text), [`I don't know if this text reached you:\n- 8:00 AM: "Your report is ready."\n${ASK_AGAIN}${SWITCH_OFF}`]);
    assert.equal(s.warnings.includes("photon_take_back_failed"), unsend === "refused");
  }
});

test("there is only one second copy: when that is not confirmed either, he is told", async (t) => {
  const s = sender(t, { takesBack: true });
  await s.send("Your report is ready.");
  await s.pass(10 * MIN);
  await s.send("Another update.", DELIVERED);
  await s.pass(DAY);
  assert.deepEqual([s.photon.takenBack, s.photon.sent], [["m1"], 3]);
  assert.deepEqual(s.notices.map((n) => n.text), [`I don't know if this text reached you:\n- 8:01 AM: "Your report is ready."\n${ASK_AGAIN}${SWITCH_OFF}`]);
});

test("a second copy that Photon refuses is told at once: no sender is left who could report it", async (t) => {
  const s = sender(t, { takesBack: true });
  await s.send("Your report is ready.");
  s.photon.refuses = 403;
  await s.pass(2 * MIN);
  assert.deepEqual(s.notices.map((n) => n.text), [`This text did not reach you:\n- 8:01 AM: "Your report is ready." (http 403)\n${ASK_AGAIN}`]);
});

test("while his phone is off the texts after a second copy do not go out twice, and it starts again once something arrived", async (t) => {
  const s = sender(t, { takesBack: true });
  for (const text of ["one", "two", "three"]) { await s.send(text); await s.pass(20 * MIN); }
  assert.deepEqual([s.photon.takenBack, s.photon.texts], [["m1"], ["one", "one", "two", "three"]]);
  s.photon.says = { m2: DELIVERED, m3: DELIVERED, m4: DELIVERED }; // the phone is back
  await s.pass(HOUR);
  await s.send("four");
  await s.pass(2 * MIN);
  assert.deepEqual(s.photon.texts.slice(4), ["four", "four"]);
});

test("a second copy that got lost as well does not stop the next text, once something arrived after it", async (t) => {
  const s = sender(t, { takesBack: true });
  await s.send("one");
  await s.pass(10 * MIN);
  await s.send("two", DELIVERED);
  await s.pass(10 * MIN);
  await s.send("three");
  await s.pass(2 * MIN);
  assert.deepEqual(s.photon.texts, ["one", "one", "two", "three", "three"]);
});

test("one chat that never confirms anything does not stop the others", async (t) => {
  const s = sender(t, { takesBack: true });
  await s.send("one", undefined, "a phone that is off");
  await s.pass(10 * MIN);
  await s.send("two");
  await s.pass(2 * MIN);
  assert.deepEqual(s.photon.texts, ["one", "one", "two", "two"]);
});

test("the parts of one reply are sent again in their order, also when Photon takes its time or IMPEX was stopped as it asked", async (t) => {
  for (const unsend of ["works", "accepted", "stopped"] as const) {
    const s = sender(t, { takesBack: true });
    if (unsend !== "stopped") s.photon.unsend = unsend;
    await s.send(["a", "b", "c"].map((x) => (x + " ").repeat(1_400)).join("\n\n"));
    const parts = s.photon.texts.slice();
    assert.ok(parts.length >= 3, `${parts.length} parts`);
    if (unsend === "stopped") { for (const row of s.outbox.unconfirmed()) s.outbox.takeBack(row.key); s.off(MIN); } // Photon did it, nobody heard
    else await s.pass(MIN);
    for (let i = 1; i <= parts.length; i++) s.photon.gone.add("m" + i);
    await s.pass(MIN);
    assert.deepEqual(s.photon.texts, [...parts, ...parts], unsend);
  }
});

test("what a shortcut on his phone reads is never sent twice: the job would run twice", async (t) => {
  const s = sender(t, { takesBack: true });
  await s.delivery.sendText("chat", "IMPEX-JOB call", { exact: true });
  await s.pass(HOUR);
  assert.deepEqual([s.photon.takenBack, s.photon.sent], [[], 1]);
});

test("a text that names what he had deleted is not kept for a second copy", async (t) => {
  const s = sender(t, { takesBack: true });
  await s.delivery.sendText("chat", "I deleted the note about your surprise party", { unnoted: true });
  assert.deepEqual(s.kept(), []);
  await s.pass(10 * MIN);
  assert.deepEqual([s.photon.takenBack, s.photon.sent], [[], 1]);
});

test("the second copy has its own note, also where notes are sealed for one row: he can reply to it, and a notice names it", async (t) => {
  for (const sealed of [false, true]) {
    const s = sender(t, { takesBack: true, sealed });
    await s.send("The plumber comes at nine");
    await s.pass(2 * MIN);
    assert.deepEqual([s.photon.sent, s.outbox.previewOf("chat", "m2")], [2, "The plumber comes at nine"]);
    await s.send("later", DELIVERED);
    await s.pass(HOUR);
    assert.match(s.notices[0]!.text, /: "The plumber comes at nine"/);
  }
});

test("a text whose delivery nobody can confirm is left alone, and so is a file, also the one of a long reply", async (t) => {
  const s = sender(t, { takesBack: true });
  await s.send("hello", { status: "accepted", acceptanceCode: "delivery_confirmation_unavailable" });
  await s.delivery.sendAttachment("chat", "attachment", "pho_att_1");
  await s.pass(HOUR);
  assert.deepEqual([s.photon.takenBack, s.photon.sent], [[], 2]);
  await s.send("word ".repeat(8_000));
  assert.deepEqual([s.photon.texts.at(-1), s.photon.sent > 3], ["attachment", true]);
  const file = "m" + s.photon.sent;
  await s.pass(HOUR);
  assert.ok(s.photon.takenBack.length > 0 && !s.photon.takenBack.includes(file), s.photon.takenBack.join());
});

test("a text he has already answered is not taken back: it is there, or he asks again himself", async (t) => {
  const s = sender(t, { takesBack: true });
  s.writes();
  await s.pass(30_000);
  await s.send("Shall I book the table for 7 PM?");
  await s.pass(30_000);
  s.writes(); // "yes"
  await s.pass(HOUR);
  assert.deepEqual([s.photon.takenBack, s.photon.sent], [[], 1]);
  await s.send("The table is booked."); // what he wrote before a text says nothing about that text
  await s.pass(2 * MIN);
  assert.deepEqual(s.photon.takenBack, ["m2"]);
});

test("after two minutes a text cannot be taken back any more, so it is not tried", async (t) => {
  const s = sender(t, { takesBack: true });
  await s.send("hello");
  s.off(3 * MIN);
  await s.pass(HOUR);
  assert.deepEqual([s.photon.takenBack, s.photon.sent], [[], 1]);
  s.photon.slow = 30_000; // Photon needs this long for each request
  await s.send(["a", "b", "c"].map((x) => (x + " ").repeat(1_400)).join("\n\n"));
  await s.pass(2 * MIN);
  assert.deepEqual(s.photon.takenBack, ["m2", "m3"], "the time was up before the third part");
});

test("a text Photon no longer knows after it was asked to take it back is gone; a 404 from something in front of Photon says nothing", async (t) => {
  const s = sender(t, { takesBack: true });
  s.photon.deletedIs = "MESSAGE_NOT_FOUND";
  await s.send("Your report is ready.");
  await s.pass(2 * MIN);
  assert.deepEqual([s.photon.takenBack, s.photon.texts, s.outbox.counts()], [["m1"], ["Your report is ready.", "Your report is ready."], { cancelled: 1, dispatched: 1 }]);

  const w = sender(t, { takesBack: true });
  w.photon.unsend = "accepted"; // and never done
  await w.send("Your report is ready.");
  await w.pass(MIN);
  w.photon.says.m1 = { status: "404" };
  await w.pass(HOUR);
  assert.deepEqual([w.photon.takenBack, w.photon.sent], [["m1"], 1]);
});

test("the first text is the trial: until Photon has shown that a text is gone, no other one is taken back while it is open", async (t) => {
  const s = sender(t, { takesBack: true });
  s.photon.unsend = "accepted"; // Photon says yes, and nothing shows
  for (const text of ["one", "two", "three"]) { await s.send(text); await s.pass(10 * MIN); }
  assert.deepEqual(s.photon.takenBack, ["m1"]);
  await s.pass(12 * HOUR);
  await s.send("four");
  await s.pass(10 * MIN);
  assert.deepEqual(s.photon.takenBack, ["m1", "m4"], "a new trial after 12 hours");
  s.photon.gone.add("m4");
  s.photon.says.m5 = DELIVERED;
  await s.pass(10 * MIN);
  assert.equal(s.photon.texts.at(-1), "four");
  for (const text of ["five", "six"]) { await s.send(text); await s.pass(10 * MIN); }
  assert.deepEqual(s.photon.takenBack.slice(2), ["m6", "m7"], "proven: one that is still open holds up no other");
});

test("while Photon is slow each text is taken back right after its last look, not after the looks at all of them", async (t) => {
  const s = sender(t, { takesBack: true });
  for (const text of ["one", "two", "three", "four"]) await s.send(text);
  s.off(MIN);
  s.photon.slowLook = 20_000;
  await s.delivery.takeBackLost();
  assert.deepEqual([s.photon.asked, s.photon.takenBack], [["m1", "m2", "m3"], ["m1", "m2"]], "no time is left after the third look, so the fourth text is not even looked at");
});

test("a text that was taken back is sent again whatever happens in between: no answer, a restart, Photon down, his own answer", async (t) => {
  for (const unsend of ["no answer", "error 503", "error 408"] as const) {
    const s = sender(t, { takesBack: true });
    s.photon.unsend = unsend; // Photon did it, but its answer got lost
    await s.send("Your report is ready.");
    await s.pass(30_000);
    s.photon.says.m2 = DELIVERED;
    await s.pass(2 * MIN);
    assert.deepEqual([s.photon.takenBack, s.photon.texts.length, s.outbox.counts()], [["m1"], 2, { cancelled: 1, delivered: 1 }], unsend);
  }

  const r = sender(t, { takesBack: true });
  r.photon.unsend = "accepted";
  await r.send("Your report is ready.");
  await r.pass(MIN);
  assert.deepEqual([r.photon.takenBack, r.photon.sent], [["m1"], 1]);
  r.photon.gone.add("m1");
  r.off(20 * MIN); // IMPEX was stopped right after it had asked
  r.photon.down = true;
  await r.pass(5 * MIN);
  r.photon.down = false;
  await r.pass(15 * MIN);
  assert.deepEqual([r.photon.takenBack, r.photon.texts], [["m1"], ["Your report is ready.", "Your report is ready."]]);

  const a = sender(t, { takesBack: true });
  a.photon.unsend = "accepted";
  await a.send("Shall I book the table for 7 PM?");
  await a.pass(MIN);
  a.outbox.markRead("m1"); // it was there after all: he reads it and answers, and only then Photon takes it away
  a.writes();
  a.photon.gone.add("m1");
  await a.pass(MIN);
  assert.equal(a.photon.texts.length, 2, "or his chat would show the answer without the question");
});

test("when Photon has a hiccup as it is asked to take a text back, it is asked once more while there is time", async (t) => {
  const begin = async (hiccups: number) => {
    const s = sender(t, { takesBack: true });
    s.photon.hiccups = hiccups;
    await s.send("Your report is ready.");
    await s.pass(MIN);
    assert.deepEqual([s.photon.takenBack, s.photon.sent], [["m1"], 1]);
    return s;
  };
  const s = await begin(1);
  await s.pass(MIN);
  assert.deepEqual([s.photon.takenBack, s.photon.texts], [["m1", "m1"], ["Your report is ready.", "Your report is ready."]]);

  const long = await begin(99);
  await long.pass(HOUR);
  assert.deepEqual([long.photon.takenBack, long.photon.sent], [["m1", "m1"], 1], "after two minutes it is not tried any more");

  const confirmed = await begin(1);
  confirmed.photon.says.m1 = DELIVERED;
  await confirmed.pass(HOUR);
  assert.deepEqual([confirmed.photon.takenBack, confirmed.photon.sent], [["m1"], 1]);

  const answered = await begin(1);
  answered.writes();
  await answered.pass(HOUR);
  assert.deepEqual([answered.photon.takenBack, answered.photon.sent], [["m1"], 1]);

  const stopped = sender(t, { takesBack: true });
  await stopped.send("Your report is ready.");
  await stopped.pass(30_000);
  stopped.outbox.takeBack(stopped.outbox.unconfirmed()[0]!.key); // noted, and IMPEX is stopped before Photon hears of it
  stopped.off(30_000);
  await stopped.pass(MIN);
  assert.deepEqual([stopped.photon.takenBack, stopped.photon.sent], [["m1"], 2]);

  const late = await begin(1);
  late.photon.unsend = "refused"; // because the first request was done after all, and that shows only later
  await late.pass(30_000);
  assert.deepEqual([late.photon.takenBack, late.photon.sent], [["m1", "m1"], 1]);
  late.photon.gone.add("m1");
  await late.pass(5 * MIN);
  assert.deepEqual([late.photon.takenBack.filter((id) => id === "m1").length, late.photon.sent], [2, 2]);
});

test("the ledger holds the words of a text only while it may have to send them again", async (t) => {
  const s = sender(t, { takesBack: true });
  await s.send("confirmed", DELIVERED);
  await s.send("not confirmed");
  assert.deepEqual(s.kept(), ["confirmed", "not confirmed"]);
  await s.pass(30_000);
  assert.deepEqual(s.kept(), ["not confirmed"]);
  await s.pass(30_000); // taken back, and the second copy is with Photon
  assert.deepEqual(s.kept(), []);
  s.photon.unsend = "refused";
  s.photon.says.m3 = DELIVERED;
  await s.pass(MIN);
  await s.send("cannot be taken back");
  await s.pass(MIN);
  assert.deepEqual([s.photon.takenBack, s.kept()], [["m2", "m4"], []]);
  await s.send("sent just before IMPEX stopped");
  s.off(10 * MIN);
  await s.pass(30_000);
  assert.deepEqual(s.kept(), []);
  s.photon.unsend = "accepted"; // and never done
  s.photon.says.m5 = DELIVERED;
  await s.pass(HOUR);
  await s.send("Photon says nothing more");
  await s.pass(13 * HOUR);
  assert.deepEqual([s.photon.takenBack.at(-1), s.kept()], ["m6", []]);
  const other = sender(t); // a line that takes nothing back
  await other.send("hello");
  assert.deepEqual(other.kept(), []);
});

// ---- The same through the owner's real channel ----

/** The owner's paired line with its real channel; `pass` lets that much time go by and the 30-second work run. */
async function line(t: TestContext) {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: START });
  // Work left over from one test would end in the next one, and there Node's stand-in clock stops a wrong timer: the line's own.
  t.after(() => s.idle());
  const s = setup(t, [], async () => new Response(null, { status: 503 }));
  /** Waits until the line asks Photon nothing more: on a busy computer the clock would run ahead of its work, and a text gets too old. */
  const settle = async () => {
    for (let quiet = 0, seen = -1; quiet < 5;) { await new Promise((r) => setTimeout(r, 2)); quiet = s.paths.length === seen ? quiet + 1 : 0; seen = s.paths.length; }
  };
  const pass = async (ms: number) => {
    t.mock.timers.tick(ms);
    await settle();
    for (let i = 0; i < 16; i++) { const seen = s.paths.length; t.mock.timers.tick(2_000); await new Promise((r) => setTimeout(r, 2)); if (s.paths.length !== seen) await settle(); }
    await settle();
  };
  await pass(0);
  s.states.pho_msg_out1 = DELIVERED; // the first text on a new line is IMPEX's own word about the PC
  await pass(0);
  const texts = () => s.sent.map((m) => m.content.text ?? "");
  assert.equal(texts().length, 1);
  return { ...s, pass, texts, tell: (text: string) => s.app.notifier.notify(text, { title: "Goal" }) };
}

test("a notice about a stuck text that gets stuck itself makes no further text", async (t) => {
  const s = await line(t);
  const arrives = async (text: string) => { await s.tell(text); s.states[`pho_msg_out${s.sent.length}`] = DELIVERED; };
  await s.tell("Your report is ready."); // never confirmed, and neither is the notice about it
  await s.pass(HOUR);
  await arrives("Another update.");
  await s.pass(HOUR);
  await arrives("One more."); // the line works, so any other text that got stuck like the notice would be told
  await s.pass(DAY); // and the limit of one notice a day is over
  const notices = s.texts().filter((x) => /^iMessage delivery/.test(x));
  assert.equal(notices.length, 1, s.texts().join("\n---\n"));
  assert.match(notices[0]!, /^iMessage delivery: 1 text not confirmed\n\nI don't know if this text reached you:\n• 8:\d\d AM: "Goal Your report is ready\."\n/);
});

test("Photon's reasons reach the ledger from its real answers, in one spelling", async (t) => {
  const s = await line(t);
  await s.tell("one");
  s.states.pho_msg_out2 = { status: "accepted", acceptance: { code: "delivery_confirmation_timed_out", message: "No confirmation came in time." } };
  await s.pass(0);
  assert.deepEqual(s.channel.outbox.unconfirmed().map((r) => [r.state, r.failure]), [["accepted", "delivery_confirmation_timed_out"]]);
  await s.tell("two");
  const failure = { type: "https://docs.photon.codes/problems/recipient-unreachable", title: "Recipient unreachable", status: 422, code: "RECIPIENT_UNREACHABLE", detail: "x" };
  s.states.pho_msg_out3 = { status: "failed", failure };
  await s.pass(0);
  assert.match(s.texts().at(-1)!, /^iMessage delivery: 1 text failed\n\nThis text did not reach you:\n• 8:\d\d AM: "Goal two" \(recipient unreachable\)\n/);
});

test("when Photon does not know whether it sent a text, the same request is made again and it arrives once", async (t) => {
  const s = await line(t);
  const failure = { type: "https://docs.photon.codes/problems/message-submission-unknown", title: "Submission unknown", status: 504, code: "MESSAGE_SUBMISSION_UNKNOWN", detail: "x" };
  s.states.pho_msg_out2 = { status: "failed", failure };
  await s.tell("Your report is ready.");
  assert.deepEqual(s.channel.outbox.counts(), { delivered: 1, unknown: 1 });
  s.states.pho_msg_out2 = DELIVERED; // Photon knows by now; the repeated key gives this message back
  await s.pass(MIN);
  assert.deepEqual(s.channel.outbox.counts(), { delivered: 2 });
  assert.equal(s.texts().length, 2, "sent once");
});

test("he can switch off notices about unconfirmed texts with the words the notice names; a text that failed is still told", async (t) => {
  const s = await line(t);
  const tool = s.app.tools.groups().find((g) => g.tools.includes("notification_preferences"))!;
  assert.ok(groupsFor("no iMessage delivery notices", s.app.tools.groups()).includes(tool.name), "these words load the tool");
  const changed = await s.app.tools.execute({ id: "t1", name: "notification_preferences", input: { category: "delivery", mode: "off" } }, { signal: new AbortController().signal, now: Date.now, fetch });
  assert.match(changed.text, /Saved \(delivery: off\)/);
  await s.tell("one");
  await s.pass(HOUR);
  await s.tell("two");
  s.states.pho_msg_out3 = DELIVERED;
  await s.pass(3 * HOUR);
  assert.equal(s.texts().length, 3, s.texts().join("\n---\n"));
  await s.tell("three");
  s.states.pho_msg_out4 = { status: "failed", failure: { type: "x", title: "x", status: 503, code: "SENDER_UNAVAILABLE", detail: "x" } };
  await s.pass(HOUR);
  assert.match(s.texts().at(-1)!, /This text did not reach you:\n• .*: "Goal three" \(sender unavailable\)/);
});

test("on the real line a text that was not confirmed is taken back by its id and goes out as a new message", async (t) => {
  const s = await line(t);
  s.unsend.works = true;
  await s.tell("Your report is ready.");
  await s.pass(MIN);
  await s.pass(0);
  assert.deepEqual(s.paths.filter((p) => p.startsWith("DELETE")), ["DELETE /v1/projects/pho_prj_local/messages/pho_msg_out2"]);
  assert.deepEqual(s.texts().slice(1), ["Goal\n\nYour report is ready.", "Goal\n\nYour report is ready."]);
  s.states.pho_msg_out3 = DELIVERED;
  await s.pass(0);
  assert.deepEqual(s.channel.outbox.counts(), { cancelled: 1, delivered: 2 });
});

test("on the real line a text he has answered is not taken back", async (t) => {
  const s = await line(t);
  s.unsend.works = true;
  await s.tell("Shall I book the table for 7 PM?");
  t.mock.timers.tick(5_000);
  s.ingest({ type: "text", text: "yes" });
  await s.pass(MIN);
  await s.pass(0);
  assert.ok(!s.paths.includes("DELETE /v1/projects/pho_prj_local/messages/pho_msg_out2"), s.paths.join("\n"));
});

test("on the real line a text he has answered is not taken back after a restart either", async (t) => {
  const s = await line(t);
  s.unsend.works = true;
  await s.tell("Shall I book the table for 7 PM?");
  t.mock.timers.tick(5_000);
  s.ingest({ type: "text", text: "yes" });
  await s.pass(0);
  await s.restart();
  await s.pass(MIN);
  await s.pass(0);
  assert.ok(!s.paths.includes("DELETE /v1/projects/pho_prj_local/messages/pho_msg_out2"), s.paths.join("\n"));
  await s.tell("The table is booked."); // the line that started anew does take back what it should
  await s.pass(MIN);
  await s.pass(0);
  assert.equal(s.paths.filter((p) => p.startsWith("DELETE")).length, 1, s.paths.join("\n"));
});

test("on the real line a read mark is no answer: a lost text still comes again when he reads an earlier one", async (t) => {
  const s = await line(t);
  s.unsend.works = true;
  await s.tell("Your report is ready.");
  t.mock.timers.tick(5_000);
  s.ingest({ type: "message.read" }, { parentMessageId: "pho_msg_out1" });
  await s.pass(MIN);
  await s.pass(0);
  assert.deepEqual(s.paths.filter((p) => p.startsWith("DELETE")), ["DELETE /v1/projects/pho_prj_local/messages/pho_msg_out2"]);
  assert.deepEqual(s.texts().slice(1), ["Goal\n\nYour report is ready.", "Goal\n\nYour report is ready."]);
});

test("on the real line a text Photon no longer knows after it was taken back goes out again as well", async (t) => {
  const s = await line(t);
  s.unsend.works = true;
  s.unsend.forgets = true;
  await s.tell("Your report is ready.");
  await s.pass(MIN);
  await s.pass(0);
  assert.deepEqual(s.texts().slice(1), ["Goal\n\nYour report is ready.", "Goal\n\nYour report is ready."]);
});

test("on the real line a read mark is no answer after a restart either", async (t) => {
  const s = await line(t);
  s.unsend.works = true;
  await s.tell("Your report is ready.");
  t.mock.timers.tick(5_000);
  s.ingest({ type: "message.read" }, { parentMessageId: "pho_msg_out1" });
  await s.pass(0);
  await s.restart();
  await s.pass(MIN);
  await s.pass(0);
  assert.deepEqual(s.paths.filter((p) => p.startsWith("DELETE")), ["DELETE /v1/projects/pho_prj_local/messages/pho_msg_out2"]);
});

test("on the real line the words a shortcut on his phone reads are not sent twice", async (t) => {
  const s = await line(t);
  s.unsend.works = true;
  await s.app.tools.execute({ id: "t1", name: "iphone_setup", input: {} }, { signal: new AbortController().signal, now: Date.now, fetch });
  assert.equal(s.texts().length, 3, "the steps and the words to paste");
  await s.tell("Your report is ready.");
  await s.pass(MIN);
  await s.pass(MIN);
  assert.deepEqual(s.paths.filter((p) => p.startsWith("DELETE")), ["DELETE /v1/projects/pho_prj_local/messages/pho_msg_out4"], "only the ordinary text");
  assert.deepEqual(s.texts().slice(3), ["Goal\n\nYour report is ready.", "Goal\n\nYour report is ready."]);
});

test("a dead line is told on another channel and not by one more text on it", async (t) => {
  const s = await line(t);
  const elsewhere: string[] = [];
  s.app.notifier.addChannel({ name: "telegram", kind: "push", priority: 10, async send(text) { elsewhere.push(text); } });
  await s.tell("one");
  await s.pass(HOUR);
  await s.tell("two");
  for (let i = 0; i < 8; i++) await s.pass(HOUR);
  assert.equal(s.texts().length, 3, s.texts().join("\n---\n"));
  assert.equal(elsewhere.length, 1);
  assert.match(elsewhere[0]!, /^iMessage may be down: nothing I texted since 8:\d\d AM was confirmed as delivered\. .*:\n- 8:\d\d AM: "Goal one"\n- 9:\d\d AM: "Goal two"/);
});
