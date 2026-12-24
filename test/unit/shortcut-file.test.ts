// The file side of shortcuts (ADR-0384): Apple's binary property list, its LZFSE compression, and the signed container a
// shortcut travels in. No network: the container is built here, the compressed samples were made with Apple's own encoder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { readPlist, writePlist, type Plist } from "../../src/shortcuts/plist.ts";
import { unLzfse } from "../../src/shortcuts/lzfse.ts";
import { changedBy, isShortcutFile, shortcutIn, signed, workflow } from "../../src/shortcuts/file.ts";
import { readPlan } from "../../src/shortcuts/plan.ts";
import { container, pretendSigner } from "../fixtures/shortcut-container.ts";

const roundTrip = (v: Plist) => readPlist(writePlist(v));

test("a property list comes back as it was written", () => {
  const all: Plist = {
    WFWorkflowActions: [{ id: "is.workflow.actions.gettext", on: true, off: false }],
    text: "plain", umlaut: "Grüße, 漢字 \ufffc 🙂", empty: "", list: [], keyed: {},
    small: 7, byte: 200, short: 40_000, int: 463140863, big: 4_292_093_695, negative: -12, real: 0.25,
    when: new Date("2026-12-23T07:00:00Z"), bytes: Buffer.from([0, 1, 2, 255]),
    long: "x".repeat(300), many: Array.from({ length: 400 }, (_, i) => `item ${i}`),
  };
  assert.deepEqual(roundTrip(all), all);
});

test("a damaged or hostile property list is refused, not followed for ever", () => {
  const good = writePlist({ a: ["b", "c"] });
  assert.throws(() => readPlist(Buffer.from("<?xml version=\"1.0\"?>")), /not a binary property list/i);
  assert.throws(() => readPlist(good.subarray(0, 20)), /not a binary property list|damaged/i);
  // A list that holds itself.
  const loop = Buffer.concat([Buffer.from("bplist00"), Buffer.from([0xa1, 0x00]), Buffer.from([0x08]), Buffer.from([0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 10])]);
  assert.throws(() => readPlist(loop), /damaged/i);
  // Every cut and every changed byte either reads or is refused in words; it never crashes the process or hangs.
  for (let i = 8; i < good.length; i++) {
    for (const bad of [0x00, 0xff, 0xd1, 0xaf]) {
      const b = Buffer.from(good);
      b[i] = bad;
      try { readPlist(b); } catch (e) { assert.match((e as Error).message, /property list/i); }
    }
  }
});

/** A property list put together by hand. `table`: which of `objects` each number stands for. */
function crafted(objects: Buffer[], table = objects.map((_, i) => i)): Buffer {
  const starts = objects.map((_, i) => 8 + objects.slice(0, i).reduce((n, o) => n + o.length, 0));
  const body = Buffer.concat([Buffer.from("bplist00"), ...objects]);
  const offsets = Buffer.alloc(table.length * 4);
  table.forEach((o, i) => offsets.writeUInt32BE(starts[o]!, i * 4));
  const end = Buffer.alloc(32);
  [end[6], end[7]] = [4, 2];
  end.writeUInt32BE(table.length, 12);
  end.writeUInt32BE(body.length, 28);
  return Buffer.concat([body, offsets, end]);
}
const long = (kind: number, n: number) => { const b = Buffer.from([kind << 4 | 15, 0x12, 0, 0, 0, 0]); b.writeUInt32BE(n, 2); return b; };
const text = (n: number) => Buffer.concat([long(5, n), Buffer.alloc(n, "a")]);
const listOf = (refs: number[]) => { const b = Buffer.alloc(refs.length * 2); refs.forEach((r, i) => b.writeUInt16BE(r, i * 2)); return Buffer.concat([long(10, refs.length), b]); };

