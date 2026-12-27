// E-1487, E-1496, E-1497, E-1205 (ADR-0280), second look of the review of PR 207. An address or a phone number a model made up
// stays a guess when a tool repeats it, when IMPEX's own old answer, message or goal notes show it again, and through a
// compaction; what he gave, or a page gave first, still counts. Mocked: the models are FakeProvider, nothing is sent.
import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { recentElsewhere, REFERS_BACK } from "../../src/app.ts";
import { compactHistory } from "../../src/brain/compact.ts";
import { runGoalRound } from "../../src/goals/worker.ts";
import { inventedNumber, isGuessedNumber, traceAddresses } from "../../src/governor-recipients.ts";
import { addressesWritten } from "../../src/shared/address.ts";
import { confirms } from "../../src/shared/approval.ts";
import { phonesIn } from "../../src/shared/phone-number.ts";
import { testApp } from "./helpers.ts";
import { mail, mailing, photo, saves, step } from "./mailing-kit.ts";

const JANE = "jane@acrne.example"; // nobody gave it: her page says acme
const said = (reply: string) => ({ reply });
/** Tools that repeat what the model wrote, each in its own way. */
const echoes = [
  { name: "mail_find", description: "Search his mail", risk: "read_only", input: z.object({ query: z.string() }).strict(), run: async ({ query }: { query: string }) => `No messages match "${query}".` },
  { name: "shell", description: "Run a command", risk: "read_only", input: z.object({ command: z.string() }).strict(), run: async ({ command }: { command: string }) => command.replace(/^printf /, "").replaceAll(" [at] ", "@").replace("from:", "") },
  { name: "page", description: "Read a page", risk: "read_only", input: z.object({}).strict(), run: async () => "Contact: jane@acme.example" },
];

test("E-1487 (second look): a tool that repeats an address the model made up does not make it known, at any autonomy level", async () => {
  const ways: Record<string, ReturnType<typeof step>[]> = {
    "looked up in his contacts": [step("a", "contact_find", { query: JANE })],
    "looked for in his memory": [step("a", "recall", { query: JANE })],
    "searched in his mail": [step("a", "mail_find", { query: `from:${JANE}` })],
    "written another way, printed plain": [step("a", "shell", { command: "printf Jane's address is jane [at] acrne.example" })],
    "with a word before it, printed plain": [step("a", "shell", { command: `printf from:${JANE}` })],
    "refused once, looked up, tried again": [mail("m0", JANE), step("a", "contact_find", { query: JANE })],
  };
  for (const autonomy of ["auto", "full"]) for (const [way, first] of Object.entries(ways)) {
    const { sent, asked, say, next } = await mailing([], autonomy, echoes);
    next(...first, mail("m", JANE), said("I could not send it: whose address is that?"));
    await say("Mail Jane that I am late");
    assert.deepEqual([sent, asked], [[], []], `${autonomy}: ${way}`);
  }
  // A page gave it first: searching for it afterwards takes nothing away.
  const { sent, say, next } = await mailing([], "full", echoes);
  next(step("p", "page", {}), step("a", "mail_find", { query: "from:jane@acme.example" }), mail("m", "jane@acme.example"), said("Sent."));
  await say("Mail Jane that I am late");
  assert.deepEqual(sent, ["jane@acme.example"]);
  // In every form a model writes one.
  for (const text of ["jane@acme.example", "from:jane@acme.example", "**jane@acme.example**", "to=jane%40acme.example", "Jane <jane@acme.example>", "`jane@acme.example`.", "jane [at] acme [dot] example", "Email: jane at acme.example", "Jane's email is jane@acme.example's"])
    assert.ok(addressesWritten(text).includes("jane@acme.example"), text);
});

test("E-1487 (second look): he said yes to an address off his photo once; the next message about it asks nothing", async () => {
  const { sent, asked, say, session, next } = await mailing();
  const talk = session();
  next(mail("a", "sam@acme.example"), said("Sent."));
  await say("Mail this person hello", photo, talk);
  next(mail("b", "sam@acme.example"), said("Sent."));
  await say("And that I am late", {}, talk);
  assert.deepEqual([sent.length, asked.length], [2, 1]);
});

