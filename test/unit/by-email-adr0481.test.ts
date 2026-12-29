// ADR-0481 (E-2640): IMPEX emails its owner only what is urgent. Mocked: a mailbox in memory, a scripted model.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { ApprovalRequest } from "../../src/brain/agent.ts";
import { runWithOrigin } from "../../src/brain/initiative.ts";
import { startAgent } from "../../src/cli/agent-runner.ts";
import { createEmailChannel } from "../../src/email/channel.ts";
import { emailTools } from "../../src/email/tools.ts";
import { createCourier } from "../../src/notify/courier.ts";
import { createInbox } from "../../src/notify/inbox.ts";
import { createNotifier } from "../../src/notify/notifier.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { createByEmail } from "../../src/notify/by-email.ts";
import { NOTIFY_TOOL } from "../../src/notify/tools.ts";
import { fakeGmail } from "./fake-gmail.ts";
import { testApp } from "./helpers.ts";

const ME = "michael@gmail.com";
const HOUR = 3_600_000;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const until = async (ok: () => boolean) => { for (let i = 0; i < 400 && !ok(); i++) await wait(5); };

/** The server as it is: mail and the IMPEX window, no Telegram. `use` runs while it is up. */
async function server(use: (h: { app: ReturnType<typeof testApp>["app"]; mails: ReturnType<typeof fakeGmail>["calls"]["sent"] }) => Promise<void>, replies: string[] = [], before?: (app: ReturnType<typeof testApp>["app"]) => void) {
  const g = fakeGmail({ inbox: [], address: ME });
  const { app } = testApp({ gemini: replies.map((reply) => ({ reply })) }, {}, { gmail: g.gmail });
  before?.(app);
  const ac = new AbortController();
  const channel = createEmailChannel(app, { gmail: g.gmail, account: ME, address: "michael+impex@gmail.com", allow: new Set([ME]), signal: ac.signal, sleep: () => wait(2) });
  const { done } = await startAgent(app, { email: { channel }, http: { token: "t".repeat(32), port: 0 }, signal: ac.signal, scheduleEveryMs: 5 });
  try { await use({ app, mails: g.calls.sent }); } finally { ac.abort(); await done; }
}

test("a result, a problem, a restart notice and a summary wait in the window; only the urgent one is mailed", async () => {
  await server(async ({ app, mails }) => {
    await app.notifier.notify("I restarted and am back.", { title: "IMPEX restarted", kind: "result" });
    await app.notifier.notify("I stopped working on it.", { category: "problem", priority: "high" });
    const r = await app.notifier.notify("Your week", { category: "summary" });
    assert.deepEqual(r.failed, []);
    assert.equal(r.skipped, undefined, "nothing is tried again by mail later");
    assert.equal(mails.length, 0);
    assert.equal(app.inbox.after(0).length, 3);
    await app.notifier.notify("Somebody changed your safeword.", { urgent: true });
    assert.deepEqual(mails.map((m) => m.body), ["Somebody changed your safeword."]);
  });
});

test("the result of a scheduled task is not mailed, a reminder for one moment that no phone took is, a daily one is not", async () => {
  await server(async ({ app, mails }) => {
    app.schedule.add({ objective: "Weather in Tel Aviv?", at: Date.now() - 1000, repeat: "none" });
    await until(() => app.inbox.after(0).some((i) => /Sunny/.test(i.text)));
    app.schedule.add({ objective: "water", message: "Drink water", at: Date.now() - 1000, repeat: "daily" });
    await until(() => app.inbox.after(0).some((i) => /Drink water/.test(i.text)));
    await wait(30);
    assert.equal(mails.length, 0);
    app.schedule.add({ objective: "call", message: "Call Bob", at: Date.now() - 1000, repeat: "none" });
    await until(() => mails.length > 0);
    await wait(30);
    assert.deepEqual(mails.map((m) => m.body), ["Call Bob"]);
  }, ["Sunny."]);
});

test("a reminder that his phone took is not mailed as well", async () => {
  await server(async ({ app, mails }) => {
    const phone: string[] = [];
    app.notifier.addChannel({ name: "ntfy", priority: 20, kind: "push", send: async (t) => void phone.push(t) });
    app.schedule.add({ objective: "call", message: "Call Bob", at: Date.now() - 1000, repeat: "none" });
    await until(() => phone.length > 0);
    await wait(30);
    assert.deepEqual([phone, mails.length], [["Call Bob"], 0]);
  });
});

test("a question of a background task waits in the window instead of his mailbox, and his yes there counts", async () => {
  await server(async ({ app, mails }) => {
    const req: ApprovalRequest = { tool: "run_command", input: { command: "dir" }, risk: "consequential", reason: "it changes the PC" };
    const answer = app.askMichael(req, "the background goal \"x\"");
    await until(() => app.approvals.list().length > 0);
    app.approvals.answer(app.approvals.list()[0]!.id, true);
    assert.equal(await answer, true);
    assert.equal(mails.length, 0);
  });
});

test("\"email me everything again\" brings the mails back, and only his own message can say so", async () => {
  await server(async ({ app, mails }) => {
    const prefs = app.tools.get("notification_preferences")!, ctx = { signal: new AbortController().signal, now: () => Date.now() } as never;
    const no = await runWithOrigin({ said: [], unattended: "a scheduled task" }, () => prefs.run({ email: "all" }, ctx)) as { failed?: boolean };
    assert.equal(no.failed, true);
    assert.equal(app.byEmail.mode(), "urgent");
    await prefs.run({ email: "all" }, ctx);
    await app.notifier.notify("Done.", { title: "Goal finished" });
    assert.deepEqual(mails.map((m) => m.body), ["Done."]);
    await prefs.run({ email: "urgent" }, ctx);
    await app.notifier.notify("Done too.", { title: "Goal finished" });
    assert.equal(mails.length, 1);
  });
});

