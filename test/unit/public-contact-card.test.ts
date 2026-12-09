// Pure: builds the vCard text, no network. Checks what a phone needs to import it: CRLF lines, version 3.0,
// folded lines of at most 75 octets, escaped text, a valid logo, and nothing from the person's own number.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { buildVCard, contactCardFile, contactPosterFile, defaultContactCard, DEFAULT_WELCOME, defaultHowTo } from "../../src/public/contact-card.ts";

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

const web = (name: string) => readFileSync(new URL(`../../src/public/web/${name}`, import.meta.url));
/** Reads width, height and colour type of a PNG from its IHDR chunk. */
const ihdr = (png: Buffer) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20), colorType: png[25] });

test("the default card uses the transparent 256 px mascot and stays small; the older order has no poster unless asked", () => {
  const options = defaultContactCard({ url: "https://theimpex.duckdns.org", welcome: false });
  assert.ok(options.photo && options.photo.length < 100 * 1024, "well under the limit");
  assert.deepEqual(options.photo, web("contact-photo.png"), "not the older opaque app icon");
  assert.equal(options.poster, undefined);
  const file = contactCardFile("+12025550199", options);
  assert.ok(file.bytes.length < 150 * 1024);
  assert.match(file.bytes.toString(), /PHOTO;ENCODING=b;TYPE=PNG:/);
  assert.equal(contactPosterFile(options), undefined);
});

test("the contact art: square transparent icons with a filled frame, a portrait poster and a wide banner, all small", () => {
  for (const [name, size] of [["contact-icon.png", 512], ["contact-photo.png", 256]] as const) {
    const png = web(name);
    const { width, height, colorType } = ihdr(png);
    assert.deepEqual([width, height], [size, size], name);
    assert.equal(colorType, 6, `${name} has an alpha channel (RGBA)`);
    assert.ok(png.length < 150 * 1024, `${name} is ${png.length} bytes`);
  }
  const jpeg = (name: string) => {
    const b = web(name);
    assert.ok(b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])), `${name} is a JPEG`);
    assert.ok(b.length < 200 * 1024, `${name} is ${b.length} bytes`);
    return b;
  };
  jpeg("contact-poster.jpg"); jpeg("contact-banner.jpg");
});

test("the poster is attached only when it is set and really a JPEG of a sensible size", () => {
  const withPoster = defaultContactCard({ poster: true, welcome: false });
  const file = contactPosterFile(withPoster);
  assert.equal(file?.name, "IMPEX-poster.jpg");
  assert.equal(file?.mime, "image/jpeg");
  assert.equal(contactPosterFile({ poster: Buffer.from("not a jpeg") }), undefined);
  assert.equal(contactPosterFile({ poster: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(500 * 1024)]) }), undefined);
  assert.doesNotMatch(contactCardFile("+12025550199", withPoster).bytes.toString(), /poster/i, "a vCard cannot carry a poster");
});

test("the default card carries the welcome sequence: Founded by Michael Haber, the poster, and the iOS steps; fixed text, no emoji", () => {
  const options = defaultContactCard({ url: "https://theimpex.duckdns.org" });
  assert.equal(options.welcome, DEFAULT_WELCOME);
  assert.match(options.welcome!, /Welcome to IMPEX/);
  assert.match(options.welcome!, /Founded by Michael Haber\./);
  assert.equal(contactPosterFile(options)?.name, "IMPEX-poster.jpg", "the poster is on for the welcome");
  const howTo = options.howTo!;
  for (const step of [/Add to Contacts/, /Touch and hold the poster/, /Contact Photo & Poster/, /Choose/, /Done/]) assert.match(howTo, step);
  for (const text of [options.welcome!, howTo]) {
    assert.doesNotMatch(text, /\p{Extended_Pictographic}/u, "no emoji");
    assert.doesNotMatch(text, /https?:|www\./, "no link in the welcome, so nothing to be phished from");
    assert.ok(text.length < 600, "short");
  }
});

test("poster false drops the picture and its step; welcome false is the older one-sentence order", () => {
  const noPoster = defaultContactCard({ poster: false });
  assert.equal(noPoster.poster, undefined);
  assert.doesNotMatch(noPoster.howTo!, /poster|Photos/);
  assert.equal(noPoster.howTo, defaultHowTo(false));
  const old = defaultContactCard({ welcome: false });
  assert.equal(old.welcome, undefined);
  assert.equal(old.howTo, undefined);
});
