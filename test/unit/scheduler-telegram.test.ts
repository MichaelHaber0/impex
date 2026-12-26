// Reminders on time and without a model run, one IMPEX at a time, and Telegram reactions (audit 2026-11-25).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSchedule } from "../../src/scheduler/store.ts";
import { scheduleTools } from "../../src/scheduler/tools.ts";
import { reminderText, runDueJobs } from "../../src/scheduler/runner.ts";
import { getDatetime } from "../../src/tools/builtin/datetime.ts";
import { takeReaction } from "../../src/chat/hub.ts";
import { TELEGRAM_INSTRUCTIONS, runTelegramBot, type TelegramApi, type TgUpdate } from "../../src/telegram/bot.ts";
import { takeLock } from "../../src/cli/boot.ts";
import { runFromChat } from "../../src/scheduler/origin.ts";
import { testApp } from "./helpers.ts";

process.env.IMPEX_TIMEZONE = "America/New_York";
const tmp = (p: string) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const file = () => path.join(tmp("impex-sched2-"), "schedule.json");
const T0 = Date.parse("2026-11-25T01:21:00Z"); // 8:21 PM in New York, Nov 24
const ctx = { signal: new AbortController().signal, now: () => T0, fetch: globalThis.fetch };

test("schedule_task: in_seconds is a delay from now, shown in Michael's local time with the offset and the delay", async () => {
  const s = createSchedule(file(), () => T0);
  const [schedule] = scheduleTools(s);
  const out = String(await schedule!.run({ message: "Dribble a basketball.", in_seconds: 60 } as never, ctx));
  assert.match(out, /once at Tue, Nov 24, 8:22 PM EST \(2026-11-24T20:22:00-05:00, in 1 min 0 s\): I will send "Dribble a basketball\."/);
  const job = s.list()[0]!;
  assert.equal(job.nextRunAt, new Date(T0 + 60_000).toISOString());
  assert.equal(job.message, "Dribble a basketball.");
  await assert.rejects(schedule!.run({ message: "x", in_seconds: 60, at: "2026-11-24T20:30:00-05:00" } as never, ctx), /not both/);
});

test("E-389: at and in_seconds that name the same moment are accepted (the clock time wins); different moments are refused with both", async () => {
  const s = createSchedule(file(), () => T0);
  const [schedule] = scheduleTools(s);
  // live run 2026-12-12: "remind me tomorrow at 9am" came with both, the refusal cost a retry and the task ended incomplete
  const out = String(await schedule!.run({ message: "Call the dentist.", in_seconds: 3600, at: "2026-11-24T21:21:30-05:00" } as never, ctx));
  assert.match(out, /once at Tue, Nov 24, 9:21 PM EST/);
  assert.equal(s.list()[0]!.nextRunAt, new Date(Date.parse("2026-11-24T21:21:30-05:00")).toISOString());
  await assert.rejects(schedule!.run({ message: "y", in_seconds: 3600, at: "2026-11-24T23:30:00-05:00" } as never, ctx), /not both: they name different moments \(at is 2026-11-24T23:30:00-05:00, in_seconds 3600 from now is 2026-11-24T21:21:00-05:00\)/);
  assert.equal(s.list().length, 1, "nothing was added for the refused call");
});

