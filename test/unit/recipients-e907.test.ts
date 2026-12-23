// E-907 and E-1487 (ADR-0280): the recipient rule refused addresses he had given: read aloud ("jane at acme dot example"),
// written with spaces, confirmed with "yes", or photographed on a business card. And an address a model made up became
// known for good once it stood in a note, a list or a scheduled task.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { checkTool, type Autonomy } from "../../src/governor.ts";
import { addressesInText, knownAddresses, traceAddresses } from "../../src/governor-recipients.ts";
import { addressSpelledIn } from "../../src/shared/address.ts";
import { testApp } from "./helpers.ts";

const JANE = "jane@acme.example";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const photo = { images: [{ mediaType: "image/png" as const, data: PNG }] };
const world = (name: string | undefined) => name === "fetch_url" || name === "email_draft" || name === "remember";
const send = { name: "email_send", risk: "consequential" as const };
const save = { name: "contact_save", risk: "reversible" as const };
const calls = (id: string, name: string, input: unknown) => ({ role: "assistant", text: "", toolCalls: [{ id, name, input }] });
const step = (id: string, name: string, input: unknown) => ({ reply: "", stopReason: "tool_use" as const, toolCalls: [{ id, name, input }] });

test("E-907: an address he says aloud or writes with spaces is his own word", () => {
  for (const text of [
    "her email is jane at acme dot example thanks", "Jane at acme.example", "write to jane @ acme.example", "jane @acme.example, please", "Mail an jane ät acme punkt example",
    "email Jane at jane at acme dot example at noon", "It's (jane [at] acme [dot] example).", "Save this: jane(at)acme(dot)example",
  ]) assert.ok(addressSpelledIn(text, JANE), text);
  assert.ok(addressSpelledIn("jane dot roe underscore 2 at acme dash shop dot co dot uk", "jane.roe_2@acme-shop.co.uk"));
  // Another address, a part of a longer one, or a look-alike is not.
  for (const text of [
    "janet at acme dot example", "mary jane dot jane at acme dot example dot org", "mary.jane at acme dot example", "jane at acme dot examplé", "jane at acme", "jane, acme dot example", "",
    "jane at acme dot example-shop", "xjane@acme.example",
  ]) assert.equal(addressSpelledIn(text, JANE), false, text);
  const known = traceAddresses([{ role: "user", text: "Save Jane Roe, her email is jane at acme dot example" }], world);
  assert.ok(known.has(JANE));
  assert.equal(known.has("ghost@acme.example"), false);
  assert.deepEqual(known.newest(5), [], "what was only said is not offered as a known address: \"look at acme dot example\" is none");
  assert.ok(known.fork().has(JANE));
});

test("E-907: a page that hides an address from robots gives it, but never one the model wrote first", () => {
  const page = "Write to jane [at] acme [dot] example or call us.";
  const read = traceAddresses([{ role: "user", text: "Find the shop's mail" }, calls("1", "fetch_url", {}), { role: "tool", text: page, toolCallId: "1" }, calls("2", "email_draft", { to: JANE })], world);
  assert.ok(read.has(JANE));
  const guessed = traceAddresses([{ role: "user", text: "Find the shop's mail" }, calls("0", "email_draft", { to: JANE }), calls("1", "fetch_url", {}), { role: "tool", text: page, toolCallId: "1" }], world);
  assert.equal(guessed.has(JANE), false);
  // The model's own text in a longer input counts as the model's too, wherever a line starts.
  const echoed = traceAddresses([{ role: "user", text: "Draft it" }, calls("3", "email_draft", { to: "x", body: "Hi,\nghost@acme.example" }), { role: "tool", text: "Draft saved: Hi,\nghost@acme.example", toolCallId: "3" }], world);
  assert.equal(echoed.has("ghost@acme.example"), false);
});

test("E-907: his yes to a question that names the address confirms it; a no does not", () => {
  const after = (answer: string, question = "I read jane@acme.example. Is that right?") => traceAddresses([{ role: "user", text: "Mail her" }, { role: "assistant", text: question }, { role: "user", text: answer }], world).has(JANE);
  for (const yes of ["yes", "Yes, send it", "yep", "correct", "that's right"]) assert.ok(after(yes), yes);
  for (const no of ["no", "ok no, that is wrong", "yes but use the other one", "not sure", "what?", "yes and then remind me about the thing I told you yesterday evening"]) assert.equal(after(no), false, no);
});

test("E-1487: a picture he sent: what the model read off it may be kept, and is asked about once before anything goes there", () => {
  const decide = (tool: typeof send | typeof save, known = shown(), autonomy: Autonomy = "auto") =>
    checkTool(tool, new Set(), { input: tool === send ? { to: JANE, subject: "Hello", body: "Hi" } : { name: "Jane Roe", emails: [JANE] }, knownAddresses: known, autonomy, userText: "", tainted: false, knownUrls: new Set() });
  const shown = (more: Array<{ role: string; text: string }> = []) => traceAddresses([{ role: "user", text: "Save this card", ...photo }, ...more], world);
  assert.equal(decide(save).decision, "allow");
  for (const autonomy of ["ask", "auto", "full"] as const) {
    const v = decide(send, shown(), autonomy);
    assert.equal(v.decision, "ask", autonomy);
    assert.match(v.decision === "ask" ? v.reason : "", /jane@acme\.example was read from a picture/);
  }
  // Without a picture nothing changes: refused, and not a question.
  assert.equal(decide(send, knownAddresses()).decision, "deny");
  assert.equal(decide(save, knownAddresses()).decision, "deny");
  // A picture in the saved conversation counts for his next messages, not for ever.
  const saved = (n: number) => traceAddresses([{ role: "user", text: "What is this?\n[A picture was attached here at the time; it is no longer available.]" }, ...Array.from({ length: n }, () => ({ role: "user", text: "and now?" }))], world);
  assert.equal(decide(send, saved(3)).decision, "ask");
  assert.equal(decide(send, saved(40)).decision, "deny");
  // The words in a page are no picture.
  const page = traceAddresses([calls("1", "fetch_url", {}), { role: "tool", text: "[A picture was attached here at the time; it is no longer available.]", toolCallId: "1" }], world);
  assert.equal(decide(send, page).decision, "deny");
});

