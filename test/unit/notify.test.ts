import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ApprovalRequest } from "../../src/brain/agent.ts";
import { createSettings } from "../../src/config/settings.ts";
import { createApprovalDesk } from "../../src/notify/approvals.ts";
import { desktopChannel, speakable, speakScript, toastScript } from "../../src/notify/desktop.ts";
import { createInbox } from "../../src/notify/inbox.ts";
import { createNotifier, type Channel } from "../../src/notify/notifier.ts";
import { createSmsChannel, smsBody } from "../../src/notify/sms.ts";
import { createLogger } from "../../src/shared/logger.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-notify-"));
const logger = () => createLogger({ file: path.join(tmp(), "log.jsonl"), level: "info", secrets: ["TWILIO-SECRET"] });
const req: ApprovalRequest = { tool: "run_command", input: { command: "dir" }, risk: "consequential", reason: "it changes the PC" };
const channel = (name: string, priority: number, sent: string[], extra: Partial<Channel> = {}): Channel => ({
  name, priority, kind: "push", send: async (text) => void sent.push(`${name}:${text}`), ...extra,
});

test("inbox: ids only grow, survive a restart, and 'after' returns what a window has not shown yet", () => {
  const file = path.join(tmp(), "inbox.json");
  const inbox = createInbox(file, () => 1000);
  assert.equal(inbox.latestId(), 0);
  const a = inbox.add({ kind: "message", text: "one" });
  const b = inbox.add({ kind: "result", text: "two", title: "Scheduled: x", session: "s1" });
  assert.deepEqual([a.id, b.id], [1, 2]);
  assert.deepEqual(inbox.after(1).map((i) => i.text), ["two"]);
  const again = createInbox(file);
  assert.equal(again.latestId(), 2);
  assert.equal(again.add({ kind: "alert", text: "three" }).id, 3);
  assert.equal(again.after(0)[1]?.session, "s1");
});

test("inbox keeps the newest 200 and never reuses an id", () => {
  const inbox = createInbox(path.join(tmp(), "inbox.json"));
  for (let i = 0; i < 205; i++) inbox.add({ kind: "message", text: `m${i}` });
  assert.equal(inbox.after(0, 500).length, 200);
  assert.equal(inbox.latestId(), 205);
});

test("notify: always the inbox, then the first phone channel that works; local channels always", async () => {
  const sent: string[] = [];
  const n = createNotifier({ inbox: createInbox(path.join(tmp(), "i.json")), logger: logger() });
  assert.deepEqual((await n.notify("hello")).delivered, ["inbox"]);
  n.addChannel(channel("email", 40, sent));
  n.addChannel(channel("telegram", 10, sent));
  n.addChannel({ ...channel("desktop", 80, sent), kind: "local" });
  const r = await n.notify("ping", { title: "T" });
  assert.deepEqual(r.delivered, ["inbox", "telegram", "desktop"]);
  assert.deepEqual(sent, ["telegram:ping", "desktop:ping"]);
  assert.deepEqual(n.channels(), ["telegram", "email", "desktop"]);
});

test("notify: a failing channel falls through to the next; urgent goes everywhere; nothing throws", async () => {
  const sent: string[] = [];
  const inbox = createInbox(path.join(tmp(), "i.json"));
  const n = createNotifier({ inbox, logger: logger() });
  n.addChannel({ ...channel("telegram", 10, sent), send: async () => { throw new Error("bot blocked"); } });
  n.addChannel(channel("sms", 30, sent));
  n.addChannel(channel("email", 40, sent));
  const r = await n.notify("x");
  assert.deepEqual(r.delivered, ["inbox", "sms"]);
  assert.deepEqual(r.failed, [{ channel: "telegram", error: "bot blocked" }]);
  sent.length = 0;
  assert.deepEqual((await n.notify("y", { urgent: true })).delivered, ["inbox", "sms", "email"]);
  assert.equal(inbox.after(0)[1]?.kind, "message");
  // deliver() sends without storing (the scheduler stores its own result)
  assert.equal((await n.deliver("z")).id, 0);
  assert.equal(inbox.latestId(), 2);
});

