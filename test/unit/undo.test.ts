// E-2232 (GitHub 213, 323): "undo that" for his files and IMPEX's own records. Mocked: models. Files and stores are real, in a temporary folder.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { groupsFor } from "../../src/brain/intent.ts";
import { manageAction } from "../../src/manage.ts";
import { undoCommand } from "../../src/undo/tools.ts";
import { fakeGmail } from "./fake-gmail.ts";
import { testApp } from "./helpers.ts";

process.env.IMPEX_TIMEZONE = "America/New_York";
const START = Date.parse("2026-12-28T17:00:00Z");

/** Each `say` runs the calls given with it, as a model would; "undo that" is given none, so a model asked all the same is noticed. */
function setup(more: object = {}) {
  const clock = { t: START }, folder = fs.mkdtempSync(path.join(os.tmpdir(), "impex-undo-"));
  const t = testApp({ gemini: [], groq: [] }, { IMPEX_AUTONOMY: "full", IMPEX_PC_CONTROL: "on" }, { now: () => clock.t, platform: "linux", ...more });
  const s = t.app.orchestrator.createSession();
  const asked = () => t.gemini.calls.length + t.groq.calls.length;
  return {
    ...t, session: s, clock, folder, asked, file: (name: string) => path.join(folder, name),
    /** The tool calls of one message of his, without the plan a model must make before it builds. */
    async write(...calls: Array<[string, object]>) {
      const said: string[] = [];
      clock.t += 60_000;
      await t.app.changes!.inTurn(s.id, async () => {
        for (const [name, input] of calls) {
          const r = await t.app.tools.execute({ id: "w", name, input }, { signal: new AbortController().signal, now: () => clock.t, fetch: globalThis.fetch } as never);
          assert.equal(r.isError, false, r.text);
          said.push(r.text);
        }
      });
      return said;
    },
    async say(text: string, ...calls: Array<[string, object]>) {
      const steps = [...calls.map(([name, input], i) => ({ reply: "", stopReason: "tool_use" as const, toolCalls: [{ id: `c${i}`, name, input }] })), ...(calls.length ? [1, 2, 3].map(() => ({ reply: "Okay." })) : [])];
      for (const m of [t.gemini, t.groq]) { const left = (m as unknown as { steps: unknown[] }).steps; left.length = 0; left.push(...steps); }
      clock.t += 60_000;
      return (await t.app.orchestrator.handle(s, text, { approve: async () => true })).text;
    },
  };
}

test("an item taken off a list comes back at its place, without a model; redo takes it off again", async () => {
  const s = setup();
  await s.say("add milk, eggs and tea to my groceries", ["list_add", { list: "groceries", items: ["milk", "eggs", "tea"] }]);
  const was = structuredClone(s.app.lists.items("groceries"));
  await s.say("remove eggs from my groceries", ["list_done", { list: "groceries", item: "eggs", remove: true }]);
  assert.equal(s.app.lists.items("groceries").length, 2);
  assert.match(JSON.stringify([...s.gemini.calls, ...s.groq.calls]), /brings it back/, "the model can tell him");
  const before = s.asked();
  assert.match(await s.say("undo that"), /^Undone: "eggs" was taken off the groceries list\./);
  assert.deepEqual(s.app.lists.items("groceries"), was);
  assert.match(await s.say("Redo."), /^Done again/);
  assert.equal(s.app.lists.items("groceries").length, 2);
  await s.say("undo that");
  assert.match(await s.say("undo that"), /was put on the groceries list/);
  assert.equal(s.app.lists.items("groceries").length, 0);
  assert.match(await s.say("undo that"), /nothing more to undo/);
  assert.equal(s.asked(), before);
});

test("a whole list deleted by mistake comes back with ticks, days and order; what was added since stays", async () => {
  const s = setup();
  await s.say("add things", ["list_add", { list: "to-do", items: ["passport", "taxes"], due: "2027-02-01" }], ["list_done", { list: "to-do", item: "taxes" }]);
  const was = structuredClone(s.app.lists.items("to-do"));
  await s.say("clear my to-do list completely", ["list_clear", { list: "to-do", everything: true }]);
  assert.equal(s.app.lists.items("to-do").length, 0);
  s.app.lists.add("to-do", ["bread"]);
  await s.say("please put it back");
  const now = s.app.lists.items("to-do");
  assert.deepEqual(now.filter((i) => i.text !== "bread"), was);
  assert.equal(now.length, 3);
});

