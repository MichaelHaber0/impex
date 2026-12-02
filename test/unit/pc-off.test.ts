// PC off: a reminder set on the PC still fires on the server and reaches Michael's phone (ADR-0098).
// The server's network is simulated from the committed egress allowlist (deploy/impex-egress.service): any other
// host fails the way it did on the real server ("fetch failed").
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { handleScheduleCommand, remoteScheduleService } from "../../src/scheduler/remote.ts";
import { createSchedule } from "../../src/scheduler/store.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import { runTelegramBot, type TelegramApi } from "../../src/telegram/bot.ts";
import { testApp } from "./helpers.ts";

const ME = 42;
const TOPIC = "impex-test-topic-123456";
const unit = fs.readFileSync(path.resolve(import.meta.dirname, "../../deploy/impex-egress.service"), "utf8");
const ALLOWED = new Set(/^Environment=IMPEX_EGRESS_ALLOW=(\S+)/m.exec(unit)![1]!.split(","));

/** The server's way out: only allowlisted hosts answer. */
function serverNetwork(down: string[] = []) {
  const reached: string[] = [];
  const fetch = (async (input: string | URL | Request) => {
    const host = new URL(input instanceof Request ? input.url : String(input)).host;
    if (!ALLOWED.has(host) || down.includes(host)) throw new TypeError("fetch failed");
    reached.push(host);
    return new Response("{}", { status: 201 });
  }) as typeof globalThis.fetch;
  return { fetch, reached };
}

function phone(host: string) {
  const ecdh = crypto.createECDH("prime256v1");
  return {
    endpoint: `https://${host}/send/abc`,
    keys: { p256dh: ecdh.generateKeys().toString("base64url"), auth: crypto.randomBytes(16).toString("base64url") },
  };
}

function server(net: ReturnType<typeof serverNetwork>) {
  const made = testApp({ gemini: [] }, { IMPEX_NTFY_TOPIC: TOPIC }, { fetch: net.fetch });
  made.app.webPush.subscribe(phone("web.push.apple.com"));
  made.app.webPush.subscribe(phone("fcm.googleapis.com"));
  return made.app;
}

test("PC off: a reminder set on the PC fires on the server and reaches the phone, with no Telegram text", async () => {
  const net = serverNetwork();
  const app = server(net);
  const pcFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-pc-")), "schedule.json");
  let pcOn = true;
  const pc = remoteScheduleService({
    local: createSchedule(pcFile),
    send: async (cmd) => {
      assert.ok(pcOn, "nothing may need the PC after it is off");
      return handleScheduleCommand(app.schedule, cmd, () => Date.now() - 9_900); // due in a moment, not in 10 s
    },
  });
  await pc.tool("schedule_task", { message: "Take the pills.", in_seconds: 10 }, { signal: new AbortController().signal, now: Date.now, fetch: net.fetch });
  pcOn = false;
  assert.equal(createSchedule(pcFile).list().length, 0, "the PC keeps no copy");

  const texts: string[] = [];
  const ac = new AbortController();
  const tg: TelegramApi = {
    getUpdates: (_o, _t, signal) => new Promise((resolve) => { const end = () => resolve([]); signal.addEventListener("abort", end, { once: true }); setTimeout(end, 3_000); }),
    async sendMessage(_c, text) { texts.push(text); },
  };
  const watch = setInterval(() => { if (net.reached.length >= 3) ac.abort(); }, 20);
  const limit = setTimeout(() => ac.abort(), 2_500);
  await runTelegramBot(app, { api: tg, allowedChats: new Set([ME]), signal: ac.signal, scheduleEveryMs: 30 });
  clearInterval(watch);
  clearTimeout(limit);

  assert.deepEqual([...net.reached].sort(), ["fcm.googleapis.com", "ntfy.sh", "web.push.apple.com"]);
  assert.ok(!texts.some((t) => t.includes("Take the pills.")), "reminders are not texted on Telegram");
  assert.ok(app.inbox.after(0).some((i) => i.text === "Take the pills."));
});

test("a scheduled message falls back to email only when no phone push got through", async () => {
  for (const down of [[], ["ntfy.sh", "web.push.apple.com", "fcm.googleapis.com"]]) {
    const net = serverNetwork(down);
    const app = server(net);
    const mails: string[] = [];
    app.notifier.addChannel({ name: "email", priority: 40, kind: "push", send: async (text) => void mails.push(text) });
    app.schedule.add({ objective: "Remind Michael: stretch", message: "stretch", at: Date.now() - 1, repeat: "none" });
    await runDueJobs(app, app.schedule, { signal: new AbortController().signal, deliver: async () => {} });
    assert.deepEqual(mails, down.length ? ["stretch"] : []);
  }
});

test("a channel the interface already delivered on is not sent to again", async () => {
  const net = serverNetwork();
  const app = server(net);
  const mails: string[] = [];
  app.notifier.addChannel({ name: "email", priority: 40, kind: "push", send: async (text) => void mails.push(text) });
  app.schedule.add({ objective: "Remind Michael: stretch", message: "stretch", at: Date.now() - 1, repeat: "none" });
  await runDueJobs(app, app.schedule, { signal: new AbortController().signal, covers: ["email"], deliver: async () => {} });
  assert.deepEqual(mails, []);
  assert.equal(net.reached.filter((h) => h === "ntfy.sh").length, 1);
});

test("a push list emptied by the push service does not count as delivered", async () => {
  const app = server(serverNetwork(["ntfy.sh"]));
  app.webPush.unsubscribe(phone("web.push.apple.com").endpoint);
  app.webPush.unsubscribe(phone("fcm.googleapis.com").endpoint);
  const mails: string[] = [];
  app.notifier.addChannel({ name: "email", priority: 40, kind: "push", send: async (text) => void mails.push(text) });
  app.schedule.add({ objective: "Remind Michael: stretch", message: "stretch", at: Date.now() - 1, repeat: "none" });
  await runDueJobs(app, app.schedule, { signal: new AbortController().signal, deliver: async () => {} });
  assert.deepEqual(mails, ["stretch"]);
});
