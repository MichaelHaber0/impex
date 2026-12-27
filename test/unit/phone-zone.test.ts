// The day it is for somebody who has not said where they are (E-1883). Mocked: the model is a script and Photon a stub; the
// line, the platform and SQLite are real. No network.
import assert from "node:assert/strict";
import { test } from "node:test";
import { clockLine } from "../../src/public/clock.ts";
import { zoneOfPhone } from "../../src/shared/phone-zone.ts";
import { alice, setup, until } from "./public-line-helper.ts";

const EVENING = Date.parse("2026-12-24T01:30:00Z"); // 8:30 PM on Wednesday the 23rd in New York, 5:30 PM in Los Angeles

test("E-1883: a phone number says which clock is likely", () => {
  const cases: [string, string | undefined][] = [
    ["+12125550100", "America/New_York"], ["+13125550100", "America/Chicago"], ["+13035550100", "America/Denver"], ["+16025550100", "America/Phoenix"], ["+14155550100", "America/Los_Angeles"], ["+13105550100", "America/Los_Angeles"], ["+12085550100", "America/Denver"], ["+18085550100", "Pacific/Honolulu"], ["+19075550100", "America/Anchorage"],
    ["+14165550100", "America/New_York"], ["+16045550100", "America/Vancouver"], ["+14035550100", "America/Edmonton"], ["+17875550100", "America/Puerto_Rico"], ["+18765550100", "America/Jamaica"],
    ["+19995550100", "America/New_York"], // an area code newer than the list
    // Only how the number starts: a whole number from there could be somebody's.
    ["+44", "Europe/London"], ["+49", "Europe/Paris"], ["+33", "Europe/Paris"], ["+972", "Asia/Jerusalem"], ["+91", "Asia/Calcutta"], ["+81", "Asia/Tokyo"], ["+61", "Australia/Sydney"], ["+64", "Pacific/Auckland"],
    ["+52", "America/Mexico_City"], ["+55", "America/Sao_Paulo"], ["+79", "Europe/Moscow"], ["+77", "Asia/Karachi"], ["+234", "Africa/Lagos"], ["+86", "Asia/Shanghai"],
    ["+999", undefined], ["", undefined],
  ];
  for (const [start, zone] of cases) assert.equal(zoneOfPhone(start && start.padEnd(12, "0")), zone, start);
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

test("E-1884: where the day is known or likely, nothing a model reads names another one", async (t) => {
  // Seen live at 8 PM in New York: "That's 19 days from today, Thursday, Dec 24". It was the 23rd; the prompt began with London's time.
  for (const line of [clockLine(EVENING, "America/New_York"), clockLine(EVENING, undefined, "America/New_York")]) {
    assert.match(line, /Wed, Dec 23, 8:30 PM EST/);
    assert.match(line, /2026-12-23T20:30:00-05:00/, "the way a tool takes it");
    assert.doesNotMatch(line, /2026-12-24|Dec 24|UTC/, line);
  }
  assert.match(clockLine(EVENING, undefined), /2026-12-24T01:30:00\.000Z \(UTC, a Thursday\)/, "nothing better is known");
  const results = "<html><div><a rel=\"nofollow\" class=\"result__a\" href=\"https://one.example/party\">New Year party in Salem</a><a class=\"result__snippet\" href=\"https://one.example/party\">New Year party in Salem at the harbor.</a></div></html>";
  for (const zone of ["America/New_York", undefined]) {
    const s = await setup(t, (r) => {
      if (r.messages.some((m) => /Do it now\.|Do step/.test(m.text))) return { text: "Found it: the harbor party." };
      return r.messages.at(-1)!.role === "tool" ? { text: "There is one at the harbor." } : /in the background/.test(r.messages.at(-1)!.text) ? { tools: [["start_job", { goal: "Find a New Year party in Salem", steps: ["Search for New Year parties in Salem", "Write down the best one"] }]] } : { tools: [["web_search", { query: "New Year party Salem" }]] };
    }, { web: (async () => new Response(results, { headers: { "content-type": "text/html" } })) as typeof fetch });
    s.clock.ahead = EVENING - Date.now();
    const account = await s.pair(alice), from = s.asked.length;
    if (zone) s.platform.state.set(account, "zone", zone);
    await s.say(alice, "search the web for a new year party in salem");
    assert.match(s.asked.at(-1)!.messages.at(-1)!.text, /one\.example\/party[\s\S]*Snippets are leads/);
    await s.say(alice, "research new year parties in salem in the background");
    await until(() => { void s.line.imessageOs.kick(); return s.asked.some((r) => r.messages.some((m) => /Do it now\.|Do step/.test(m.text))); }, "the job");
    const read = s.asked.slice(from).map((r) => [r.system, ...r.messages.map((m) => m.text)].join("\n"));
    assert.ok(read.every((x) => /Wed, Dec 23/.test(x)));
    assert.deepEqual(read.flatMap((x) => x.match(/.{0,60}(?:2026-12-24|Dec(?:ember)? 24|\bUTC\b).{0,20}/g) ?? []), []);
  }
});

test("E-1883: a kept message is not answered in the middle of the night they probably have", async (t) => {
  const s = await setup(t, () => ({ text: "ok" })), hour = 3_600_000;
  s.clock.ahead = Date.parse("2026-12-24T08:00:00Z") - Date.now(); // 3 AM in Washington, broad day in Berlin
  const account = await s.pair(alice), now = s.now();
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
