// E-1534, E-1535 (ADR-0379). A name that is misspelled, misheard or half remembered: IMPEX finds whom or what he means when it
// looks something up, and never lets a near name decide who gets a message or what is deleted.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { alike, insteadOf, nearest } from "../../src/shared/typos.ts";
import { contactTools, createContactStore } from "../../src/memory/contacts.ts";
import { createLists, listTools } from "../../src/memory/lists.ts";
import { runWithOrigin } from "../../src/brain/initiative.ts";
import { checkTool } from "../../src/governor.ts";
import { peopleBook } from "../../src/governor-recipients.ts";
import type { Tool } from "../../src/tools/registry.ts";

const ctx = { signal: new AbortController().signal } as never;
const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-names-"));
const byName = (list: Tool<any>[]) => Object.fromEntries(list.map((t) => [t.name, t])) as Record<string, Tool<any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
const PEOPLE = ["John Smith", "Joan Lee", "Jordan Park", "Dana Ruiz", "Kathryn Ross", "Stephen Hall", "Sarah Cohen", "Bed Barn"];
function book(names = PEOPLE) {
  const store = createContactStore(path.join(folder(), "contacts.json"));
  for (const name of names) store.upsert({ name, emails: [`${name.toLowerCase().replace(/\W+/g, ".")}@x.test`], phones: ["+1555010" + String(names.indexOf(name)).padStart(4, "0")] });
  return { store, tools: byName(contactTools(store)) };
}

test("a near name is found by spelling and by sound, the closest first, and never by letters inside another name", () => {
  for (const [said, first] of [["Jhon", "John Smith"], ["jon smth", "John Smith"], ["Sara", "Sarah Cohen"], ["Catherine", "Kathryn Ross"], ["Steven", "Stephen Hall"], ["dan", "Dana Ruiz"], ["bedbarn", "Bed Barn"], ["Smyth", "John Smith"]] as const) assert.equal(alike(said, PEOPLE)[0], first, said);
  assert.ok(!alike("Dan", PEOPLE).includes("Jordan Park"));
  for (const nobody of ["Wolfgang", "Priya", "the supplier"]) assert.deepEqual(alike(nobody, PEOPLE), [], nobody);
  assert.ok(alike("a", PEOPLE).length === 0);
});

test("one clear name is taken for the misspelled one; two that are as near, or another real word, are not", () => {
  const lists = ["groceries", "movies", "packing", "gift ideas"];
  for (const [said, is] of [["grocreies", "groceries"], ["Groceries", "groceries"], ["movie", "movies"], ["gift idaes", "gift ideas"], ["pakcing", "packing"]] as const) assert.equal(nearest(said, lists), is, said);
  for (const other of ["parking", "moving", "gifts", "work", ""]) assert.equal(nearest(other, lists), undefined, other);
  assert.equal(nearest("maria", ["marta", "marla"]), undefined);
});