test("the wish survives a restart, and holds repeating tasks ordered before it, not later ones", () => {
  const file = path.join(fs.mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "impex-by-email-")), "email-wish.json");
  let t = Date.parse("2026-12-29T12:00:00Z");
  const old = { createdAt: new Date(t - HOUR).toISOString(), repeat: "daily" }, later = { createdAt: new Date(t + HOUR).toISOString(), repeat: "daily" };
  const w = createByEmail({ file, now: () => t });
  w.begin();
  t += 5 * HOUR;
  const again = createByEmail({ file, now: () => t });
  again.begin(); // a second start moves nothing
  assert.deepEqual([again.holds(old), again.holds(later), again.holds({ ...old, repeat: "none" }), again.holds(undefined)], [true, false, false, false]);
  again.set("all");
  assert.deepEqual([createByEmail({ file }).mode(), createByEmail({ file }).holds(old)], ["all", false]);
});

test("a held task cannot mail him, however it writes his address; others still get their mail", async () => {
  const g = fakeGmail({ address: ME });
  const send = emailTools(g.gmail, { own: ["me@work.com"], keepOut: () => true }).find((t) => t.name === "email_send")!;
  const ctx = { signal: new AbortController().signal, now: () => Date.now() } as never;
  for (const to of ["me", ME, `Michael <${ME.toUpperCase()}>`, "me@work.com", "me, me@work.com", "m.ichael+news@googlemail.com"]) await assert.rejects(async () => send.run({ to, subject: "Morning", body: "News" }, ctx), /only when something is urgent/, to);
  assert.equal(g.calls.sent.length, 0);
  await send.run({ to: "bob@x.com", cc: ME, subject: "Invoice", body: "Hi" }, ctx);
  assert.equal(g.calls.sent.length, 1);
  const free = emailTools(g.gmail, { keepOut: () => false }).find((t) => t.name === "email_send")!;
  await free.run({ to: "me", subject: "Morning", body: "News" }, ctx);
  assert.equal(g.calls.sent.length, 2);
});

test("a repeating task from before is told not to mail him", async () => {
  const seen: string[] = [];
  await server(async ({ app }) => {
    const handle = app.orchestrator.handle.bind(app.orchestrator);
    app.orchestrator.handle = (s, text, o) => { seen.push(text); return handle(s, text, o); };
    await until(() => seen.length > 0);
    await wait(30);
  }, ["News."], (app) => void app.schedule.add({ objective: "Email me the news every morning", at: Date.now() - 1000, repeat: "daily" }));
  assert.match(seen[0] ?? "", /do not email him about this/);
});

test("notify_michael says that urgent also emails him", async () => {
  await server(async ({ app, mails }) => {
    const ctx = { signal: new AbortController().signal, now: () => Date.now() } as never;
    await app.tools.get(NOTIFY_TOOL)!.run({ text: "The report is ready." }, ctx);
    assert.equal(mails.length, 0);
    await app.tools.get(NOTIFY_TOOL)!.run({ text: "The shop is down.", urgent: true }, ctx);
    assert.equal(mails.length, 1);
  });
});

test("a summary he asked for is in the window when no phone takes it", async () => {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "impex-by-email-"));
  const timers: Array<() => void> = [], mails: string[] = [];
  const inbox = createInbox(path.join(dir, "inbox.json"));
  const courier = createCourier({ file: path.join(dir, "h.json"), prefsFile: path.join(dir, "p.json"), daily: "0 8 * * *", setTimer: (fn) => (timers.push(fn), fn), clearTimer: () => {} });
  const n = createNotifier({ inbox, courier, logger: createLogger({ file: path.join(dir, "log.jsonl"), level: "info", secrets: [] }) });
  n.addChannel({ name: "email", priority: 40, kind: "push", urgentOnly: () => true, send: async (t) => void mails.push(t) });
  await n.notify("The site is built.", { category: "mission", title: "Goal finished" });
  timers.at(-1)!();
  await until(() => inbox.after(0).length > 1);
  assert.equal(inbox.after(0)[1]?.title, "Daily summary");
  assert.equal(mails.length, 0);
  courier.stop();
});

test("with Telegram running, a one-time reminder that Telegram leaves out is still mailed", async () => {
  const g = fakeGmail({ inbox: [], address: ME });
  const { app } = testApp({}, {}, { gmail: g.gmail });
  const mails: string[] = [];
  app.notifier.addChannel({ name: "email", priority: 40, kind: "push", urgentOnly: () => true, send: async (t) => void mails.push(t) });
  app.schedule.add({ objective: "call", message: "Call Bob", at: Date.now() - 1000, repeat: "none" });
  await runDueJobs(app, app.schedule, { deliver: async () => {}, covers: ["telegram"], signal: new AbortController().signal });
  assert.deepEqual(mails, ["Call Bob"]);
});

test("a wish file that cannot be read stops neither the start nor a message", () => {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "impex-by-email-")), warned: string[] = [];
  fs.mkdirSync(path.join(dir, "email-wish.json"));
  const w = createByEmail({ file: path.join(dir, "email-wish.json"), warn: (d) => void warned.push(d) });
  w.begin();
  assert.equal(w.mode(), "urgent");
  assert.ok(warned.length > 0);
});
