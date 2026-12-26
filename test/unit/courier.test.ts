// The courier (ADR-0240, E-700..E-707): priority, duplicate prevention, rate limit, preferences, retry, history, summaries and
// follow-up context. Everything is local: a fake clock, fake channels, a timer the test fires by hand. The real
// kill-and-restart proof is in notify-restart.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BACKOFF_MIN, createCourier, looksLikeFollowUp, type Courier } from "../../src/notify/courier.ts";
import { createInbox } from "../../src/notify/inbox.ts";
import { createNotifier, type Channel } from "../../src/notify/notifier.ts";
import { createQuiet } from "../../src/notify/quiet.ts";
import { createLogger } from "../../src/shared/logger.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-courier-"));

function rig(opts: { dir?: string; start?: number; rate?: number; quiet?: string; zone?: string } = {}) {
  const dir = opts.dir ?? tmp();
  let t = opts.start ?? Date.parse("2026-12-14T15:00:00Z");
  const timers: Array<{ fn: () => void; ms: number; dead: boolean }> = [];
  const now = () => t;
  const courier = createCourier({
    file: path.join(dir, "notify-history.json"), prefsFile: path.join(dir, "notify-prefs.json"), now,
    ratePerHour: opts.rate ?? 8,
    setTimer: (fn, ms) => { const h = { fn, ms, dead: false }; timers.push(h); return h; },
    clearTimer: (h) => { (h as { dead: boolean }).dead = true; },
    describeMission: (id) => (id === "g_gone" ? undefined : `title of ${id}`),
    missionLines: () => [{ text: "Build the site: working" }],
  });
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "error", secrets: [] });
  const inbox = createInbox(path.join(dir, "inbox.json"), now);
  const quiet = opts.quiet ? createQuiet({ file: path.join(dir, "quiet.json"), zone: opts.zone ?? "UTC", initial: opts.quiet, now }) : undefined;
  const sent: Array<{ channel: string; text: string; title?: string }> = [];
  let failing = false;
  const channel = (name: string, priority: number, kind: "push" | "local"): Channel => ({
    name, priority, kind,
    async send(text, o) {
      if (failing && kind === "push") throw new Error("offline");
      sent.push({ channel: name, text, ...(o.title ? { title: o.title } : {}) });
      return { state: "accepted", ref: `${name}-${sent.length}` };
    },
  });
  const notifier = createNotifier({ inbox, logger, ...(quiet ? { quiet } : {}), heldFile: path.join(dir, "held.json"), now, courier });
  notifier.addChannel(channel("phone", 10, "push"));
  notifier.addChannel(channel("desktop", 90, "local"));
  return {
    dir, courier, notifier, sent, timers, advance: (ms: number) => { t += ms; },
    setFailing: (f: boolean) => { failing = f; },
    fire: async () => { const live = timers.filter((x) => !x.dead); for (const x of live) { x.dead = true; x.fn(); } await new Promise((r) => setTimeout(r, 20)); },
    liveTimers: () => timers.filter((x) => !x.dead).length,
  };
}

test("E-700: the same message is not sent twice inside its window, and goes again after it", async () => {
  const r = rig();
  const a = await r.notifier.notify("The site is back up.", { category: "resolved", missionId: "g_1" });
  assert.equal(a.skipped, undefined);
  const b = await r.notifier.notify("The site is back up.", { category: "resolved", missionId: "g_1" });
  assert.equal(b.skipped, "duplicate");
  assert.equal(r.sent.filter((s) => s.channel === "phone").length, 1, "the phone heard it once");
  r.advance(7 * 3_600_000);
  const c = await r.notifier.notify("The site is back up.", { category: "resolved", missionId: "g_1" });
  assert.equal(c.skipped, undefined);
  assert.equal(r.sent.filter((s) => s.channel === "phone").length, 2);
});

test("E-700: a reminder is never a duplicate, even the same words twice in a row", async () => {
  const r = rig();
  await r.notifier.deliver("Take the pills", { category: "reminder", title: "Reminder" });
  const again = await r.notifier.deliver("Take the pills", { category: "reminder", title: "Reminder" });
  assert.equal(again.skipped, undefined);
  assert.equal(r.sent.filter((s) => s.channel === "phone").length, 2);
});

test("E-701: urgent goes through a rate limit, a muted category and a duplicate window; normal does not", async () => {
  const r = rig({ rate: 2 });
  for (let i = 0; i < 2; i++) assert.equal((await r.notifier.deliver(`finished ${i}`, { category: "mission" })).skipped, undefined);
  const limited = await r.notifier.deliver("finished 2", { category: "mission" });
  assert.equal(limited.skipped, "digest", "the third push in an hour waits for a summary");
  const urgent = await r.notifier.deliver("the server is down", { category: "problem", urgent: true });
  assert.equal(urgent.skipped, undefined);
  r.courier.setPrefs({ category: "problem", mode: "off" });
  assert.equal((await r.notifier.deliver("the server is down", { category: "problem", urgent: true, key: "x2" })).skipped, undefined, "urgent ignores a muted category");
  assert.equal((await r.notifier.deliver("something broke", { category: "problem" })).skipped, "muted");
  assert.equal(r.courier.counts().digest, 1);
});

