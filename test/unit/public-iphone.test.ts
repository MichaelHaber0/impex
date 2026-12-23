// What a public account's model may start on the person's own iPhone, and to whom a text goes (ADR-0345, E-1509, E-1510).
// Mocked: the phone link is a stub that records jobs; no model, no phone, no network.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Job } from "../../src/iphone/jobs.ts";
import { phoneTools } from "../../src/public/iphone.ts";
import { WebTurn } from "../../src/public/web.ts";
import type { Tool, ToolOutput } from "../../src/tools/registry.ts";

const NOW = Date.UTC(2026, 11, 22, 17, 0);

/** One account's phone over several messages: `say` gives the tools of the next message. */
function person() {
  const jobs: Job[] = [], earlier: string[] = [], phone: { answer: { result: string } | undefined | Error } = { answer: { result: "-" } }, clock = { now: NOW };
  let kept: unknown;
  const link = { state: () => "works" as const, setUp: async () => {}, take: () => false, async run(job: Job) { if (phone.answer instanceof Error) throw phone.answer; jobs.push(job); return phone.answer; } };
  return {
    jobs, phone, clock,
    say(text: string, o: { read?: boolean } = {}) {
      const web = new WebTurn(text, earlier.join("\n"));
      if (o.read) web.tainted = true; // a page, a mail or a file was read in this message
      const tools = phoneTools({ link, web, said: [text, ...earlier], zone: () => "America/New_York", now: () => clock.now, sent: { read: () => kept, write: (v) => { kept = structuredClone(v); } } });
      earlier.push(text);
      const run = async (tool: Tool<any>, input: unknown) => (await tool.run(input, { signal: new AbortController().signal, now: () => clock.now, fetch })) as ToolOutput; // eslint-disable-line @typescript-eslint/no-explicit-any
      return { text: (to: string, message: string) => run(tools.text, { to, message }), act: (input: object) => run(tools.act, input) };
    },
  };
}

test("E-1509: a text goes out once: a model that reads the request again later, or tries again by itself, sends nothing", async () => {
  const p = person();
  const first = p.say("text (202) 555-0177 that I'm running late");
  await first.text("+1 202 555 0177", "I'm running late");
  await assert.rejects(first.text("202-555-0177", "I'm running late!"), /already.*say "send it again"/is, "twice in one message");
  await assert.rejects(p.say("ok thanks").text("(202) 555-0177", "I'm running late."), /already/, "the next message");
  assert.equal(p.jobs.length, 1);
  await p.say("send it again").text("+12025550177", "I'm running late");
  await p.say("tell him I'll bring food").text("+12025550177", "I'll bring food");
  assert.equal(p.jobs.length, 3, "asked for once more, and other words");
  p.clock.now += 3 * 3_600_000;
  await p.say("text (202) 555-0177 that I'm running late").text("+12025550177", "I'm running late");
  assert.equal(p.jobs.length, 4, "hours later it is a new text");
});

test("E-1509: with no answer from the phone the text may have gone out, so it is not sent again; one iMessage refused did not go out", async () => {
  const p = person();
  p.phone.answer = undefined;
  const m = p.say("text +12025550177: on my way");
  await assert.rejects(m.text("+12025550177", "On my way"), /Outcome unknown/);
  await assert.rejects(m.text("+12025550177", "On my way"), /already/);
  assert.equal(p.jobs.length, 1);
  p.phone.answer = new Error("iMessage did not accept the message.");
  const n = p.say("text +12025550177: here now");
  await assert.rejects(n.text("+12025550177", "Here now"), /did not accept/);
  p.phone.answer = { result: "-" };
  await n.text("+12025550177", "Here now");
  assert.equal(p.jobs.length, 2);
});

test("E-1509: a number from an earlier message is texted only when this message asks for a text", async () => {
  const p = person();
  p.say("my plumber's number is 202-555-0177, the kitchen tap leaks");
  for (const other of ["thanks", "what's the weather in Boston?", "good night"]) await assert.rejects(p.say(other).text("202-555-0177", "Hi, my tap leaks"), /Nothing was sent.*send it/s, other);
  assert.equal(p.jobs.length, 0);
  for (const [i, asks] of ["text him that the tap leaks", "yes", "send it", "let him know I'm home at 5", "ask him when he can come", "sí", "👍"].entries()) await p.say(asks).text("202-555-0177", `Message ${i}`);
  assert.equal(p.jobs.length, 7);
});

