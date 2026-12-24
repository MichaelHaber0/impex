// The day it is for somebody who has not said where they are (E-1883). Mocked: the model is a script and Photon a stub; the
// line, the platform and SQLite are real. No network.
import assert from "node:assert/strict";
import { test } from "node:test";
import { clockLine } from "../../src/public/clock.ts";
import { zoneOfPhone } from "../../src/shared/phone-zone.ts";
import { alice, setup } from "./public-line-helper.ts";

const EVENING = Date.parse("2026-12-24T01:30:00Z"); // 8:30 PM on Wednesday the 23rd in New York, 5:30 PM in Los Angeles

test("E-1883: a phone number says which clock is likely", () => {
  const cases: [string, string | undefined][] = [
    ["+12125550100", "America/New_York"], ["+13125550100", "America/Chicago"], ["+13035550100", "America/Denver"], ["+16025550100", "America/Phoenix"], ["+14155550100", "America/Los_Angeles"], ["+13105550100", "America/Los_Angeles"], ["+12085550100", "America/Denver"], ["+18085550100", "Pacific/Honolulu"], ["+19075550100", "America/Anchorage"],
    ["+14165550100", "America/New_York"], ["+16045550100", "America/Vancouver"], ["+14035550100", "America/Edmonton"], ["+17875550100", "America/Puerto_Rico"], ["+18765550100", "America/Jamaica"],
    ["+19995550100", "America/New_York"], // an area code newer than the list
    ["+442079460000", "Europe/London"], ["+4930123456", "Europe/Paris"], ["+33123456789", "Europe/Paris"], ["+972541234567", "Asia/Jerusalem"], ["+919812345678", "Asia/Calcutta"], ["+819012345678", "Asia/Tokyo"], ["+61412345678", "Australia/Sydney"], ["+6421123456", "Pacific/Auckland"],
    ["+5215512345678", "America/Mexico_City"], ["+5511912345678", "America/Sao_Paulo"], ["+79161234567", "Europe/Moscow"], ["+77011234567", "Asia/Karachi"], ["+2348012345678", "Africa/Lagos"], ["+8613812345678", "Asia/Shanghai"],
    ["+999123456", undefined], ["", undefined],
  ];
  for (const [phone, zone] of cases) assert.equal(zoneOfPhone(phone), zone, phone);
});

test("E-1883: every zone in the list exists", async () => {
  const { ZONES } = await import("../../src/shared/phone-zone.ts");
  assert.ok(ZONES.length > 50);
  for (const zone of ZONES) assert.doesNotThrow(() => new Intl.DateTimeFormat("en-US", { timeZone: zone }), zone);
});

test("E-1883: the model is told the likely day, and that it is a guess", () => {
  const line = clockLine(EVENING, undefined, "America/New_York");
  assert.match(line, /probably Wed, Dec 23, 8:30 PM EST/);
  assert.match(line, /It is a guess: before anything at a clock time, ask which city/);
  assert.doesNotMatch(clockLine(EVENING, "America/Los_Angeles", "America/New_York"), /probably|8:30 PM/, "what they said counts");
  assert.doesNotMatch(clockLine(EVENING, undefined), /probably/);
});

test("E-1883: \"today\" is the person's day on the line, by their phone number, until they say where they are", async (t) => {
  const s = await setup(t, () => ({ text: "Two days." }));
  s.clock.ahead = EVENING - Date.now();
  await s.pair(alice);
  await s.say(alice, "how many days until christmas");
  assert.match(s.asked.at(-1)!.system, /probably Wed, Dec 23, 8:30 PM EST/);
  assert.ok(!s.asked.some((r) => JSON.stringify(r).includes(alice.slice(1))), "the number itself goes to no model");
});

test("E-1883: a kept message is not answered in the middle of the night they probably have", async (t) => {
  const s = await setup(t, () => ({ text: "ok" })), hour = 3_600_000;
  s.clock.ahead = Date.parse("2026-12-24T08:00:00Z") - Date.now(); // 3 AM in Washington, broad day in Berlin
  const account = await s.pair(alice), now = Date.now() + s.clock.ahead;
  const when = s.platform.chat.notBefore(account, now - 3 * hour);
  assert.ok(when && Math.abs(when - (now + 5 * hour)) < 60_000, String(when && new Date(when).toISOString()));
  s.platform.state.set(account, "zone", "Europe/Berlin");
  assert.equal(s.platform.chat.notBefore(account, now - 3 * hour), undefined, "they said where they are");
});

test("E-1883: a note about \"tomorrow\" keeps the day it probably was for them", async (t) => {
  const s = await setup(t, (req) => req.messages.at(-1)!.role === "tool" ? { text: "Good luck!" } : { tools: [["remember", { text: "The user's interview is on December 24", kind: "fact" }]] });
  s.clock.ahead = EVENING - Date.now();
  const account = await s.pair(alice);
  await s.say(alice, "remember that my interview is tomorrow");
  assert.deepEqual(s.platform.store.tenant(account).memories({}, EVENING).map((m) => m.text), ["my interview is tomorrow (said on Wed, Dec 23, 2026)"]);
});