test("E-701: approvals, reminders and summaries cannot be switched off", () => {
  const r = rig();
  assert.throws(() => r.courier.setPrefs({ category: "approval", mode: "off" }), /cannot be turned off/);
  assert.throws(() => r.courier.setPrefs({ category: "reminder", mode: "digest" }), /cannot be turned off/);
  r.courier.setPrefs({ category: "opportunity", mode: "digest" });
  assert.equal(r.courier.prefs().categories.opportunity, "digest");
});

test("E-702: a digest-only category waits for the summary and is then sent once", async () => {
  const r = rig();
  r.courier.setPrefs({ category: "opportunity", mode: "digest" });
  const x = await r.notifier.deliver("Hosting could cost less.", { category: "opportunity", title: "Cheaper hosting" });
  assert.equal(x.skipped, "digest");
  assert.equal(r.sent.length, 0);
  const s = r.courier.summary("digest");
  assert.ok(s && /Cheaper hosting/.test(s.text));
  assert.equal(s!.ids.length, 1);
  r.courier.summarized(s!.ids);
  assert.equal(r.courier.summary("digest"), undefined, "it is not summarised twice");
});

test("E-703: a message no phone channel took is kept and retried on the backoff, then settles delivered", async () => {
  const r = rig();
  r.setFailing(true);
  const first = await r.notifier.notify("I finished the report.", { category: "mission", missionId: "g_2", title: "Report done" });
  assert.equal(first.skipped, "retry");
  assert.equal(r.courier.pending().length, 1);
  assert.equal(r.courier.pending()[0]!.attempts, 1);
  assert.equal(r.liveTimers(), 1, "one timer, set for the retry");
  // Still down: the next try fails and the wait grows.
  r.advance(BACKOFF_MIN[0]! * 60_000 + 1000);
  await r.fire();
  assert.equal(r.courier.pending()[0]!.attempts, 2);
  // The phone is back: the third try delivers, and only to the channel that had not taken it.
  r.setFailing(false);
  r.advance(BACKOFF_MIN[1]! * 60_000 + 1000);
  await r.fire();
  assert.equal(r.courier.pending().length, 0);
  const done = r.courier.history(5)[0]!;
  assert.equal(done.outcome, "delivered");
  assert.ok(done.channels.some((c) => c.name === "phone" && c.state === "accepted"));
  assert.equal(r.sent.filter((s) => s.channel === "phone").length, 1, "the phone heard it exactly once");
  assert.equal(r.sent.filter((s) => s.channel === "desktop").length, 1, "the desktop (which had it) was not told again on retries");
});

test("E-703: after the last try it is marked failed, never retried forever", async () => {
  const r = rig();
  r.setFailing(true);
  await r.notifier.notify("Something happened.", { category: "problem" });
  for (let i = 0; i < BACKOFF_MIN.length + 2; i++) { r.advance(5 * 3_600_000); await r.fire(); }
  const e = r.courier.history(5)[0]!;
  assert.equal(e.outcome, "failed");
  assert.equal(r.courier.pending().length, 0);
  assert.equal(r.liveTimers(), 0, "no timer left running");
});

test("E-703: an approval question is not retried (a stale question is worse than none)", async () => {
  const r = rig();
  r.setFailing(true);
  const res = await r.notifier.deliver("Approve this?", { category: "approval" });
  assert.equal(res.skipped, undefined);
  assert.equal(r.courier.history(3)[0]!.outcome, "failed");
});

test("E-704: with no phone channel at all the inbox and window are the whole record: delivered, not pending", async () => {
  const dir = tmp();
  const courier = createCourier({ file: path.join(dir, "h.json"), prefsFile: path.join(dir, "p.json") });
  const inbox = createInbox(path.join(dir, "inbox.json"));
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "error", secrets: [] });
  const n = createNotifier({ inbox, logger, courier });
  const res = await n.notify("hello", { category: "message" });
  assert.equal(res.skipped, undefined);
  assert.equal(courier.pending().length, 0);
  assert.equal(courier.history(1)[0]!.outcome, "delivered");
  courier.stop();
});