test("a forgotten note comes back and survives the sync with the other computer; a corrected one gets its old words", async () => {
  const s = setup();
  const { item } = s.app.memory.add("Michael's dog is named Rex", "fact");
  await s.say("forget my dog's name", ["forget", { id: item.id }]);
  assert.equal(s.app.memory.search("dog", 5).length, 0);
  await s.say("undo that");
  const [back] = s.app.memory.search("dog", 5);
  assert.equal(back!.text, "Michael's dog is named Rex");
  const file = JSON.parse(fs.readFileSync(path.join(s.dataDir, "memory.json"), "utf8")) as { deletedIds?: string[] };
  assert.ok(!file.deletedIds?.includes(back!.id), "its id is on nobody's list of deleted notes");
  await s.say("that is wrong, it is Max", ["memory_correct", { id: back!.id, text: "Michael's dog is named Max" }]);
  assert.equal(s.app.memory.get(back!.id)!.text, "Michael's dog is named Max");
  assert.equal(s.app.changes!.list().filter((c) => /Max/.test(c.words)).length, 1, "written down once");
  await s.say("undo that");
  assert.equal(s.app.memory.get(back!.id)!.text, "Michael's dog is named Rex");
});

test("a birthday, somebody to keep in touch with and a bill marked as paid come back (E-2320, E-2324)", async () => {
  const s = setup({ gmail: fakeGmail().gmail });
  await s.write(["important_dates", { action: "add", who: "Dana", date: "March 9" }], ["keep_in_touch", { action: "set", who: "Sam", every: "month" }]);
  const was = structuredClone(s.app.people.read());
  assert.deepEqual([was.dates.length, was.touch.length], [1, 1]);
  await s.write(["important_dates", { action: "remove", who: "Dana" }], ["keep_in_touch", { action: "remove", who: "Sam" }]);
  assert.equal(s.app.people.read().dates.length + s.app.people.read().touch.length, 0);
  assert.match(await s.say("undo that"), /Dana’s birthday[\s\S]*Sam|Sam[\s\S]*Dana’s birthday/);
  assert.deepEqual({ ...s.app.people.read(), last: undefined }, { ...was, last: undefined });
  const bills = path.join(s.app.config.dataDir, "obligations.json");
  fs.writeFileSync(bills, JSON.stringify({ items: [{ id: "b_1", kind: "bill", merchant: "Water", domain: "water.example", due: "2026-12-30", line: "x", account: "a", mail: "m", at: START, state: "open" }], payments: [], seen: {}, ignored: [] }));
  await s.write(["obligation_set", { as: "ignore_sender", which: ["b_1"] }]);
  assert.deepEqual(JSON.parse(fs.readFileSync(bills, "utf8")).items, []);
  await s.say("undo that");
  const back = JSON.parse(fs.readFileSync(bills, "utf8"));
  assert.deepEqual([back.items.length, back.ignored.length], [1, 0]);
});

test("a contact, a skill and a reminder come back as they were; a reminder whose time has passed does not", async () => {
  const s = setup();
  await s.say("save Dana Lee, dana@example.com, she works at Acme", ["contact_save", { name: "Dana Lee", emails: ["dana@example.com"], company: "Acme" }]);
  await s.say("save a skill", ["save_skill", { name: "weekly-report", description: "How to write the weekly report", steps: "1. Read the numbers. 2. Write it." }]);
  await s.say("remind me tomorrow at 9 to call Dana", ["schedule_task", { objective: "Call Dana", message: "Call Dana", at: "2026-12-29T09:00" }]);
  const contacts = () => JSON.parse(fs.readFileSync(path.join(s.dataDir, "contacts.json"), "utf8")).contacts as Array<{ id: string; name: string; links: unknown[] }>;
  const dana = contacts().find((c) => c.name === "Dana Lee")!, skill = structuredClone(s.app.skills.get("weekly-report")), job = structuredClone(s.app.schedule.list()[0]!);
  await s.say("forget Dana", ["contact_forget", { who: dana.id }]);
  assert.ok(!contacts().some((c) => c.id === dana.id));
  await s.say("undo that");
  assert.deepEqual(contacts().find((c) => c.id === dana.id), dana);
  await s.say("delete that skill", ["delete_skill", { name: "weekly-report" }]);
  await s.say("undo it");
  assert.deepEqual(s.app.skills.get("weekly-report"), skill);
  await s.say("cancel the reminder", ["cancel_schedule", { id: job.id }]);
  assert.equal(s.app.schedule.list().length, 0);
  await s.say("undo that");
  assert.deepEqual(s.app.schedule.list(), [job]);
  await s.say("cancel the reminder", ["cancel_schedule", { id: job.id }]);
  s.clock.t = Date.parse("2026-12-29T15:00:00Z");
  assert.match(await s.say("undo that"), /has passed, so it was not set again\. Tell me when/);
  assert.equal(s.app.schedule.list().length, 0);
});