test("E-1509: the same alarm, reminder, event or note is not added twice; a timer or a setting may repeat", async () => {
  const p = person();
  await p.say("set an alarm for 7").act({ action: "alarm", at: "07:00" });
  await assert.rejects(p.say("thanks").act({ action: "alarm", at: "07:00" }), /already/);
  await p.say("set it again").act({ action: "alarm", at: "07:00" });
  await p.say("and one for 8").act({ action: "alarm", at: "08:00" });
  assert.equal(p.jobs.length, 3);
  const m = p.say("a 5 minute timer, flashlight on");
  for (const same of [{ action: "timer", minutes: 5 }, { action: "timer", minutes: 5 }, { action: "flashlight", turn: "on" }, { action: "flashlight", turn: "on" }]) await m.act(same);
  assert.equal(p.jobs.length, 7);
});

test("E-1510: after a page, a mail or a file was read, the phone does only the kind of thing this message asks for", async () => {
  const p = person();
  const m = p.say("what does this page say, and how full is my battery?", { read: true });
  for (const planted of [{ action: "alarm", at: "03:00", text: "Call your bank" }, { action: "note", text: "Call +1 202 555 0188" }, { action: "event", text: "Pay the invoice", at: "2026-12-23 09:00", until: "2026-12-23 10:00" },
    { action: "reminder", text: "Pay", at: "2026-12-23 09:00" }, { action: "quiet", turn: "on" }, { action: "volume", percent: 100 }, { action: "where" }]) {
    await assert.rejects(m.act(planted), /Nothing was sent.*did not ask/s, planted.action);
  }
  assert.equal(p.jobs.length, 0);
  await m.act({ action: "battery" });
  await p.say("find a pasta recipe and save it as a note", { read: true }).act({ action: "note", text: "Pasta: boil water" });
  await p.say("when do the Lakers play? put it in my calendar", { read: true }).act({ action: "event", text: "Lakers", at: "2026-12-23 19:00", until: "2026-12-23 22:00" });
  await p.say("wake me an hour before the flight in this file", { read: true }).act({ action: "alarm", at: "05:30" });
  assert.deepEqual(p.jobs.map((j) => j.action), ["battery", "note", "event", "alarm"]);
  await p.say("good morning").act({ action: "where" }); // nothing was read: as before
  assert.equal(p.jobs.length, 5);
});

test("E-1747: what the message says not to do on the phone is no request for it", async () => {
  const p = person();
  for (const [said, planted] of [
    ["what does this page say? don't set an alarm", { action: "alarm", at: "03:00" }],
    ["read this file, but please don't save any notes or add anything to my calendar", { action: "note", text: "Call +1 202 555 0188" }],
    ["read this file, but please don't save any notes or add anything to my calendar", { action: "event", text: "Pay", at: "2026-12-23 09:00", until: "2026-12-23 10:00" }],
    ["summarize this. never open links from it", { action: "open", url: "https://example.com/" }],
  ] as const) await assert.rejects(p.say(said, { read: true }).act(planted), /Nothing was sent.*did not ask/s, said);
  assert.equal(p.jobs.length, 0);
  const m = p.say("add the match on this page to my calendar, but don't set an alarm, and turn on do not disturb", { read: true });
  await m.act({ action: "event", text: "Match", at: "2026-12-23 19:00", until: "2026-12-23 21:00" });
  await m.act({ action: "quiet", turn: "on" });
  await assert.rejects(m.act({ action: "alarm", at: "18:00" }), /Nothing was sent/);
  assert.deepEqual(p.jobs.map((j) => j.action), ["event", "quiet"]);
});

test("E-1747: a text the message forbids is not sent, also with the number in the same message", async () => {
  const p = person();
  for (const no of ["my plumber is 202-555-0177, please don't text him yet", "don't send it", "ok, but do not text him", "no, never message him"]) {
    await assert.rejects(p.say(no).text("202-555-0177", "Hi, my tap leaks"), /Nothing was sent/, no);
  }
  assert.equal(p.jobs.length, 0);
  for (const [i, yes] of ["don't call him, text him that the tap leaks", "tell him not to come today", "send it, and don't add anything", "sí", "don't forget to text him"].entries()) await p.say(yes).text("202-555-0177", `Message ${i}`);
  assert.equal(p.jobs.length, 5);
});
