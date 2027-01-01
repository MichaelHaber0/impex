// Coding jobs without a limit on how many, side by side, each until it is done (ADR-0543, owner 2027-01-01: "Give IMPEX unlimited
// coding jobs where its non stop working"). Scripted models; the real store, worker and tools.
import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import { isCodingJob } from "../../src/goals/full.ts";
import { claimOf, goalsAtOnce, mustTakeTurns, placesIn } from "../../src/goals/side-by-side.ts";
import { addGoal } from "../../src/goals/tools.ts";
import { runGoals } from "../../src/goals/worker.ts";
import { manageAction } from "../../src/manage.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const signal = new AbortController().signal;
const THINGS = ["invoice app", "chess game", "weather dashboard", "recipe website", "budget program", "photo gallery page", "habit tracker app", "quiz game"];

test("E-3050: he gives eight coding jobs with /goal and every one is taken", async () => {
  const { app } = testApp({});
  const session = app.orchestrator.createSession();
  for (const t of THINGS) assert.match((await app.orchestrator.handle(session, `/goal Build a ${t} with its own tests`, { signal })).text, /^Goal started/);
  assert.equal(app.goals.list().filter((g) => g.status === "active" && g.full).length, THINGS.length);
  app.close();
});

test("E-3050: goals begun after outside text, or that are not his own idea, stay at five", async () => {
  const { app } = testApp({});
  const add = (i: number, outside: boolean, notHis = false) => addGoal(app.goals, { title: THINGS[i]!, objective: `Build a ${THINGS[i]} from the ground up`, maxRounds: 5, ...(outside ? { outside: true } : {}) }, notHis);
  for (let i = 0; i < 5; i++) add(i, false);
  assert.throws(() => add(5, true), /Five goals are already running/);
  assert.throws(() => add(5, false, true), /Five goals are already running/);
  assert.match(add(5, false), /^Started goal/);
  const over = (full: boolean) => manageAction(app, { kind: "goal", action: "add", title: full ? THINGS[6]! : THINGS[7]!, prompt: `Build a ${full ? THINGS[6] : THINGS[7]} from the ground up`, ...(full ? { full: true } : {}) } as never);
  assert.match(JSON.stringify((await over(false)).data), /Five goals/, "from the PC, and not marked as his until-done job");
  assert.match(JSON.stringify((await over(true)).data), /Started goal/);
  app.close();
});

const start = (input: Record<string, unknown>): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id: "c1", name: "start_goal", input }] } as FakeStep);
async function begun(said: string, input: Record<string, unknown> = {}) {
  const { app } = testApp({ gemini: [start({ title: "The job", objective: said, ...input }), { reply: "Started." }] });
  await app.orchestrator.handle(app.orchestrator.createSession(), said, { signal, approve: async () => true });
  const g = app.goals.list()[0];
  app.close();
  return g;
}

test("E-3051: a coding job he gives for the background goes on until it is done; one with an end, or of another kind, keeps its end", async () => {
  assert.equal((await begun("Work in the background: build a habit tracker app with tests"))?.full, true);
  const ended = await begun("Work in the background: build a habit tracker app with tests, four hours at most", { max_hours: 4 });
  assert.ok(ended); assert.ok(!ended.full);
  const other = await begun("Work in the background: research the best espresso machines");
  assert.ok(other); assert.ok(!other.full);
  for (const s of ["fix the bug in my checkout", "refactor the parser", "make me a landing page", "write a python script that renames photos", "Fix the login error in my shop", "Create a notes app", "Make a budget app", "Build me a list app", "Create an email app", "Build a sales dashboard", "Build a review website for restaurants"]) assert.ok(isCodingJob(s), s);
  for (const s of ["research espresso machines", "write a letter to my landlord", "find the promo code for the shoe shop", "Write a report about the best mobile apps", "Make a list of websites that sell shoes", "create a plan to improve sales on my website", "Email Bob about the github invoice", "Write a blog post about software", "python care guide for my pet", "make a schedule of games", undefined]) assert.ok(!isCodingJob(s), String(s));
});

test("E-3052: as many side by side as the computer's memory carries", () => {
  const gb = 1024 ** 3;
  assert.deepEqual([1, 4, 7.7, 15.7, 64].map((n) => goalsAtOnce(n * gb)), [1, 1, 2, 3, 3]);
});

