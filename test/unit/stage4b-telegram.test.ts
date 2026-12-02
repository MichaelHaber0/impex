// Stage 4b: two IMPEX copies hold one Telegram bot (the PC and the server, B-08). Against one fake Telegram that,
// like the real one, lets a single copy poll and answers the other with Conflict: every message is handled exactly
// once, by the primary while it lives, and by the standby copy after the primary is gone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runTelegramBot, type TelegramApi, type TgUpdate } from "../../src/telegram/bot.ts";
import { testApp } from "./helpers.ts";

const ME = 111;
const CONFLICT = new Error("Telegram getUpdates failed: Conflict: terminated by other getUpdates request; make sure that only one bot instance is running");
const msg = (n: number): TgUpdate => ({ update_id: n, message: { message_id: 100 + n, chat: { id: ME, type: "private" }, from: { id: ME }, text: `message ${n}` } });

/** One bot at Telegram: one poller at a time (the first holds it while it keeps polling), updates stay until a poll confirms them. */
function fakeTelegram() {
  const updates: TgUpdate[] = [];
  let acked = 0;
  let owner: string | undefined;
  let ownerSeen = 0;
  const sentBy: Record<string, string[]> = {};
  const conflicts: Record<string, number> = {};
  const api = (who: string): TelegramApi => ({
    async getUpdates(offset, _t, signal) {
      const now = Date.now();
      if (owner && owner !== who && now - ownerSeen < 40) { conflicts[who] = (conflicts[who] ?? 0) + 1; throw CONFLICT; }
      owner = who;
      ownerSeen = now;
      acked = Math.max(acked, offset);
      for (let i = updates.length - 1; i >= 0; i--) if (updates[i]!.update_id < offset) updates.splice(i, 1); // confirmed updates are gone at Telegram
      for (let i = 0; i < 4 && !signal.aborted; i++) {
        const fresh = updates.filter((u) => u.update_id >= offset);
        if (fresh.length) { ownerSeen = Date.now(); return fresh; }
        await new Promise((r) => setTimeout(r, 5));
      }
      ownerSeen = Date.now();
      return [];
    },
    async sendMessage(_c, text) { (sentBy[who] ??= []).push(text); return 1; },
    async pendingUpdates() { return updates.filter((u) => u.update_id >= acked).length; },
  });
  return { updates, api, sentBy, conflicts };
}

test("two copies, one bot: the primary answers everything once, the standby stays quiet, and takes over when the primary is gone", { timeout: 30_000 }, async (t) => {
  const tg = fakeTelegram();
  const a = testApp({ gemini: Array.from({ length: 10 }, (_, i) => ({ reply: `A answers ${i}` })) });
  const b = testApp({ gemini: Array.from({ length: 10 }, (_, i) => ({ reply: `B answers ${i}` })) });
  const stopA = new AbortController();
  const stopB = new AbortController();
  t.after(() => { stopA.abort(); stopB.abort(); });
  const common = { allowedChats: new Set([ME]), conflictRetryMs: 1, standbyProbeMs: 30, scheduleEveryMs: 60_000 };
  const runA = runTelegramBot(a.app, { ...common, api: tg.api("A"), signal: stopA.signal, role: "primary" });
  await new Promise((r) => setTimeout(r, 15));
  const runB = runTelegramBot(b.app, { ...common, api: tg.api("B"), signal: stopB.signal, role: "standby" });
  const within = async (pr: Promise<unknown>, what: string) => {
    let timer: NodeJS.Timeout | undefined;
    try { await Promise.race([pr, new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`${what} did not finish: A=${a.gemini.calls.length} B=${b.gemini.calls.length} sentBy=${JSON.stringify(tg.sentBy)} conflicts=${JSON.stringify(tg.conflicts)}`)), 8000); })]); } finally { clearTimeout(timer); }
  };
  const until = async (cond: () => boolean) => { for (let i = 0; i < 600 && !cond(); i++) await new Promise((r) => setTimeout(r, 10)); };

  for (const n of [1, 2, 3]) { tg.updates.push(msg(n)); await new Promise((r) => setTimeout(r, 25)); }
  await until(() => (tg.sentBy.A ?? []).length >= 3);
  assert.equal(a.gemini.calls.length, 3, "the primary handled all three");
  assert.equal(b.gemini.calls.length, 0, "the standby handled none of them");
  assert.deepEqual((tg.sentBy.B ?? []).filter((t) => !/stands by/.test(t)), [], "and said nothing, apart from telling Michael once that it stands by");

  // The primary goes away (the server stops). Messages that arrive now sit unread.
  stopA.abort();
  await within(runA, "primary");
  await new Promise((r) => setTimeout(r, 60));
  for (const n of [4, 5]) tg.updates.push(msg(n));
  await until(() => (tg.sentBy.B ?? []).filter((t) => /^B answers/.test(t)).length >= 2);
  stopB.abort();
  await within(runB, "standby");

  assert.equal(b.gemini.calls.length, 2, "the standby took over for exactly the two unread messages");
  const handled = [...a.gemini.calls, ...b.gemini.calls].map((c) => /message (\d)/.exec(c.messages.at(-1)?.text ?? "")?.[1]).sort();
  assert.deepEqual(handled, ["1", "2", "3", "4", "5"], "every message handled once, none twice");
  a.app.close();
  b.app.close();
  assert.ok((tg.conflicts.B ?? 0) >= 2, "the standby did hit the Conflict that sent it to stand by");
});