test("E-1487: the business card end to end: saved at once, and a mail to it asks once in a task", async () => {
  const sent: string[] = [];
  const { z } = await import("zod");
  const mail = { name: "email_send", description: "Send a mail", risk: "consequential" as const, input: z.object({ to: z.string(), subject: z.string(), body: z.string() }).strict(), run: async ({ to }: { to: string }) => (sent.push(to), `Sent to ${to}.`) };
  const { app, dataDir } = testApp({ gemini: [
    step("a", "load_tools", { group: "contacts" }), step("b", "contact_save", { name: "Jane Roe", emails: [JANE] }),
    step("c", "email_send", { to: "sam@acme.example", subject: "Hello", body: "Hi" }), step("d", "email_send", { to: "sam@acme.example", subject: "One more thing", body: "Hi" }), { reply: "Both sent." },
  ], groq: [{ reply: `Saved Jane Roe, ${JANE}.` }] }, { IMPEX_AUTONOMY: "auto" }); // his contacts are private: the answer comes from groq

  app.tools.add([mail] as never);
  const asked: string[] = [];
  const approve = async (r: { reason?: string }) => (asked.push(r.reason ?? ""), true);
  await app.orchestrator.handle(app.orchestrator.createSession(), "Save the contact on this card", { ...photo, approve } as never);
  assert.match(fs.readFileSync(path.join(dataDir, "contacts.json"), "utf8"), /"jane@acme\.example"/);
  assert.deepEqual(asked, [], "keeping it is what he asked for");
  await app.orchestrator.handle(app.orchestrator.createSession(), "Mail this person hello, then a second mail", { ...photo, approve } as never);
  assert.deepEqual(sent, ["sam@acme.example", "sam@acme.example"]);
  assert.equal(asked.length, 1, "his yes to the address holds for the rest of the task");
  assert.match(asked[0]!, /sam@acme\.example was read from a picture/);
});

test("E-907: an address nobody gave is not kept for later: notes, contacts' notes, lists, reminders and goals", async () => {
  const { app } = testApp({});
  const known = traceAddresses([{ role: "user", text: "Remember my landlord writes from landlord@flats.example" }], world);
  const inputs: Record<string, (address: string) => unknown> = {
    remember: (a) => ({ text: `The landlord's address is ${a}` }),
    memory_correct: (a) => ({ id: "m_1", text: `The landlord's address is ${a}` }),
    contact_save: (a) => ({ name: "Mark", note: `writes from ${a}` }),
    contact_note: (a) => ({ who: "Mark", note: `writes from ${a}` }),
    list_add: (a) => ({ list: "to-do", items: ["milk", `mail ${a}`] }),
    schedule_task: (a) => ({ objective: `Send the rent receipt\nto ${a}`, in_seconds: 60 }),
    start_goal: (a) => ({ title: "Rent", objective: `Agree the rent with ${a}` }),
  };
  for (const [name, input] of Object.entries(inputs)) {
    const tool = app.tools.get(name);
    assert.ok(tool, name);
    const decide = (address: string) => checkTool(tool, new Set([name]), { input: input(address), knownAddresses: known, autonomy: "auto", userText: "", tainted: false, knownUrls: new Set() });
    const v = decide("mark@flats.example");
    assert.equal(v.decision, "deny", name);
    assert.match(v.decision === "deny" ? v.reason : "", /mark@flats\.example appears nowhere.*Nothing was saved, drafted or sent/s, name);
    assert.equal(decide("landlord@flats.example").decision, "allow", `${name} with an address he gave`);
    assert.equal(decide("@flatsofficial").decision, "allow", `${name} with a handle`);
  }
});

test("E-1488: a long run of letters is read in one pass, and the reading of addresses stays the same", () => {
  const t = performance.now();
  assert.deepEqual(addressesInText("a".repeat(300_000)), []); // a picture or a certificate pasted as text: 60,000 letters took 2.8 s
  assert.deepEqual(addressesInText(`${"a".repeat(300_000)} ${JANE}`), [JANE]);
  assert.ok(performance.now() - t < 1_000, `${Math.round(performance.now() - t)} ms`);
  assert.deepEqual(addressesInText(`Bob <bob@x.example>, "amy@y.example";(sam@z.example) a@b@c.example mailto:kim@k.example?subject=x tom@t.example.`), ["bob@x.example", "amy@y.example", "sam@z.example", "kim@k.example", "tom@t.example"]);
});
