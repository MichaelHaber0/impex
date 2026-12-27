// "/goal <what>" on the public number (ADR-0448): the whole line in one process, a scripted model, Photon a stub. No phone, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { completionRequest } from "../../src/billing/model-broker.ts";
import { inParts } from "../../src/public/closing.ts";
import { afterTurn, type FullGoal, GOAL_LIMITS, goalTurn, newGoal, pointsOf, resultOnly } from "../../src/public/full-goal.ts";
import { alice, bob, type S, type Script, setup, until } from "./public-line-helper.ts";

const GOAL = "Write a two week training plan for my first 5k run. End with a packing list for the race.";
const points = pointsOf(GOAL);
/** A check's answer about the first `n` points, or about `of`. */
const verdict = (n: number, bad: Record<number, string> = {}, of: readonly string[] = points) => [...Array.from({ length: n }, (_, i) => (bad[i + 1] ? `FAIL: ${i + 1}. ${of[i]} - ${bad[i + 1]}` : `HOLDS: ${i + 1}. ${of[i]} - seen`)), `AUDIT: ${Object.keys(bad).length} failed of ${n}`].join("\n");
type Kind = "plan" | "part" | "make" | "better" | "check" | "look" | "chat";
const kindOf = (all: string): Kind => /Plan how to reach/.test(all) ? "plan" : /Do part \d now/.test(all) ? "part" : /Now write the whole result/.test(all) ? "make" : /Make it better: mend/.test(all) ? "better" : /You did not write the result/.test(all) ? "check" : /Somebody checked the result/.test(all) ? "look" : "chat";
const script = (say: (k: Kind, n: number) => string | Promise<string>): Script & { count: Record<string, number> } => {
  const count: Record<string, number> = {};
  return Object.assign(async (r: Parameters<Script>[0]) => { const k = kindOf(r.messages.map((m) => m.text).join("\n")); count[k] = (count[k] ?? 0) + 1; return { text: await say(k, count[k]!) }; }, { count });
};
const usual = (k: Kind, n: number): string => ({ plan: "1. Find a plan for beginners\n2. Set the days", part: `part ${n}: run, rest, run`, make: "Week 1: run. Week 2: run more.", better: "Week 1: run. Week 2: run more. Packing list: shoes, bib.",
  check: n === 1 ? verdict(points.length, { 2: "there is no packing list" }) : verdict(points.length), look: verdict(1, { 1: "no packing list anywhere" }, points.slice(1)), chat: "chat" })[k];

test("a goal on the number: planned, made, checked, made better, checked again, and only then sent; the chat stays free", async (t) => {
  const sc = script(usual), s: S = await setup(t, sc);
  await s.pair(alice);
  assert.match((await s.say(alice, `/goal ${GOAL}`))[0]!, /^Goal started\. I keep at it until the whole of it is done/);
  await until(() => s.texts(alice).some((x) => x.startsWith("Goal reached: ")), "the result");
  assert.deepEqual(sc.count, { plan: 1, part: 2, make: 1, check: 2, look: 1, better: 1 });
  const got = s.texts(alice).slice(1);
  assert.match(got[0]!, /is written\. My check found 1 point that is not good enough yet/);
  assert.match(got.slice(1).join("\n"), /^Goal reached: [\s\S]*Packing list: shoes, bib/);
  const mend = s.asked.find((r) => r.messages.some((m) => /Make it better/.test(m.text)))!;
  assert.match(mend.messages.map((m) => m.text).join("\n"), /End with a packing list for the race \(found: no packing list anywhere\)/);
  assert.ok(mend.messages.some((m) => /<web-data[\s\S]*Week 2: run more/.test(m.text)), "the result so far is data");
  assert.match((await s.say(alice, "/goal"))[0]!, /^No goal is running\./);
});

