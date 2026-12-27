// Contacts out of a file and back (ADR-0434, GitHub 335): made-up files in the forms phones, Google and Outlook write.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { cardsOf, readContacts, tableOf } from "../../src/memory/contact-files.ts";
import { contactFileTools } from "../../src/memory/contact-import.ts";
import { createContactStore } from "../../src/memory/contacts.ts";
import { createPeople } from "../../src/memory/people.ts";
import type { ToolContext } from "../../src/tools/registry.ts";

const card = (...lines: string[]) => ["BEGIN:VCARD", ...lines, "END:VCARD"].join("\r\n");
const read = (...parts: string[]) => readContacts(Buffer.from(parts.join("\r\n")));
const THREE = [
  card("VERSION:3.0", "N:Whitfield;Dana;;;", "FN:Dana Whitfield", "item1.TEL;type=CELL;type=pref:+1 (555) 014-2233", "EMAIL;TYPE=INTERNET:dana@x.example", "ORG:Acme\\, Inc.;Sales", "TITLE:Buyer", "BDAY:1990-03-09", "CATEGORIES:friends,work"),
  card("VERSION:3.0", "FN:Sam Ortiz", "TEL:555-014-7788", "NOTE:Met at the fair\\; likes boats\\nand tea"),
  card("VERSION:3.0", "FN:Noa Bar", "EMAIL:noa@x.example"),
].join("\r\n");

test("cards of all three versions: folded lines, groups, escapes, quoted-printable, tel: addresses, pictures passed over", () => {
  const r = read(THREE, card("VERSION:2.1", "N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:M=C3=BCller;J=C3=B6rg;;;", "TEL;CELL:0171 2345678", "NOTE;ENCODING=QUOTED-PRINTABLE;CHARSET=UTF-8:sch=C3=B6n=", "e Stadt", "PHOTO;ENCODING=BASE64;JPEG:/9j/4AAQ", " SkZJRgAB"),
    card("VERSION:4.0", "FN:A very long name that a phone has fol", " ded", "TEL;VALUE=uri;TYPE=\"voice,cell\":tel:+44-20-7946-0000", "BDAY:--0412", "KIND:individual"));
  assert.deepEqual(r.contacts[0], { name: "Dana Whitfield", kind: "person", emails: ["dana@x.example"], phones: ["+1 (555) 014-2233"], tags: ["friends", "work"], company: "Acme, Inc.", role: "Buyer", birthday: { year: 1990, month: 3, day: 9 } });
  assert.equal(r.contacts[1]!.note, "Met at the fair; likes boats\nand tea");
  assert.deepEqual([r.contacts[3]!.name, r.contacts[3]!.phones, r.contacts[3]!.note], ["Jörg Müller", ["0171 2345678"], "schöne Stadt"]);
  assert.deepEqual([r.contacts[4]!.name, r.contacts[4]!.phones, r.contacts[4]!.birthday], ["A very long name that a phone has folded", ["+44-20-7946-0000"], { month: 4, day: 12 }]);
  assert.deepEqual(r.lost, []);
});

test("no name is counted, a company alone is one, a secret in a note and what is no address stay out and are said", () => {
  const r = read(card("VERSION:3.0", "TEL:+1 555 014 2233"), card("VERSION:3.0", "ORG:Roof Co", "TEL:+1 555 014 9999", "X-ABSHOWAS:COMPANY"),
    card("VERSION:3.0", "FN:Bob", "EMAIL:not an address", "TEL:call me", "NOTE:wifi password: Hunter2-4711"), card("VERSION:3.0", "FN:Eve", "NOTE:card 4111 1111 1111 1111"), card("VERSION:3.0", "FN:Al", "NOTE;CHARSET=nonsense;ENCODING=QUOTED-PRINTABLE:=FF", "EMAIL:al@x.example"));
  assert.equal(r.nameless, 1);
  assert.deepEqual(r.contacts.map((c) => [c.name, c.kind]), [["Roof Co", "company"], ["Bob", "person"], ["Eve", "person"], ["Al", "person"]]);
  assert.deepEqual([r.contacts[1]!.emails, r.contacts[1]!.phones, r.contacts[1]!.note, r.contacts[2]!.note, r.contacts[3]!.emails], [[], [], undefined, undefined, ["al@x.example"]]);
  assert.deepEqual(r.lost.toSorted(), ["a field in a form I can't read", "a note that looks like a password or a card number (2 times)", "a phone number that is none", "an email address that is none"]);
});