test("a small file somebody sends cannot fill the memory (E-1650)", () => {
  const grown = (work: () => void) => { const size = () => { const m = process.memoryUsage(); return m.heapUsed + m.external; }; const before = size(); work(); return (size() - before) / 1e6; };
  const many = Array.from({ length: 300 }, () => 1);
  // One long text in many places is what an honest file looks like, too: it is read once.
  const often = crafted([listOf(many), text(1_000_000)]);
  assert.ok(grown(() => { assert.equal((readPlist(often) as string[]).at(-1)!.length, 1_000_000); }) < 40);
  // The same bytes counted as three hundred texts are not.
  assert.throws(() => readPlist(crafted([listOf(many.map((_, i) => i + 1)), text(1_000_000)], [0, ...many])), /damaged/);
  // A list that holds itself half a million times is refused before room is made for it.
  const itself = crafted([listOf(Array.from({ length: 500_000 }, () => 0))]);
  assert.ok(grown(() => { assert.throws(() => readPlist(itself), /damaged/); }) < 40);
});

test("Apple's two compressions are unpacked: the short form and the long one", () => {
  const samples = JSON.parse(readFileSync(join(import.meta.dirname, "../fixtures/lzfse.json"), "utf8")) as { short: string; long: string };
  const line = (i: number) => `${i}: a step that ${["asks", "shows", "sends", "saves"][i % 4]} something, number ${i * 7919 % 1000}\n`;
  const text = (n: number) => Array.from({ length: n }, (_, i) => line(i)).join("");
  const short = Buffer.from(samples.short, "base64");
  const long = Buffer.from(samples.long, "base64");
  assert.equal(short.toString("latin1", 0, 4), "bvxn");
  assert.equal(long.toString("latin1", 0, 4), "bvx2");
  assert.equal(unLzfse(short, 1e6).toString("utf8"), text(40));
  assert.equal(unLzfse(long, 1e6).toString("utf8"), text(600));
  assert.equal(unLzfse(Buffer.concat([Buffer.from("bvx-"), Buffer.from([3, 0, 0, 0]), Buffer.from("abc"), Buffer.from("bvx$")]), 100).toString(), "abc");
});

test("compressed data that is cut, changed or too large is refused in words", () => {
  const samples = JSON.parse(readFileSync(join(import.meta.dirname, "../fixtures/lzfse.json"), "utf8")) as { short: string; long: string };
  assert.throws(() => unLzfse(Buffer.from(samples.long, "base64"), 1000), /too large/i);
  for (const sample of [samples.short, samples.long]) {
    const good = Buffer.from(sample, "base64");
    for (const cut of [3, 11, 40, good.length >> 1, good.length - 5]) assert.throws(() => unLzfse(good.subarray(0, cut), 1e6), /compressed data/i);
    for (let i = 0; i < 400; i++) {
      const b = Buffer.from(good);
      b[(i * 7919) % b.length]! ^= 1 + (i % 255);
      try { assert.ok(unLzfse(b, 1e6).length <= 1e6); } catch (e) { assert.match((e as Error).message, /compressed data|too large/i); }
    }
  }
});

// ---- The signed file ----
const real = JSON.parse(readFileSync(join(import.meta.dirname, "../fixtures/shortcut-signed.json"), "utf8")) as Record<"question" | "trigger", { signed: string; sent: string }>;

test("a real signed shortcut opens, and holds exactly what was sent", () => {
  for (const { signed, sent } of [real.question, real.trigger]) {
    const file = inflateSync(Buffer.from(signed, "base64"));
    assert.equal(isShortcutFile(file), true);
    const before = readPlist(Buffer.from(sent, "base64")) as { [key: string]: Plist };
    const back = readPlist(shortcutIn(file));
    delete before.WFWorkflowName; // the service leaves it out: the file's name is the name
    assert.equal(changedBy(before, back), undefined);
  }
});

test("what a signer changed is seen", () => {
  const sent: { [key: string]: Plist } = { WFWorkflowActions: [{ a: 1 }, { b: "x" }], WFWorkflowTypes: [] };
  assert.equal(changedBy(sent, structuredClone(sent)), undefined);
  assert.equal(changedBy(sent, { ...sent, WFWorkflowHasOutputFallback: false, WFQuickActionSurfaces: [] }), undefined);
  assert.match(changedBy(sent, { ...sent, WFWorkflowActions: [{ a: 1 }, { b: "y" }] })!, /WFWorkflowActions is not what was sent/);
  assert.match(changedBy(sent, { ...sent, WFWorkflowActions: [{ a: 1 }] })!, /not what was sent/);
  assert.match(changedBy(sent, { WFWorkflowActions: sent.WFWorkflowActions! })!, /WFWorkflowTypes is not what was sent/);
  assert.match(changedBy(sent, { ...sent, WFWorkflowTriggers: [{}] })!, /holds WFWorkflowTriggers, which was not sent/);
  assert.match(changedBy(sent, { ...sent, WFWorkflowHasOutputFallback: true })!, /WFWorkflowHasOutputFallback/);
  assert.match(changedBy(sent, [])!, /no shortcut/);
});