const claim = (objective: string, did?: unknown) => claimOf({ title: "A job", objective, ...(did ? { did } : {}) } as never);
const samePlace = (a: string, b: string) => mustTakeTurns(claim(a), claim(b));

test("E-3052: which goals are about the same place", () => {
  assert.ok(samePlace("Fix the tests in C:\\Work\\shop", "Add a cart to c:/work/shop/src."));
  assert.ok(samePlace("Repair https://github.com/a/shop.git", "Docs for www.github.com/A/shop"));
  assert.ok(samePlace("Repair git@github.com:a/shop.git", "Docs for github.com/a/shop"));
  assert.ok(samePlace("Improve your own code", "Fix the bug in IMPEX"));
  assert.ok(samePlace(`Fix ${os.homedir()}/work/app`, "Add a page to ~/work/app"));
  assert.ok(samePlace('Fix "C:\\Users\\me\\My App"', 'Test "C:\\Users\\me\\My App\\web"'));
  assert.ok(!samePlace('Fix "C:\\Users\\me\\My App"', 'Fix "C:\\Users\\me\\My Site"'));
  assert.ok(!samePlace("Fix C:\\Work\\shop", "Fix C:\\Work\\shop2"));
  assert.ok(!samePlace("Fix ~/one/app", "Fix ~/two/app"));
  for (const [a, b] of [["a site with /api and /about", "a shop with /api/users and /about"], ["./src/index.ts of the game", "./src/index.ts of the shop"], ["save in /tmp/x", "save in /tmp"]] as const) assert.ok(!samePlace(a, b), a);
  assert.deepEqual(placesIn("Build a to-do app, 24/7 and/or weekly, 1/2 width"), []);
  const t0 = Date.now(); placesIn(`c:/a/${")".repeat(12_000)}x `.repeat(3)); assert.ok(Date.now() - t0 < 500);
});

test("E-3052: when IMPEX chose how many, only coding jobs run beside each other or beside one other goal", () => {
  const app = claim("Build a chess game"), site = claim("Build a website for a bakery"), a = claim("Order the photos on my desktop"), b = claim("Research espresso machines");
  assert.ok(!mustTakeTurns(app, site, true)); assert.ok(!mustTakeTurns(app, a, true));
  assert.ok(mustTakeTurns(a, b, true)); assert.ok(!mustTakeTurns(a, b), "he set the number himself");
});

/** Runs the worker until `calls` sessions began; says which goals were inside a session at the same moment. */
async function together(objectives: string[], atOnce: number | undefined, calls: number, restMs = 60_000) {
  let inside = 0, most = 0, seen = 0;
  const order: string[] = [];
  const { app } = testApp({});
  const handle = app.orchestrator.handle.bind(app.orchestrator);
  app.orchestrator.handle = (async (...a: Parameters<typeof handle>) => {
    seen++; inside++; order.push(objectives.find((o) => String(a[1]).includes(o)) ?? "?"); most = Math.max(most, inside);
    await new Promise((r) => setTimeout(r, 60));
    inside--;
    return handle(...a);
  }) as typeof app.orchestrator.handle;
  objectives.forEach((objective, i) => app.goals.add({ title: THINGS[i]!, objective, maxRounds: 3 }));
  const ac = new AbortController(), t0 = Date.now();
  const worker = runGoals(app, { signal: ac.signal, everyMs: 10, restMs, ...(atOnce ? { atOnce } : {}) });
  while (seen < calls && Date.now() - t0 < 8000) await new Promise((r) => setTimeout(r, 10));
  ac.abort();
  await worker;
  app.close();
  return { most, seen, order };
}

test("E-3052: three jobs work at the same moment, the fourth when one of them ends", async () => {
  const r = await together(THINGS.slice(0, 4).map((t) => `Build a ${t} from the ground up`), 3, 4);
  assert.equal(r.most, 3); assert.ok(r.seen >= 4);
});

test("E-3052: two jobs on the same folder take turns", async () => {
  const r = await together(["Fix the failing tests in /srv/shop", "Add a cart page to /srv/shop/web"], 3, 2);
  assert.equal(r.most, 1); assert.ok(r.seen >= 2);
});

test("E-3052: a job on the whole folder gets its turn between jobs on parts of it", async () => {
  const whole = "Fix the tests of /srv/shop";
  const r = await together(["Fix the bugs in /srv/shop/web", "Fix the bugs in /srv/shop/api", whole], 2, 9, 1);
  assert.ok(r.order.slice(0, 4).includes(whole), r.order.join(" | "));
});