test("tables of Google and Outlook, by their column names", () => {
  const g = read("First Name,Middle Name,Last Name,Birthday,Notes,Labels,Organization Name,Organization Title,E-mail 1 - Label,E-mail 1 - Value,Phone 1 - Label,Phone 1 - Value,Phone 2 - Value",
    'Dana,,Whitfield,1990-03-09,"likes ""tea"", boats",* myContacts ::: Family,Acme,Buyer,* Work,dana@x.example ::: d2@x.example,Mobile,+1 555-014-2233,5550147788', ",,,,,,,,,,,+1 555 014 0000,");
  assert.deepEqual(g.contacts, [{ name: "Dana Whitfield", kind: "person", emails: ["dana@x.example", "d2@x.example"], phones: ["+1 555-014-2233", "5550147788"], tags: ["Family"], company: "Acme", role: "Buyer", note: 'likes "tea", boats', birthday: { year: 1990, month: 3, day: 9 } }]);
  assert.equal(g.nameless, 1);
  const o = read("\uFEFFFirst Name,Last Name,Company,Job Title,E-mail Address,E-mail Type,Mobile Phone,Business Fax,Birthday", "Sam,Ortiz,Roof Co,Owner,sam@x.example,SMTP,(555) 014-2233,555 000 0000,0/0/00");
  assert.deepEqual(o.contacts, [{ name: "Sam Ortiz", kind: "person", emails: ["sam@x.example"], phones: ["(555) 014-2233"], tags: [], company: "Roof Co", role: "Owner" }]);
  for (const [bad, why] of [["a,b\n1,2", /names no columns/], ["", /empty/], ["\0\u0001PK", /no text file/]] as const) assert.throws(() => read(bad), why);
});

test("lines broken in two ways are joined again", () => {
  const [c] = read(card("VERSION:2.1", "FN;ENCODING=QUOTED-PRINTABLE:Dana =", "Whit=", "field", "TITLE:Head", "  of boats", "ORG:Harbor", " master")).contacts;
  assert.deepEqual([c!.name, c!.role, c!.company], ["Dana Whitfield", "Head of boats", "Harbormaster"]);
});

test("a long file of odd lines is read in a moment", () => {
  const t = Date.now();
  read(card("VERSION:3.0", "FN:X", `NOTE:${'a:"'.repeat(60_000)}`, `TEL:${"5 ".repeat(50_000)}`, `EMAIL:${"a@".repeat(50_000)}`, `PHOTO;ENCODING=b:${"A".repeat(500_000)}`, ..."x".repeat(20_000).split("").map((c) => ` ${c}`)), "BEGIN:VCARD\r\n".repeat(20_000));
  assert.ok(Date.now() - t < 3_000, `${Date.now() - t} ms`);
});

function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), "impex-import-")), clock = { now: Date.parse("2027-01-06T15:00:00Z") }, ws = path.join(dir, "workspace");
  mkdirSync(path.join(ws, "attachments"), { recursive: true });
  const store = createContactStore(path.join(dir, "contacts.json"), () => clock.now), people = createPeople(path.join(dir, "people.json"), store, () => {}), made: { name: string; bytes: Buffer; outside: boolean }[] = [];
  const [imp, exp] = contactFileTools({ store, people, workspace: ws, keep: (f) => { made.push(f); return { text: `[${f.name}](/x)`, artifact: { name: f.name, path: "/x" } }; } });
  const run = async (t: "import" | "export", i: object, more: Partial<ToolContext> = {}) => { const tool = t === "import" ? imp! : exp!, r = await tool.run(tool.input.parse(i), { signal: new AbortController().signal, now: () => clock.now, ...more } as ToolContext); return typeof r === "string" ? r : r.text; };
  const file = (name: string, text: string | Buffer) => { writeFileSync(path.join(ws, name), text); return name; };
  return { dir, clock, store, people, made, run, file, imp: imp! };
}

