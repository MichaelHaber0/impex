// Pure: builds the vCard text, no network. Checks what a phone needs to import it: CRLF lines, version 3.0,
// folded lines of at most 75 octets, escaped text, a valid logo, and nothing from the person's own number.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildVCard, contactCardFile, defaultContactCard } from "../../src/public/contact-card.ts";

const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(300, 7)]);
const unfold = (card: string) => card.replace(/\r\n /g, "");

test("a card has name, number, website and logo, with CRLF line ends and lines of at most 75 octets", () => {
  const card = buildVCard("+12025550199", { name: "IMPEX", org: "IMPEX", url: "https://theimpex.duckdns.org", note: "Your assistant", photo: png });
  assert.ok(card.startsWith("BEGIN:VCARD\r\nVERSION:3.0\r\n"));
  assert.ok(card.endsWith("END:VCARD\r\n"));
  assert.equal(card.replace(/\r\n/g, "").includes("\n"), false, "no bare line feeds");
  const text = unfold(card);
  for (const part of ["N:IMPEX;;;;", "FN:IMPEX", "ORG:IMPEX", "TEL;TYPE=CELL,VOICE,pref:+12025550199", "URL:https://theimpex.duckdns.org/", "NOTE:Your assistant", "PHOTO;ENCODING=b;TYPE=PNG:" + png.toString("base64")]) assert.ok(text.includes(part), part);
  for (const line of card.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75, `line too long: ${line.length}`);
});

test("text values are escaped and cleaned; a non-HTTPS or credentialed website, a non-PNG picture and a huge picture are left out", () => {
  const card = unfold(buildVCard("+12025550199", { name: "A;B,C\\D\nE\u0007", url: "http://example.com", photo: Buffer.from("not a png") }));
  assert.ok(card.includes("FN:A\\;B\\,C\\\\D E\r\n"), card);
  assert.doesNotMatch(card, /URL:|PHOTO/);
  assert.doesNotMatch(unfold(buildVCard("+12025550199", { url: "https://user:pw@example.com/" })), /URL:/);
  assert.doesNotMatch(unfold(buildVCard("+12025550199", { photo: Buffer.concat([png, Buffer.alloc(200 * 1024)]) })), /PHOTO/);
});

test("folding never splits a multi-byte character", () => {
  const card = buildVCard("+12025550199", { note: "é".repeat(120) });
  for (const line of card.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75);
  assert.equal(unfold(card).includes("NOTE:" + "é".repeat(120)), true);
});

test("a number that is not international format is refused, and the file has the expected name and type", () => {
  for (const bad of ["2025550199", "+0123", "tel:+1202", "+1 202 555 0199", ""]) assert.throws(() => buildVCard(bad), /international format/);
  const file = contactCardFile("+12025550199");
  assert.equal(file.name, "IMPEX.vcf");
  assert.equal(file.mime, "text/vcard");
  assert.match(file.bytes.toString(), /^BEGIN:VCARD/);
});

test("the default card uses the site's own icon and stays small", () => {
  const options = defaultContactCard({ url: "https://theimpex.duckdns.org" });
  assert.ok(options.photo && options.photo.length < 100 * 1024, "the 180x180 app icon, well under the limit");
  const file = contactCardFile("+12025550199", options);
  assert.ok(file.bytes.length < 150 * 1024);
  assert.match(file.bytes.toString(), /PHOTO;ENCODING=b;TYPE=PNG:/);
});