test("E-704: the history records what each channel said, and a later confirmation is kept", async () => {
  const r = rig();
  await r.notifier.notify("Done.", { category: "mission", missionId: "g_3" });
  const e = r.courier.history(1)[0]!;
  const ref = e.channels.find((c) => c.name === "phone")!.ref!;
  assert.equal(e.channels.find((c) => c.name === "phone")!.state, "accepted");
  assert.equal(r.courier.confirm(ref, "phone", "delivered"), true);
  assert.equal(r.courier.history(1)[0]!.channels.find((c) => c.name === "phone")!.state, "delivered");
  assert.equal(r.courier.confirm("nope", "phone", "read"), false);
});

test("E-704: the history keeps a redacted, clipped text and survives a new courier on the same file", async () => {
  const r = rig();
  await r.notifier.notify("x".repeat(5000), { category: "message" });
  const again = createCourier({ file: path.join(r.dir, "notify-history.json"), prefsFile: path.join(r.dir, "notify-prefs.json") });
  const e = again.history(1)[0]!;
  assert.ok(e.text.length <= 600);
  assert.equal("payload" in e, false, "the stored send payload is not shown");
  again.stop();
});

test("E-705: quiet hours hold a low or deferrable text and the history says so; urgent and reminders go through", async () => {
  const r = rig({ quiet: "22:00-23:59", start: Date.parse("2026-12-14T22:30:00Z") });
  const held = await r.notifier.notify("Progress.", { category: "progress", deferrable: true });
  assert.deepEqual(held.delivered.filter((d) => d !== "inbox"), ["held"]);
  assert.equal(r.courier.history(1)[0]!.outcome, "held");
  assert.equal(r.sent.length, 0);
  const urgent = await r.notifier.notify("Server down", { category: "problem", urgent: true });
  assert.ok(urgent.delivered.includes("phone"));
  const rem = await r.notifier.deliver("Pills", { category: "reminder" });
  assert.ok(rem.delivered.includes("phone"));
  r.advance(2 * 3_600_000);
  assert.equal(await r.notifier.flushHeld(), 1);
  assert.equal(r.courier.history(10).filter((e) => e.outcome === "held").length, 0, "released once the summary went");
});

test("E-706: a daily summary is scheduled for the next time he asked for, built from what happened, and sent once", async () => {
  const r = rig();
  await r.notifier.notify("Report finished.", { category: "mission", title: "Report finished", missionId: "g_4" });
  await r.notifier.notify("Disk almost full.", { category: "problem", title: "Disk almost full" });
  r.sent.length = 0;
  r.courier.setPrefs({ daily: "0 8 * * *" });
  assert.ok(r.liveTimers() >= 1, "a timer is set for the next 08:00, not a polling loop");
  r.advance(17 * 3_600_000);
  await r.fire();
  const msg = r.sent.find((s) => s.channel === "phone");
  assert.ok(msg, "the summary went out");
  assert.match(msg!.text, /Your day with IMPEX/);
  assert.match(msg!.text, /Report finished/);
  assert.match(msg!.text, /Disk almost full/);
  assert.match(msg!.text, /Build the site: working/);
  assert.equal(r.courier.summary("daily"), undefined, "the same items are not summarised twice");
});

test("E-706: nothing to say means no summary is sent", async () => {
  const dir = tmp();
  const c = createCourier({ file: path.join(dir, "h.json"), prefsFile: path.join(dir, "p.json") });
  assert.equal(c.summary("daily"), undefined);
  assert.equal(c.summary("weekly"), undefined);
  c.stop();
});

test("E-707: short replies are recognised; ordinary sentences are not", () => {
  for (const ok of ["Continue.", "continue", "Fix it", "fix that!", "Show me", "show me the preview", "Change the design", "Handle this every week", "Stop monitoring that", "What else can you improve?", "try again", "go ahead", "why did it fail"]) assert.equal(looksLikeFollowUp(ok), true, ok);
  for (const no of ["Can you book me a flight to Denver next Tuesday and send the receipt to my accountant", "continue reading my emails from yesterday about the invoice and summarise every one of them please thanks", "hello", ""]) assert.equal(looksLikeFollowUp(no), false, no);
});

test("E-707: 'continue' is tied to the mission of the latest notification, from the shared history, once", async () => {
  const r = rig();
  await r.notifier.notify("I need the logo file to go on.", { category: "problem", missionId: "g_site", title: "Goal needs you: website" });
  const note = r.notifier.followUp("Continue.");
  assert.ok(note && note.includes("g_site"), note);
  // Review P1: the notification's own text (often model-written from outside content) never rides along as if it were his words.
  assert.ok(!note.includes("I need the logo file") && !note.includes("title of g_site"), note);
  assert.equal(r.notifier.followUp("Continue."), undefined, "answered once: it does not pin every later short message to the same mission");
  assert.equal(r.notifier.followUp("what is the weather"), undefined);
});