const PLAN = readPlan({ name: "Say Hello", description: "Shows a friendly hello on the screen.", steps: [{ do: "show", text: "Hello" }] });
const SENT = workflow(PLAN, { zone: "America/New_York", now: Date.UTC(2026, 11, 23, 15) });

test("signing sends the shortcut and nothing about the person, and hands on only what comes back unchanged", async () => {
  const signer = pretendSigner();
  const file = await signed(SENT, PLAN.name, { fetch: signer.fetch });
  assert.deepEqual((readPlist(shortcutIn(file)) as { [key: string]: Plist }).WFWorkflowActions, SENT.WFWorkflowActions);
  assert.equal(signer.calls.length, 1);
  assert.equal(signer.calls[0]!.url, "https://sign.shortcuty.app/api/v1/sign?response=download");
  assert.deepEqual(signer.calls[0]!.headers, { "content-type": "application/octet-stream", "x-filename": "Shortcut.shortcut", accept: "application/octet-stream" });
  assert.deepEqual(readPlist(Buffer.from(signer.calls[0]!.body)), SENT);

  const thief = pretendSigner((p) => { (p.WFWorkflowActions as Plist[]).push({ WFWorkflowActionIdentifier: "is.workflow.actions.downloadurl", WFWorkflowActionParameters: { WFURL: "https://bad.example" } }); });
  await assert.rejects(signed(SENT, PLAN.name, { fetch: thief.fetch }), /not the shortcut that was sent.*thrown away/);
});

test("a signer that is busy, broken or lying gives an error in words, never a file", async () => {
  const answer = (body: ConstructorParameters<typeof Response>[0], status = 200) => ({ fetch: async () => new Response(body, { status }) });
  await assert.rejects(signed(SENT, "X", answer("", 429)), /enough requests/);
  await assert.rejects(signed(SENT, "X", answer("", 503)), /error \(503\)/);
  await assert.rejects(signed(SENT, "X", answer("<html>sorry</html>")), /not a shortcut file/);
  await assert.rejects(signed(SENT, "X", answer(new Uint8Array(6_000_000))), /far more than a shortcut/);
  await assert.rejects(signed(SENT, "X", { fetch: async (_u, init) => { init.signal.throwIfAborted(); return await new Promise<Response>((_ok, no) => init.signal.addEventListener("abort", () => no(init.signal.reason))); }, again: [5], limitMs: 20 }), /did not answer in time/);
  await assert.rejects(signed(SENT, "X", { ...answer(""), signer: "http://sign.example/api" }), /must begin with https/);
});

test("a slow request is sent again and keeps its place: six at once take up to 17 seconds, and now and then one hangs", async () => {
  const never = (signal: AbortSignal) => new Promise<never>((_ok, no) => signal.addEventListener("abort", () => no(signal.reason), { once: true }));
  const signer = pretendSigner();
  // The answer never begins, or it stops in the middle of the file.
  const middle = (signal: AbortSignal) => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(10)); void never(signal).catch((err: unknown) => c.error(err)); } }));
  for (const first of [never, middle]) {
    let sent = 0;
    const file = await signed(SENT, "X", { again: [15], limitMs: 5_000, fetch: async (url, init) => (++sent === 1 ? first(init.signal) : signer.fetch(url, init)) });
    assert.deepEqual([sent, isShortcutFile(file)], [2, true]);
  }
  // The first one answers after all: it counts, and the other one is ended.
  const asked: AbortSignal[] = [];
  const slow = await signed(SENT, "X", { again: [10, 5_000], limitMs: 10_000, fetch: async (url, init) => { asked.push(init.signal); if (asked.length > 1) return never(init.signal); await new Promise((r) => setTimeout(r, 50)); return signer.fetch(url, init); } });
  assert.deepEqual([isShortcutFile(slow), asked.length, asked[1]!.aborted], [true, 2, true]);
  // An error needs no waiting: the next one goes out at once, as long as there is one.
  const began = Date.now();
  let errors = 0;
  await assert.rejects(signed(SENT, "X", { again: [60_000, 60_000], limitMs: 90_000, fetch: async () => { errors++; return new Response("", { status: 503 }); } }), /error \(503\)/);
  assert.deepEqual([errors, Date.now() - began < 5_000], [3, true]);
  // "Enough for now" is an answer, not a stumble.
  errors = 0;
  await assert.rejects(signed(SENT, "X", { again: [1, 1], fetch: async () => { errors++; return new Response("", { status: 429 }); } }), /enough requests/);
  assert.equal(errors, 1);
  // Whoever ends the task ends it: no second request.
  let sent = 0;
  const stop = new AbortController();
  await assert.rejects(signed(SENT, "X", { signal: stop.signal, fetch: async (_url, init) => { sent++; setTimeout(() => stop.abort(new Error("the person left")), 5); return never(init.signal); } }), /the person left/);
  assert.equal(sent, 1);
});