test("ask goes to the first channel that can ask; with none it declines", async () => {
  const n = createNotifier({ inbox: createInbox(path.join(tmp(), "i.json")), logger: logger() });
  assert.equal(n.canAsk(), false);
  assert.equal(await n.ask(req, "a goal"), false);
  n.addChannel(channel("sms", 30, []));
  const leave = n.addChannel({ ...channel("telegram", 10, []), ask: async (r, context) => r.tool === "run_command" && context === "a goal" });
  assert.equal(n.canAsk(), true);
  assert.equal(await n.ask(req, "a goal"), true);
  leave();
  assert.equal(n.canAsk(), false);
});

test("approval desk: a question waits until it is answered, times out, or its task ends", async () => {
  const desk = createApprovalDesk({ timeoutMs: 30 });
  const asked = desk.ask("s1", { ...req, controls: ["Pay now"], named: { to: "Amy" } }, { context: 'goal "x"' });
  const [p] = desk.list();
  assert.deepEqual(p?.controls, ["Pay now"], "a server that asks him on can name the button too (E-1997)");
  assert.deepEqual(p?.named, { to: "Amy" });
  assert.equal(p?.tool, "run_command");
  assert.equal(p?.context, 'goal "x"');
  assert.equal(desk.answer(p!.id, true), true);
  assert.equal(await asked, true);
  assert.equal(desk.answer(p!.id, true), false);
  const quiet: ApprovalRequest = { ...req };
  assert.equal(await desk.ask("s1", quiet), false); // silence declines
  assert.equal(quiet.unanswered, "silence", "and is not told as a no of his (E-1527)");
  const ac = new AbortController();
  const gone = desk.ask("s1", req, { signal: ac.signal });
  ac.abort();
  assert.equal(await gone, false);
  assert.equal(desk.list().length, 0);
});

test("approver: 'always for this tool' and 'everything in this task' last for that task only", async () => {
  const desk = createApprovalDesk({ timeoutMs: 1000 });
  const signal = new AbortController().signal;
  const approve = desk.approver("s1", signal);
  const first = approve(req);
  desk.answer(desk.list()[0]!.id, true, "tool");
  assert.equal(await first, true);
  assert.equal(await approve(req), true); // remembered: no question
  const other = approve({ ...req, tool: "write_file" });
  assert.equal(desk.list().length, 1);
  desk.answer(desk.list()[0]!.id, true, "task");
  assert.equal(await other, true);
  assert.equal(await approve({ ...req, tool: "keyboard" }), true);
  // a new task starts from nothing
  const fresh = desk.approver("s1", signal)(req);
  assert.equal(desk.list().length, 1);
  desk.answer(desk.list()[0]!.id, false, "task");
  assert.equal(await fresh, false);
});

test("desktop: the toast script escapes the text; speech drops markup, code and links", () => {
  const script = toastScript("IMPEX <b>", `It's "done" & more\nline two`);
  assert.match(script, /ToastNotificationManager/);
  assert.match(script, /IMPEX &lt;b&gt;/);
  assert.match(script, /It&apos;s &quot;done&quot; &amp; more line two/); // XML-escaped, so no quote is left to break the PowerShell string
  assert.equal(speakable("**Done.** See `x.txt` and https://a.test/b?c=1\n```js\ncode\n```"), "Done. See x.txt and (link) (code omitted)");
  assert.match(speakable(`${"A sentence here. ".repeat(60)}`), /The rest is in the IMPEX window\.$/);
  assert.match(speakScript("hi"), /System\.Speech/);
});

test("desktop channel stays quiet while the chat window is open, and speaks only if Michael asked", async () => {
  const scripts: string[] = [];
  let open = true;
  let speak = false;
  const c = desktopChannel({
    logger: logger(), windowOpen: () => open, speak: () => speak,
    exec: async (script) => { scripts.push(script); return { stdout: "", stderr: "", code: 0 }; },
  });
  assert.equal(c.kind, "local");
  await c.send("hello", {});
  assert.equal(scripts.length, 0);
  open = false;
  await c.send("hello", { title: "Goal finished" });
  assert.equal(scripts.length, 1);
  assert.match(scripts[0]!, /Goal finished/);
  speak = true;
  await c.send("hello", {});
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(scripts.length, 3);
  assert.match(scripts[2]!, /SpeechSynthesizer/);
});

