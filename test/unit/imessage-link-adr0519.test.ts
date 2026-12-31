// His phone by iMessage (ADR-0519): the app links a phone number through a code texted from that phone, sends its reminders
// into that one chat, keeps what the line could not take and never sends a text twice. Mocked: Photon is the line helper's
// stub fetch and no phone is involved; the line, its HTTP server on loopback, SQLite and the app's link are the real code.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { createCourier } from "../../src/notify/courier.ts";
import { createIMessageLink, maskPhone, normalizePhone, textState, type IMessageLinkOptions } from "../../src/notify/imessage-link.ts";
import { createInbox } from "../../src/notify/inbox.ts";
import { createNotifier } from "../../src/notify/notifier.ts";
import { linkCode, unlinksApp, usesApp, usesLine } from "../../src/public/app-link.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { findChrome } from "../../src/browser/internal.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { createWho } from "../../src/http/who.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import { testApp } from "./helpers.ts";
import { openApp } from "./open-app.ts";
import { alice, bob, setup, until, type S } from "./public-line-helper.ts";

const viaProxy = (s: S, o: { down?: () => boolean; lose?: () => boolean } = {}): typeof fetch => (async (url: string | URL | Request, init?: RequestInit) => {
  if (o.down?.()) throw new TypeError("fetch failed");
  const res = await fetch(url, { ...init, headers: { ...(init?.headers as Record<string, string>), "x-impex-client-ip": "203.0.113.9" } });
  // The line did the work, and its answer never arrived.
  if (o.lose?.() && String(url).endsWith("/send")) { await res.arrayBuffer(); throw new DOMException("timed out", "TimeoutError"); }
  return res;
}) as typeof fetch;

function app(t: TestContext, s: S, more: Partial<IMessageLinkOptions> = {}, dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-link-"))) {
  const told: string[] = [], confirmed: string[] = [], links: boolean[] = [];
  const link = createIMessageLink({ file: path.join(dir, "imessage-link.json"), origin: s.base, fetch: viaProxy(s), tell: (title, text) => told.push(`${title}: ${text}`), confirmed: (key, state) => confirmed.push(`${key} ${state}`), onLinked: (on) => links.push(on), ...more });
  t.after(() => link.close());
  return { link, told, confirmed, links, dir };
}
/** Links alice's phone: the number in the app, the code texted from the phone. */
async function linked(t: TestContext, s: S, more: Partial<IMessageLinkOptions> = {}) {
  const a = app(t, s, more);
  const { code } = await a.link.begin("(202) 555-0111");
  assert.match((await s.say(alice, `link ${code}`))[0]!, /Your IMPEX app is linked/);
  await a.link.refresh();
  assert.equal(a.link.status().state, "linked");
  return a;
}

test("a phone number is normalized and checked, shown masked, and states are told apart", () => {
  for (const ok of ["(202) 555-0111", "202.555.0111", "1 202 555 0111", "+1 202-555-0111", "0012025550111"]) assert.equal(normalizePhone(ok), alice, ok);
  assert.equal(normalizePhone("+49 151 12340111"), "+4915112340111");
  for (const bad of ["", "555-0111", "202 555 011", "+1 102 555 0111", "call me", "+0 123456789", "2025550111 ext 4"]) assert.throws(() => normalizePhone(bad), /phone number|country code/, bad);
  assert.equal(maskPhone(alice), "+1 ••• ••• 0111");
  assert.equal(textState(["dispatched"]), "sent_to_apple");
  assert.equal(textState(["accepted", "delivered"]), "sent_to_apple", "one part not confirmed: not delivered");
  assert.equal(textState(["delivered", "read"]), "delivered");
  assert.equal(textState(["read"]), "read");
  assert.equal(textState(["queued"]), "accepted_by_line");
  assert.equal(textState(["unknown"]), "accepted_by_line");
  assert.equal(textState(["delivered", "failed"]), "failed");
  assert.equal(linkCode("Link 1234 5678."), "12345678");
  assert.equal(linkCode("link my app 12345678"), "12345678");
  for (const not of ["link 1234", "the link 1234 5678 is here", "send the link 1234 5678"]) assert.equal(linkCode(not), undefined, not);
  assert.ok(unlinksApp("Unlink my app") && usesApp("use my app") && usesLine("Use IMPEX here."));
  assert.ok(!unlinksApp("unlink my app from the store listing") && !usesApp("how do I use my app idea"));
});