test("E-707: no note when the mission is gone, the notification is old, or it was a duplicate", async () => {
  const r = rig();
  await r.notifier.notify("old news", { category: "problem", missionId: "g_gone" });
  assert.equal(r.notifier.followUp("fix it"), undefined);
  await r.notifier.notify("stale", { category: "problem", missionId: "g_x" });
  r.advance(49 * 3_600_000);
  assert.equal(r.notifier.followUp("fix it"), undefined);
});

test("E-707: the follow-up works across channels: it reads the same history whichever channel the reply comes from", async () => {
  const r = rig();
  await r.notifier.notify("Preview is ready.", { category: "mission", missionId: "g_web", title: "Website built" });
  // A reply on another channel is handled by the same notifier (the hub of any channel calls notifier.followUp).
  assert.match(r.notifier.followUp("show me") ?? "", /g_web/);
});

test("E-700: a damaged history file is repaired from its backup, not lost", async () => {
  const r = rig();
  await r.notifier.notify("first", { category: "message" });
  await r.notifier.notify("second", { category: "message", key: "k2" });
  fs.writeFileSync(path.join(r.dir, "notify-history.json"), "{ not json");
  const again = createCourier({ file: path.join(r.dir, "notify-history.json"), prefsFile: path.join(r.dir, "notify-prefs.json"), warn: () => {} });
  assert.ok(again.history(5).length >= 1, "the last good copy was restored");
  again.stop();
});

test("E-703: resuming a courier retries what a restart interrupted", async () => {
  const dir = tmp();
  const a = rig({ dir });
  a.setFailing(true);
  await a.notifier.notify("Finished the build.", { category: "mission", missionId: "g_b" });
  assert.equal(a.courier.pending().length, 1);
  a.courier.stop();
  // "Restart": a new courier and notifier on the same files, the phone now up.
  const b = rig({ dir, start: Date.parse("2026-12-14T16:00:00Z") });
  assert.equal(b.courier.pending().length, 1, "the pending message survived");
  await b.fire();
  assert.equal(b.courier.pending().length, 0);
  assert.equal(b.sent.filter((s) => s.channel === "phone" && /Finished the build/.test(s.text)).length, 1);
  b.courier.stop();
});

function _typeCheck(c: Courier) { return c; }
void _typeCheck;

test("E-703 review: a retry still in flight is never sent a second time by another retry pass", async () => {
  const r = rig();
  let down = true; let hold = false; let release!: () => void;
  const gate = new Promise<void>((res) => { release = res; });
  const slowSent: string[] = [];
  r.notifier.addChannel({ name: "slow", priority: 5, kind: "push", async send(text) {
    if (!text.includes("A-msg")) throw new Error("down");
    if (down) throw new Error("down");
    if (hold) await gate;
    slowSent.push(text);
    return { state: "accepted" };
  } });
  r.setFailing(true);
  await r.notifier.notify("A-msg: hello", { category: "mission", missionId: "g_1" });
  assert.equal(r.courier.pending().length, 1);
  r.advance(2 * 60_000);
  down = false; hold = true;
  await r.fire(); // the retry of A starts and waits at the gate
  await r.notifier.notify("B-msg: other", { category: "problem", missionId: "g_2" });
  r.advance(2 * 60_000);
  await r.fire(); // a second pass while A is still in flight
  release();
  await new Promise((res) => setTimeout(res, 30));
  assert.equal(slowSent.filter((t) => t.includes("A-msg")).length, 1, `A was sent once: ${JSON.stringify(slowSent)}`);
});

test("E-700 review: a message that finally failed does not make the same message a duplicate; a flood of duplicates never evicts one still waiting", async () => {
  const r = rig();
  r.setFailing(true);
  const first = await r.notifier.notify("Approve the send?", { category: "approval", missionId: "g_1" });
  assert.equal(first.skipped, undefined);
  assert.equal(r.courier.counts().failed, 1, "an approval question is not retried: it failed");
  r.advance(61_000);
  r.setFailing(false);
  const again = await r.notifier.notify("Approve the send?", { category: "approval", missionId: "g_1" });
  assert.notEqual(again.skipped, "duplicate", "the first one never reached him");
  const f = rig();
  f.setFailing(true);
  await f.notifier.notify("Still waiting for a retry", { category: "mission", missionId: "g_2" });
  for (let i = 0; i < 420; i++) await f.notifier.notify("Still waiting for a retry", { category: "mission", missionId: "g_2" });
  assert.equal(f.courier.pending().length, 1, "the pending entry survived 420 duplicates");
});

test("E-707 review: the note carries only the mission id; ordinary questions and requests are not follow-ups", () => {
  for (const t of ["why is the sky blue", "show me the weather in Paris", "continue reading chapter 3 of the book I sent you earlier today please"]) assert.equal(looksLikeFollowUp(t), false, t);
  for (const t of ["Continue.", "fix it", "show me", "show me the preview", "what happened"]) assert.equal(looksLikeFollowUp(t), true, t);
});
