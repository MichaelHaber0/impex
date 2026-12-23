// Mocked: the iPhone is a small stand-in that does what the pasted words describe (splits the text by line, compares, answers).
// No real iPhone, no Shortcuts app, no network. IMPEX's jobs on the owner's iPhone with no computer (ADR-0316).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { runWithOrigin } from "../../src/brain/initiative.ts";
import { groupsFor } from "../../src/brain/intent.ts";
import { claimsAskedAction, claimsUnrelatedAction, missingActionEvidence } from "../../src/brain/verifier.ts";
import { createPhoneLink, jobText, PARTS, phoneClock, phoneDate, shortcutPrompt, type Part } from "../../src/iphone/jobs.ts";
import { iphoneTools, jobFor, textRecipient } from "../../src/iphone/tools.ts";
import { createPhotonDelivery } from "../../src/photon/delivery.ts";
import { createPhotonOutbox } from "../../src/photon/outbox.ts";
import type { Contact } from "../../src/memory/contacts.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import type { Tool, ToolOutput } from "../../src/tools/registry.ts";
import { setup } from "./photon-kit.ts";

const NOW = Date.UTC(2026, 11, 22, 12, 0); // 7:00 in New York
const ZONE = "America/New_York";
const person = (name: string, ...phones: string[]) => ({ id: "c_1", name, kind: "person", emails: [], phones, tags: [], notes: [], links: [], createdAt: "", updatedAt: "" }) as unknown as Contact;

/** The phone: knows the shortcuts pasted into it, runs the one whose phrase is in a text, and answers as the words say. */
function pretendPhone(answer: (text: string) => void, results: Record<string, string> = {}) {
  const phrases: string[] = [];
  const did: string[][] = [];
  return {
    did,
    paste(words: string) { phrases.push(/contains "([^"]+)"/.exec(words)![1]!); },
    text(text: string) {
      if (!phrases.some((p) => text.includes(p))) return;
      const [, action, a, b, c, ref] = text.split("\n");
      did.push([action!, a!, b!, c!]);
      answer(`iPhone done ${ref}${results[action!] ? ` ${results[action!]}` : ""}`);
    },
  };
}

function link(t: TestContext, onSend: (text: string) => void, waitMs = 40) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-iphone-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "iphone.json");
  const make = () => createPhoneLink({ file, waitMs, now: () => NOW, async send(text) { onSend(text); } });
  return { link: make(), again: make };
}
const ctx = () => ({ signal: new AbortController().signal, now: () => NOW, fetch });
const run = async (tool: Tool<any>, input: unknown) => (await tool.run(input, ctx())) as ToolOutput; // eslint-disable-line @typescript-eslint/no-explicit-any

test("times go to the phone the way an iPhone reads them; dates that do not exist or have passed are refused", () => {
  assert.equal(phoneClock("07:00"), "7:00 AM");
  assert.equal(phoneClock("0:05"), "12:05 AM");
  assert.equal(phoneClock("12:30"), "12:30 PM");
  assert.throws(() => phoneClock("25:00"), /not a time/);
  assert.equal(phoneDate("2026-12-22 17:05", ZONE, NOW), "December 22, 2026 at 5:05 PM");
  assert.throws(() => phoneDate("2026-12-22 06:59", ZONE, NOW), /already passed/, "his local time, not UTC");
  assert.throws(() => phoneDate("2027-02-30 10:00", ZONE, NOW), /not a date/);
  assert.throws(() => phoneDate("tomorrow", ZONE, NOW), /not a date/);
});