test("linking: only the phone whose number was entered can text the code, and the test text really goes to that chat", async (t) => {
  const s = await setup(t, async () => ({ text: "from the model" }));
  await s.pair(alice); await s.pair(bob);
  const a = app(t, s);
  assert.equal(a.link.status().state, "none");
  await assert.rejects(a.link.begin("12345"), /country code/);
  const { code, phone } = await a.link.begin("202-555-0111");
  assert.equal(phone, "+1 ••• ••• 0111");
  assert.equal(a.link.status().state, "waiting");
  await assert.rejects(a.link.test(), /No phone is linked/, "nothing can be sent before the code was texted");
  assert.match((await s.say(bob, `link ${code}`))[0]!, /made for another phone number/, "somebody else's phone");
  assert.match((await s.say(alice, "link 0000 0000"))[0]!, /wrong or too old/);
  assert.match((await s.say(alice, `link ${code}`))[0]!, /Your IMPEX app is linked.*unlink my app/s);
  await until(() => a.link.status().state === "linked", "the app hears of the link by itself");
  assert.deepEqual(a.links, [true]);
  assert.match((await s.say(alice, `link ${code}`))[0]!, /wrong or too old/, "a code works once");
  const before = s.texts(alice).length, sent = await a.link.test();
  assert.equal(sent.state, "sent_to_apple", "Photon said dispatched: that is not delivered");
  assert.match(s.texts(alice).at(-1)!, /^IMPEX test\n\nThis is a test from your IMPEX app/);
  assert.equal(s.texts(alice).length, before + 1);
  assert.equal(s.texts(bob).some((x) => /test from your IMPEX app/.test(x)), false);
  const view = a.link.status();
  assert.deepEqual([view.phone, view.sender, view.twoWay, view.pending, view.failed, view.lastDelivered], ["+1 ••• ••• 0111", "impex-number", false, 0, 0, undefined]);
  // What is on disk names no number in the clear only where no sealer exists; with one, nothing readable is there.
  const sealed = app(t, s, { sealer: { protect: (b) => Buffer.from(b.toString("hex")), unprotect: (b) => Buffer.from(b.toString(), "hex") } });
  await sealed.link.begin(alice);
  assert.equal(/2025550111|secret/.test(fs.readFileSync(path.join(sealed.dir, "imessage-link.json"), "utf8")), false);
  assert.equal(sealed.link.status().phone, "+1 ••• ••• 0111");
});