test("a file gets its old bytes back, whatever they are; a new one goes and can come back", async () => {
  const s = setup(), old = Buffer.from([0xff, 0xfe, 0x41, 0x0d, 0x0a, 0x00, 0x80]), f = s.file("notes.txt"), made = s.file("sub/new.txt");
  fs.writeFileSync(f, old);
  await s.write(["write_file", { path: f, content: "one" }], ["write_file", { path: f, content: " two", append: true }]);
  assert.equal(fs.readFileSync(f, "utf8"), "one two");
  const said = await s.say("undo that");
  assert.match(said, /notes\.txt was changed/);
  assert.deepEqual(fs.readFileSync(f), old);
  await s.say("redo");
  assert.equal(fs.readFileSync(f, "utf8"), "one two");
  await s.write(["write_file", { path: made, content: "hello" }]);
  await s.say("undo that");
  assert.ok(!fs.existsSync(made));
  await s.say("redo");
  assert.equal(fs.readFileSync(made, "utf8"), "hello");
});

test("a document and a table that replace a file can be taken back too, and the answer offers it", async (t) => {
  const s = setup(), dir = path.resolve("workspace", `undo-test-${process.pid}`), doc = path.join(dir, "letter.docx"), table = path.join(dir, "out.csv");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(dir, { recursive: true });
  for (const f of [doc, table]) fs.writeFileSync(f, "the old one");
  const said = await s.write(["write_document", { path: doc, content: "# New", overwrite: true }], ["data_table", { csv: "name,sum\nA,1\nB,2\n", save_as: table, overwrite: true }]);
  assert.equal(said.filter((x) => /brings it back/.test(x)).length, 2, said.join("\n"));
  for (const f of [doc, table]) assert.notEqual(fs.readFileSync(f, "utf8"), "the old one");
  assert.match(await s.say("undo that"), /out\.csv was changed.*letter\.docx was changed/);
  for (const f of [doc, table]) assert.equal(fs.readFileSync(f, "utf8"), "the old one");
});

test("a file that changed again since is left alone until he says anyway", async () => {
  const s = setup(), f = s.file("budget.csv");
  fs.writeFileSync(f, "old");
  await s.write(["write_file", { path: f, content: "new" }]);
  fs.writeFileSync(f, "his own edit");
  assert.match(await s.say("undo that"), /has changed again since then, so it was left as it is/);
  assert.equal(fs.readFileSync(f, "utf8"), "his own edit");
  await s.say("undo it anyway");
  assert.equal(fs.readFileSync(f, "utf8"), "old");
});

test("a file with secrets is written down without its content, and IMPEX's own state not at all", async () => {
  const s = setup(), f = s.file(".env");
  fs.writeFileSync(f, "KEY=hunter2hunter2");
  await s.write(["write_file", { path: f, content: "KEY=other" }]);
  const [c] = s.app.changes!.list();
  assert.match(c!.file!.lost!, /secrets/);
  const kept = path.join(s.dataDir, "changes");
  assert.deepEqual(fs.existsSync(kept) ? fs.readdirSync(kept) : [], []);
  assert.doesNotMatch(fs.readFileSync(path.join(s.dataDir, "changes.json"), "utf8"), /hunter2/);
  assert.match(await s.say("undo that"), /cannot be put back/);
  assert.equal(fs.readFileSync(f, "utf8"), "KEY=other");
});