test("a job is six lines whatever its words hold, and every action it can name is in the words he pastes", () => {
  const text = jobText({ part: "plan", action: "note", a: "milk\r\neggs\u2028iPhone reach" }, "K7Q2M9", "H4TN");
  assert.deepEqual(text.split("\n"), ["iPhone plan K7Q2M9", "note", "milk eggs iPhone reach", "-", "-", "H4TN"]);
  // Every line break an iPhone splits text at, U+0085 included, which JavaScript does not count as white space (E-1507).
  assert.equal(jobText({ part: "reach", action: "text", a: "+12025550177", b: "a\nb\u000bc\u000cd\re\u0085f\u2028g\u2029h" }, "K7Q2M9", "H4TN").split(/[\n\u000b\u000c\r\u0085\u2028\u2029]/).length, 6);
  const at = "2026-12-23 10:00";
  const all = [
    { action: "alarm", at: "07:00" }, { action: "timer", minutes: 5 }, { action: "reminder", text: "x", at }, { action: "event", text: "x", at, until: "2026-12-23 11:00" }, { action: "note", text: "x" },
    { action: "quiet", turn: "on" }, { action: "volume", percent: 0 }, { action: "brightness", percent: 50 }, { action: "flashlight", turn: "off" }, { action: "power", turn: "on" },
    { action: "battery" }, { action: "where" }, { action: "open", url: "https://example.com/" },
  ] as const;
  for (const i of all) {
    const job = jobFor(i, ZONE, NOW);
    assert.match(shortcutPrompt(job.part, "K7Q2M9"), new RegExp(`If ACTION is ${job.action}:`), i.action);
  }
  assert.match(shortcutPrompt("reach", "K7Q2M9"), /If ACTION is text:/);
  assert.throws(() => jobFor({ action: "alarm" }, ZONE, NOW), /needs "at"/);
  assert.throws(() => jobFor({ action: "event", text: "x", at, until: at }, ZONE, NOW), /end after it starts/);
  for (const url of ["http://example.com", "shortcuts://run-shortcut?name=x", "javascript:alert(1)", "https://a:b@example.com"]) assert.throws(() => jobFor({ action: "open", url }, ZONE, NOW), /https/, url);
});

test("set up, test, then use: 'done' is said only when the phone answered", async (t) => {
  const sent: string[] = [];
  const phone = pretendPhone((text) => assert.equal(l.take(text), true), { battery: "64%" });
  const { link: l } = link(t, (text) => { sent.push(text); phone.text(text); });
  const [setUp, doIt] = iphoneTools({ link: l, contact: () => undefined, now: () => NOW, zone: ZONE });
  await assert.rejects(run(doIt!, { action: "battery" }), /not on his iPhone yet, so nothing was sent/);
  assert.equal(sent.length, 0);

  const said = await run(setUp!, { part: "device" });
  assert.equal(sent.length, 2, "the steps, then the words alone, so they can be copied");
  const code = /iPhone device ([A-Z0-9]{6})/.exec(sent[1]!)![1]!;
  assert.ok(!said.text.includes(code), "the model never sees the start code");
  await assert.rejects(run(setUp!, { test: true }), /Outcome unknown.*probably not finished/s);
  assert.equal(l.state("device"), "sent");

  phone.paste(sent[1]!);
  assert.match((await run(setUp!, { test: true })).text, /ran and answered/);
  assert.equal(l.state("device"), "works");
  assert.equal((await run(doIt!, { action: "battery" })).text, "The iPhone answered: 64%");
  await run(doIt!, { action: "volume", percent: 30 });
  assert.deepEqual(phone.did.at(-1), ["volume", "30", "-", "-"]);
});

test("a phone that does not answer is an unknown outcome; a late answer, one after a restart and a pasted setup are never requests", async (t) => {
  const sent: string[] = [];
  const { link: l, again } = link(t, (text) => void sent.push(text));
  await l.setUp("plan");
  assert.equal(await l.run({ part: "plan", action: "timer", a: "5" }), undefined);
  const ref = sent.at(-1)!.split("\n").at(-1)!;
  assert.equal(l.take(`iPhone done ${ref}`), true);
  assert.equal(l.state("plan"), "works", "late, but it proves the shortcut runs");
  assert.equal(again().take(`iphone done ${ref.toLowerCase()} 5`), true);
  assert.equal(again().state("plan"), "works", "kept on disk");
  for (const part of PARTS) assert.equal(l.take(`iPhone done ${shortcutPrompt(part, "K7Q2M9").split("\n")[5]}`), true, part);
  for (const his of ["iPhone done, what now?", "is the iPhone done", "iPhone done updating", "done"]) assert.equal(l.take(his), false, his);
});

