import assert from "node:assert/strict";
import { test } from "node:test";
import { HASH_BYTES, HASH_WAITING, HashBusy, hashPassword, verifyPassword } from "../../src/public/passwords.ts";

// E-12 (security audit 2026-12-02, "Open" 4): strangers from many sources could keep every waiting place of the
// password-hash queue, so the owner's own sign-in answered "busy". Proven requests now have places of their own.
test("a full queue of strangers' hashes still takes a request that proved who it is, and serves it first (E-12)", async () => {
  const strangers: Promise<unknown>[] = [];
  // Two run, the open lane fills, and one more stranger is turned away.
  for (let i = 0; i < 2 + HASH_WAITING.open; i++) strangers.push(hashPassword(`stranger password ${i}`).catch((e) => e));
  await assert.rejects(hashPassword("one stranger too many"), HashBusy);
  const order: string[] = [];
  strangers.forEach((p, i) => void p.then(() => order.push(`stranger ${i}`)));
  const stored = await hashPassword("owner password!", { reserved: true }).then((h) => { order.push("owner"); return h; });
  // It starts at the first freed slot, ahead of all 24 waiting strangers. At most 3 finish before it: the 2 that were
  // running and the one that took the other freed slot and may finish first (seen on Windows). Without the reserved
  // lane it was refused outright, and in one shared line it would come after all 24.
  assert.ok(order.indexOf("owner") <= 3, `the owner was served after ${order.indexOf("owner")} others`);
  assert.equal(await verifyPassword("owner password!", stored, { reserved: true }), true);
  for (const r of await Promise.all(strangers)) assert.equal(typeof r, "string", "the strangers already waiting are still served");
});

test("password hashes start only with room for them: two, one at a time, or none (E-2276)", async () => {
  let free = 0, most = 0;
  // `room` is asked for the hashes that run and one more; what it is asked for when it says yes is what then runs.
  const room = (bytes: number) => { const ok = bytes <= free; if (ok) most = Math.max(most, bytes / HASH_BYTES); return ok; };
  const five = () => Promise.all([1, 2, 3, 4, 5].map((i) => hashPassword(`password number ${i}`, { room }).then(() => "done", (e) => (e instanceof HashBusy ? "busy" : e))));
  assert.deepEqual(await five(), Array(5).fill("busy"));
  free = HASH_BYTES;
  assert.deepEqual([await five(), most], [Array(5).fill("done"), 1], "one at a time, and nobody who waits is forgotten");
  free = 9 * HASH_BYTES;
  assert.deepEqual([await five(), most], [Array(5).fill("done"), 2]);
  // The room goes away while others wait: they hear "busy" and nobody hangs.
  free = HASH_BYTES;
  const waiting = five();
  free = 0;
  assert.deepEqual(await waiting, ["done", "busy", "busy", "busy", "busy"]);
});
