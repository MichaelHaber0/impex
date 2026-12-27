// The time somewhere else (E-1850): asked for the time in Sydney, a free model added eleven hours wrong and said 11:06 PM at
// 9:06 PM. On the public number the clocks are read by a tool. Mocked: the moment is fixed; no model and no network.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolSpec } from "../../src/models/types.ts";
import { worldClock } from "../../src/public/clock.ts";
import { offerTools } from "../../src/public/tool-offer.ts";
import type { ToolContext } from "../../src/tools/registry.ts";

const now = Date.parse("2026-12-24T10:06:40Z");
const ctx = {} as ToolContext;
const ask = async (i: { zones: string[]; at?: string }, zone?: string) => String(await worldClock({ now: () => now, zone: () => zone }).run(i, ctx));

test("the time in another place, beside the user's own and the difference", async () => {
  assert.equal(await ask({ zones: ["Australia/Sydney"] }, "America/New_York"),
    "Sydney: Thu, Dec 24, 9:06 PM GMT+11, 16 hours ahead of the user\nThe user (New York): Thu, Dec 24, 5:06 AM EST");
  assert.equal(await ask({ zones: ["Asia/Kolkata", "America/Los_Angeles"] }, "Europe/London"),
    "Kolkata: Thu, Dec 24, 3:36 PM GMT+5:30, 5 hours 30 minutes ahead of the user\nLos Angeles: Thu, Dec 24, 2:06 AM PST, 8 hours behind the user\nThe user (London): Thu, Dec 24, 10:06 AM GMT");
  assert.equal(await ask({ zones: ["America/New_York"] }, "America/New_York"), "New York: Thu, Dec 24, 5:06 AM EST, the user's own time");
  assert.equal(await ask({ zones: ["Asia/Tokyo"] }), "Tokyo: Thu, Dec 24, 7:06 PM GMT+9");
});

test("a clock time in the first place is read in the others, also over a change of summer time", async () => {
  assert.equal(await ask({ zones: ["America/Los_Angeles", "Europe/London"], at: "2027-03-20T15:00" }),
    "Los Angeles: Sat, Mar 20, 3:00 PM PDT\nLondon: Sat, Mar 20, 10:00 PM GMT, 7 hours ahead of Los Angeles");
});

test("a place that is no zone name is said with what to give instead", async () => {
  await assert.rejects(async () => ask({ zones: ["Moon/Base One"] }), /IANA/);
  await assert.rejects(async () => ask({ zones: ["Asia/Tokyo"], at: "tomorrow at 9" }), /is not a date and time/);
});

test("the clock tool goes with questions about the time elsewhere, and not with others", () => {
  const all = ["web_search", "world_clock"].map((name) => ({ name, description: "", inputSchema: {} }) as unknown as ToolSpec);
  const shown = (t: string) => offerTools(all, t).some((s) => s.name === "world_clock");
  const yes = ["what time is it in sydney", "whats the time in tokyo rn", "what time is it", "time difference between nyc and london", "is it late in japan now", "if its 3pm in la what time is it in paris", "how many hours ahead is dubai", "call with berlin at 9am their time, what time is that for me",
    "is my friend in seoul awake now", "convert 5pm est to ist"];
  const no = ["what time does the store close", "how much time do i need for rome", "remind me at 5pm", "whats the weather in tokyo", "set a timer", "last time i was in paris", "write a poem about time"];
  assert.deepEqual(yes.filter((t) => !shown(t)), []);
  assert.deepEqual(no.filter(shown), []);
});