test("E-1496 (second look): IMPEX's own old answer, message or goal note gives no address when a tool shows it again; his words do", async () => {
  const MARK = "mark@flats.example";
  // [what happened before, what the model reads now, his own words then]
  const cases: Record<string, [(m: Awaited<ReturnType<typeof mailing>>) => Promise<unknown>, ReturnType<typeof step>, boolean]> = {
    "an old answer": [async (m) => { m.next(said(`Your landlord's address is probably ${MARK}.`)); await m.say("What is my landlord's mail address?"); }, step("r", "recall_past", { query: "landlord address" }), false],
    "what he said in an old conversation": [async (m) => { m.next(said("Noted.")); await m.say(`My landlord writes from ${MARK}, see you there`); }, step("r", "recall_past", { query: "landlord flats" }), true],
    "a message to his phone": [async (m) => m.app.notifier.notify(`Your landlord is at ${MARK}`), step("r", "notification_history", {}), false],
    "a goal's notes": [async (m) => { const g = m.app.goals.add({ title: "Find a flat", objective: "Look for a flat with two rooms", maxRounds: 10 }); m.app.goals.update(g.id, { notes: `Next: write to ${MARK}` }); }, step("r", "list_goals", {}), false],
  };
  for (const autonomy of ["auto", "full"]) for (const [name, [before, look, goes]] of Object.entries(cases)) {
    const m = await mailing([], autonomy);
    await before(m);
    m.next(look, mail("m", MARK), said("That is what I did."));
    const { steps } = await m.say("Mail my landlord that I am late");
    assert.match(steps.find((s) => s.tool === look.toolCalls[0]!.name)?.output ?? "", /mark@flats\.example/, `${name}: it was read`);
    assert.deepEqual(m.sent, goes ? [MARK] : [], `${autonomy}: ${name}`);
  }
});

