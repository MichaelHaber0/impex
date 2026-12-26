// Taking lost texts back, at random (ADR-0383 decision 5; mocked, offline). A made-up Photon loses texts, answers late, wrongly or not
// at all, IMPEX is killed in the middle of requests and restarted, and he reads and writes when he likes. Whatever happens: no text goes
// out again while its first copy is still there, none goes out a third time, and one that was taken back comes again or he is told.
// Seeded: QA_FUZZ_SEED=<n> QA_FUZZ_N=<cases> reruns a run, with ten cases to one of these worlds.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createPhotonDelivery } from "../../src/photon/delivery.ts";
import { createPhotonOutbox } from "../../src/photon/outbox.ts";

const SEED = Number(process.env.QA_FUZZ_SEED ?? 20261226);
const WORLDS = Math.ceil(Number(process.env.QA_FUZZ_N ?? 400) / 10);
const MIN = 60_000, HOUR = 60 * MIN;
/** A copy at Photon. `confirmed`: from when on Photon says that it was delivered. `gone`: from when on it is taken back. */
type Copy = { id: string; key: string; text: string; at: number; arrived: boolean; confirmed: number; gone: number; read?: boolean };

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function world(seed: number) {
  const random = rng(seed), chance = (p: number) => random() < p, between = (a: number, b: number) => a + random() * (b - a);
  const db = new DatabaseSync(":memory:");
  let clock = Date.parse("2026-12-26T12:00:00Z"), wroteAt: number | undefined, run = 0, killed = false, uploads = 0;
  const outbox = createPhotonOutbox(db, () => clock);
  const copies: Copy[] = [], askedBack: { copy: Copy; at: number; wroteAt?: number }[] = [];
  const known = new Set<string>(); // copies IMPEX was told are delivered or read
  const special = new Set<string>(); // texts that must never go out twice
  const wrong: string[] = [];
  const lost = random() * 0.6, refuses = random() * 0.2; // how bad this world is
  const forgets = chance(0.5); // what Photon says about a text that is gone: that it has none, or when it was deleted
  let trouble = { send: random() * 0.3, look: random() * 0.3, takeBack: random() * 0.6 };
  const copy = (id: string) => copies.find((c) => c.id === id)!;
  const refused = (status?: number, body?: unknown) => Object.assign(new Error("no"), status ? { status, body } : {});
  const never = () => new Promise<never>(() => {});

  /** A request: it takes time, its answer may get lost whether it was done or not, and IMPEX may be killed before or after it was done. */
  async function request<T>(of: number, fails: number, act: () => T): Promise<T> {
    if (of !== run) return never(); // of a killed IMPEX
    clock += between(50, chance(0.05) ? 10_000 : 800);
    const kill = chance(0.005);
    if (kill && chance(0.5)) { killed = true; return never(); }
    const unclear = chance(fails);
    let done: T | undefined;
    if (!unclear) done = act();
    else if (chance(0.5)) try { act(); } catch { /* nobody hears it */ }
    if (kill) { killed = true; return never(); }
    if (unclear) throw refused([undefined, 408, 429, 500, 502, 503][Math.floor(random() * 6)]);
    return done as T;
  }
  const start = () => {
    const of = ++run;
    killed = false;
    return createPhotonDelivery({
      outbox, uploadText: async () => "upload " + ++uploads, warn: () => {}, wroteAt: () => wroteAt,
      submit: (_chat, content, key) => request(of, trouble.send, () => {
        const text = content.type === "text" ? content.text : content.attachmentId;
        let c = copies.find((other) => other.key === key); // the same key gives the first message back
        if (!c) {
          if (chance(0.01)) throw refused(403);
          const before = copies.filter((other) => other.text === text);
          if (before.some((other) => clock < other.gone)) wrong.push(`"${text.slice(0, 20)}" goes out again while its first copy is there`);
          if (before.length > 1) wrong.push(`"${text.slice(0, 20)}" goes out a third time`);
          const arrived = !chance(lost);
          const confirmed = arrived && chance(0.97) ? clock + (chance(0.9) ? between(500, 30_000) : between(30_000, 5 * HOUR)) : Infinity;
          copies.push(c = { id: "m" + (copies.length + 1), key, text, at: clock, arrived, confirmed, gone: Infinity });
        }
        return { status: "dispatched", id: c.id };
      }),
      lookup: async (_chat, id) => {
        const c = copy(id);
        const says = await request(of, trouble.look, () => {
          if (chance(0.03)) throw refused(404, "404 page not found"); // from something in front of Photon
          if (clock >= c.gone && forgets) throw refused(404, { code: "MESSAGE_NOT_FOUND" });
          return {
            status: clock >= c.confirmed ? "delivered" : clock - c.at > 90_000 ? "accepted" : "dispatched",
            ...(clock >= c.gone ? { deleted: true as const } : {}),
          };
        });
        if (says.status === "delivered") known.add(id);
        return says;
      },
      takeBack: (_chat, id) => {
        const c = copy(id);
        askedBack.push({ copy: c, at: clock, wroteAt });
        if (known.has(id)) wrong.push(`"${c.text.slice(0, 20)}" is taken back although it was delivered`);
        return request(of, trouble.takeBack, () => {
          if (c.gone < Infinity) { if (chance(0.4)) throw refused(409); return; } // gone, or on its way out
          if (clock - c.at > 2 * MIN || chance(refuses)) throw refused(409);
          c.gone = clock + (chance(0.7) ? between(0, 2_000) : between(2_000, 10 * MIN));
        });
      },
    });
  };
  let delivery = start();
  /** Runs `work` to its end, or until IMPEX is killed in the middle of it and starts again some time later. */
  const alive = async (work: () => Promise<unknown>) => {
    let over = false;
    void work().catch(() => {}).then(() => { over = true; }); // a refused text is its sender's to report
    for (let i = 0; i < 5_000 && !over && !killed; i++) await new Promise((next) => setImmediate(next));
    if (killed) { clock += between(0, chance(0.2) ? 30 * MIN : 40_000); delivery = start(); }
    else if (!over) wrong.push("a round never ends");
  };
  const say = async (n: number) => {
    const kind = random(), long = (words: number) => Array.from({ length: words }, (_, i) => `w${n}x${i}`).join(" ");
    if (kind < 0.1) { special.add("exact " + n); await alive(() => delivery.sendText("chat", "exact " + n, { exact: true })); }
    else if (kind < 0.2) { special.add("file " + n); await alive(() => delivery.sendAttachment("chat", "attachment", "file " + n)); }
    else if (kind < 0.3) { special.add("deleted note " + n); await alive(() => delivery.sendText("chat", "deleted note " + n, { unnoted: true })); }
    else await alive(() => delivery.sendText("chat", kind < 0.45 ? long(chance(0.8) ? 900 : 1500) : "text " + n)); // a long answer: in parts, or as a file
  };
  const round = async (after: number) => {
    clock += after;
    await alive(async () => {
      await delivery.retryPending(MIN);
      await delivery.takeBackLost();
      await delivery.confirmRecent();
      await delivery.noticeUndelivered(async () => {});
    });
    if (chance(0.01)) { clock += between(0, 3 * MIN); delivery = start(); }
  };

  const began = clock;
  for (let n = 1; clock - began < 12 * MIN; n++) {
    if (chance(0.35) && clock - began < 8 * MIN) await say(n);
    if (chance(0.08)) wroteAt = clock;
    for (const c of copies) if (c.arrived && !c.read && clock < c.gone && chance(0.03) && outbox.markRead(c.id, "chat")) { c.read = true; known.add(c.id); }
    await round(MIN / 2);
  }
  trouble = { send: 0.1, look: 0.1, takeBack: 0.1 };
  while (clock - began < 13 * HOUR) await round(5 * MIN);

  const row = (where: string, ...values: string[]) => db.prepare(`SELECT created_at AS at, state, told FROM photon_outbox WHERE ${where}`).get(...values) as { at: number; state: string; told: number } | undefined;
  for (const { copy: c, at, wroteAt: wrote } of askedBack) {
    const age = at - row("key = ?", c.key)!.at, name = `"${c.text.slice(0, 20)}"`;
    if (special.has(c.text) || c.text.startsWith("upload ")) wrong.push(`${name} must never go out twice, and is taken back`);
    if (age < MIN || age >= 110_000) wrong.push(`${name} is taken back after ${age} ms`);
    if ((wrote ?? 0) > at - age) wrong.push(`${name} is taken back although he wrote after it`);
  }
  let again = 0;
  for (const c of copies.filter((one) => one.gone < Infinity)) {
    if (copies.some((other) => other !== c && other.text === c.text)) { again++; continue; }
    const second = row("again = 'second' AND (origin, part) = (SELECT origin || '#2', part FROM photon_outbox WHERE key = ?)", c.key);
    if (!second?.told || !["failed", "unknown"].includes(second.state)) wrong.push(`"${c.text.slice(0, 20)}" is gone, did not come again, and he does not know: ${JSON.stringify(second)}`);
  }
  outbox.enqueue("chat", "last", 0, { type: "text", format: "plain", text: "last" });
  const kept = db.prepare("SELECT COUNT(*) AS n FROM photon_outbox WHERE content IS NOT NULL AND created_at < ?").get(clock - 12 * HOUR - 6 * MIN) as { n: number };
  if (kept.n) wrong.push(`${kept.n} texts keep their words after 12 hours`);
  db.close();
  return { wrong, again };
}

test("whatever Photon, his phone and IMPEX's own restarts do, no lost text stands twice, and none vanishes without a word", async () => {
  let again = 0;
  for (let i = 0; i < WORLDS; i++) {
    const seen = await world(SEED + i);
    assert.deepEqual(seen.wrong, [], `world ${SEED + i} (QA_FUZZ_SEED=${SEED + i} QA_FUZZ_N=10 repeats it)`);
    again += seen.again;
  }
  assert.ok(again >= WORLDS / 4, `${again} second copies in ${WORLDS} worlds: too few to mean anything`);
});
