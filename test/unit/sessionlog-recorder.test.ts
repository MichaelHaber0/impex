// ADR-0185: the conversation recorder keeps what a review needs and nothing a person did not agree to: no chat id, no
// number, no credential; text only for the owner's own chats; files closed and reviewed when the conversation ends.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSessionRecorder, type ClosedConversation } from "../../src/sessionlog/recorder.ts";
import { keepText, scrubContacts } from "../../src/sessionlog/events.ts";
import { redactRecord } from "../../src/shared/logger.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-sessionlog-"));
const redact = (t: string) => redactRecord(t, []);

function setup(idleMs = 1000) {
  const dir = tmp();
  let t = Date.parse("2026-12-11T10:00:00Z");
  const closed: ClosedConversation[] = [];
  const warned: string[] = [];
  const rec = createSessionRecorder({ dir, idleMs, now: () => t, onClose: (c) => void closed.push(c), warn: (e) => void warned.push(e) });
  return { dir, rec, closed, warned, advance: (ms: number) => { t += ms; }, clock: () => t };
}
const files = (dir: string, sub: string) => (fs.existsSync(path.join(dir, sub)) ? fs.readdirSync(path.join(dir, sub)) : []);

test("a conversation is named by a keyed hash: the chat id and the phone number are never in a file name or a line", async () => {
  const { dir, rec } = setup();
  rec.event({ channel: "photon", chat: "+15551230000", level: "owner" }, { t: "in", len: 5, text: "hello" });
  const [name] = files(dir, "open");
  assert.ok(name, "a file was made");
  assert.doesNotMatch(name!, /5551230000/);
  const body = fs.readFileSync(path.join(dir, "open", name!), "utf8");
  assert.doesNotMatch(body, /5551230000/);
  assert.match(name!, /^photon-[0-9a-f]{12}-\d{8}T\d{6}Z\.jsonl$/);
  // The same chat under another key (a new data folder) gets another name: the hash cannot be matched to a number.
  const other = setup();
  other.rec.event({ channel: "photon", chat: "+15551230000", level: "owner" }, { t: "in", len: 5 });
  assert.notEqual(files(other.dir, "open")[0]!.split("-")[1], name!.split("-")[1]);
});

test("only an owner conversation keeps text; a metadata conversation drops it whatever the caller passes", async () => {
  const { dir, rec } = setup();
  rec.event({ channel: "imessage-public", chat: "acct-1", level: "metadata" }, { t: "in", len: 11, text: "my secret plan" });
  rec.event({ channel: "photon", chat: "me", level: "owner" }, { t: "in", len: 11, text: "buy milk now" });
  const bodies = files(dir, "open").map((f) => fs.readFileSync(path.join(dir, "open", f), "utf8"));
  const meta = bodies.find((b) => b.includes('"level":"metadata"'))!;
  const owner = bodies.find((b) => b.includes('"level":"owner"'))!;
  assert.doesNotMatch(meta, /secret plan/);
  assert.match(meta, /"len":11/);
  assert.match(owner, /buy milk now/);
});

test("text is redacted before it is written: keys, passwords, other people's emails and numbers", () => {
  const key = "gsk_" + "a1B2c3D4e5F6g7H8i9J0k1L2";
  const text = `use ${key} and mail bob.smith@example.test or call +1 (555) 123-4567; my password is Hunter2!x`;
  const kept = keepText(text, redact);
  assert.doesNotMatch(kept, /gsk_a1B2/);
  assert.doesNotMatch(kept, /bob\.smith/);
  assert.doesNotMatch(kept, /555\) 123/);
  assert.doesNotMatch(kept, /Hunter2/);
  assert.match(kept, /\[email\]/);
  assert.match(kept, /\[number\]/);
  assert.equal(scrubContacts("on 2026-12-11 at 10:30 it cost $1,200"), "on 2026-12-11 at 10:30 it cost $1,200", "dates, times and prices stay");
  // Pasted text cannot make it slow or long.
  const t0 = Date.now();
  assert.ok(keepText("1 ".repeat(50_000), redact).length <= 400);
  assert.ok(Date.now() - t0 < 1000);
});