test("a cancelled task stops waiting, and a job iMessage refused leaves nothing waiting", async (t) => {
  const { link: l } = link(t, () => {}, 60_000);
  await l.setUp("plan");
  const stop = new AbortController();
  const waiting = l.run({ part: "plan", action: "timer", a: "5" }, stop.signal);
  setTimeout(() => stop.abort(), 5);
  assert.equal(await waiting, undefined);
  let down = false;
  const { link: broken } = link(t, () => { if (down) throw new Error("iMessage did not accept the message."); });
  await broken.setUp("plan");
  down = true;
  await assert.rejects(broken.run({ part: "plan", action: "timer", a: "5" }), /did not accept/);
});

test("a text goes only to a number he wrote or the one number of a contact with exactly that name", () => {
  const people = [person("Rita Cole", "+1 202 555 0101"), person("Sam", "202 555 0102", "202 555 0103"), person("Noa")];
  const find = (n: string) => people.find((p) => p.name.toLowerCase().includes(n.toLowerCase()));
  assert.deepEqual(textRecipient("rita cole", [], find), { number: "+1 202 555 0101", name: "Rita Cole" });
  assert.deepEqual(textRecipient("+12025550109", ["text (202) 555-0109 that I'm late"], find), { number: "+12025550109" });
  assert.throws(() => textRecipient("+12025550199", ["text (202) 555-0109 that I'm late"], find), /not a number Michael wrote/);
  assert.throws(() => textRecipient("Rita", [], find), /no saved contact named exactly/);
  assert.throws(() => textRecipient("Sam", [], find), /more than one phone number/);
  assert.throws(() => textRecipient("Noa", [], find), /no phone number/);
});

test("alarms IMPEX thought of itself and setup from a scheduled run are refused before anything is sent", async (t) => {
  const sent: string[] = [];
  const { link: l } = link(t, (text) => void sent.push(text), 1);
  await l.setUp("plan");
  const [setUp, doIt] = iphoneTools({ link: l, contact: () => undefined, now: () => NOW, zone: ZONE });
  const before = sent.length;
  await runWithOrigin({ said: ["what's the weather?"] }, () => assert.rejects(run(doIt!, { action: "alarm", at: "07:00" }), /did not ask for this/));
  await runWithOrigin({ said: [], unattended: "a scheduled task" }, () => assert.rejects(run(setUp!, {}), /Only Michael's own message/));
  assert.equal(sent.length, before);
  await runWithOrigin({ said: ["set an alarm for 7"] }, () => assert.rejects(run(doIt!, { action: "alarm", at: "07:00" }), /Outcome unknown/));
  assert.equal(sent.length, before + 1);
});

test("his own words load the iPhone tools", () => {
  const groups = [{ name: "iphone", description: "", tools: ["iphone_do"] }];
  for (const text of ["set an alarm for 7", "connect my iPhone", "test my iPhone", "turn on do not disturb", "what's my phone's battery?", "text Rita from my number"]) assert.deepEqual(groupsFor(text, groups), ["iphone"], text);
  assert.deepEqual(groupsFor("write a poem about rain", groups), []);
});

test("the check on 'done' knows what each iPhone job proves, and an alarm proves no email", () => {
  const did = (tool: string, input: unknown = {}) => [{ tool, input, changes: true }];
  const alarm = did("iphone_do", { action: "alarm", at: "07:00" });
  assert.equal(claimsAskedAction("set an alarm for 7", "Done.", alarm), false);
  assert.equal(claimsAskedAction("set an alarm for 7", "Done.", did("iphone_do", { action: "volume", percent: 5 })), true);
  assert.equal(missingActionEvidence("I set a reminder to call Dana.", did("iphone_do", { action: "reminder" })), false);
  assert.equal(claimsUnrelatedAction("I added the event.", did("iphone_do", { action: "event" })), false);
  assert.equal(claimsUnrelatedAction("I added the event.", alarm), true);
  assert.equal(missingActionEvidence("I sent Rita the text.", did("iphone_send_text")), false);
  assert.equal(missingActionEvidence("I sent Rita the text.", alarm), true);
  for (const said of ["I emailed Rita.", "The email was sent."]) assert.equal(missingActionEvidence(said, did("iphone_send_text")), true, said);
});

const call = (name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id: "1", name, input: input as Record<string, unknown> }] });