test("what he wrote instead of a name: only when the name itself is nowhere in his words", () => {
  assert.equal(insteadOf(["text jhon im late"])("John Smith"), "jhon");
  assert.equal(insteadOf(["tell dan the van is here"])("Dana Ruiz"), "dan");
  assert.equal(insteadOf(["text john im late"])("John Smith"), undefined);
  assert.equal(insteadOf(["text jhon im late", "Do you mean John Smith?"])("John Smith"), undefined, "he said yes to the right name");
  assert.equal(insteadOf(["delete that one"])("John Smith"), undefined);
  // Written apart or together is the same name.
  assert.equal(insteadOf(["Draft a reminder to customer 25."])("customer25"), undefined);
  assert.equal(insteadOf(["email bedbarn the prices"])("Bed Barn"), undefined);
  assert.equal(insteadOf(["Draft a reminder to customer 26."])("customer25"), "customer");
  // Whose it is names the person: "Reply to Jane's last mail" asked "Michael wrote "janes", and this goes to jane@..." before.
  for (const said of ["Reply to Jane's last mail that I am late", "Reply to Jane’s last mail", "Reply to Janes last mail"]) assert.equal(insteadOf([said])("Jane Roe jane"), undefined, said);
  assert.equal(insteadOf(["Reply to Jan's last mail"])("Jane Roe jane"), "jan", "another name is still asked about");
  assert.equal(insteadOf(["Order it at Macy's"])("Macy's"), undefined);
  // Lucas is not Luca: a letter less is another person, unless something of theirs follows.
  for (const [said, name, word] of [["email Lucas that i'm late", "Luca Rossi", "lucas"], ["send Carlos the report", "Carlo Bruni", "carlos"], ["Reply to Lucas last mail", "Luca Rossi", "lucas"], ["text Bobs that i'm late", "Bob Lee", "bobs"]] as const) assert.equal(insteadOf([said])(name), word, said);
  assert.equal(insteadOf(["Invite Bobs team on Friday"])("Bob Lee"), undefined);
});

test("a contact is looked up by a near name, and says that it is only near", async () => {
  const { tools } = book();
  const find = async (query: string) => { const r = await tools.contact_find!.run({ query }, ctx); return typeof r === "string" ? r : r.text; };
  assert.match(await find("Jhon"), /^No contact is called "Jhon"\. Closest: John Smith/);
  assert.match(await find("Jhon"), /reach: john\.smith@x\.test/);
  assert.match(await find("Jhon"), /not sure/i);
  // Before: "Dan" gave Jordan, because the letters are in the name.
  const dan = await find("Dan");
  assert.match(dan, /^No contact is called "Dan"\. Closest: Dana Ruiz/);
  assert.doesNotMatch(dan, /Jordan/);
  assert.match(await find("Smith"), /^\[c_\w+\] John Smith/);
  // Nobody near: only how many there are. The names of the others are his private data (E-1477).
  assert.match(await find("Wolfgang"), /^No contact matches "Wolfgang" \(\d+ contacts saved\)\.$/);
});

test("a part of a name never picks a contact to change or delete unless it is one person's own word", async () => {
  const { store, tools } = book([...PEOPLE, "John Miller"]);
  // Before: the first name with these letters in it was taken, so "Dan" wrote on Jordan and deleted Jordan.
  await assert.rejects(async () => tools.contact_note!.run({ who: "Dan", note: "called" }, ctx), /No contact matches "Dan"\. Closest: Dana Ruiz/);
  await assert.rejects(async () => tools.contact_forget!.run({ who: "Dan" }, ctx), /No contact matches "Dan"/);
  await assert.rejects(async () => tools.contact_note!.run({ who: "John", note: "called" }, ctx), /"John" fits John Smith.*John Miller/);
  assert.equal(store.list().length, PEOPLE.length + 1);
  assert.equal(await tools.contact_note!.run({ who: "Ruiz", note: "called" }, ctx), "Noted on Dana Ruiz.");
  assert.equal(await tools.contact_forget!.run({ who: "jordan" }, ctx), "Deleted Jordan Park.");
});

test("deleting what he spelled differently waits for his yes", async () => {
  const { store, tools } = book();
  const forget = (said: string[]) => runWithOrigin({ said }, async () => tools.contact_forget!.run({ who: "John Smith" }, ctx));
  await assert.rejects(forget(["delete jhon from my contacts"]), /He wrote "jhon".*John Smith.*nothing was deleted/i);
  assert.ok(store.resolve("John Smith"));
  assert.equal(await forget(["yes", "delete jhon from my contacts", "Do you mean John Smith?"]), "Deleted John Smith.");
});

