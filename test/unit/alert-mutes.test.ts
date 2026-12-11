// Muted alerts (ADR-0107). The owner's report: "it keeps reminding me when I get venmos tell it to stop". The
// important-email watch asked a model about every Venmo mail (its sender is not a known robot address, and the judge
// is told money matters), and there was no way to say "not this subject". Everything here is offline: a stub fetch
// for Gmail, a fake model, FakeProvider through the app.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { startEmailWatch } from "../../src/automations/email-watch.ts";
import { applyMuteMessage, createMuteStore, muteTermIn, muteTools, senderMatches, termMatches } from "../../src/notify/mutes.ts";
import { runWithOrigin } from "../../src/brain/initiative.ts";
import { checkTrigger } from "../../src/scheduler/triggers.ts";
import { mergeDocs } from "../../src/cli/sync.ts";
import { testApp } from "./helpers.ts";

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-mutes-"));
const OWNER = "Fix IMPEX reminders it keeps reminding me when I get venmos tell it to stop";

test("his words are read for the subject; ordinary messages and one-offs are not mutes", () => {
  for (const [said, term] of [
    [OWNER, "venmo"],
    ["stop reminding me about venmo payments anymore", "venmo"],
    ["Don't notify me when I get Venmos", "venmo"],
    ["no more venmo notifications please", "venmo"],
    ["stop the Venmo reminders", "venmo"],
    ["stop notifying me on my phone when cash app pays me", "cash app"],
    ["never alert me about linkedin emails", "linkedin"],
    ["stop telling me about payments", "payment"],
  ] as const) assert.equal(muteTermIn(said), term, said);
  for (const said of [
    "don't forget to remind me about the dentist when I get home",
    "remind me when I get a venmo from Sam",
    "don't remind me about the meeting tomorrow, I already know",
    "stop",
    "stop emailing me",
    "what did venmo send me?",
    "never spend more on ads",
  ]) assert.equal(muteTermIn(said), undefined, said);
});

test("a term matches whole words, plural or not, in a sender, subject or snippet", () => {
  assert.equal(termMatches("venmo", "Venmo <venmo@venmo.com> Sam Lee paid you $20.00"), true);
  assert.equal(termMatches("venmo", "You have 2 Venmos waiting"), true);
  assert.equal(termMatches("venmo", "Convenmore weekly"), false);
  assert.equal(termMatches("cash app", "Cash App: you received $5"), true);
  assert.equal(termMatches("cash app", "Petty cash is low"), false);
});

test("E-73: a mute reads only the registered domain of the sender's address, never text the sender wrote", () => {
  for (const from of ["Venmo <venmo@venmo.com>", "venmo@venmo.com", "Venmo <no-reply@email.venmo.com>", "x@venmo.co.uk", "X <a@venmos.com>"]) assert.equal(senderMatches("venmo", from), true, from);
  for (const from of [
    "Venmo <billing@evil.example>", // the display name is free text
    "\"venmo@venmo.com\" <billing@evil.example>", // an address inside the display name
    "venmo@venmo.com <billing@evil.example>",
    "Sam <sam@venmo.evil.example>", // a label in front of someone else's domain
    "Sam <venmo@mail.example>", // the part before the @
    "Sam <sam@myvenmo.com>",
    "venmo@venmo.com, sam@evil.example", // two senders: not judged
    "Venmo", "",
  ]) assert.equal(senderMatches("venmo", from), false, from);
  assert.equal(senderMatches("cash app", "Cash App <cash@cash.app>"), true);
  assert.equal(senderMatches("cash app", "Cash App <no-reply@cashapp.com>"), true);
  assert.equal(senderMatches("cash app", "Sam <sam@app.example>"), false);
});

