// Stage 4b: two IMPEX copies hold one Telegram bot (the PC and the server, B-08). Against one fake Telegram that,
// like the real one, lets the newest poll win and ends the older one with Conflict: every message is handled exactly
// once, by the primary while it lives, and by the standby copy after the primary is gone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runTelegramBot, type TelegramApi, type TgUpdate } from "../../src/telegram/bot.ts";
import { testApp } from "./helpers.ts";

const ME = 111;
const CONFLICT = new Error("Telegram getUpdates failed: Conflict: terminated by other getUpdates request; make sure that only one bot instance is running");
const msg = (n: number): TgUpdate => ({ update_id: n, message: { message_id: 100 + n, chat: { id: ME, type: "private" }, from: { id: ME }, text: `message ${n}` } });

/**
 * One bot at Telegram, as the real one behaves (F-6): the NEWEST getUpdates wins and the older request still waiting
 * ends with Conflict. Updates stay until a poll with a higher offset confirms them.
 */
function fakeTelegram() {
  const updates: TgUpdate[] = [];
  let acked = 0;
  let active: { who: string; kill: () => void } | undefined;
  const sentBy: Record<string, string[]> = {};
  const conflicts: Record<string, number> = {};
  const polls: Record<string, number> = {};
  const api = (who: string): TelegramApi => ({
    async getUpdates(offset, timeoutSec, signal) {
      polls[who] = (polls[who] ?? 0) + 1;
      if (active && active.who !== who) active.kill(); // the older request is terminated by this one
      let killed = false;
      const me = { who, kill: () => { killed = true; } };
      active = me;
      const conflict = () => { conflicts[who] = (conflicts[who] ?? 0) + 1; return CONFLICT; };
      acked = Math.max(acked, offset);
      for (let i = updates.length - 1; i >= 0; i--) if (updates[i]!.update_id < offset) updates.splice(i, 1); // confirmed updates are gone at Telegram
      try {
        const rounds = timeoutSec > 0 ? 6 : 1;
        for (let i = 0; i < rounds && !signal.aborted; i++) {
          if (killed) throw conflict();
          const fresh = updates.filter((u) => u.update_id >= offset);
          if (fresh.length) return fresh;
          if (rounds > 1) await new Promise((r) => setTimeout(r, 5));
        }
        if (killed) throw conflict();
        return [];
      } finally {
        if (active === me) active = undefined;
      }
    },
    async sendMessage(_c, text) { (sentBy[who] ??= []).push(text); return 1; },
    async pendingUpdates() { return updates.filter((u) => u.update_id >= acked).length; },
  });
  return { updates, api, sentBy, conflicts, polls };
}

const common = { allowedChats: new Set([ME]), conflictRetryMs: 1, standbyProbeMs: 30, standbyProbes: 5, scheduleEveryMs: 60_000 };
const until = async (cond: () => boolean) => { for (let i = 0; i < 600 && !cond(); i++) await new Promise((r) => setTimeout(r, 10)); };
const answered = (...calls: Array<Array<{ messages: Array<{ text: string }> }>>) =>
  calls.flat().map((c) => /message (\d+)/.exec(c.messages.at(-1)?.text ?? "")?.[1]).sort();