test("a reminder goes out as \"IMPEX Reminder: ...\", once, whatever is repeated; and it is the first channel", async (t) => {
  const s = await setup(t, async () => ({ text: "from the model" }));
  await s.pair(alice);
  const a = await linked(t, s);
  const dir = a.dir, inbox = createInbox(path.join(dir, "inbox.json"));
  const courier = createCourier({ file: path.join(dir, "h.json"), prefsFile: path.join(dir, "p.json"), redact: (x) => x });
  const n = createNotifier({ inbox, courier, logger: createLogger({ file: path.join(dir, "log.jsonl"), level: "info", secrets: [] }) });
  t.after(() => courier.stop());
  const other: string[] = [];
  n.addChannel({ name: "ntfy", kind: "push", priority: 25, async send(text) { other.push(text); } });
  n.addChannel(a.link.channel);
  const r = await n.deliver("Finish your project.", { title: "Reminder: Finish your project.", category: "reminder" });
  assert.deepEqual([r.delivered, other], [["imessage"], []], "his phone got it by iMessage, so no second push");
  assert.equal(s.texts(alice).at(-1), "IMPEX Reminder: Finish your project.");
  const count = () => s.texts(alice).filter((x) => x === "IMPEX Reminder: Finish your project.").length;
  // The same message again under the same key (a restart between the send and the note of it): the line knows it.
  await a.link.channel.send("Finish your project.", { title: "Reminder: Finish your project.", key: r.entry! });
  await a.link.channel.send("Finish your project.", { title: "Reminder: Finish your project.", key: r.entry! });
  assert.equal(count(), 1);
  assert.equal(courier.get(r.entry!)!.channels.find((c) => c.name === "imessage")!.state, "accepted", "accepted, not delivered");
  const logged = path.join(dir, "log.jsonl");
  assert.equal(fs.existsSync(logged) && fs.readFileSync(logged, "utf8").includes("Finish your project"), false, "no content in the log");
});

test("the line is away: the reminder is kept over a restart, the other channel is told, and it arrives once when the line is back", async (t) => {
  const s = await setup(t, async () => ({ text: "from the model" }));
  await s.pair(alice);
  let down = false, lose = false, at = Date.now();
  const a = await linked(t, s, { fetch: viaProxy(s, { down: () => down, lose: () => lose }), now: () => at, setTimer: () => 0, clearTimer: () => {} });
  down = true;
  await assert.rejects(a.link.channel.send("Check the server.", { title: "Reminder: Check the server.", key: "k1" }), /does not answer.*Kept, and tried again by iMessage/);
  assert.deepEqual([a.link.status().pending, a.link.status().recent[0]!.state], [1, "retry"]);
  // A timeout after the line took it: the app cannot know, keeps it, and the retry is the same text to the line.
  down = false; lose = true;
  await assert.rejects(a.link.channel.send("Shut down the computer.", { title: "Reminder: Shut down the computer.", key: "k2" }), /Kept/);
  assert.equal(s.texts(alice).filter((x) => /Shut down the computer/.test(x)).length, 1, "it did go out");
  assert.equal(a.link.status().pending, 2);
  a.link.close();
  // The app restarts.
  lose = false;
  const again = createIMessageLink({ file: path.join(a.dir, "imessage-link.json"), origin: s.base, fetch: viaProxy(s), now: () => at, setTimer: () => 0, clearTimer: () => {} });
  t.after(() => again.close());
  assert.deepEqual([again.status().state, again.status().pending], ["linked", 2]);
  await again.work();
  assert.equal(again.status().pending, 2, "not before its time");
  at += 61_000;
  await again.work();
  assert.equal(again.status().pending, 0);
  assert.equal(s.texts(alice).filter((x) => x === "IMPEX Reminder: Check the server.").length, 1);
  assert.equal(s.texts(alice).filter((x) => x === "IMPEX Reminder: Shut down the computer.").length, 1, "no second text after the timeout");
  assert.deepEqual(again.status().recent.slice(0, 2).map((r) => [r.state, r.tries]), [["sent_to_apple", 2], ["sent_to_apple", 2]]);
});

test("a day without the line: given up, said in the IMPEX window, never dropped without a word", async (t) => {
  const s = await setup(t, async () => ({ text: "x" }));
  await s.pair(alice);
  let down = false, at = Date.now();
  const a = await linked(t, s, { fetch: viaProxy(s, { down: () => down }), now: () => at, setTimer: () => 0, clearTimer: () => {} });
  down = true;
  await assert.rejects(a.link.channel.send("Call the dentist.", { title: "Reminder: Call the dentist.", key: "k" }));
  for (let i = 0; i < 40 && a.link.status().pending; i++) { at += 61 * 60_000; await a.link.work(); }
  assert.deepEqual([a.link.status().pending, a.link.status().failed, a.link.status().recent[0]!.state], [0, 1, "gave_up"]);
  assert.match(a.told.join("\n"), /Not sent by iMessage: "Reminder: Call the dentist\." could not be sent to your phone by iMessage after \d+ tries over a day/);
});