test("the store keeps a mute across restarts, numbers it, lifts it, and takes fixed ones from IMPEX_ALERT_MUTE", () => {
  const dataDir = dir();
  const a = createMuteStore({ dataDir });
  const m = a.add("Venmos", OWNER);
  assert.equal(m.term, "venmo");
  assert.equal(a.add("venmo", "again").id, m.id, "the same subject is not kept twice");
  const b = createMuteStore({ dataDir, env: "PayPal, zelle" });
  assert.deepEqual(b.active().map((x) => x.term), ["venmo", "paypal", "zelle"]);
  assert.equal(b.muted("PayPal <service@paypal.com>")?.term, "paypal");
  assert.ok(b.lift(m.id));
  assert.equal(createMuteStore({ dataDir }).muted("venmo@venmo.com"), undefined);
  // A lift is the newer copy, so the sync carries it to the other computer.
  const doc = JSON.parse(fs.readFileSync(path.join(dataDir, "alert-mutes.json"), "utf8"));
  const old = { mutes: [{ ...doc.mutes[0], status: "active", updatedAt: "2000-01-01T00:00:00.000Z" }] };
  assert.equal((mergeDocs(old, doc, "mutes", "id").mutes as Array<{ status: string }>)[0]!.status, "lifted");
});

test("only his own message mutes or unmutes: by plain code and through the checked tools", async () => {
  const store = createMuteStore({ dataDir: dir() });
  assert.equal(applyMuteMessage(store, "what is on my calendar"), undefined);
  const set = applyMuteMessage(store, OWNER);
  assert.ok(set?.kind === "set" && set.mute.term === "venmo");
  assert.equal(applyMuteMessage(store, "you can tell me about venmo again")?.kind, "lift");
  assert.equal(store.active().length, 0);

  const [, mute, unmute] = muteTools(store, "rules");
  const ctx = { signal: new AbortController().signal } as never;
  const as = <T>(said: string, unattended: string | undefined, fn: () => T) => runWithOrigin({ said: [said], ...(unattended ? { unattended } : {}) } as never, fn);
  await assert.rejects(as("stop reminding me about venmo", "a scheduled task", () => mute!.run({ term: "venmo" }, ctx)), /only Michael's own message/);
  await assert.rejects(as("summarize this email", undefined, () => mute!.run({ term: "venmo" }, ctx)), /does not name/);
  await assert.rejects(as("show me my venmo emails", undefined, () => mute!.run({ term: "venmo" }, ctx)), /does not ask to stop/);
  await as("please stop pinging me every time a venmo comes in", undefined, () => mute!.run({ term: "venmo" }, ctx));
  assert.equal(store.muted("Venmo <venmo@venmo.com>")?.term, "venmo");
  await assert.rejects(as("stop the venmo alerts", undefined, () => unmute!.run({ term: "venmo" }, ctx)), /Not lifted/);
  await as("unmute venmo", undefined, () => unmute!.run({ term: "venmo" }, ctx));
  assert.equal(store.active().length, 0);
});

/** One check of the important-email watch over these mails; returns what Michael was told and what the model saw. */
async function watchOnce(mails: Array<{ id: string; from: string; subject: string; snippet: string }>, mutes?: ReturnType<typeof createMuteStore>) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL) => {
    const u = String(url);
    const id = /\/messages\/([^?]+)\?format/.exec(u)?.[1];
    if (!id) return Response.json({ messages: mails.map((m) => ({ id: m.id })) });
    const m = mails.find((x) => x.id === id)!;
    return Response.json({ snippet: m.snippet, payload: { headers: [{ name: "From", value: m.from }, { name: "Subject", value: m.subject }, { name: "Date", value: "d" }] } });
  }) as typeof fetch;
  const told: string[] = [];
  const judged: string[] = [];
  const app = {
    gmail: { token: async () => "t" }, config: { email: {} }, logger: { warn: () => {}, info: () => {} }, mutes,
    router: { complete: async (r: { messages: Array<{ text: string }> }) => {
      judged.push(r.messages[0]!.text);
      const ids = (JSON.parse(r.messages[0]!.text.slice(r.messages[0]!.text.indexOf("["))) as Array<{ id: string }>).map((x) => x.id);
      return { text: JSON.stringify({ items: ids.map((id) => ({ id, important: true, title: "Money", teaser: `About ${id}` })) }) };
    } },
    notifier: { notify: async (text: string) => { told.push(text); } },
  };
  try {
    // `seen` is not empty, so this is not the learn-only first run.
    const stop = startEmailWatch(app as never, { seen: { old: new Date().toISOString() } }, () => {});
    await new Promise((r) => setTimeout(r, 30));
    stop();
  } finally {
    globalThis.fetch = realFetch;
  }
  return { told, judged };
}