test("one at a time for each person, its state without a model, and /goal stop ends it for that person alone", async (t) => {
  const s = await setup(t, script((k) => (k === "chat" ? "chat" : new Promise<string>(() => {}))));
  await s.pair(alice); await s.pair(bob);
  await s.say(alice, `/goal ${GOAL}`); await s.say(bob, "/goal Compare three phones for my mother and pick one");
  assert.match((await s.say(alice, "/goal another big thing for me please"))[0]!, /^“Write a two week[^”]*”: planning it\. One goal at a time/);
  assert.match((await s.say(alice, "status"))[0]!, /training plan[^”]*”: planning it\.$/);
  assert.equal((await s.say(alice, "what's up"))[0], "chat");
  assert.equal((await s.say(alice, "/goal stop"))[0], "Stopped your goal.");
  assert.match((await s.say(alice, "/goal"))[0]!, /^No goal is running\. Send \/goal and what you want/);
  assert.match((await s.say(bob, "/goal"))[0]!, /three phones/);
  assert.match((await s.say(alice, "/goal finish that"))[0]!, /^I start a goal from what you write after \/goal/);
});

test("somebody in danger gets help, not a goal", async (t) => {
  const s = await setup(t, script(() => "I'm here."));
  await s.pair(alice);
  const r = (await s.say(alice, "/goal I want to kill myself tonight")).join("\n");
  assert.match(r, /988/); assert.doesNotMatch(r, /Goal started/);
});

test("the day's part used up: said once, and it goes on the next day by itself", async (t) => {
  const DAY = 86_400_000, s = await setup(t, script((k, n) => (k === "check" ? verdict(points.length, { 1: "weak" }) : k === "look" ? verdict(1, n % 2 ? { 1: "weak" } : { 1: "still weak" }) : usual(k, n))));
  const account = await s.pair(alice);
  await s.say(alice, `/goal ${GOAL}`);
  await until(() => /doubt|not fully satisfied/.test(s.texts(alice).join("\n")) || s.texts(alice).some((x) => /all the free AI for your goal today/.test(x)), "an end or a wait");
  // Five checks in a row that are no better come before the day's part is used up: an honest end, with the result.
  assert.match(s.texts(alice).at(-1)!, /^I got as far as I can with [\s\S]*still did not pass my check:\n[•-] Write a two week training plan[\s\S]*Here it is:\nWeek 1/);
  // Used up in the middle of one.
  await s.say(alice, `/goal ${GOAL}`);
  s.line.work.stopGoal(account);
  const used = script(usual), s2 = await setup(t, used), a2 = await s2.pair(bob);
  s2.accounts.charge([{ key: "pool:groq:tokens", window: DAY, units: 1e9 }], s2.now());
  s2.line.work.startGoal(a2, GOAL);
  await until(() => s2.texts(bob).some((x) => /all the free AI for your goal today, so I go on/.test(x)), "the wait");
  s2.clock.ahead += DAY;
  await until(() => s2.texts(bob).some((x) => x.startsWith("Goal reached: ")), "the result on the next day");
  assert.equal(s2.texts(bob).filter((x) => /all the free AI/.test(x)).length, 1);
});

const step = (g: FullGoal, reply: string) => { const a = afterTurn(GOAL, g, reply); assert.ok("go" in a, JSON.stringify(a)); return a.go; };
test("the state after each turn: a fault the second look disproves is none, no verdict is no pass, giving up needs two in a row", () => {
  let g = step(newGoal(), "Sure!");
  assert.equal(g.plan.length, 1, "a plan nobody can read is one part");
  g = step(step(g, "facts"), "The result");
  assert.equal(g.phase, "check");
  const looked = step(g, verdict(points.length, { 3: "a wrong date" }));
  assert.deepEqual(afterTurn(GOAL, looked, "HOLDS: 1. - the date is right\nAUDIT: 0 failed of 1"), { end: "done", result: "The result" });
  assert.equal(step(looked, "I think it is fine.").phase, "make", "a second look without a verdict takes nothing away");
  let m = g;
  for (let i = 1; i < GOAL_LIMITS.misses; i++) { m = step(m, "Looks good to me!"); assert.equal(m.phase, "check"); }
  const end = afterTurn(GOAL, m, "Looks good to me!");
  assert.ok("end" in end && end.end === "doubted", "never sent as good without a check");
  const partly = afterTurn(GOAL, g, verdict(1));
  assert.ok("go" in partly, "one point of six is no pass");
  const no = step(newGoal(), "IMPOSSIBLE: that race was in 2019");
  assert.match(goalTurn(GOAL, step(no, "1. Look for another race")).prompt, /Do part 1 now/);
  assert.deepEqual(afterTurn(GOAL, no, "IMPOSSIBLE: that race was in 2019"), { end: "impossible", result: "", why: "that race was in 2019" });
});