test("what the line says later is passed on: delivered only when it saw that", async (t) => {
  let at = Date.parse("2026-12-31T12:00:00Z"), states = ["accepted"];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-link-")), asked: string[] = [];
  const stub = (async (url: string | URL | Request) => {
    const route = new URL(String(url)).pathname.split("/").at(-1)!;
    asked.push(route);
    if (route === "register") return Response.json({ id: "a".repeat(22), secret: "b".repeat(43) });
    if (route === "code") return Response.json({ code: "1234 5678", minutes: 15 });
    if (route === "state") return Response.json({ linked: true, twoWay: false });
    if (route === "wait") return new Promise<Response>(() => {});
    return Response.json({ states });
  }) as typeof fetch;
  const confirmed: string[] = [];
  const link = createIMessageLink({ file: path.join(dir, "l.json"), origin: "https://line.example", fetch: stub, now: () => at, setTimer: () => 0, clearTimer: () => {}, confirmed: (k, st) => confirmed.push(`${k} ${st}`) });
  t.after(() => link.close());
  await link.begin(alice);
  await link.refresh();
  assert.deepEqual(await link.channel.send("Stretch.", { title: "Reminder: Stretch.", key: "k" }), { state: "accepted", ref: "k" });
  await link.work();
  assert.equal(asked.includes("status"), false, "asked after half a minute, not at once");
  at += 31_000;
  await link.work();
  assert.deepEqual([link.status().recent[0]!.state, link.status().lastDelivered, confirmed], ["sent_to_apple", undefined, []]);
  states = ["delivered"];
  at += 120_000;
  await link.work();
  assert.deepEqual([link.status().recent[0]!.state, confirmed], ["delivered", ["k delivered"]]);
  assert.equal(link.status().lastDelivered, new Date(at).toISOString());
});

test("nobody else can use the line as a relay, and \"unlink my app\" from the phone ends it for the app too", async (t) => {
  const s = await setup(t, async () => ({ text: "from the model" }));
  await s.pair(alice); await s.pair(bob);
  const a = await linked(t, s);
  const ask = async (route: string, o: { method?: string; auth?: string; body?: object; origin?: string } = {}) => {
    const res = await fetch(`${s.base}/call/link/${route}`, { method: o.method ?? "POST", headers: { "x-impex-client-ip": "203.0.113.50", "content-type": "application/json", ...(o.auth ? { authorization: `Bearer ${o.auth}` } : {}), ...(o.origin ? { origin: o.origin } : {}) }, ...(o.method === "GET" ? {} : { body: JSON.stringify(o.body ?? {}) }) });
    return [res.status, await res.json() as Record<string, unknown>] as const;
  };
  const text = { key: "x1", text: "hello" };
  assert.equal((await ask("send", { body: text }))[0], 401, "no name");
  assert.equal((await ask("send", { body: text, auth: `${"a".repeat(22)}.${"b".repeat(43)}` }))[0], 401, "an invented name");
  const [, stranger] = await ask("register"), theirs = `${stranger.id}.${stranger.secret}`;
  assert.equal((await ask("send", { body: text, auth: theirs }))[0], 409, "registered, and linked to no chat");
  assert.equal((await ask("send", { body: { ...text, to: alice, phone: alice, account: "x" }, auth: theirs }))[0], 409, "a number in the request opens nothing");
  assert.equal((await ask("register", { origin: "https://evil.example" }))[0], 403, "no web page");
  assert.equal((await ask("code", { body: { phone: "2025550111" }, auth: theirs }))[0], 400);
  assert.equal(s.texts(alice).includes("hello") || s.texts(bob).includes("hello"), false);
  // The stranger knows her number and gets a code for it: only her own phone could text it, and she is told what it does.
  const [, got] = await ask("code", { body: { phone: alice }, auth: theirs });
  assert.match((await s.say(bob, `link ${String(got.code)}`))[0]!, /another phone number/);
  assert.equal((await ask("send", { body: text, auth: theirs }))[0], 409);
  // From her phone she ends everything.
  assert.match((await s.say(alice, "unlink my app"))[0]!, /Unlinked/);
  await assert.rejects(a.link.channel.send("Later.", { key: "after" }), /not linked to a chat|No phone is linked/);
  await until(() => a.link.status().state === "none", "the app knows");
  assert.deepEqual([a.link.status().state, a.links], ["none", [true, false]]);
  assert.match(a.told.join("\n"), /iMessage link ended/);
  assert.equal(s.texts(alice).includes("Later."), false);
  assert.match((await s.say(alice, "unlink my app"))[0]!, /No IMPEX app is linked/);
});