test("two copies, one bot: the standby never polls while the primary answers, and takes over when the primary is gone", { timeout: 30_000 }, async (t) => {
  const tg = fakeTelegram();
  const a = testApp({ gemini: Array.from({ length: 10 }, (_, i) => ({ reply: `A answers ${i}` })) });
  const b = testApp({ gemini: Array.from({ length: 10 }, (_, i) => ({ reply: `B answers ${i}` })) });
  const stopA = new AbortController();
  const stopB = new AbortController();
  t.after(() => { stopA.abort(); stopB.abort(); });
  const runA = runTelegramBot(a.app, { ...common, api: tg.api("A"), signal: stopA.signal, role: "primary" });
  await until(() => (tg.polls.A ?? 0) >= 1);
  // A message is already waiting when the standby starts: the case where both copies used to answer (F-6).
  tg.updates.push(msg(1));
  const runB = runTelegramBot(b.app, { ...common, api: tg.api("B"), signal: stopB.signal, role: "standby" });
  const within = async (pr: Promise<unknown>, what: string) => {
    let timer: NodeJS.Timeout | undefined;
    try { await Promise.race([pr, new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`${what} did not finish: A=${a.gemini.calls.length} B=${b.gemini.calls.length} sentBy=${JSON.stringify(tg.sentBy)} conflicts=${JSON.stringify(tg.conflicts)}`)), 8000); })]); } finally { clearTimeout(timer); }
  };

  for (const n of [2, 3]) { tg.updates.push(msg(n)); await new Promise((r) => setTimeout(r, 25)); }
  await until(() => (tg.sentBy.A ?? []).length >= 3);
  await new Promise((r) => setTimeout(r, 200)); // several standby probes
  assert.equal(a.gemini.calls.length, 3, "the primary handled all three");
  assert.equal(b.gemini.calls.length, 0, "the standby handled none of them");
  assert.equal(tg.polls.B ?? 0, 0, "the standby never polled, so it never cut the primary off");
  assert.deepEqual(tg.sentBy.B ?? [], [], "and it said nothing: no other copy was seen yet");

  // The primary goes away (the server stops). Messages that arrive now sit unread.
  stopA.abort();
  await within(runA, "primary");
  for (const n of [4, 5]) tg.updates.push(msg(n));
  await until(() => (tg.sentBy.B ?? []).filter((t) => /^B answers/.test(t)).length >= 2);
  stopB.abort();
  await within(runB, "standby");

  assert.equal(b.gemini.calls.length, 2, "the standby took over for exactly the two unread messages");
  assert.deepEqual(answered(a.gemini.calls, b.gemini.calls), ["1", "2", "3", "4", "5"], "every message handled once, none twice");
  a.app.close();
  b.app.close();
});

test("a primary that comes back takes the bot again; the standby steps back and no message is answered twice", { timeout: 30_000 }, async (t) => {
  const tg = fakeTelegram();
  const a = testApp({ gemini: Array.from({ length: 10 }, (_, i) => ({ reply: `A answers ${i}` })) });
  const b = testApp({ gemini: Array.from({ length: 10 }, (_, i) => ({ reply: `B answers ${i}` })) });
  const stopA = new AbortController();
  const stopB = new AbortController();
  t.after(() => { stopA.abort(); stopB.abort(); });
  // The standby is alone (the server is down): an unread message makes it take over.
  const runB = runTelegramBot(b.app, { ...common, api: tg.api("B"), signal: stopB.signal, role: "standby" });
  tg.updates.push(msg(1));
  await until(() => b.gemini.calls.length >= 1);
  assert.ok((tg.polls.B ?? 0) >= 1, "the standby took over");
  // The primary comes back. Newest poll wins, so the two meet; the standby steps back after its second Conflict.
  const runA = runTelegramBot(a.app, { ...common, api: tg.api("A"), signal: stopA.signal, role: "primary" });
  await until(() => (tg.sentBy.B ?? []).some((x) => /stands by/.test(x)));
  assert.ok((tg.sentBy.B ?? []).some((x) => /stands by/.test(x)), "the standby met the primary and stepped back");
  for (const n of [2, 3, 4]) { tg.updates.push(msg(n)); await new Promise((r) => setTimeout(r, 25)); }
  await until(() => answered(a.gemini.calls, b.gemini.calls).length >= 4);
  await new Promise((r) => setTimeout(r, 100));
  stopA.abort();
  stopB.abort();
  await Promise.all([runA, runB]);
  assert.deepEqual(answered(a.gemini.calls, b.gemini.calls), ["1", "2", "3", "4"], "every message handled once, none twice");
  a.app.close();
  b.app.close();
});

test("a standby whose confirming poll meets the primary leaves the batch to it instead of answering", { timeout: 10_000 }, async (t) => {
  const b = testApp({ gemini: [{ reply: "B answers" }] });
  const stop = new AbortController();
  t.after(() => stop.abort());
  const calls: Array<[number, number]> = [];
  let pending = 1;
  const api: TelegramApi = {
    async getUpdates(offset, timeoutSec) {
      calls.push([offset, timeoutSec]);
      if (calls.length === 1) return [msg(7)];
      if (calls.length === 2) throw CONFLICT; // the confirming poll: the primary is polling right now
      stop.abort();
      return [];
    },
    async sendMessage() { return 1; },
    async pendingUpdates() { return pending--; }, // one look shows an unread message, then the standby takes over
  };
  await runTelegramBot(b.app, { ...common, standbyProbes: 1, api, signal: stop.signal, role: "standby" });
  assert.deepEqual(calls.slice(0, 2), [[0, 30], [8, 0]], "it tried to confirm the batch before answering");
  assert.equal(b.gemini.calls.length, 0, "and left it to the primary when that failed");
  assert.equal(calls[2]?.[0], 0, "its own offset did not move past the batch");
  b.app.close();
});