test("a quiet conversation is closed and reviewed: onClose gets its events, the file moves to closed/", async () => {
  const { dir, rec, closed, advance } = setup(60_000);
  rec.event({ channel: "photon", chat: "me", level: "owner" }, { t: "in", len: 3, text: "hi" });
  rec.event({ channel: "photon", chat: "me", level: "owner" }, { t: "task", len: 2, status: "done" });
  advance(30_000);
  assert.equal(await rec.sweep(), 0, "not quiet long enough");
  advance(40_000);
  assert.equal(await rec.sweep(), 1);
  assert.equal(closed.length, 1);
  assert.equal(closed[0]!.reason, "idle");
  assert.deepEqual(closed[0]!.events.map((e) => e.t), ["start", "in", "task"]);
  assert.equal(files(dir, "open").length, 0);
  assert.equal(files(dir, "closed").length, 1);
  // The next message starts a new conversation.
  rec.event({ channel: "photon", chat: "me", level: "owner" }, { t: "in", len: 3 });
  assert.equal(files(dir, "open").length, 1);
});

test("close() ends a conversation at once (the person started a new one)", async () => {
  const { rec, closed } = setup();
  rec.event({ channel: "photon", chat: "me", level: "owner" }, { t: "in", len: 3 });
  await rec.close({ channel: "photon", chat: "me" }, "new");
  assert.equal(closed[0]!.reason, "new");
  await rec.close({ channel: "photon", chat: "me" }, "new"); // nothing open: nothing happens
  assert.equal(closed.length, 1);
});

test("a file left by a stopped process is reviewed as a restart, but only once it has been quiet for the idle time", async () => {
  const dir = tmp();
  const first = createSessionRecorder({ dir, idleMs: 60_000 });
  first.event({ channel: "photon", chat: "me", level: "owner" }, { t: "in", len: 3, text: "unfinished" });
  const [name] = files(dir, "open");
  const file = path.join(dir, "open", name!);
  const closed: ClosedConversation[] = [];
  const second = createSessionRecorder({ dir, idleMs: 60_000, onClose: (c) => void closed.push(c) });
  assert.equal(await second.sweep(), 0, "just written: it may belong to a process that is still running");
  const old = new Date(Date.now() - 3_600_000);
  fs.utimesSync(file, old, old);
  assert.equal(await second.sweep(), 1);
  assert.equal(closed[0]!.reason, "restart");
});

test("a damaged line is skipped, a file with no start line is dropped, and a failing review never throws", async () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, "open"), { recursive: true });
  const old = new Date(Date.now() - 3_600_000);
  const junk = path.join(dir, "open", "x.jsonl");
  fs.writeFileSync(junk, "not json\n");
  fs.utimesSync(junk, old, old);
  const closed: ClosedConversation[] = [];
  const warned: string[] = [];
  const rec = createSessionRecorder({ dir, idleMs: 1000, onClose: (c) => { closed.push(c); throw new Error("review broke"); }, warn: (e) => void warned.push(e) });
  assert.equal(await rec.sweep(), 1);
  assert.equal(closed.length, 0, "no start line: not a conversation");
  assert.equal(fs.existsSync(junk), false);
  rec.event({ channel: "t", chat: 1, level: "owner" }, { t: "in", len: 1 });
  const [name] = files(dir, "open");
  fs.appendFileSync(path.join(dir, "open", name!), '{"t":"in","at":"2026-12\n'); // a line cut off by a crash
  await rec.close({ channel: "t", chat: 1 }, "new");
  assert.equal(closed[0]!.events.length, 2, "start and the one good line");
  assert.ok(warned.includes("session_review_failed"));
  assert.equal(files(dir, "closed").length, 1, "the file is still filed after a failed review");
});

test("a conversation file stops growing at its cap", () => {
  const { dir, rec } = setup();
  for (let i = 0; i < 2100; i++) rec.event({ channel: "t", chat: 1, level: "metadata" }, { t: "in", len: i });
  const [name] = files(dir, "open");
  const lines = fs.readFileSync(path.join(dir, "open", name!), "utf8").trim().split("\n");
  assert.ok(lines.length <= 2002, `${lines.length} lines`);
  assert.match(lines.at(-1)!, /truncated/);
});

test("a closed conversation is removed after thirty days", async () => {
  const { dir, rec, clock } = setup(1000);
  rec.event({ channel: "t", chat: 1, level: "metadata" }, { t: "in", len: 1 });
  await rec.close({ channel: "t", chat: 1 }, "new");
  const [name] = files(dir, "closed");
  const file = path.join(dir, "closed", name!);
  const old = new Date(clock() - 31 * 86_400_000);
  fs.utimesSync(file, old, old);
  await rec.sweep();
  assert.equal(files(dir, "closed").length, 0);
});