test("two-way: only after \"use my app\" from the phone do her texts go to her app, nobody else's do, and its answers come back", async (t) => {
  const s = await setup(t, async () => ({ text: "from the model" }));
  const account = await s.pair(alice); await s.pair(bob);
  const a = await linked(t, s), heard: string[] = [];
  a.link.onInbound((text) => heard.push(text));
  a.link.start();
  assert.equal((await s.say(alice, "Done."))[0], "from the model", "not switched on: the line answers as before");
  assert.match((await s.say(alice, "use my app"))[0]!, /it answers what you text here/);
  await until(() => a.link.status().twoWay, "the app learns of it");
  const models = s.asked.length, before = s.texts(alice).length;
  await s.text(alice, "Done.");
  await until(() => heard.length === 1, "her text reaches her app");
  await s.text(alice, "Cancel my 8 PM reminder");
  await until(() => heard.length === 2, "the next one too");
  await s.settle();
  assert.deepEqual([heard, s.asked.length, s.texts(alice).length], [["Done.", "Cancel my 8 PM reminder"], models, before], "no model of the line saw them and the line said nothing");
  await a.link.say("Cancelled your 8 PM reminder.");
  assert.equal(s.texts(alice).at(-1), "Cancelled your 8 PM reminder.");
  assert.equal((await s.say(bob, "Done."))[0], "from the model");
  assert.equal(heard.length, 2, "bob's texts go nowhere near her app");
  assert.match((await s.say(alice, "use IMPEX here"))[0]!, /I answer your texts here again/);
  assert.equal((await s.say(alice, "hello"))[0], "from the model");
  // STOP in capitals deletes her account on the line: the link goes with it.
  assert.equal(s.line.apps!.linked(account), true);
  await s.text(alice, "STOP");
  await s.settle();
  assert.equal(s.line.apps!.linked(account), false);
  await assert.rejects(a.link.channel.send("After.", { key: "gone" }));
  assert.equal(a.link.status().state, "none");
});

test("disconnect in the app forgets the number and the line forgets the app", async (t) => {
  const s = await setup(t, async () => ({ text: "x" }));
  const account = await s.pair(alice);
  const a = await linked(t, s);
  await a.link.disconnect();
  assert.deepEqual([a.link.status().state, a.link.status().phone, s.line.apps!.linked(account)], ["none", undefined, false]);
  assert.equal(fs.readFileSync(path.join(a.dir, "imessage-link.json"), "utf8").includes("0111"), false);
  await assert.rejects(a.link.test(), /No phone is linked/);
  const off = createIMessageLink({ file: path.join(a.dir, "off.json") });
  assert.equal(off.status().state, "off");
  await assert.rejects(off.begin(alice), /switched off/);
});

