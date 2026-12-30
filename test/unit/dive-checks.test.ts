// What a step did is seen, not believed (ADR-0482).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createChecks } from "../../src/dive/checks.ts";
import type { Step } from "../../src/dive/actions.ts";

/** A screen whose picture is whatever `draw` says; time passes only with sleep. */
function world(draw: (at: number, x: number, y: number) => number) {
  let at = 0;
  const checks = createChecks({ shot: async (w, h) => ({ w, h, d: Uint8Array.from({ length: w * h }, (_, i) => draw(at, i % w, Math.floor(i / w))) }), sleep: async (ms) => void (at += ms === 1500 ? 0 : ms) });
  return { checks, at: () => at };
}
const step = (s: object) => s as Step;

test("a click that changes nothing and a page that does not move are said, one that works is not", async () => {
  let shown = 10;
  const { checks } = world(() => shown);
  const click = step({ do: "click", x: 500, y: 500 }), down = step({ do: "scroll", amount: 4 });
  await checks.before(click);
  assert.match((await checks.after(click)).say!, /Nothing on the screen is different/);
  await checks.before(click); shown = 90;
  assert.equal((await checks.after(click)).say, undefined);
  await checks.before(down);
  assert.match((await checks.after(down)).say!, /did not move: this is its end, or another part/);
});

test("the same step on the same picture ends after three times; a counter that goes up does not", async () => {
  let open = false, n = 0;
  const menu = world(() => (open ? 200 : 20)), toggle = step({ do: "click", x: 40, y: 40, target: "Menu" });
  const seen: Array<string | undefined> = [];
  for (let i = 0; i < 12; i++) { const why = await menu.checks.before(toggle); seen.push(why); if (why) break; open = !open; await menu.checks.after(toggle); }
  assert.match(seen.at(-1)!, /leads nowhere/);
  assert.ok(seen.length >= 6 && seen.length <= 8, `after ${seen.length}`);
  menu.checks.forget();
  assert.equal(await menu.checks.before(toggle), undefined, "a new wish begins anew");
  const plus = world((_at, x, y) => (x === 5 && y === 5 ? (n * 9) % 256 : 0));
  for (let i = 0; i < 25; i++) { assert.equal(await plus.checks.before(toggle), undefined); n++; await plus.checks.after(toggle); }
});

test("what is heard and not seen, and what they themselves ask for again, is never refused", async () => {
  const still = world(() => 100), next = step({ do: "keys", keys: "nexttrack" }), plus = step({ do: "click", x: 500, y: 500, target: "+" });
  for (let i = 0; i < 8; i++) { assert.equal(await still.checks.before(next), undefined); await still.checks.after(next); }
  for (let i = 0; i < 8; i++) { assert.equal(await still.checks.before(plus, false), undefined, "no job of its own"); await still.checks.after(plus); }
  assert.match((await still.checks.before(plus))!, /leads nowhere/);
});

test("after a scroll it waits until the page stands still, but not for ever", async () => {
  let from = Infinity;
  const slow = world((at, _x, y) => (at < from + 300 ? 0 : at < from + 900 ? (y * 5 + at) % 256 : (y * 7) % 256)), down = step({ do: "scroll", amount: 4 });
  await slow.checks.before(down); from = slow.at();
  assert.equal((await slow.checks.after(down)).say, undefined);
  assert.ok(slow.at() - from >= 900 && slow.at() - from < 2500, `${slow.at() - from} ms`);
  const film = world((at, x, y) => (at / 10 + x * 13 + y * 7) % 256), began = film.at();
  await film.checks.before(down); await film.checks.after(down);
  assert.ok(film.at() - began <= 3500, "a film never stands still");
});