test("a message to a contact whose name he spelled differently asks him once, at every autonomy level", () => {
  const { store } = book();
  const people = peopleBook({ own: () => ["me@x.test"], contacts: () => store.list() });
  const send = { name: "email_send", risk: "consequential" } as Tool<unknown>, text = { name: "iphone_send_text", risk: "consequential" } as Tool<unknown>;
  const verdict = (tool: Tool<unknown>, input: unknown, userText: string, said: string[] = [userText], autonomy: "auto" | "full" = "auto") => checkTool(tool, new Set(), { input, userText, said, people, autonomy });
  for (const autonomy of ["auto", "full"] as const) {
    const mail = verdict(send, { to: "john.smith@x.test", subject: "Late", body: "I'm late" }, "email jhon that im late", undefined, autonomy);
    assert.equal(mail.decision, "ask", autonomy);
    assert.match(mail.reason!, /wrote "jhon".*John Smith/);
    assert.equal(verdict(text, { to: "Dana Ruiz", message: "im late" }, "text dan im late", undefined, autonomy).decision, "ask", autonomy);
    // The name he wrote, an address he wrote, or a yes to the right name: no question.
    assert.equal(verdict(send, { to: "john.smith@x.test", subject: "Late" }, "email john that im late", undefined, autonomy).decision, "allow");
    assert.equal(verdict(send, { to: "john.smith@x.test", subject: "Late" }, "email john.smith@x.test that jhon is late", undefined, autonomy).decision, "allow");
    assert.equal(verdict(text, { to: "John Smith", message: "im late" }, "text jhon im late\nyes", ["yes", "text jhon im late", "Do you mean John Smith?"], autonomy).decision, "allow");
    // Whom he means without a name was never a question of spelling.
    assert.equal(verdict(text, { to: "Dana Ruiz", message: "it is done" }, "text my buyer that it is done", undefined, autonomy).decision, "allow");
  }
});

test("a mistyped list name is the list that is there; a new list is said to be new; nothing is emptied on a guess", async () => {
  const store = createLists(path.join(folder(), "lists.json")), tools = byName(listTools(store));
  const run = async (name: string, input: unknown) => String(await tools[name]!.run(input, ctx));
  await run("list_add", { list: "groceries", items: ["milk", "eggs"] });
  // Before: a second list called "grocreies", and "what's on my grocreies" was answered with "empty".
  assert.equal(await run("list_add", { list: "grocreies", items: ["bread"] }), "Added to groceries: bread.");
  assert.match(await run("list_show", { list: "grocreis" }), /^groceries:\n1\. milk\n2\. eggs\n3\. bread/);
  assert.equal(await run("list_add", { list: "movies", items: ["Heat"] }), "Added to movies (a new list): Heat.");
  assert.equal(await run("list_add", { list: "movie", items: ["Alien"] }), "Added to movies: Alien.");
  assert.match(await run("list_show", { list: "birthdays" }), /^There is no "birthdays" list\. Lists: groceries, movies\.$/);
  // An item he got: the near one is ticked off and named.
  assert.equal(await run("list_done", { list: "groceries", item: "mlik" }), "Done: milk. It is ticked off and still on the list; remove: true deletes it.");
  // A wrong letter in a short word may be another thing ("ham", "jam"): the list is shown, and the model picks.
  assert.match(await run("list_done", { list: "grocreies", item: "egss" }), /^No "egss" on that list\.\ngroceries:\n1\. ✓ milk\n2\. eggs/);
  assert.match(await run("list_done", { list: "groceries", item: "batteries" }), /^No "batteries" on that list\./);
  // Deleting takes the item or list he named, never the near one.
  assert.match(await run("list_done", { list: "groceries", item: "braed", remove: true }), /^No "braed" on groceries, so nothing was deleted\. Closest: bread\./);
  assert.match(await run("list_clear", { list: "movis", everything: true }), /^There is no "movis" list, so nothing was deleted\. Closest: movies\./);
  assert.match(await run("list_show", {}), /Alien/);
  assert.equal(await run("list_done", { list: "groceries", item: "bread", remove: true }), "Removed: bread.");
});