test("sms: posts to Twilio with basic auth, clips long text, never echoes the token", async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const ok = createSmsChannel({
    accountSid: "AC" + "a".repeat(32), authToken: "TWILIO-SECRET", from: "+15550001111", to: "+15550002222",
    fetch: (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response("{}", { status: 201 }); }) as typeof fetch,
  });
  await ok.send("Dinner at 8", { title: "Reminder" });
  assert.match(calls[0]!.url, /api\.twilio\.com\/2010-04-01\/Accounts\/ACa+\/Messages\.json$/);
  const form = new URLSearchParams(String(calls[0]!.init.body));
  assert.deepEqual([form.get("To"), form.get("From"), form.get("Body")], ["+15550002222", "+15550001111", "Reminder\nDinner at 8"]);
  assert.match((calls[0]!.init.headers as Record<string, string>).authorization!, /^Basic /);
  assert.ok(smsBody("x".repeat(5000)).length <= 1200);
  const bad = createSmsChannel({
    accountSid: "AC" + "a".repeat(32), authToken: "TWILIO-SECRET", from: "+1", to: "+2",
    fetch: (async () => new Response(JSON.stringify({ message: "Bad TWILIO-SECRET number", code: 21211 }), { status: 400 })) as typeof fetch,
  });
  await assert.rejects(bad.send("x", {}), (e: Error) => /SMS failed: Bad \[REDACTED\] number \(Twilio 21211\)/.test(e.message));
});

test("settings: validated, merged, cleared with null, and kept across restarts", () => {
  const file = path.join(tmp(), "settings.json");
  const s = createSettings(file);
  assert.deepEqual(s.get(), {});
  assert.equal(s.set({ autonomy: "auto", speakReplies: true }).autonomy, "auto");
  assert.throws(() => s.set({ autonomy: "godmode" }), /autonomy/);
  assert.throws(() => s.set({ somethingElse: 1 }));
  assert.deepEqual(createSettings(file).get(), { autonomy: "auto", speakReplies: true });
  assert.deepEqual(s.set({ autonomy: null }), { speakReplies: true });
  assert.deepEqual(s.set({ wakeWords: ["Jarvis", " impex "] }).wakeWords, ["jarvis", "impex"]);
});

const toolCall = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });

test("notify_michael reaches Michael without asking, and says where the message went", async () => {
  const { app } = testApp({ gemini: [toolCall("1", "notify_michael", { text: "The build finished." }), { reply: "Told him." }] });
  const sent: string[] = [];
  app.notifier.addChannel(channel("telegram", 10, sent));
  const reply = await app.orchestrator.handle(app.orchestrator.createSession(), "tell me when it is done");
  assert.equal(reply.steps[0]?.ok, true);
  assert.equal(reply.steps[0]?.denied, undefined);
  assert.match(reply.steps[0]!.output, /^Handed to: the IMPEX window \(not Telegram\)\. .*does not prove Michael has seen it/); // Telegram is skipped until Michael says so (2026-11-26)
  assert.deepEqual(sent, []);
  assert.equal(app.inbox.after(0)[0]?.text, "The build finished.");
});

test("the chat window's autonomy setting overrides .env while it is set, and only then", async () => {
  const steps = (): FakeStep[] => [toolCall("1", "schedule_task", { objective: "say hi", at: "2030-01-01T08:00:00+00:00" }), { reply: "ok" }];
  const { app } = testApp({ gemini: [...steps(), ...steps(), ...steps()] });
  // Michael asks for it: a schedule he did not ask for needs his yes at every autonomy level (ADR-0086, initiative.test.ts).
  const run = async () => (await app.orchestrator.handle(app.orchestrator.createSession(), "remind me to say hi on new year's day 2030")).steps[0];
  assert.equal(app.autonomy(), "ask");
  assert.equal((await run())?.denied, true); // no approval channel here, so asking means no
  app.settings.set({ autonomy: "full" });
  assert.equal(app.autonomy(), "full");
  assert.equal((await run())?.ok, true);
  app.settings.set({ autonomy: null });
  assert.equal((await run())?.denied, true);
});