test("the tools list what was changed and take back one by its words, from another conversation too", async () => {
  const s = setup();
  await s.say("add milk", ["list_add", { list: "groceries", items: ["milk"] }]);
  await s.say("add nails", ["list_add", { list: "hardware", items: ["nails"] }]);
  const out = async (name: string, input: object) => { const r = await s.app.tools.execute({ id: "x", name, input } as never, { signal: new AbortController().signal, now: () => s.clock.t, fetch: globalThis.fetch } as never); return `${!r.isError}: ${r.text}`; };
  assert.match(await out("recent_changes", {}), /true: \[\w{8}\][^\n]*"nails" was put on the hardware list\n\[\w{8}\][^\n]*"milk"/);
  assert.match(await out("undo_change", { about: "milk" }), /true: Undone: "milk" was put on/);
  assert.equal(s.app.lists.items("groceries").length, 0);
  assert.equal(s.app.lists.items("hardware").length, 1);
  assert.match(await out("undo_change", { about: "screws" }), /false: .*nothing was undone/s);
});

test("a delete in the window is written down once and can be taken back", async () => {
  const s = setup(), { item } = s.app.memory.add("Michael likes tea", "preference");
  assert.equal((await manageAction(s.app, { kind: "memory", action: "delete", id: item.id })).status, 200);
  const [c] = s.app.changes!.list();
  assert.match(c!.words, /The note "Michael likes tea" was forgotten/);
  await s.app.changes!.undo([c!.id]);
  assert.equal(s.app.memory.current().length, 1);
});

test("what is no such order, or follows a message that changed nothing here, goes to the model", async () => {
  const s = setup();
  await s.say("add milk", ["list_add", { list: "groceries", items: ["milk"] }]);
  for (const w of ["don't undo that", "undo the last change to budget.xlsx", "how do I undo a commit in git?", "put the milk back on the list and add eggs"]) {
    await assert.rejects(s.say(w), /All model providers failed/, w);
    assert.equal(s.app.lists.items("groceries").length, 1, w);
  }
  await assert.rejects(s.say("undo that"), /All model providers failed/); // his last message changed nothing
  for (const w of ["put budget.xlsx back how it was", "what files did you change today?", "restore the old version of my notes"]) assert.deepEqual(groupsFor(w, [{ name: "undo", description: "", tools: [] }] as never), ["undo"], w);
  for (const w of ["add milk", "call me back tomorrow", "I'll be back at 5", "write a report"]) assert.deepEqual(groupsFor(w, [{ name: "undo", description: "", tools: [] }] as never), [], w);
});

test("old copies go when there are too many, a damaged record is no danger, and a change never fails over it", async () => {
  const s = setup(), f = s.file("a.txt");
  fs.writeFileSync(f, "0");
  await s.write(["write_file", { path: f, content: "1" }]);
  assert.equal(fs.readdirSync(path.join(s.dataDir, "changes")).length, 1);
  s.clock.t += 31 * 86_400_000;
  await s.say("add milk", ["list_add", { list: "groceries", items: ["milk"] }]);
  assert.equal(s.app.changes!.list().length, 1);
  assert.equal(fs.readdirSync(path.join(s.dataDir, "changes")).length, 0);
  fs.writeFileSync(path.join(s.dataDir, "changes.json"), "{ not json");
  await s.say("add eggs", ["list_add", { list: "groceries", items: ["eggs"] }]);
  assert.equal(s.app.lists.items("groceries").length, 2);
});

test("E-2236: the kept copies stay within 100 MB, because each release copies them; the newest can still be taken back", async () => {
  const s = setup(), files = [1, 2, 3].map((n) => s.file(`${n}.txt`)), kept = path.join(s.dataDir, "changes");
  for (const [i, f] of files.entries()) {
    fs.writeFileSync(f, Buffer.alloc(45 * 1024 * 1024, 65 + i));
    await s.write(["write_file", { path: f, content: "short" }]);
  }
  assert.equal(fs.readdirSync(kept).length, 2);
  await s.say("undo that");
  assert.equal(fs.statSync(files[2]!).size, 45 * 1024 * 1024);
  assert.equal(fs.readFileSync(files[0]!, "utf8"), "short");
});

