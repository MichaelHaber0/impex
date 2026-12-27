import assert from "node:assert/strict";
import { test } from "node:test";
import { meaningOf, Meanings, nearness } from "../../src/shared/meaning.ts";

const near = (a: string, b: string) => nearness(meaningOf(a)!, meaningOf(b)!);

test("texts that share no word are near when they mean the same thing (ADR-0387)", () => {
  const pairs: Array<[same: string, asked: string, other: string]> = [
    ["our photographer is jonah", "who is taking the photos", "the van needs new brakes"],
    ["we don't work with artificial turf", "a guy wants fake grass in his backyard", "she turns 9 on friday"],
    ["how many guests are you thinking? around 80", "how many people are we inviting", "my shoe size is 11"],
    ["got the couch delivered to the new flat", "sofa for the apartment", "my locker combination is 32-8-14"],
    ["my paycheck comes on the 15th", "when do i get my salary", "mochi has kidney disease"],
  ];
  for (const [same, asked, other] of pairs) assert.ok(near(asked, same) > near(asked, other) + 0.1, `${asked}: ${near(asked, same).toFixed(2)} against ${near(asked, other).toFixed(2)}`);
});

test("two things of one kind are not one thing: a dog is no cat, red is not blue", () => {
  assert.ok(near("puppy", "dog") > near("cat", "dog") + 0.2);
  assert.ok(near("crimson", "red") > near("blue", "red") + 0.2);
});

test("how a text is written does not matter, and what holds no word has no meaning", () => {
  assert.ok(near("The Café on Main St.", "the cafe on main st") > 0.99);
  assert.ok(near("WHERE is my flight?!", "where is my flight") > 0.99);
  for (const text of ["", "  ", "?!...", "👍", "你好吗"]) assert.equal(meaningOf(text), undefined, JSON.stringify(text));
});

test("a long text is read up to a limit, so that nobody can hold it up", () => {
  const long = `my flight to denver leaves at 9. ${"q7x ".repeat(50_000)}`, start = performance.now();
  assert.ok(meaningOf(long));
  assert.ok(performance.now() - start < 250); // some milliseconds; without the limit seconds
});

test("a collection gives the nearest first, takes texts out again and grows", () => {
  const all = new Meanings();
  all.put(3, "our photographer is jonah reyes");
  all.put(500, "the van needs new brakes");
  all.put(7, "?!");
  assert.deepEqual(all.nearest("who takes the wedding photos", 5).map((x) => x.key), [3, 500]);
  assert.deepEqual(all.nearest("who takes the wedding photos", 1).map((x) => x.key), [3]);
  assert.equal(all.has(3), true);
  all.drop(3);
  assert.equal(all.has(3), false);
  assert.deepEqual(all.nearest("who takes the wedding photos", 5).map((x) => x.key), [500]);
  all.put(3, "mochi has kidney disease");
  assert.deepEqual(all.nearest("is the cat ill", 1).map((x) => x.key), [3]);
  assert.deepEqual(all.nearest("...", 5), []);
});