test("import: three added, the second time none; who is there keeps the name and gets what is missing; a dry run writes nothing", async () => {
  const s = setup(), f = s.file("contacts.vcf", THREE);
  s.store.upsert({ name: "Dana W.", emails: ["DANA@x.example"], role: "Boss" });
  const before = readFileSync(path.join(s.dir, "contacts.json"), "utf8");
  assert.match(await s.run("import", { file: f, dry_run: true }), /^Nothing is changed yet\. contacts\.vcf would give: 2 added, 1 merged .*1 birthday would be kept/s);
  assert.equal(readFileSync(path.join(s.dir, "contacts.json"), "utf8"), before);
  assert.equal(s.people.read().dates.length, 0);
  assert.match(await s.run("import", { file: f, tag: "phone" }), /^Imported contacts\.vcf: 2 added, 1 merged into people who were there, 0 already there/);
  const dana = s.store.resolve("dana@x.example")!;
  assert.deepEqual([dana.name, dana.role, dana.company, dana.phones, dana.tags], ["Dana W.", "Boss", "Acme, Inc.", ["+1 (555) 014-2233"], ["friends", "work", "phone"]]);
  assert.deepEqual(s.people.read().dates.map((d) => [d.who, d.year, d.lead]), [["Dana W.", 1990, []]]);
  assert.match(await s.run("import", { file: f, tag: "phone" }), /: 0 added, 0 merged into people who were there, 3 already there/);
  assert.equal(s.store.list().length, 3);
  assert.equal(s.people.read().dates.length, 1);
});

test("a house with one number stays two people, one person twice in a file becomes one", async () => {
  const s = setup();
  await s.run("import", { file: s.file("a.vcf", [card("FN:Dana Whitfield", "TEL:+1 555 014 2233"), card("FN:Bob Whitfield Jr", "TEL:555-014-2233"), card("FN:Rita Stone", "TEL:(555) 014-2233"), card("FN:dana whitfield", "EMAIL:d@x.example")].join("\n")) });
  assert.deepEqual(s.store.list().map((c) => c.name).toSorted(), ["Dana Whitfield", "Rita Stone"]);
  assert.deepEqual(s.store.resolve("Dana Whitfield")!.emails, ["d@x.example"]);
});

test("a file from others: addresses and numbers wait for his word, its birthdays are not confirmed, and it taints", async () => {
  const s = setup(), f = path.join("attachments", s.file(path.join("attachments", "x.vcf"), THREE).split(path.sep).at(-1)!);
  assert.equal(s.imp.untrustedFor!({ file: f }), true);
  assert.equal(s.imp.untrustedFor!({ file: "mine.vcf" }), false);
  assert.match(await s.run("import", { file: f }), /he is asked/);
  const dana = s.store.resolve("Dana Whitfield")!;
  assert.deepEqual([dana.outsideEmails, dana.outsidePhones], [["dana@x.example"], ["+1 (555) 014-2233"]]);
  assert.equal(s.people.read().dates[0]!.outside, true);
});