test("in the app: link the phone on the Connections page, send the test, and a due reminder of the existing engine arrives once as an iMessage", { skip: findChrome() ? false : "no Chrome or Edge here", timeout: 180_000 }, async (t) => {
  const s = await setup(t, async () => ({ text: "from the model" }));
  await s.pair(alice);
  const TOKEN = "i".repeat(32);
  const x = testApp({}, { IMPEX_IMESSAGE_URL: s.base }, { fetch: viaProxy(s) });
  t.after(() => x.app.close());
  const srv = await startHttpServer(x.app, { token: TOKEN, port: 0, who: createWho({ given: false }) });
  t.after(() => srv.close());
  const page = await openApp(t, `http://127.0.0.1:${srv.port}/#token=${TOKEN}`);
  const tile = `[...document.querySelectorAll("details.tile")].find((d) => d.querySelector("summary").textContent === "iMessage reminders")`;
  await page.until(`document.documentElement.dataset.appReady === "1" && (document.querySelector('[data-view="connections"]').click(), true)`, "Connections opens");
  await page.until(`${tile} && (${tile}.open = true)`, "the tile");
  await page.until(`${tile}.innerText.includes("Enter your phone number") && (${tile}.querySelector("input").value = "202 555 0111", ${tile}.querySelector("form button").click(), true)`, "the number is entered");
  const shown = await page.until<string>(`/link (\\d{4} \\d{4})/.exec(${tile}.innerText)?.[1]`, "the code is shown");
  assert.equal(await page.until<boolean>(`${tile}.innerText.includes("+1 ••• ••• 0111") && !${tile}.innerText.includes("2025550111")`, "the number is masked"), true);
  assert.match((await s.say(alice, `link ${shown}`))[0]!, /Your IMPEX app is linked/);
  await page.until(`${tile}.innerText.includes("Linked. Reminders you set here arrive on your phone") || ([...${tile}.querySelectorAll("button")].find((b) => b.textContent === "Check now").click(), false)`, "linked");
  await page.until(`${tile}.innerText.includes("the IMPEX iMessage number") && ([...${tile}.querySelectorAll("button")].find((b) => b.textContent === "Send a test iMessage").click(), true)`, "the test button");
  await until(() => s.texts(alice).some((m) => /test from your IMPEX app/.test(m)), "the test text is in her chat");
  await page.until(`${tile}.innerText.includes("handed to Apple's network, not confirmed")`, "the state is said as it is");
  if (process.env.IMPEX_TEST_PICTURES) fs.writeFileSync(path.join(process.env.IMPEX_TEST_PICTURES, "imessage-reminders-linked.png"), await page.picture());
  assert.deepEqual(x.app.notifier.channels().slice(0, 1), ["imessage"]);

  // "Remind me at 8 PM to finish my project": the schedule tool saved it; now it is due.
  const run = () => runDueJobs(x.app, x.app.schedule, { deliver: async () => {}, signal: new AbortController().signal });
  x.app.schedule.add({ objective: "Remind Michael: Finish your project.", message: "Finish your project.", at: Date.now() - 1000, repeat: "none" });
  const weekly = x.app.schedule.add({ objective: "Remind Michael: Review your projects.", message: "Review your projects.", at: Date.now() - 500, repeat: "weekly" });
  assert.equal(await run(), 2);
  await run();
  const got = (text: string) => s.texts(alice).filter((m) => m === text).length;
  assert.deepEqual([got("IMPEX Reminder: Finish your project."), got("IMPEX Reminder: Review your projects.")], [1, 1]);
  const left = x.app.schedule.list();
  assert.deepEqual(left.map((j) => j.id), [weekly.id], "the one-off is gone, the weekly one stays");
  assert.ok(Date.parse(left[0]!.nextRunAt) > Date.now() + 6 * 86_400_000, "next week");
  assert.equal(x.app.imessageLink.status().recent.filter((r) => r.title?.startsWith("Reminder: ")).every((r) => r.state === "sent_to_apple"), true);
});