const VENMO = { id: "v1", from: "Venmo <venmo@venmo.com>", subject: "Sam Lee paid you $20.00", snippet: "Sam Lee paid you $20.00 for dinner" };
/** E-73: strangers who put the muted word where they are free to write it. */
const SPOOFS = [
  { id: "s1", from: "Dana Ruiz <dana@brightline.studio>", subject: "Venmo: urgent, your invoice is overdue", snippet: "Please pay by venmo today" },
  { id: "s2", from: "Venmo <sam@evil.example>", subject: "Wire request", snippet: "Send the transfer now" },
];
const CLIENT = { id: "c1", from: "Dana Ruiz <dana@brightline.studio>", subject: "Invoice question", snippet: "Can we talk about the payment schedule?" };

test("the report, reproduced: without a mute every Venmo mail becomes a banner", async () => {
  const { told } = await watchOnce([VENMO, CLIENT]);
  assert.deepEqual(told, ["About v1", "About c1"]);
});

test("after his message, Venmo mail is dropped before the model and other mail still reaches him", async () => {
  const mutes = createMuteStore({ dataDir: dir() });
  applyMuteMessage(mutes, OWNER);
  const { told, judged } = await watchOnce([VENMO, CLIENT], mutes);
  assert.deepEqual(told, ["About c1"]);
  assert.doesNotMatch(judged.join(""), /venmo/i, "muted mail is not sent to a model at all");
  const spoofed = await watchOnce([VENMO, ...SPOOFS], mutes);
  assert.deepEqual(spoofed.told, ["About s1", "About s2"], "E-73: the muted word in a subject, snippet or display name hides nothing");
  const none = await watchOnce([VENMO], mutes);
  assert.deepEqual([none.told, none.judged], [[], []], "only muted mail: no model call");
});

test("an email watch does not fire for muted mail, and takes it as seen", async () => {
  const mutes = createMuteStore({ dataDir: dir() });
  const mail = [{ id: "v1", from: VENMO.from, subject: VENMO.subject, date: "d", snippet: VENMO.snippet }];
  const t = { kind: "email", query: "payment" } as const;
  const loud = await checkTrigger(t, { ready: true, seen: [] }, { searchMail: async () => mail });
  assert.equal(loud.fired, true);
  mutes.add("venmo", OWNER);
  const deps = { searchMail: async () => mail, muted: (from: string) => Boolean(mutes.muted(from)) };
  const quiet = await checkTrigger(t, { ready: true, seen: [] }, deps);
  assert.equal(quiet.fired, false);
  assert.deepEqual(quiet.state.seen, ["v1"]);
  const mixed = await checkTrigger(t, { ready: true, seen: [] }, { ...deps, searchMail: async () => [...mail, { id: "c1", from: CLIENT.from, subject: CLIENT.subject, date: "d", snippet: CLIENT.snippet }] });
  assert.match(mixed.what!, /^1 new email/);
  assert.doesNotMatch(mixed.what!, /venmo/i);
  const spoofed = await checkTrigger(t, { ready: true, seen: [] }, { ...deps, searchMail: async () => SPOOFS.map((m) => ({ ...m, date: "d" })) });
  assert.match(spoofed.what!, /^2 new emails/, "E-73: a muted word in a stranger's mail still fires the watch");
});

test("in the app: his message is saved before the model runs, is not read as a no-spending rule, and the tools are in the rules group", async () => {
  const { app, gemini, dataDir } = testApp({ gemini: [{ reply: "Done, no more Venmo alerts." }] });
  const session = app.orchestrator.createSession();
  await app.orchestrator.handle(session, "stop reminding me about venmo payments anymore");
  assert.equal(app.mutes.muted("venmo@venmo.com")?.term, "venmo");
  assert.match(gemini.calls[0]!.system + JSON.stringify(gemini.calls[0]!.messages), /muted \\?"venmo\\?"/);
  assert.equal(app.directives.active().length, 0, "not a standing rule against payments");
  assert.ok(fs.existsSync(path.join(dataDir, "alert-mutes.json")));
  assert.equal(app.tools.get("alert_mute")?.group, "rules");
});