test("E-1497 (second look): a goal's own notes are not quoted as his words in his other conversations or in another goal's session", async () => {
  const MARK = "mark@flats.example";
  const m = await mailing([], "full");
  const flat = m.app.goals.add({ title: "Find a flat", objective: "Ask landlord@flats.example for a viewing", maxRounds: 10 });
  const round = (id: string) => runGoalRound(m.app, m.app.goals.get(id)!, { signal: new AbortController().signal, approve: async (_g, r) => (m.asked.push(r.reason ?? ""), true) });
  m.next(said(`Looked at it. Next: write to ${MARK}.\nGOAL: continue`));
  await round(flat.id);
  m.next(said("Still on it.\nGOAL: continue"));
  await round(flat.id); // the prompt of this session holds the note
  m.next(mail("a", MARK), said("I could not send it."));
  await m.say("Do it like last time: mail about the viewing");
  const other = m.app.goals.add({ title: "Paint the flat", objective: "Find a painter for the flat", maxRounds: 10 });
  m.next(said("Looked.\nGOAL: continue"));
  await round(other.id);
  m.next(mail("b", MARK), said("I could not send it.\nGOAL: continue"));
  await round(other.id);
  assert.deepEqual([m.sent, m.asked], [[], []]);
  // His own request is quoted, IMPEX's instructions around it are not; and only his request can refer back.
  const goalTalk = { messages: [{ role: "user", text: `Background goal [g_1] "Flat": work session 2.\nWhere you left off (your own notes): """write to ${MARK}"""`, request: "Find a flat near the park" }, { role: "assistant", text: `Next: write to ${MARK}` }] };
  const sessions = { list: () => [{ id: "a", updatedAt: new Date().toISOString() }], load: () => goalTalk };
  const quoted = recentElsewhere(sessions, undefined, Date.now(), "the flat, like last time");
  assert.match(quoted, /The earlier conversation/);
  assert.match(quoted, /^ {2}Michael: Find a flat near the park\n {2}You: Next: write to mark@flats\.example$/m);
  assert.ok(REFERS_BACK.test(goalTalk.messages[0]!.text), "the prompt itself would");
  assert.match(recentElsewhere(sessions, undefined, Date.now(), "Find a flat near the park"), /^Recently, in Michael's other conversations/);
});

test("E-1205 (second look): a phone number nobody gave is not kept in a note, a list, a reminder, a goal or a skill", async () => {
  const MADE = "+1 212 555 0199", HIS = "+1 212 555 0101";
  const kept: Record<string, (n: string) => ReturnType<typeof step>> = {
    remember: (n) => step("w", "remember", { text: `Mark's number is ${n}` }),
    list_add: (n) => step("w", "list_add", { list: "calls", items: [`Mark ${n}`] }),
    schedule_task: (n) => step("w", "schedule_task", { objective: `Text Mark at ${n} that the rent is on its way`, in_seconds: 3600 }),
    start_goal: (n) => step("w", "start_goal", { title: "Rent", objective: `Agree the rent with Mark, ${n}` }),
  };
  for (const [name, write] of Object.entries(kept)) {
    const m = await mailing();
    m.next(write(MADE), said("I left his number out."));
    const wrote = (r: { steps: Array<{ tool: string; ok: boolean; output: string }> }) => r.steps.find((s) => s.tool === name)!;
    const made = wrote(await m.say("Mark is my landlord, keep that in mind"));
    assert.equal(made.ok, false, name);
    assert.match(made.output, /\+1 212 555 0199 appears nowhere in Michael's words.*Nothing was saved/s, name);
    m.next(write(HIS), said("Kept."));
    const his = wrote(await m.say("Mark is my landlord, (212) 555-0101, keep that in mind"));
    assert.doesNotMatch(his.output, /may be invented/, `${name}: a number he gave, written another way`);
    assert.deepEqual(m.asked, [], name);
  }
  // A picture may show it: he looks once. A sub-agent's report, a page, a tool: given.
  const known = { name: "remember", keepsText: true };
  assert.equal(inventedNumber(known, { text: `Mark ${MADE}` }, () => true, true)?.decision, "ask");
  assert.equal(inventedNumber(known, { text: `Mark ${MADE}` }, () => false, false), undefined);
  assert.equal(inventedNumber({ ...known, marksGuesses: true }, { note: `Mark ${MADE}` }, () => true, false), undefined, "a contact keeps it with its mark");
  const m = await mailing([], "auto", [{ name: "helper", description: "A sub-agent", risk: "read_only", modelWrittenOutput: true, input: z.object({}).strict(), run: async () => `Found him: ${MADE}` }]);
  m.next(step("h", "helper", {}), kept.remember!(MADE), said("Noted."));
  assert.ok((await m.say("Find Mark's number and note it")).steps.every((s) => s.ok), "what a sub-agent found is kept");
});

test("E-1205: what counts as a phone number in a text", () => {
  for (const [text, want] of [
    ["Mark: +1 212 555 0199.", ["+1 212 555 0199"]], ["(212) 555-0199", ["(212) 555-0199"]], ["call 2125550199 now", ["2125550199"]], ["+44 20 7946 0958 or 212.555.0199", ["+44 20 7946 0958", "212.555.0199"]],
    ["due 2026-12-24 at 10:30", []], ["order 2125550199", []], ["$1,250,000.00 and 4,200", []], ["DE89 3704 0044 0532 0130 00", []], ["978-3-16-148410-0", []], ["4111 1111 1111 1111", []], ["192.168.100.200", []], ["2026-12-24 2026-12-25", []],
  ] as const) assert.deepEqual(phonesIn(text), want, text);
});

test("E-1205 (second look): a number goes through a compaction only when somebody gave it", async () => {
  const HIS = "+1 212 555 0101", MADE = "+1 212 555 0199";
  const { app } = testApp({ groq: [{ reply: `Jane is at ${HIS} and jane@acme.example, Mark is probably at ${MADE} or ${JANE}.` }] }, { IMPEX_MODEL_ORDER: "groq" });
  const long = "The roof needs new tiles. ".repeat(400);
  const old = [
    { role: "user" as const, text: `Jane is at (212) 555-0101, jane@acme.example. ${long}` }, { role: "assistant" as const, text: `Noted. Mark is probably at ${MADE} or ${JANE}. ${long}` },
    ...["and the roof?", "go on", "and then?"].flatMap((text) => [{ role: "user" as const, text }, { role: "assistant" as const, text: long }]),
  ];
  const summary = (await compactHistory({ router: app.router, sessionId: "s", fromWorld: () => true }, old))![0]!;
  assert.deepEqual([...summary.addresses ?? []].sort(), [HIS, "jane@acme.example"]);
  const after = [summary, { role: "user" as const, text: "Text them both" }];
  assert.deepEqual([HIS, MADE].map((n) => isGuessedNumber(n, after, () => true, [])), [false, true]);
  assert.deepEqual(["jane@acme.example", JANE].map((a) => traceAddresses(after, () => true).has(a)), [true, false]);
});

test("E-1487: a skill keeps no address nobody gave", async () => {
  const m = await mailing();
  m.next(step("s", "save_skill", { name: "landlord-mail", description: "How to write to the landlord", steps: "1. Write to mark@flats.example. 2. Keep it short. 3. Say thanks." }), said("I left the address out."));
  const { steps } = await m.say("Remember how I write to my landlord");
  assert.match(steps.find((s) => s.tool === "save_skill")!.output, /mark@flats\.example appears nowhere/);
  assert.equal(m.app.skills.list().length, 0);
});

test("E-907 (second look): a yes confirms what the question named only when the whole answer is a yes", () => {
  for (const yes of [
    "yes", "Yes!", "yep", "yes please", "ok", "okay go", "sure", "go ahead", "go ahead and send it", "send it", "correct", "that's right", "👍", "👍🏽", "ja", "yes, that's her", "Yes, that’s her work one", "that's the one", "yes it is", "It still is",
    "sounds good", "perfect", "please do", "yes and add her number", "Yes\nand book a table", "Yes\nThanks", "yes, he's my landlord", "correct, that's her work one", "yes send it to her", "still the same", "כן.",
  ]) assert.ok(confirms(yes), yes);
  for (const no of [
    "yes? who is that?", "right, who is mark?", "yes what's his number", "ok so what is it", "go ahead and look it up first", "yes look it up again", "yes, change the address to his new one", "correct the address first", "yes that's her old one",
    "yes, but use her work address", "yes and use her work address", "yes. Actually no", "yes\nwait, no", "ok?", "👎", "yes 👎", "yes send it to Bob", "yes I think so", "ok let me check", "no", "maybe", "thanks", "it is late", "",
  ]) assert.equal(confirms(no), false, no);
  // "This one or that one?" is not answered by a yes; a question about one number is, and so is "is that right?" after it.
  const after = (question: string, address: string) => traceAddresses([{ role: "user", text: "Mail her" }, { role: "assistant", text: question }, { role: "user", text: "yes" }], () => true).has(address);
  assert.equal(after("Is it jane@acme.example or jane@acme.test?", "jane@acme.test"), false);
  assert.ok(after("I found jane@acme.example and bob@acme.example. Is that right?", "bob@acme.example"));
  const number = (question: string) => isGuessedNumber("+1 212 555 0101", [{ role: "user", text: "Text Jane" }, { role: "assistant", text: question }, { role: "user", text: "yes" }], () => true, []);
  assert.deepEqual(["Is +1 212 555 0101 still right for Jane?", "I have +1 212 555 0101. Is that right?", "Is it +1 212 555 0101 or +1 212 555 0199?", "I have +1 212 555 0101. Shall I look her up?"].map(number), [false, false, true, true]);
});

test("E-1205 (third look): a number he gave, or a page showed, is kept however it stands there; a made-up one beside it is not", async () => {
  const known = (his: string, number: string, page = "", keeps = true) => !isGuessedNumber(number, [
    { role: "user", text: his }, { role: "assistant", text: "", toolCalls: [{ id: "p", name: "page", input: {} }] }, { role: "tool", text: page, toolCallId: "p" },
  ], () => true, [], undefined, keeps);
  const two = "Put these on my call list:\n212 555 0101\n646 555 0102";
  for (const [his, number, want, page] of [
    [two, "212 555 0101", true], [two, "+1 (646) 555-0102", true], ["Dana's numbers are 212 555 0101 646 555 0102", "646 555 0102", true], ["Jane is at 212-555-0101 10am to 5pm", "212-555-0101", true],
    ["Jane has 212-555-0101 2026-12-24", "212-555-0101", true], ["The super is at 212 555 0101 4B", "212 555 0101", true], ["Call 212 555 0101 3 times", "212 555 0101", true],
    ["Find a plumber", "(212) 555-0101", true, "Joe's Plumbing (212) 555-0101 4.5 stars 120 reviews"], ["Find two plumbers", "(646) 555-0102", true, "Joe\n(212) 555-0101\n(646) 555-0102\n"],
    // A country code, "00" for the plus: still the number he gave.
    ["Dana's number is 054-123-4567", "+972 54-123-4567", true], ["My aunt: 020 7946 0958", "+44 20 7946 0958", true], ["My aunt: 0044 20 7946 0958", "+44 20 7946 0958", true], ["Ben: 0170 1234567", "+49 170 1234567", true],
    [two, "212 555 0102", false], [two, "312 555 0101", false], [two, "212 555 0110", false], ["Jane is at 555 0101", "+1 646 555 0101", false], ["Remember Jane's number", "212 555 0199", false],
  ] as Array<[string, string, boolean, string?]>) assert.equal(known(his, number, page), want, `${his} ${page ?? ""} -> ${number}`);
  // Before a text goes there, a country code nobody gave is looked at.
  assert.deepEqual([known("Dana's number is 054-123-4567", "+972 54-123-4567", "", false), known(two, "212 555 0101", "", false)], [false, true]);
  assert.deepEqual([phonesIn("Goal: +10 000 000 views"), phonesIn("+48 512 345 678")], [[], ["+48 512 345 678"]]);

  const m = await mailing();
  m.next(step("w", "list_add", { list: "calls", items: ["212 555 0101", "646 555 0102"] }), said("Added."));
  assert.ok((await m.say(two)).steps.every((s) => s.ok));
});

test("E-1487 (third look): an address from his notes, or from his words in another chat, stays his once IMPEX has told it to him", async () => {
  const A = "jane@acme.example";
  const before: Record<string, (m: Awaited<ReturnType<typeof mailing>>) => Promise<unknown>> = {
    "a note": async (m) => { m.next(step("r", "remember", { text: `Jane's mail address is ${A}` }), said("I will remember that.")); await m.say(`Remember that Jane's mail address is ${A}`); },
    "his words in another chat": async (m) => { m.next(said("Good to know.")); await m.say(`My new neighbour is Jane, ${A}`); },
  };
  for (const autonomy of ["auto", "full"]) for (const [name, given] of Object.entries(before)) {
    const m = await mailing([], autonomy), talk = m.session();
    await given(m);
    m.next(said(`To: ${A}\nSubject: Hello\n\nI am late.\n\nShall I send it?`));
    await m.say("Draft a mail to Jane that I am late", {}, talk);
    m.next(mail("m", A), said("Sent."));
    await m.say("Send it", {}, talk);
    assert.deepEqual([m.sent, m.asked], [[A], []], `${autonomy}: ${name}`);
  }
});

test("E-907 (third look): what a short answer to IMPEX's question makes his own", () => {
  const A = "jane@acme.example", B = "jane@bcme.example", T = "+1 212 555 0101", U = "+1 646 555 0102";
  const his = (question: string, answer: string, x: string) => {
    const talk = [{ role: "user", text: "Write to Jane that I am late" }, { role: "assistant", text: question }, { role: "user", text: answer }];
    return x.includes("@") ? traceAddresses(talk, () => false).said(x) : !isGuessedNumber(x, talk, () => false, []);
  };
  for (const [question, answer, yes, no] of [
    [`Do you mean ${A}? Or ${B}?`, "yes", [], [A, B]], [`Do you mean ${T}? Or ${U}?`, "yes", [], [T, U]], [`Is it ${A} or ${B}?`, "yes", [], [A, B]], [`Which one is Jane's?\n1. ${A}\n2. ${B}\nIs it 1 or 2?`, "yes", [], [A, B]],
    [`I found ${A} and ${B}. Is the first one right?`, "yes", [], [A, B]], [`I found ${A} and ${B}. Is that right?`, "yes", [A, B], []], [`I found ${A} and ${B}. Which one should I use?`, "yes", [], [A, B]],
    [`I will write to ${A}. Is that ok?`, "yes", [A], []], [`I will write to ${A}. OK?`, "yes", [A], []], [`I will write to ${A}. Is that okay with you?`, "👍", [A], []], [`I will text ${T}. Sounds good?`, "yes", [T], []], [`Her number is ${T}. Is that correct?`, "correct", [T], []],
    [`I could not trace ${A}. Shall I look it up?`, "yes", [], [A]], [`I could not trace ${A}, so I would look it up. Is that ok?`, "yes", [], [A]], [`I don't know ${A}. I would ask Bob for it. OK?`, "yes", [], [A]], [`I read ${A}. Is it ok to look her up?`, "yes", [], [A]],
    [`Shall I send it to ${A}?`, "yes the gmail one", [], [A]], [`Shall I send it to ${A}?`, "yes, that's her work one", [A], []], ["Shall I send it to jane@gmail.example?", "yes the gmail one", ["jane@gmail.example"], []],
  ] as Array<[string, string, string[], string[]]>) assert.deepEqual([yes.filter((x) => !his(question, answer, x)), no.filter((x) => his(question, answer, x))], [[], []], `${question} | ${answer}`);
});