test("E-2236: \"undo that\" on large files brings every one of them back, and back and forth again, within the same 100 MB", async () => {
  const s = setup(), files = [1, 2, 3].map((n) => s.file(`${n}.csv`)), kept = path.join(s.dataDir, "changes");
  const old = files.map((f, i) => { const b = Buffer.alloc(30 * 1024 * 1024, 65 + i); fs.writeFileSync(f, b); return b; });
  const back = () => files.map((f, i) => fs.readFileSync(f).equals(old[i]!));
  await s.write(...files.map((f): [string, object] => ["write_file", { path: f, content: "one more line", append: true }]));
  for (let i = 0; i < 2; i++) {
    assert.match(await s.say("undo that"), /^Undone: [^\n]+$/); // each step keeps what it replaces, which may not cost the version that is next
    assert.deepEqual(back(), [true, true, true]);
    assert.match(await s.say("redo"), /^Done again: [^\n]+$/);
    assert.deepEqual(back(), [false, false, false]);
    assert.ok(fs.readdirSync(kept).reduce((n, f) => n + fs.statSync(path.join(kept, f)).size, 0) <= 100 * 1024 * 1024);
  }
});

test("E-2236: an old copy that no longer fits takes no small one with it", async () => {
  const s = setup(), note = s.file("note.txt");
  fs.writeFileSync(note, "call the bank");
  await s.write(["write_file", { path: note, content: "nothing" }]);
  for (const n of [1, 2, 3]) {
    fs.writeFileSync(s.file(`${n}.txt`), Buffer.alloc(45 * 1024 * 1024, 65 + n));
    await s.write(["write_file", { path: s.file(`${n}.txt`), content: "short" }]);
  }
  const { failed } = await s.app.changes!.undo(s.app.changes!.list().filter((c) => c.words.includes("note.txt")).map((c) => c.id));
  assert.deepEqual(failed, []);
  assert.equal(fs.readFileSync(note, "utf8"), "call the bank");
});

test("after a message that also did something outside this record, a model answers; another conversation is not meant", async () => {
  const s = setup();
  await s.say("add milk", ["list_add", { list: "groceries", items: ["milk"] }]);
  const undone = s.app.changes!.list();
  assert.equal(undone.length, 1);
  assert.equal(await undoCommand(s.app.changes!, "nobody", "undo that"), undefined, "another conversation is not meant");
  const session = undone[0]!.session!;
  assert.equal(await undoCommand(s.app.changes!, session, "undo that", (recorded) => { assert.ok(recorded.has("list_add")); return true; }), undefined);
  assert.equal(s.app.lists.items("groceries").length, 1);
});

test("the words for undo, both ways, and no text of his makes them slow", async () => {
  const s = setup();
  const yes = ["undo", "Undo that.", "please undo it", "oops, undo that!", "can you undo that please", "no wait, undo that", "put it back", "bring them back please", "revert that"];
  const no = ["undo nothing", "I will put it back later", "undo that and email Bob", "do not undo that", "why did you undo that?", "put it back in the oven at 5", "redo my kitchen"];
  for (const [i, w] of [...yes, ...no].entries()) {
    const id = `c${i}`;
    await s.app.changes!.inTurn(id, async () => { await s.app.changes!.around("list_add", () => { s.app.lists.add("l", [`thing ${i}`]); return ""; }); });
    assert.equal((await undoCommand(s.app.changes!, id, w)) !== undefined, i < yes.length, w);
  }
  const t0 = performance.now();
  for (const w of ["please ", "undo that ", "put my ", "what did you ", "bring a.b-c ", "no, "]) { const long = w.repeat(6000); await undoCommand(s.app.changes!, "x", long); groupsFor(long, [{ name: "undo", description: "", tools: [] }] as never); await undoCommand(s.app.changes!, "x", w.repeat(20).slice(0, 80)); }
  assert.ok(performance.now() - t0 < 1500, `${performance.now() - t0} ms`);
});

