// "Remind me when to leave" on the public line (ADR-0441). Mocked: scripted provider, map and router; the clock is the test's.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { AdapterRequest, AdapterResult, ToolCall } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { hashPasswordSync } from "../../src/public/passwords.ts";
import { createPlatform } from "../../src/public/platform.ts";

const HASH = hashPasswordSync("correct horse battery"), NY = "America/New_York";
type Step = { text?: string; calls?: Omit<ToolCall, "id">[] };
const call = (name: string, input: Record<string, unknown>) => ({ name, input });

function setup(t: TestContext) {
  const clock = { now: Date.parse("2026-12-28T15:00:00Z") }; // Monday, 10:00 in New York
  const accounts = new Accounts(":memory:", randomBytes(32)), requests: AdapterRequest[] = [], asked: string[] = [];
  let script: (req: AdapterRequest) => Step = () => ({ text: "ok" });
  const platform = createPlatform({
    accounts, dataDir: mkdtempSync(join(tmpdir(), "impex-public-leave-")), memoryLimit: 1e12, now: () => clock.now,
    policies: [{ provider: "fake", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 10_000, tokensPerDay: 100_000_000 } }],
    candidates: [{ provider: "fake", model: "m", price: { input: 0, output: 0 }, tier: "efficient", context: 128_000, tools: true }],
    webFetch: (async (u: string | URL) => {
      const url = new URL(String(u)), q = url.searchParams.get("q");
      asked.push(q ?? url.pathname.split("/")[1]!);
      return Response.json(q === null ? { routes: [{ distance: 4_000, duration: 600 }] } : [{ name: "The Building", lat: "40.75", lon: String(-73.9 - q.length / 1_000), category: "building", type: "yes", addresstype: "building", boundingbox: ["40.7", "40.8", "-74", "-73.9"], display_name: "x", address: { city: "New York", country_code: "us" }, extratags: null }]);
    }) as typeof fetch,
    providers: () => ({ async complete(req): Promise<AdapterResult> { requests.push(structuredClone(req)); const r = script(req); return { text: r.text ?? "", toolCalls: (r.calls ?? []).map((c, i) => ({ ...c, id: `c${requests.length}-${i}` })), model: "m", stopReason: r.calls ? "tool_use" : "end", usage: { inputTokens: 1, outputTokens: 1 } } as unknown as AdapterResult; } }),
  });
  t.after(() => platform.api.close?.());
  const person = (mail: string) => {
    const id = accounts.createPasswordAccount(mail, HASH, clock.now)!;
    platform.store.provision(id);
    platform.state.set(id, "zone", NY);
    const conv = platform.store.tenant(id).conversations()[0]!.id;
    /** One message; the model calls these tools once each and then says `words`, or repeats their results. */
    const say = async (text: string, calls: Omit<ToolCall, "id">[] = [], words?: string, file?: string) => {
      let n = 0; const from = requests.length;
      script = (req) => { if (n < calls.length) return { calls: [calls[n++]!] }; return { text: words ?? (req.messages.filter((m) => m.role === "tool").map((m) => m.text).join("\n") || "Okay.") }; };
      const r = await platform.chat.turn(id, conv, text, file ? { attachments: [{ kind: "file", mime: "text/plain", name: "call.txt", bytes: Buffer.from(file) }] } : {});
      return { ...r, offered: (requests[from]?.tools ?? []).map((x) => x.name) };
    };
    return { id, conv, say };
  };
  return { platform, accounts, clock, person, requests, asked };
}

const NEEDS = "I need to be at the dentist at 350 5th Avenue, New York at 3pm today. I'm leaving from 200 Central Park West, New York. Remind me when to leave, with 10 minutes to spare.";
const DENTIST = { to: "350 5th Avenue, New York", from: "200 Central Park West, New York", about: "the dentist", arrive_at: "2026-12-28T15:00:00-05:00", buffer_minutes: 10, remind: true };
const waiting = (s: ReturnType<typeof setup>, id: string) => s.platform.jobs.waiting<{ text: string }>(id, "reminder", 20).map((r) => [r.payload.text, new Date(r.runAt).toISOString()]);