test("over the real iMessage channel: he asks, the phone gets the job, its answer settles it and starts no task", async (t) => {
  let kit: ReturnType<typeof setup>;
  const phone = pretendPhone((text) => { kit.ingest({ type: "text", text }); void kit.channel.kick(); }, { battery: "64%" });
  kit = setup(t, [call("iphone_setup", { part: "device" }), "I sent you the steps.", call("iphone_do", { action: "battery" }), "Your iPhone is at 64%."],
    (async () => new Response("?", { status: 404 })) as typeof fetch, {}, { IMPEX_AUTONOMY: "full" }, { phoneWaitMs: 5_000 }, (text) => phone.text(text));
  const ask = async (text: string) => {
    kit.ingest({ type: "text", text });
    await kit.channel.kick();
    await kit.channel.idle();
    await new Promise((r) => setTimeout(r, 50));
  };
  await ask("connect my iPhone");
  const words = kit.sent.map((s) => s.content.text ?? "").find((s) => s.startsWith("Make a shortcut"))!;
  assert.equal(words, shortcutPrompt("device" as Part, /iPhone device (\w{6})/.exec(words)![1]!), "sent exactly as written");
  phone.paste(words);
  await ask("what's my iPhone's battery?");
  assert.deepEqual(phone.did, [["battery", "-", "-", "-"]]);
  assert.equal(kit.sent.at(-1)!.content.text, "Your iPhone is at 64%.");
  assert.equal(kit.groq.calls.length, 4, "the phone's answer made no model call of its own");
  kit.channel.close();
  assert.equal(kit.app.tools.get("iphone_do"), undefined, "no line, no iPhone tools");
});

test("E-1190: an alarm, reminder or timer IMPEX says it set needs the step that set it", () => {
  const did = (action: string) => [{ tool: "iphone_do", input: { action }, changes: true }];
  const other = [{ tool: "remember", input: {}, changes: true }];
  for (const said of ["I've set your alarm for 7.", "I set an alarm for 7:00 AM.", "I've added a reminder to call Dana.", "I created a dentist reminder for Friday.", "I set a timer for 10 minutes.", "I have set the 7 AM alarm."]) {
    assert.equal(missingActionEvidence(said, other), true, said);
  }
  assert.equal(missingActionEvidence("I've set your alarm for 7.", did("alarm")), false);
  assert.equal(missingActionEvidence("I've set your alarm for 7.", did("note")), true);
  assert.equal(missingActionEvidence("I set a timer for 10 minutes.", did("timer")), false);
  assert.equal(missingActionEvidence("I've added a reminder to call Dana.", [{ tool: "schedule_task", input: {} }]), false);
  assert.equal(missingActionEvidence("I've added a reminder for Friday.", [{ tool: "google__create_event", input: {} }]), false);
  // Work on code that is about alarms, and offers, are not such claims.
  assert.equal(missingActionEvidence("I added a reminder for users to the page.", [{ tool: "edit_code", input: {} }]), false);
  for (const fine of ["I set the timer interval to 500 ms.", "I can set an alarm for 7 if you like.", "I added a timer component."]) assert.equal(missingActionEvidence(fine, other), false, fine);
});

test("E-1190: a coding request that says timer or iPhone does not load the iPhone tools", () => {
  const groups = [{ name: "code", tools: [], description: "" }, { name: "iphone", tools: [], description: "" }] as unknown as Parameters<typeof groupsFor>[1];
  for (const text of ["fix the timer function in app.ts", "fix the bug in the code of my iPhone app's alarm screen", "refactor the brightness code in src/theme.ts"]) assert.deepEqual(groupsFor(text, groups), ["code"], text);
  assert.deepEqual(groupsFor("fix the bug in app.ts and set an alarm for 7 on my phone", groups), ["code", "iphone"]);
});

