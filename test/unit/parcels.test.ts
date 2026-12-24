// Whose parcel number is it (E-1856, ADR-0400). The numbers are the made-up and published examples of the open collection
// github.com/jkeen/tracking_number_data (MIT). No network.
import assert from "node:assert/strict";
import { test } from "node:test";
import { carriersOf, PARCEL_NUMBER } from "../../src/shared/parcels.ts";

const names = (n: string) => carriersOf(n).fits.map((c) => c.name);

test("a number is known by its shape and its check digit, whatever spaces and dashes stand in it", () => {
  for (const n of ["1Z5R89390357567127", "1Z879E930346834440", "1Z410E7W0392751591", "1Z8V92A70367203024", "1ZXX3150YW44070023", "1z 5r8 939 03 5756 7127"]) assert.deepEqual(names(n), ["UPS"], n);
  for (const n of ["9505 5110 6960 5048 6006 24", "9101123456789000000013", "92748931507708513018050063", "9400111201080805483016", "9405803699300124287899", "0307 1790 0005 2348 3741", "7112 3456 7891 2345 6787", "7196 9010 7560 0307 7385", "420 22153 9101026837331000039521", "4201002334249200190132607600833457", "RB123456785US"]) assert.deepEqual(names(n), ["USPS"], n);
  for (const n of ["986578788855", "4771-7908-1230", "041441760228964", "568283610012734", "9611020987654312345672", "61299998820821171811"]) assert.deepEqual(names(n), ["FedEx"], n);
  assert.deepEqual(names("9261292700768711948021"), ["FedEx", "USPS"], "FedEx hands these to the post for the last mile");
  assert.deepEqual(names(["33188", "10025"].join("")), ["DHL Express"]); assert.deepEqual(names("73891051146"), ["DHL Express"]);
  // What a camera reads from a label holds more than the number itself.
  assert.deepEqual(carriersOf("1001921334250001000300779017972697").number, "779017972697"); assert.deepEqual(names("9622001560001234567100794808390594"), ["FedEx"]);
  assert.deepEqual(names("C11031500001879"), ["OnTrac"]); assert.deepEqual(names("TBA502887274000"), ["Amazon"]);
  assert.deepEqual(names("RB123456785GB"), [], "a post of another country: the site that knows them all");
});

test("the link opens the parcel on the carrier's own page; what no carrier owns goes to the site that asks them all", () => {
  const link = (n: string) => carriersOf(n).fits[0]?.link;
  assert.equal(link("1z5r8939 0357567127"), "https://www.ups.com/track?tracknum=1Z5R89390357567127");
  assert.equal(link("9505511069605048600624"), "https://tools.usps.com/go/TrackConfirmAction?tLabels=9505511069605048600624");
  assert.equal(link("986578788855"), "https://www.fedex.com/fedextrack/?trknbr=986578788855");
  assert.equal(link("73891051146"), "https://www.dhl.com/us-en/home/tracking/tracking-express.html?submit=1&tracking-id=73891051146");
  assert.equal(link("C11031500001879"), "https://www.ontrac.com/tracking/?number=C11031500001879");
  assert.equal(link("TBA502887274000"), "https://track.amazon.com/tracking/TBA502887274000");
  assert.equal(carriersOf("RB123456785GB").any, "https://t.17track.net/en#nums=RB123456785GB");
  assert.equal(carriersOf("yt 2412 3456 7890 12").any, "https://t.17track.net/en#nums=YT24123456789012");
});

test("one wrong digit is noticed, and said for the carrier it looks like", () => {
  for (const [n, looks] of [["1Z5R89390357567126", "UPS"], ["1Z5R89390357567721", "UPS"], ["9505511069605048600625", "USPS"], ["996578788855", "FedEx"], ["RB123456786US", "USPS"], ["C11031500001889", "OnTrac"]] as const) {
    const c = carriersOf(n); assert.deepEqual([c.fits.length, c.looks], [0, looks], n);
  }
  assert.equal(carriersOf("YT2412345678901234").looks, undefined);
});

test("what is no parcel number at all is refused: too short, too long, words, an address", () => {
  for (const n of ["", "12345", "hello there", "my package", "https://evil.example/1Z5R89390357567127", "1".repeat(60), "1Z5R8939035756712#x", "../../etc"]) assert.throws(() => carriersOf(n), /number/, n);
});

test("a message that holds such a number is about a parcel, without a word more", () => {
  for (const t of ["1Z5R89390357567127", "where is 1Z 879 E93 03 4683 4440", "9400 1112 0108 0805 4830 16", "TBA502887274000", "rb123456785gb?"]) assert.ok(PARCEL_NUMBER.test(t), t);
  for (const t of ["call me at 555-010-0199", "the 1z thing", "my card is 4242 4242 4242 4242", "tba", "it costs 9400 dollars", "in 2026 and 2027", "ab123"]) assert.ok(!PARCEL_NUMBER.test(t), t);
  const at = performance.now(); for (const s of ["1Z ", "9 4 0 0 ", "TB", "A1 "]) PARCEL_NUMBER.test(s.repeat(7_000)); assert.ok(performance.now() - at < 100, String(performance.now() - at));
});