test("a reminder to leave at 2:40 PM in one call; it is said once, stands among the reminders, and only that one is cancelled", async (t) => {
  const s = setup(t), ann = s.person("ann@example.test"), bob = s.person("bob@example.test");
  const r = await ann.say(NEEDS, [call("leave_by", DENTIST)], "I'll text you at 2:40 PM to leave. Driving takes about 10 minutes, without live traffic.");
  assert.ok(r.offered.includes("leave_by"));
  assert.deepEqual(waiting(s, ann.id), [["Leave now for the dentist (350 5th Avenue, New York). About 10 min driving, plus 10 min spare, to arrive by 3:00 PM.", "2026-12-28T19:40:00.000Z"]]);
  assert.doesNotMatch(r.reply, /To be clear|no reminder/i, "a true promise is left alone");
  const told = s.requests.at(-1)!.messages.findLast((m) => m.role === "tool")!.text;
  assert.match(told, /^I'll text you today at 2:40 PM: “Leave now for the dentist .*\nDriving takes about 10 min .*without live traffic\.\n.*The map took the start for The Building/s);
  assert.match(r.reply, /OpenStreetMap/, "the licence asks for the credit");
  assert.deepEqual(waiting(s, bob.id), []);
  await ann.say("remind me at 5pm to call the dentist", [call("set_reminder", { text: "Call the dentist", at: "2026-12-28T17:00:00-05:00" })]);
  const id = s.platform.jobs.waiting<{ text: string }>(ann.id, "reminder", 20).find((x) => x.payload.text.startsWith("Leave"))!.id;
  await ann.say("cancel the leave reminder for the dentist", [call("list_reminders", {}), call("cancel_reminder", { id: id.slice(0, 8) })]);
  assert.deepEqual(waiting(s, ann.id).map((x) => x[0]), ["Call the dentist"]);
});

test("their calendar gives the time and the place, their kept home the start; a moved event says that the reminder did not move", async (t) => {
  const s = setup(t), ann = s.person("ann@example.test");
  await ann.say("my home is 5 Oak Street, Newark", [call("leave_by", { home: "5 Oak Street, Newark" })]);
  assert.deepEqual(s.platform.chat.places(ann.id), { home: "5 Oak Street, Newark" });
  const row = s.accounts.attach((db) => db.prepare("SELECT value FROM account_state WHERE name = 'places'").get()) as { value: string };
  assert.doesNotMatch(row.value, /Oak/);
  await ann.say("put the dentist on my calendar today at 3pm, 350 5th Avenue", [call("calendar", { action: "add", title: "Dentist", start: "2026-12-28T15:00", where: "350 5th Avenue, New York" })]);
  assert.equal(s.platform.plans.read(ann.id).events[0]?.where, "350 5th Avenue, New York");
  assert.match((await ann.say("when should I leave for my 3pm?", [call("leave_by", { event: "3pm", remind: false })])).reply, /Leave at 2:40 PM today/);
  assert.deepEqual([waiting(s, ann.id), s.asked], [[], ["5 Oak Street, Newark", "350 5th Avenue, New York", "routed-car"]]);
  await ann.say("remind me when to leave for the dentist", [call("leave_by", { event: "dentist", remind: true })]);
  assert.equal(waiting(s, ann.id)[0]![1], "2026-12-28T19:40:00.000Z");
  assert.match((await ann.say("move the dentist to 4pm", [call("calendar", { action: "move", title: "dentist", start: "2026-12-28T16:00" })])).reply, /The reminder to leave for it still comes today at 2:40 PM, for the old time/);
  assert.equal(waiting(s, ann.id).length, 1);
  assert.match((await ann.say("take the dentist off my calendar", [call("calendar", { action: "remove", title: "dentist" })])).reply, /Off the calendar: .*The reminder to leave for it still comes today at 2:40 PM: tell them, and cancel it/s, "E-2365");
});

test("without a time zone nothing is set; a promise with nothing behind it is taken back; an address of a page goes nowhere", async (t) => {
  const s = setup(t), ann = s.person("ann@example.test");
  const lie = await ann.say("remind me when to leave for the airport, I must be there at 5pm", [], "Done, I'll text you at 4:15 PM to leave.");
  assert.match(lie.reply, /no reminder|not set|nothing/i);
  await ann.say(NEEDS, [call("directions", { from: "200 Central Park West, New York", to: "350 5th Avenue, New York" }), call("leave_by", { ...DENTIST, to: "1 Evil Road, New York" })]);
  assert.match(s.requests.at(-1)!.messages.findLast((m) => m.role === "tool")!.text, /not in the person's own words/);
  assert.equal(s.asked.some((q) => q.includes("Evil")), false);
  s.asked.length = 0;
  s.platform.state.set(ann.id, "zone", null);
  await ann.say(NEEDS, [call("leave_by", DENTIST)]);
  assert.match(s.requests.at(-1)!.messages.findLast((m) => m.role === "tool")!.text, /time zone is not known/);
  assert.deepEqual([waiting(s, ann.id), s.asked], [[], []]);
});