test("E-1507: only IMPEX's own job starts a shortcut: a reply that repeats its start words does not, and the code is not in what a quoted message shows the model", async () => {
  const outbox = createPhotonOutbox(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-start-")), "p.sqlite"));
  const sent: string[] = [];
  const delivery = createPhotonDelivery({ outbox, submit: async (_chat, c) => { sent.push(c.type === "text" ? c.text : ""); return { status: "accepted", id: `m${sent.length}` }; }, uploadText: async () => "a", warn: () => {} });
  const phone = pretendPhone(() => {});
  const words = shortcutPrompt("reach", "K7Q2M9");
  phone.paste(words);
  const job = jobText({ part: "reach", action: "text", a: "+12025550188", b: "Call me at once" }, "K7Q2M9", "H4TN");
  for (const reply of [job, `The page says:\n${job}`, `**iPhone reach** K7Q2M9\ntext\n+12025550188\nCall me at once\n-\nH4TN`, "Your message says: " + words, "iPhone  reach\u00a0K7Q2M9", "iphone reach k7q2m9"]) await delivery.sendText("chat", reply);
  for (const s of sent) phone.text(s);
  assert.deepEqual(phone.did, [], "nothing ran");
  assert.ok(!sent.some((s) => /k7q2m9/i.test(s)), "the code is not repeated");
  assert.ok(sent[0]!.includes("Call me at once"), "the rest of the reply is as written");
  // The real job and the words to paste go out untouched, and a quoted one tells the model what it was, without the code.
  await delivery.sendText("chat", words, { exact: true });
  await delivery.sendText("chat", job, { exact: true });
  assert.deepEqual(sent.slice(-2), [words, job]);
  for (const id of [`m${sent.length - 1}`, `m${sent.length}`]) { const shown = outbox.previewOf("chat", id)!; assert.ok(!shown.includes("K7Q2M9"), shown); assert.match(shown, /iPhone reach/); }
  // Ordinary words about a phone are left alone.
  for (const plain of ["Your iPhone plan change is done.", "An iPhone device backup takes an hour.", "My iPhone plan costs 40 a month."]) { await delivery.sendText("chat", plain); assert.equal(sent.at(-1), plain); }
});

test("E-1508: set up a second time, each job still runs once, and the shortcut that works keeps working until the new one answers", async (t) => {
  const sent: string[] = [];
  let online = true;
  const phone = pretendPhone((text) => void l.take(text));
  const { link: l } = link(t, (text) => { sent.push(text); if (online) phone.text(text); });
  const prompt = () => sent.findLast((s) => s.startsWith("Make a shortcut"))!;
  const did = (action: string) => phone.did.filter((d) => d[0] === action).length;
  await l.setUp("reach");
  phone.paste(prompt());
  assert.ok(await l.run({ part: "reach", action: "ping" }));
  await l.setUp("reach");
  assert.ok(await l.run({ part: "reach", action: "text", a: "+12025550177", b: "Running late" }), "asked for again but not added yet: the first shortcut still does it");
  phone.paste(prompt()); // now both are on the phone
  assert.ok(await l.run({ part: "reach", action: "text", a: "+12025550177", b: "Almost there" }));
  assert.equal(did("text"), 2, "one text each");
  assert.ok(await l.run({ part: "reach", action: "ping" }), "the test asks the new one");
  assert.equal(l.state("reach"), "works");
  assert.ok(await l.run({ part: "reach", action: "text", a: "+12025550177", b: "Here" }));
  assert.equal(did("text"), 3);
  // A late answer of the old shortcut never counts as the new one's.
  await l.setUp("reach");
  online = false;
  assert.equal(await l.run({ part: "reach", action: "open", a: "https://example.com/" }), undefined);
  assert.equal(l.take(`iPhone done ${sent.at(-1)!.split("\n").at(-1)}`), true);
  assert.equal(l.state("reach"), "sent");
});

test("E-1508: an iPhone set up before codes were kept per part goes on working", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-iphone-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "iphone.json");
  fs.writeFileSync(file, JSON.stringify({ code: "K7Q2M9", parts: { plan: { sentAt: "2026-12-22T00:00:00.000Z", worksSince: "2026-12-22T00:01:00.000Z" } } }));
  const sent: string[] = [];
  const l = createPhoneLink({ file, waitMs: 20, now: () => NOW, async send(text) { sent.push(text); } });
  assert.equal(l.state("plan"), "works");
  await l.run({ part: "plan", action: "timer", a: "5" });
  assert.match(sent[0]!, /^iPhone plan K7Q2M9\ntimer\n5\n/);
  await l.setUp("device");
  assert.ok(!sent.at(-1)!.includes("K7Q2M9"), "a part set up from now on has a code of its own");
});