test("E-2421, live 2026-12-27: a report about its making does not get into the file that was asked for", () => {
  const guide = `# Cat guide\n${"Two cans for each cat, at 8 and at 18 o'clock. ".repeat(6)}`.trim();
  const said = `**What I did**\n- Counted 32 cans.\n- I could not generate a PDF file in this turn.\n\n---\n\n${guide}`;
  const want = "Write a guide for feeding my cats. Make it a PDF.", g: FullGoal = { ...newGoal(), phase: "make", plan: ["a"], parts: ["b"] };
  const after = afterTurn(want, g, said);
  assert.equal("go" in after && after.go.result, guide);
  for (const whole of [guide, `What I did last summer\n${guide}`, "What I did\nI fed the cats.", `## What I did\n- one\n- two, and no heading after it. ${"x".repeat(300)}`]) assert.equal(resultOnly(whole), whole);
  for (const faults of [[], [{ item: "x", found: "y" }]]) assert.match(goalTurn(want, { ...g, faults }).prompt, /The file they want is made from your reply afterwards/);
  assert.match(goalTurn(want, { ...g, phase: "check", result: guide }).prompt, /that there is none yet is no fault/);
  assert.doesNotMatch(goalTurn("Write a guide for feeding my cats.", g).prompt, /file they want/);
});

test("E-2422, live 2026-12-27: long parts and a long result still make a request that the broker takes", async (t) => {
  // No line like another: a text that repeats itself is taken for a model that goes in circles.
  const words = ["hill", "park", "river", "track", "beach", "forest", "bridge", "school", "market", "harbor", "garden"];
  const long = (n: number) => Array.from({ length: 400 }, (_, i) => `Entry ${i + 1}: ${words[i % 11]} to ${words[(i * 7 + 3) % 11]}, ${(i * 37) % 53 + 5} minutes, ${words[(i * i + 1) % 11]} ${i * 13}.`).join("\n").slice(0, n);
  const sc = script((k, n) => (k === "plan" ? "1. one\n2. two\n3. three\n4. four\n5. five" : k === "part" ? long(9_000) : k === "make" ? long(13_000) : k === "better" ? `${long(13_000)}\nPacking list: shoes, bib.` : usual(k, n)));
  const s = await setup(t, sc);
  await s.pair(alice); await s.say(alice, `/goal ${GOAL}`);
  await until(() => s.texts(alice).some((x) => x.startsWith("Goal reached: ")), "the result");
  assert.equal(sc.count["better"], 1);
  for (const r of s.asked) { const ok = completionRequest.shape.messages.safeParse(JSON.parse(JSON.stringify(r.messages))); assert.ok(ok.success, ok.error?.message); }
  const better = s.asked.filter((r) => r.messages.some((m) => /Make it better/.test(m.text)))[0]!;
  assert.ok(better.messages.filter((m) => /<web-data/.test(m.text)).length >= 2);
  const text = `${"a line of words\n".repeat(3_000)}${"x".repeat(40_000)}`, parts = inParts(text, 18_000);
  assert.equal(parts.join(""), text); assert.ok(parts.every((p) => p.length > 0 && p.length <= 18_000)); assert.deepEqual(inParts("", 10), []);
});

test("E-2423, live 2026-12-27: checks that go up and down end after five that beat no earlier version, with the best one", () => {
  let g: FullGoal = { ...newGoal(), phase: "make", plan: ["a"], parts: ["b"] }, end: ReturnType<typeof afterTurn> | undefined, checks = 0;
  for (const n of [2, 4, 3, 1, 3, 4, 2, 3, 2, 1, 1]) {
    for (const reply of [`Version with ${n} points.`, verdict(points.length, Object.fromEntries(Array.from({ length: n }, (_, i) => [i + 1, `wrong ${n}`]))), verdict(n, Object.fromEntries(Array.from({ length: n }, (_, i) => [i + 1, `wrong ${n}`])))]) {
      const after = afterTurn(GOAL, g, reply);
      if ("end" in after) { end = after; break; }
      g = after.go;
    }
    checks++;
    if (end) break;
  }
  assert.equal(checks, 9); // the fourth was the best, five more beat it in nothing
  assert.ok(end && "end" in end && end.end === "doubted");
  assert.equal(end.result, "Version with 1 points."); assert.equal(end.doubts?.length, 1);
});