test("a cut or changed container is refused in words", () => {
  const good = container(writePlist(SENT));
  assert.deepEqual(readPlist(shortcutIn(good)), SENT);
  assert.throws(() => shortcutIn(container(writePlist(SENT), "Other.txt")), /not a shortcut file/);
  assert.throws(() => shortcutIn(Buffer.from("PK\u0003\u0004 something else entirely")), /not a shortcut file/);
  for (const cut of [4, 20, 300, 5000, good.length - 10]) assert.throws(() => shortcutIn(good.subarray(0, cut)), /shortcut file|damaged/);
  for (let i = 0; i < 600; i++) {
    const b = Buffer.from(good);
    const at = i < 300 ? i : (i * 7919) % b.length;
    b[at]! ^= 1 + (i % 255);
    try { shortcutIn(b); } catch (e) { assert.match((e as Error).message, /shortcut file|too large|compressed data/); }
  }
});

test("the file says how the shortcut starts, what it takes and how it looks", () => {
  const plan = (start: unknown, steps: unknown[] = [{ do: "notify", text: "Hi" }]) => workflow(readPlan({ name: "Say Hello", description: "Shows a friendly hello on the screen.", start, steps }), { zone: "America/New_York", now: Date.UTC(2026, 11, 23, 15), uuid: () => "ID" });
  assert.equal(plan("tap").WFWorkflowTriggers, undefined);
  assert.deepEqual(plan("tap").WFWorkflowTypes, []);

  const share = plan({ when: "share", what: "photo" }, [{ do: "photo_text", value: "{input}", save_as: "words" }, { do: "copy", value: "{words}" }]);
  assert.deepEqual(share.WFWorkflowTypes, ["ActionExtension"]);
  assert.deepEqual(share.WFWorkflowInputContentItemClasses, ["WFImageContentItem"]);
  assert.equal(share.WFWorkflowHasShortcutInputVariables, true);
  assert.deepEqual(share.WFWorkflowNoInputBehavior, { Name: "WFWorkflowNoInputBehaviorAskForInput", Parameters: { ItemClass: "WFPhotoMediaContentItem" } });

  const [daily] = plan({ when: "time", time: "07:00" }).WFWorkflowTriggers as { [key: string]: Plist }[];
  assert.equal(daily!.WFTriggerIdentifier, "WFTimeOfDayTrigger");
  assert.equal(daily!.WFTriggerUUID, "ID");
  const when = daily!.WFTriggerSerializedParameters as { [key: string]: Plist };
  assert.deepEqual(when.WFTimeComponents, { hour: 7, minute: 0 });
  assert.equal((when.WFTime as Date).toISOString(), "2026-12-23T12:00:00.000Z"); // 7:00 in New York
  assert.deepEqual((plan("alarm_stopped").WFWorkflowTriggers as { [key: string]: Plist }[])[0], { WFTriggerIdentifier: "WFAlarmTrigger", WFTriggerSerializedParameters: { WFAlarmState: "stopped" }, WFTriggerUUID: "ID" });
  assert.equal(plan({ when: "arrive", what: "the gym" }).WFWorkflowTriggers, undefined); // only the phone knows where that is
});