test("the import is taken away again, except who was changed since", async () => {
  const s = setup();
  s.store.upsert({ name: "Old Friend" });
  await s.run("import", { file: s.file("contacts.vcf", THREE) });
  s.clock.now += 60_000;
  s.store.note(s.store.resolve("Sam Ortiz")!.id, "called him");
  assert.match(await s.run("import", { undo: true }), /^Taken away again: 2 contacts .*1 of them were changed since/);
  assert.deepEqual(s.store.list().map((c) => c.name).toSorted(), ["Old Friend", "Sam Ortiz"]);
  assert.equal(s.people.read().dates.length, 0);
  await assert.rejects(s.run("import", { undo: true }), /no contacts came from a file/);
});

test("a missing, damaged or strange file changes nothing and says why", async () => {
  const s = setup();
  for (const [i, why] of [[{ file: "none.vcf" }, /there is no file/], [{ file: s.file("b.vcf", Buffer.from([0x50, 0x4b, 3, 4, 0, 0])) }, /could not read b\.vcf: it is no text file/], [{ file: s.file("c.csv", "a,b\n1,2") }, /names no columns/], [{ file: s.file("d.vcf", card("TEL:5550142233")) }, /nobody with a name/], [{}, /which file/]] as const) await assert.rejects(s.run("import", i), why);
  assert.equal(s.store.list().length, 0);
});

test("out and in again: the same people, as cards and as a table; notes and formulas stay out of it", async () => {
  for (const format of ["vcf", "csv"] as const) {
    const s = setup();
    await s.run("import", { file: s.file("contacts.vcf", THREE) });
    s.store.upsert({ name: "Roof Co", kind: "company", phones: ["+972 54-123-4567"], tags: ["supplier"] });
    s.store.upsert({ name: '=HYPERLINK("x")', emails: ["f@x.example"] });
    assert.match(await s.run("export", { format }), /5 contacts, with names/);
    const text = s.made[0]!.bytes.toString("utf8"), t = setup();
    assert.ok(!text.includes("boats"));
    if (format === "csv") assert.ok(!/(?:^|,)"?=/m.test(text), text);
    await t.run("import", { file: t.file(`contacts.${format}`, s.made[0]!.bytes) });
    const plain = (x: ReturnType<typeof setup>) => x.store.list().map((c) => [c.name, c.kind, c.emails, c.phones, c.company, c.role, c.tags.toSorted()]).toSorted();
    assert.deepEqual(plain(t), plain(s));
    assert.deepEqual(t.people.read().dates.map((d) => [d.who, d.year, d.month, d.day]), [["Dana Whitfield", 1990, 3, 9]]);
  }
  const s = setup();
  await s.run("import", { file: s.file("contacts.vcf", THREE) });
  assert.match(await s.run("export", { query: "friends" }), /^\[contacts\.vcf\].*\n1 contact,/);
  await assert.rejects(s.run("export", { query: "zebra" }), /no contact matches/);
  assert.ok(cardsOf([]).length < 5 && tableOf([]).length > 0);
});

test("five thousand contacts come in at once and quickly", async () => {
  const s = setup(), all = Array.from({ length: 5_000 }, (_, i) => card(`FN:Person ${i} Name${i}`, `TEL:+1 555 ${String(1_000_000 + i)}`, `EMAIL:p${i}@x.example`)).join("\r\n"), t = Date.now();
  const said = await s.run("import", { file: s.file("big.vcf", all) });
  assert.match(said, /5,000 added/);
  assert.ok(said.length < 700);
  assert.ok(Date.now() - t < 4_000, `${Date.now() - t} ms`);
});

test("two cards of one name with different numbers and addresses are two people; the same file again adds nobody", async () => {
  const s = setup(), two = [card("FN:John Smith", "TEL:+1 555 123 4567", "EMAIL:john@a.example"), card("FN:John Smith", "TEL:+1 555 987 6543", "EMAIL:js@b.example")].join("\r\n");
  await s.run("import", { file: s.file("johns.vcf", two) });
  assert.deepEqual(s.store.list().map((c) => c.emails).toSorted(), [["john@a.example"], ["js@b.example"]]);
  await s.run("import", { file: s.file("johns.vcf", two) });
  assert.equal(s.store.list().length, 2);
});