test("what has gone out or come is not \"undone\": he hears that its time is over, also with \"undo it anyway\"", async () => {
  const s = setup(), EIGHT = Date.parse("2026-12-29T13:00:00Z"), FRIDAY = Date.parse("2027-01-01T13:00:00Z");
  const mail = { address: "michael@gmail.com", mail: { to: "dana@example.com", subject: "Agenda", body: "Hi" } };
  const label = 'Email to dana@example.com, "Agenda"', order = (at: number) => s.app.changes!.inTurn(s.session.id, async () => s.app.changes!.around("email_send", () => s.app.schedule.add({ objective: label, message: label, mail, at, repeat: "none" }).id));
  // Ordered for Tuesday, and out.
  const first = await order(EIGHT);
  s.clock.t = EIGHT + 60_000;
  s.app.schedule.complete(first);
  const said = await s.say("undo that");
  assert.doesNotMatch(said, /Undone|as it was before/);
  assert.match(said, /Email to dana@example\.com.*was for Tue, Dec 29, 8:00 AM.*what went out then cannot be called back/);
  // Ordered for Friday, moved to Tuesday, and out: "undo it anyway" does not set it for Friday again.
  s.clock.t = START;
  const second = await order(FRIDAY);
  await s.say("send it tomorrow at 8 instead", ["reschedule_reminder", { which: second, at: "2026-12-29T08:00" }]);
  s.clock.t = EIGHT + 60_000;
  s.app.schedule.complete(second);
  for (const words of ["undo that", "undo it anyway"]) assert.doesNotMatch(await s.say(words, ...(words === "undo that" ? [] : [["list_schedules", {}] as [string, object]])), /Undone/, words);
  assert.equal(s.app.schedule.list().length, 0);
  // A reminder that came.
  s.clock.t = START;
  await s.say("remind me at 1pm to call mum", ["schedule_task", { objective: "Call mum", message: "Call mum", at: "2026-12-28T13:00" }]);
  const [call] = s.app.schedule.list();
  s.clock.t = START + 3_700_000;
  s.app.schedule.complete(call!.id);
  assert.match(await s.say("undo that"), /"Call mum" was for Mon, Dec 28, 1:00 PM.*nothing left to take back/);
  // One that still waits is taken back as before, and one of every week whose first turn is over too.
  await s.say("remind me every monday at 1pm to call dad", ["schedule_task", { objective: "Call dad", message: "Call dad", cron: "0 13 * * 1" }]);
  assert.match(await s.say("undo that"), /^Undone: "Call dad"/);
  assert.equal(s.app.schedule.list().length, 0);
});

test("people who were linked with a contact he forgot are linked with it again", async () => {
  const s = setup(), people = () => JSON.parse(fs.readFileSync(path.join(s.dataDir, "contacts.json"), "utf8")).contacts as Array<{ id: string; name: string; links: Array<{ id: string }> }>;
  for (const name of ["Dana Levy", "Bob Levy", "Eve Cohen"]) await s.say(`save ${name}`, ["contact_save", { name }]);
  await s.say("Dana is Bob's wife", ["contact_link", { a: "Dana Levy", b: "Bob Levy", relation: "wife of" }]);
  await s.say("Eve works with Dana", ["contact_link", { a: "Eve Cohen", b: "Dana Levy", relation: "works with" }]);
  const links = () => people().map((c) => [c.name, c.links.map((l) => people().find((x) => x.id === l.id)?.name)]).sort(), was = links();
  for (const who of ["Dana Levy", "Bob Levy"]) {
    await s.say(`forget ${who}`, ["contact_forget", { who }]);
    assert.match(await s.say("undo that"), /^Undone/);
    assert.deepEqual(links(), was, who);
  }
});

test("a message that also sent a mail at once is not undone without a word about that mail", async () => {
  const g = fakeGmail(), t = testApp({ gemini: [], groq: [] }, { IMPEX_AUTONOMY: "full" }, { gmail: g.gmail, now: () => START });
  const s = t.app.orchestrator.createSession(), to = (who: string, at: string) => ({ to: `${who}@example.com`, subject: "Hello", body: "Hello there.", at });
  const say = async (text: string, ...inputs: object[]) => {
    const steps = [...(inputs.length ? [{ reply: "", stopReason: "tool_use" as const, toolCalls: inputs.map((input, i) => ({ id: `c${i}`, name: "email_send", input })) }] : []), ...[1, 2, 3].map(() => ({ reply: "The mail to Bob is out and stays out." }))];
    for (const m of [t.gemini, t.groq]) { const left = (m as unknown as { steps: unknown[] }).steps; left.length = 0; left.push(...steps); }
    return (await t.app.orchestrator.handle(s, text, { approve: async () => true })).text;
  };
  await say("Email bob@example.com hello now and dana@example.com tomorrow at 8am", to("bob", "now"), to("dana", "2026-12-29T08:00"));
  assert.equal(g.calls.sent.length, 1);
  assert.equal(t.app.schedule.list().length, 1);
  assert.match(await say("undo that"), /The mail to Bob is out/, "a model says it, with the tools to take back the other one");
  await say("Email dana@example.com hi tomorrow at 9am", { ...to("dana", "2026-12-29T09:00"), subject: "Hi" });
  assert.match(await say("undo that"), /^Undone: "Email to dana@example\.com, "Hi""/);
  t.app.close();
});
