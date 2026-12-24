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

/** The owner's sending code on a fresh ledger. `photon.says` is what Photon answers when asked about a message. */
function sender(t: TestContext, o: { elsewhere?: boolean } = {}) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  let clock = START;
  const outbox = createPhotonOutbox(db, () => clock);
  const photon: { says: Record<string, SubmitResult>; down: boolean; refuses?: number; asked: string[]; sent: number } = { says: {}, down: false, asked: [], sent: 0 };
  const warnings: string[] = [];
  const notices: DeliveryNotice[] = [];
  const delivery = createPhotonDelivery({
    outbox, uploadText: async () => "a", warn: (event) => { warnings.push(event); },
    submit: async () => {
      if (photon.down) throw new Error("fetch failed");
      if (photon.refuses) throw Object.assign(new Error("refused"), { status: photon.refuses });
      return { status: "dispatched", id: "m" + ++photon.sent };
    },
    lookup: async (_chat, id) => {
      photon.asked.push(id);
      if (photon.down) throw new Error("fetch failed");
      return photon.says[id] ?? { status: "dispatched" };
    },
  });
  /** Lets `ms` go by with the line's own work every 30 seconds. */
  const pass = async (ms: number) => {
    for (const end = clock + ms; clock < end;) {
      clock += 30_000;
      await delivery.retryPending(60_000);
      await delivery.confirmRecent();
      await delivery.noticeUndelivered(async (n) => { notices.push(n); }, o.elsewhere);
    }
  };
  /** Sends a text; `says` is what Photon answers about it from now on. */
  const send = async (text: string, says?: SubmitResult) => {
    if (says) photon.says["m" + (photon.sent + 1)] = says;
    await delivery.sendText("chat", text);
  };
  /** IMPEX is not running for this long. */
  const off = (ms: number) => { clock += ms; };
  return { outbox, delivery, photon, warnings, notices, pass, send, off };
}
const DELIVERED = { status: "delivered" };
/** What Photon says about a text when it does not know itself whether it went out. */
const LOST = { status: "failed", failureCode: "message_submission_unknown" };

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
  await s.send("Your report is ready.", LOST);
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

test("a text Photon passed on is no reason for a notice when a later one arrived: one in six is never confirmed on a line that works", async (t) => {
  for (const says of [{ status: "dispatched" }, { status: "accepted", acceptanceCode: "delivery_confirmation_timed_out" }]) {
    const s = sender(t, { elsewhere: true });
    await s.send("Your report is ready.", says);
    await s.pass(30 * MIN);
    await s.send("Another update.", DELIVERED);
    await s.pass(4 * DAY);
    assert.deepEqual(s.notices, [], says.status);
    assert.deepEqual(s.outbox.counts(), { delivered: 1, [says.status]: 1 }, "but it is not called delivered");
    assert.equal(s.photon.sent, 2, "and it is not sent again");
  }
});

test("a text Photon lost track of is told once, an hour later, as not confirmed and not as lost", async (t) => {
  const s = sender(t);
  await s.send("Your report is ready.", LOST);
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
  await s.send("first", LOST);
  await s.pass(30 * MIN);
  await s.send("ok", DELIVERED);
  await s.pass(90 * MIN); // told at 9:00
  assert.equal(s.notices.length, 1);
  await s.send("second", LOST);
  await s.pass(30 * MIN);
  await s.send("third", LOST);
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
  await s.send("first", LOST);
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

test("a dead line is said to be down only since the last text that did arrive, and names what Photon passed on only since then", async (t) => {
  const s = sender(t, { elsewhere: true });
  await s.send("first", LOST);
  await s.pass(30 * MIN);
  await s.send("ok", DELIVERED);
  await s.pass(90 * MIN); // told at 9:00: the next notice comes a day later at the earliest
  await s.send("second", LOST);
  await s.send("passed on");
  await s.pass(30 * MIN);
  await s.send("ok", DELIVERED);
  await s.pass(30 * MIN);
  await s.send("third");
  await s.pass(HOUR);
  await s.send("fourth");
  await s.pass(DAY);
  assert.equal(s.notices.length, 2);
  assert.equal(s.notices[1]!.title, "iMessage delivery: 3 texts not confirmed");
  assert.match(s.notices[1]!.text, /^iMessage may be down: nothing I texted since Mon 11:00 AM was confirmed as delivered\. I don't know if these texts reached you:\n- Mon 10:00 AM: "second"\n- Mon 11:00 AM: "third"\n- Mon 12:00 PM: "fourth"\nAsk me/);
});

test("without another channel a dead line stays quiet; once it works again, the texts are told that may never have gone out", async (t) => {
  const s = sender(t);
  await s.send("one", LOST);
  await s.pass(HOUR);
  await s.send("passed on");
  await s.send("two", LOST);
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
  await s.send("Your report is ready.", LOST);
  await s.send("Another update.", DELIVERED);
  await s.pass(59 * MIN);
  s.photon.says.m1 = DELIVERED;
  await s.pass(DAY);
  assert.deepEqual(s.notices, []);
});

// ---- The same through the owner's real channel ----

/** `LOST` as Photon's API writes it. */
const LOST_API = { status: "failed", failure: { type: "x", title: "x", status: 500, code: "MESSAGE_SUBMISSION_UNKNOWN", detail: "x" } };

/** The owner's paired line with its real channel; `pass` lets that much time go by and the 30-second work run. */
async function line(t: TestContext) {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: START });
  const s = setup(t, [], async () => new Response(null, { status: 503 }));
  const pass = async (ms: number) => {
    t.mock.timers.tick(ms);
    for (let i = 0; i < 16; i++) { t.mock.timers.tick(2_000); await new Promise((r) => setTimeout(r, 2)); }
    await new Promise((r) => setTimeout(r, 20));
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
  await s.tell("Your report is ready.");
  for (const id of ["pho_msg_out2", "pho_msg_out4"]) s.states[id] = LOST_API; // this text, and the notice about it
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
  s.states.pho_msg_out2 = LOST_API;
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