test("schedule_task: a time in the past says what time it is now; at without an offset is Michael's local time", async () => {
  const s = createSchedule(file(), () => T0);
  const [schedule] = scheduleTools(s);
  await assert.rejects(schedule!.run({ message: "x", at: "2026-11-24T03:27:00+00:00" } as never, ctx), /in the past; it is now Tue, Nov 24, 8:21 PM EST \(2026-11-24T20:21:00-05:00/);
  await schedule!.run({ message: "x", at: "2026-11-24T20:30:00" } as never, ctx);
  assert.equal(s.list()[0]!.nextRunAt, "2026-11-25T01:30:00.000Z");
});

test("schedule_task: every_minutes or repeat without a time starts now", async () => {
  const s = createSchedule(file(), () => T0);
  const [schedule] = scheduleTools(s);
  await schedule!.run({ objective: "Check that the site is up", every_minutes: 5 } as never, ctx);
  await schedule!.run({ objective: "Hourly summary of my inbox", repeat: "hourly" } as never, ctx);
  assert.deepEqual(s.list().map((j) => j.nextRunAt), [new Date(T0).toISOString(), new Date(T0).toISOString()]);
  await assert.rejects(schedule!.run({ message: "x" } as never, ctx), /in_seconds/);
});

test("get_datetime prints the local time as ISO with its offset", async () => {
  const out = String(await getDatetime.run({}, ctx));
  assert.match(out, /Local \(America\/New_York\)/);
  assert.match(out, /Local ISO: 2026-11-24T20:21:00-05:00/);
});

test("a plain reminder is delivered verbatim with no model run; so is an old 'Remind Michael:' job", async () => {
  const { app, gemini } = testApp({ gemini: [] });
  const s = createSchedule(file(), () => T0);
  s.add({ objective: "Remind Michael: Dribble a basketball.", message: "Dribble a basketball.", at: T0 - 1000, repeat: "none" });
  s.add({ objective: "Remind Michael: Carl", at: T0 - 1000, repeat: "none" });
  const delivered: string[] = [];
  await runDueJobs(app, s, { deliver: async (_j, text) => void delivered.push(text), signal: new AbortController().signal });
  assert.equal(gemini.calls.length, 0);
  assert.deepEqual(delivered.sort(), ["Carl", "Dribble a basketball."]);
  assert.equal(s.list().length, 0);
  assert.equal(reminderText({ objective: "Remind Michael: x\nthen check the news" }), undefined, "a multi-line task still runs the model");
  assert.equal(reminderText({ objective: "Remind Michael: x", trigger: { kind: "feed", url: "https://e.com/rss" } }), undefined);
});

test("the schedule store starts every change from the file, so two processes do not wipe each other's jobs", () => {
  const f = file();
  const a = createSchedule(f, () => T0);
  const b = createSchedule(f, () => T0);
  const one = a.add({ objective: "first", at: T0 + 60_000, repeat: "none" });
  const two = b.add({ objective: "second", at: T0 + 120_000, repeat: "none" });
  assert.deepEqual(a.list().map((j) => j.id), [one.id, two.id], "a sees b's job");
  assert.equal(b.cancel(one.id), true, "b can cancel a's job");
  a.setResult(two.id, "done");
  assert.deepEqual(createSchedule(f).list().map((j) => [j.id, j.lastResult]), [[two.id, "done"]]);
});

test("the single-instance lock refuses a second live IMPEX and replaces one left by a dead process", () => {
  const dir = tmp("impex-lock-");
  const lock = path.join(dir, "impex.lock");
  fs.writeFileSync(lock, JSON.stringify({ pid: 2_147_483_000 })); // no such process
  const release = takeLock(dir);
  assert.equal(JSON.parse(fs.readFileSync(lock, "utf8")).pid, process.pid);
  assert.throws(() => takeLock(dir, process.pid + 1), /already running \(pid \d+\)/);
  release();
  assert.equal(fs.existsSync(lock), false);
});

test("a lock written before this machine booted is stale even when its pid now belongs to another program", () => {
  const dir = tmp("impex-lock-boot-");
  const lock = path.join(dir, "impex.lock");
  const live = process.ppid; // a running process that is not this one (as after a reboot gives the old pid away)
  const beforeBoot = new Date(Date.now() - os.uptime() * 1000 - 60_000).toISOString();
  fs.writeFileSync(lock, JSON.stringify({ pid: live, startedAt: beforeBoot }));
  const release = takeLock(dir);
  assert.equal(JSON.parse(fs.readFileSync(lock, "utf8")).pid, process.pid);
  release();
  fs.writeFileSync(lock, JSON.stringify({ pid: live, startedAt: new Date().toISOString() }));
  assert.throws(() => takeLock(dir), /already running/, "a lock from since the boot still counts");
});

test("[react:EMOJI] is found anywhere in a reply, also inside markup, and removed", () => {
  assert.deepEqual(takeReaction("*[react:❤️]* I'll keep doing that"), { emoji: "❤️", text: "I'll keep doing that" });
  assert.deepEqual(takeReaction("Done. [react:👍]"), { emoji: "👍", text: "Done." });
  assert.deepEqual(takeReaction("[react:👍]"), { emoji: "👍", text: "" });
  assert.deepEqual(takeReaction("plain"), { text: "plain" });
});

test("the Telegram instructions state the channel's facts", () => {
  assert.match(TELEGRAM_INSTRUCTIONS, /your reply IS the Telegram message/);
  assert.match(TELEGRAM_INSTRUCTIONS, /full path in your reply/);
  assert.match(TELEGRAM_INSTRUCTIONS, /Never say you have no Telegram ability/);
  assert.match(TELEGRAM_INSTRUCTIONS, /Never describe settings, commands or toggles you did not read in code or tool output/);
});

const ME = 111;
function api(batches: TgUpdate[][], failWith?: Error) {
  const sent: string[] = [];
  const reactions: Array<[number, number, string]> = [];
  const ac = new AbortController();
  let idle = 0;
  let polls = 0;
  let msgId = 500;
  const tg: TelegramApi = {
    async getUpdates() {
      polls++;
      if (failWith) { if (polls > 3) ac.abort(); throw failWith; } // the primary tells Michael at the third Conflict in a row
      await new Promise((r) => setTimeout(r, 10));
      const batch = batches.shift();
      if (!batch) { if (++idle > 20) ac.abort(); return []; }
      return batch;
    },
    async sendMessage(_chat, text) { sent.push(text); return ++msgId; },
    async setReaction(chat, id, emoji) { reactions.push([chat, id, emoji]); },
  };
  return { tg, sent, reactions, signal: ac.signal, polls: () => polls };
}
const msg = (update_id: number, message_id: number, text: string): TgUpdate => ({ update_id, message: { message_id, chat: { id: ME, type: "private" }, from: { id: ME }, text } });

test("Telegram: a reply that is only a reaction reacts to Michael's message and sends no text", async () => {
  const { app } = testApp({ gemini: [{ reply: "*[react:👍]*" }, { reply: "Sure. [react:❤️]" }] });
  const t = api([[msg(1, 41, "just thumbs up my message")], [msg(2, 42, "and a heart with words")]]);
  await runTelegramBot(app, { api: t.tg, allowedChats: new Set([ME]), signal: t.signal });
  assert.deepEqual(t.reactions, [[ME, 41, "👍"], [ME, 42, "❤️"]]);
  assert.deepEqual(t.sent, ["Sure."], "no '(no reply)', no marker as text");
});

test("Telegram: Michael's reaction to a reply is told to IMPEX with his next message", async () => {
  const { app, gemini } = testApp({ gemini: [{ reply: "Here is the plan." }, { reply: "Thanks!" }] });
  const reaction: TgUpdate = { update_id: 2, message_reaction: { chat: { id: ME }, message_id: 501, user: { id: ME }, old_reaction: [], new_reaction: [{ type: "emoji", emoji: "👍" }] } };
  const stranger: TgUpdate = { update_id: 3, message_reaction: { chat: { id: ME }, message_id: 501, user: { id: 999 }, new_reaction: [{ type: "emoji", emoji: "👎" }] } };
  const t = api([[msg(1, 10, "plan my day")], [reaction, stranger], [msg(4, 11, "next")]]);
  await runTelegramBot(app, { api: t.tg, allowedChats: new Set([ME]), signal: t.signal });
  // Beside his words, never in them (E-930): his message is exactly "next", the reaction is IMPEX's own note after it.
  const [his, note] = gemini.calls[1]?.messages.slice(-2) ?? [];
  assert.equal(his?.text, "next");
  assert.ok(!his?.internal);
  assert.match(note?.text ?? "", /\n\[Michael reacted 👍 to: "Here is the plan\."\]$/);
  assert.equal(note?.internal, true);
});

test("Telegram: a Conflict from another bot copy is logged as telegram_conflict, told once, and backs off", async () => {
  const { app, dataDir } = testApp({ gemini: [] });
  const told: string[] = [];
  app.notifier.addChannel({ name: "test", priority: 1, kind: "push", send: async (text) => void told.push(text) });
  const t = api([], new Error("Telegram getUpdates failed: Conflict: terminated by other getUpdates request; make sure that only one bot instance is running"));
  await runTelegramBot(app, { api: t.tg, allowedChats: new Set([ME]), signal: t.signal, conflictRetryMs: 5 });
  await new Promise((r) => setTimeout(r, 20));
  const log = fs.readFileSync(path.join(dataDir, "log.jsonl"), "utf8");
  assert.match(log, /telegram_conflict/);
  assert.doesNotMatch(log, /telegram_poll_failed/);
  assert.equal(told.filter((x) => /Two IMPEX copies/.test(x)).length, 1);
});

test("Telegram: a one-off reminder fires on time even while a long poll is waiting", async () => {
  const { app } = testApp({ gemini: [] });
  const seen: string[] = [];
  app.schedule.add({ objective: "Remind Michael: stretch", message: "stretch", at: Date.now() + 150, repeat: "none" });
  const ac = new AbortController();
  const tg: TelegramApi = {
    // One poll that waits like Telegram's 30 s long poll would, far longer than the reminder's delay.
    getUpdates: (_o, _t, signal) => new Promise((resolve) => { const end = () => resolve([]); signal.addEventListener("abort", end, { once: true }); setTimeout(end, 2_000); }),
    async sendMessage(_c, text) { seen.push(text); },
  };
  const started = Date.now();
  const watch = setInterval(() => {
    if (app.inbox.after(0).some((i) => i.text === "stretch")) { clearInterval(watch); ac.abort(); }
  }, 20);
  await runTelegramBot(app, { api: tg, allowedChats: new Set([ME]), signal: ac.signal, scheduleEveryMs: 50 });
  clearInterval(watch);
  assert.ok(Date.now() - started < 1_500, "delivered before the poll returned");
  assert.ok(app.inbox.after(0).some((i) => i.text === "stretch"));
});

test("a reminder asked for in Telegram remembers the chat; one asked for in the app does not", async () => {
  const s = createSchedule(file(), () => T0);
  const [schedule] = scheduleTools(s);
  const out = String(await runFromChat({ channel: "telegram", chatId: ME }, () => schedule!.run({ message: "Call Carl.", in_seconds: 60 } as never, ctx)));
  assert.match(out, /text it to Michael here in Telegram/);
  await schedule!.run({ message: "Water the plants.", in_seconds: 120 } as never, ctx);
  await runFromChat({ channel: "whatsapp", chatId: 5 }, () => schedule!.run({ message: "Other.", in_seconds: 180 } as never, ctx));
  assert.deepEqual(s.list().map((j) => [j.message, j.chatId]), [["Call Carl.", ME], ["Water the plants.", undefined], ["Other.", undefined]]);
});

test("Telegram: reminders go to the IMPEX app, not Telegram, even one set from Telegram (Michael, 2026-11-26)", async () => {
  const { app } = testApp({ gemini: [] });
  app.schedule.add({ objective: "Remind Michael: call Carl", message: "Call Carl.", at: Date.now() + 50, repeat: "none", chatId: ME });
  app.schedule.add({ objective: "Remind Michael: plants", message: "Water the plants.", at: Date.now() + 50, repeat: "none" });
  const ac = new AbortController();
  const seen: string[] = [];
  const tg: TelegramApi = {
    getUpdates: (_o, _t, signal) => new Promise((resolve) => { const end = () => resolve([]); signal.addEventListener("abort", end, { once: true }); setTimeout(end, 2_000); }),
    async sendMessage(_c, text) { seen.push(text); },
  };
  const watch = setInterval(() => {
    if (app.inbox.after(0).filter((i) => i.kind === "result").length >= 2) { clearInterval(watch); ac.abort(); }
  }, 20);
  await runTelegramBot(app, { api: tg, allowedChats: new Set([ME]), signal: ac.signal, scheduleEveryMs: 30 });
  clearInterval(watch);
  assert.deepEqual(seen, []);
  assert.deepEqual(app.inbox.after(0).filter((i) => i.kind === "result").map((i) => i.text).sort(), ["Call Carl.", "Water the plants."]);
});

// Bug B-08: two copies (the PC and the server) polled the same bot and split Michael's messages.
const CONFLICT = new Error("Telegram getUpdates failed: Conflict: terminated by other getUpdates request; make sure that only one bot instance is running");

test("Telegram standby: starts by watching, steps back after two Conflicts, does not poll while the primary works, and takes over when messages sit unread", async () => {
  const { app, dataDir } = testApp({ gemini: [{ reply: "I have it now" }] });
  const told: string[] = [];
  app.notifier.addChannel({ name: "test", priority: 1, kind: "push", send: async (text) => void told.push(text) });
  const ac = new AbortController();
  const sent: string[] = [];
  const order: string[] = [];
  // At start nobody reads (three unread looks: take over); after stepping back the primary reads at first, then stops.
  const pending = [1, 1, 1, 0, 1, 1, 1];
  let polls = 0;
  const tg: TelegramApi = {
    async getUpdates() {
      polls++;
      order.push("poll");
      if (polls <= 2) throw CONFLICT;
      await new Promise((r) => setTimeout(r, 5));
      if (polls === 3) return [msg(1, 10, "are you there")];
      if (sent.length || polls > 60) ac.abort();
      return [];
    },
    async sendMessage(_chat, text) { sent.push(text); return 1; },
    async pendingUpdates() { order.push("look"); return pending.shift() ?? 1; },
  };
  await runTelegramBot(app, { api: tg, allowedChats: new Set([ME]), signal: ac.signal, role: "standby", conflictRetryMs: 1, standbyProbeMs: 1 });
  assert.deepEqual(order.slice(0, 11), ["look", "look", "look", "poll", "poll", "look", "look", "look", "look", "poll", "poll"],
    "it starts by looking (F-6), stands by after two Conflicts, takes over after three unread looks, and confirms the batch before answering");
  assert.deepEqual(sent, ["I have it now"]);
  const log = fs.readFileSync(path.join(dataDir, "log.jsonl"), "utf8");
  assert.match(log, /telegram_standby/);
  assert.match(log, /telegram_takeover/);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(told.filter((x) => /stands by/.test(x)).length, 1, "told once, when it met the other copy; not at start-up");
  assert.equal(told.filter((x) => /Two IMPEX copies/.test(x)).length, 0, "a standby stepping back is not an alarm");
});

test("Telegram primary: keeps polling through a Conflict and never stands by", async () => {
  const { app, dataDir } = testApp({ gemini: [{ reply: "still me" }] });
  const ac = new AbortController();
  const sent: string[] = [];
  let polls = 0;
  let looks = 0;
  const tg: TelegramApi = {
    async getUpdates() {
      polls++;
      if (polls <= 2) throw CONFLICT;
      await new Promise((r) => setTimeout(r, 5));
      if (polls === 3) return [msg(1, 10, "hello")];
      if (sent.length || polls > 60) ac.abort();
      return [];
    },
    async sendMessage(_chat, text) { sent.push(text); return 1; },
    async pendingUpdates() { looks++; return 5; },
  };
  await runTelegramBot(app, { api: tg, allowedChats: new Set([ME]), signal: ac.signal, role: "primary", conflictRetryMs: 1 });
  assert.deepEqual(sent, ["still me"]);
  assert.equal(looks, 0);
  assert.doesNotMatch(fs.readFileSync(path.join(dataDir, "log.jsonl"), "utf8"), /telegram_standby/);
});

test("Telegram role: the server is the primary, a PC that knows of a server stands by, a copy on its own is the primary", async () => {
  const { telegramRole } = await import("../../src/telegram/bot.ts");
  assert.equal(telegramRole({}), "primary");
  assert.equal(telegramRole({ IMPEX_SYNC_HOST: "ubuntu@1.2.3.4" }), "standby");
  assert.equal(telegramRole({ IMPEX_SYNC_HOST: "ubuntu@1.2.3.4", IMPEX_PUBLIC_URL: "https://x.example" }), "primary");
  assert.equal(telegramRole({ IMPEX_SYNC_HOST: "ubuntu@1.2.3.4", IMPEX_TELEGRAM_ROLE: "primary" }), "primary");
  assert.equal(telegramRole({ IMPEX_TELEGRAM_ROLE: "Standby" }), "standby");
});

test("one Telegram listener per bot on a computer, whatever the data folder; the lock never holds the token", async () => {
  const { takeTelegramLock } = await import("../../src/cli/boot.ts");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-tglock-"));
  const token = "123456:SECRET_bot_token_value";
  const first = takeTelegramLock(token, dir);
  assert.equal(typeof first, "function");
  assert.deepEqual(takeTelegramLock(token, dir, process.pid + 1), { heldBy: String(process.pid) });
  assert.equal(typeof takeTelegramLock("999:another_bot", dir, process.pid + 1), "function", "another bot is free");
  const names = fs.readdirSync(dir).join(" ");
  assert.doesNotMatch(names, /SECRET|123456/);
  assert.doesNotMatch(fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join(" "), /SECRET/);
  (first as () => void)();
  assert.equal(typeof takeTelegramLock(token, dir, process.pid + 1), "function", "free again once released");
});

test("E-700 review: a scheduled result the courier called a duplicate is not sent again by the email/SMS fallback", async () => {
  const { app } = testApp({ gemini: [{ reply: "Prices are the same." }, { reply: "Prices are the same." }] });
  const reached: string[] = [];
  app.notifier.addChannel({ name: "phone", priority: 10, kind: "push", async send(text) { reached.push(text); return { state: "accepted" }; } });
  let now = T0;
  const s = createSchedule(file(), () => now);
  s.add({ objective: "Check the prices", at: T0 - 1000, repeat: "hourly" });
  const run = () => runDueJobs(app, s, { deliver: async () => {}, signal: new AbortController().signal });
  await run();
  assert.equal(reached.length, 1);
  now += 3_600_000 + 2000;
  await run(); // the same words an hour later: a duplicate inside the courier's window
  assert.equal(reached.length, 1, `the phone heard it once: ${JSON.stringify(reached)}`);
});
