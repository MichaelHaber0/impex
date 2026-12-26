// Relationship memory (ADR-0069): people and companies, how they connect, notes and the last contact.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { contactTools, createContactStore } from "../../src/memory/contacts.ts";
import { mergeDocs } from "../../src/cli/sync.ts";
import { groupsFor } from "../../src/brain/intent.ts";

const ctx = { signal: new AbortController().signal } as never;
/** The words of a result: these tools also say whether it shows private data (E-1477). */
const words = (r: unknown): string => (typeof r === "string" ? r : (r as { text: string }).text);

test("contacts: saving matches by email or name, links a person to their company, finds by anything", async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-contacts-")), "contacts.json");
  let t = Date.parse("2026-11-21T10:00:00Z");
  const store = createContactStore(file, () => t);
  const tools = Object.fromEntries(contactTools(store).map((x) => [x.name, x]));
  assert.match(words(await tools.contact_save!.run({ name: "Dana Ruiz", emails: ["dana@bedbarn.com"], company: "Bed Barn", role: "buyer", tags: ["lead", "Saunders"] }, ctx)), /^Added:\n\[c_\w+\] Dana Ruiz \(person, buyer at Bed Barn\)/);
  t += 1000;
  // Same email: an update, not a second Dana.
  assert.match(words(await tools.contact_save!.run({ name: "Dana Ruiz", emails: ["DANA@bedbarn.com", "dana.r@gmail.com"], phones: ["973-555-0100"] }, ctx)), /^Updated:/);
  assert.equal(store.list().filter((c) => c.kind === "person").length, 1);
  const company = store.resolve("Bed Barn")!;
  assert.equal(company.kind, "company");
  assert.match(company.links[0]!.relation, /buyer/);

  await tools.contact_note!.run({ who: "dana@bedbarn.com", note: "Sent pricing for bamboo sheets", contacted_by: "email" }, ctx);
  await tools.contact_save!.run({ name: "Linen Hub", kind: "company", tags: ["supplier"] }, ctx);
  await tools.contact_link!.run({ a: "Linen Hub", b: "Bed Barn", relation: "supplier of" }, ctx);
  const found = words(await tools.contact_find!.run({ query: "bamboo" }, ctx));
  assert.match(found, /Dana Ruiz/);
  assert.match(found, /last contact: 2026-11-21 by email: Sent pricing for bamboo sheets/);
  assert.match(found, /reach: dana@bedbarn.com, dana.r@gmail.com, 973-555-0100/);
  assert.match(words(await tools.contact_find!.run({ query: "Bed Barn" }, ctx)), /supplier of\) of Linen Hub|\(supplier of\) of Linen Hub/);
  await assert.rejects(tools.contact_note!.run({ who: "nobody@x.com", note: "hi" }, ctx), /No contact matches/);

  // It survives a restart, and deleting removes the links to it.
  const again = createContactStore(file, () => t);
  assert.equal(again.list().length, 3);
  await contactTools(again).find((x) => x.name === "contact_forget")!.run({ who: "Linen Hub" }, ctx);
  assert.ok(again.resolve("Bed Barn")!.links.every((l) => again.list().some((c) => c.id === l.id)));
});

test("contacts sync between the PC and the server like notes: each kept once, the newer wins", () => {
  const merged = mergeDocs(
    { contacts: [{ id: "c_1", name: "Dana (PC)", updatedAt: "2026-11-21T10:00:00Z" }, { id: "c_2", name: "Only PC", updatedAt: "2026-11-20T00:00:00Z" }] },
    { contacts: [{ id: "c_1", name: "Dana (server, newer)", updatedAt: "2026-11-21T11:00:00Z" }, { id: "c_3", name: "Only server", updatedAt: "2026-11-20T00:00:00Z" }] },
    "contacts", "id",
  );
  const names = (merged.contacts as Array<{ name: string }>).map((c) => c.name).sort();
  assert.deepEqual(names, ["Dana (server, newer)", "Only PC", "Only server"]);
});

test("talking about people loads the contacts tools", () => {
  const g = [{ name: "contacts", description: "" }] as never;
  assert.deepEqual(groupsFor("email my supplier about the late order", g), ["contacts"]);
  assert.deepEqual(groupsFor("who is Dana Ruiz?", g), ["contacts"]);
  assert.deepEqual(groupsFor("what's the weather", g), []);
});

test("everyone IMPEX emails becomes a contact with the last contact recorded (ADR-0077)", async () => {
  const { addressesIn, recordEmail } = await import("../../src/memory/contacts.ts");
  assert.deepEqual(addressesIn('Dana Ruiz <Dana@BedBarn.com>, amy@y.org; not-an-address, "Lee" <lee@x.co>'), [
    { name: "Dana Ruiz", email: "dana@bedbarn.com" }, { email: "amy@y.org" }, { name: "Lee", email: "lee@x.co" },
  ]);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-rec-")), "contacts.json");
  const store = createContactStore(file, () => Date.parse("2026-11-21T20:00:00Z"));
  assert.equal(recordEmail(store, "Dana Ruiz <dana@bedbarn.com>, john.smith@store.example, me@gmail.com", "Bamboo sheet pricing", "me@gmail.com"), 2);
  const dana = store.resolve("dana@bedbarn.com")!;
  assert.equal(dana.name, "Dana Ruiz");
  assert.deepEqual(dana.lastContact, { at: "2026-11-21T20:00:00.000Z", how: "email", about: "Bamboo sheet pricing" });
  assert.equal(store.resolve("john.smith@store.example")!.name, "John Smith", "a name from the address when none is given");
  assert.equal(store.resolve("me@gmail.com"), undefined, "Michael himself is not a contact");
  recordEmail(store, "dana@bedbarn.com", "Follow-up");
  assert.equal(store.list().filter((c) => c.emails.includes("dana@bedbarn.com")).length, 1, "the same person, updated");
  assert.equal(store.resolve("dana@bedbarn.com")!.lastContact!.about, "Follow-up");
});
