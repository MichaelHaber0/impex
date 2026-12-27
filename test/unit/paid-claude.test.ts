// ADR-0401: the paid Claude help as one thing: entering the key (whose organization is it?), the switch, what he sees, and
// the PC and the server using one key and one count. The Claude API is a stand-in (claude-wire.ts); nothing leaves.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CLAUDE_HELPERS } from "../../src/config/paid.ts";
import { exchangeClaude, type ClaudeTransport } from "../../src/cli/sync-claude.ts";
import { createPaidClaude, type PaidClaude, type PaidClaudeOptions } from "../../src/models/paid/claude.ts";
import type { PaidRequest } from "../../src/models/paid/lane.ts";
import { createUsageTracker } from "../../src/models/usage.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { linkLock, type KeyLock } from "../../src/models/paid/lock.ts";
import { KEY, ORG, OTHER_ORG, claudeWire, netError, type Wire, type WireReply } from "./claude-wire.ts";

const SONNET = CLAUDE_HELPERS.sonnet.id;
const LINK = linkLock("the password both machines know");
const OPUS = CLAUDE_HELPERS.opus.id;
const DAY = 86_400_000;

function machine(o: Partial<PaidClaudeOptions> & { wire?: Wire; clock?: { t: number } } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-claude-"));
  const { wire = claudeWire(), clock = { t: Date.parse("2026-12-24T12:00:00Z") }, ...over } = o;
  const now = () => clock.t;
  const told: string[] = [];
  const logger = createLogger({ file: path.join(dir, "log.jsonl"), level: "debug", secrets: [] });
  const usage = createUsageTracker({ file: path.join(dir, "usage.jsonl"), logger, now });
  const make = (more: Partial<PaidClaudeOptions> = {}): PaidClaude => createPaidClaude({ dataDir: dir, role: "server", linked: false, usage, logger, now, fetch: wire.fetch, tell: (t) => told.push(t), taskUsd: 0.5, lock: LINK, ...over, ...more });
  const claude = make();
  const ask = (over: Partial<PaidRequest> = {}, c = claude) => c.lane.ask({ helper: "sonnet", task: "t1", capUsd: 0.5, why: "checks", system: "You are IMPEX.", tools: [], messages: [{ role: "user", text: "Fix the tests." }], effort: "medium", sessionId: "s1", ...over });
  return { dir, wire, claude, again: make, ask, told, clock, usage, logger, files: () => fs.readdirSync(dir), text: (n: string) => { try { return fs.readFileSync(path.join(dir, n), "utf8"); } catch { return ""; } } };
}

// ---------- entering the key ----------

test("paid claude: nothing entered: off, nothing is asked, no file is made", async () => {
  const m = machine();
  assert.equal(m.claude.status().state, "none");
  assert.equal(await m.ask(), undefined);
  assert.equal(m.wire.sent.length, 0);
  assert.ok(!m.files().some((f) => f.startsWith("paid-claude") || f.startsWith("claude-spend")));
  assert.equal(m.claude.line(), undefined, "nothing to say in the reports");
});

test("paid claude: a key is checked with a free question, kept and switched on, and the count begins at zero", async () => {
  const m = machine();
  const r = await m.claude.enter(` ${KEY}\n`, `${ORG.toUpperCase()} `);
  assert.deepEqual(r, { ok: true });
  assert.equal(m.wire.paid.length, 0, "checking a key costs nothing");
  const s = m.claude.status();
  assert.equal(s.state, "on");
  assert.equal(s.organization, ORG);
  assert.deepEqual(s.models.map((x) => [x.id, x.usable, x.usd]), [[SONNET, true, 0], [OPUS, true, 0]]);
  assert.deepEqual([s.spent.totalUsd, s.spent.limitUsd, s.spent.dayLimitUsd, s.spent.taskLimitUsd, s.spent.calls], [0, 89, 2, 0.5, 0]);
  assert.equal((await m.ask())!.text, "ok");
  assert.ok(m.claude.status().spent.totalUsd > 0);
  assert.equal(m.again().status().state, "on", "also after a restart");
});

test("paid claude: a key of another organization than the one he names is not kept, and he is told whose it is", async () => {
  const m = machine();
  const r = await m.claude.enter(KEY, OTHER_ORG);
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, new RegExp(`${ORG}.*${OTHER_ORG}`, "s"));
  assert.equal(m.claude.status().state, "none");
  assert.ok(!m.files().includes("paid-claude.json"));
});

test("paid claude: a personal sign-in, an admin key, or anything that is no API key is refused without asking Claude", async () => {
  const m = machine();
  const words: Array<[string, string, RegExp]> = [
    [`sk-ant-oat01-${"x".repeat(40)}`, ORG, /personal sign-in/],
    [`sk-ant-ort01-${"x".repeat(40)}`, ORG, /personal sign-in/],
    [`sk-ant-sid01-${"x".repeat(40)}`, ORG, /personal sign-in/],
    [`sk-ant-admin01-${"x".repeat(40)}`, ORG, /admin key/],
    ["gsk_somethingelse1234567890", ORG, /starts with sk-ant-/],
    ["", ORG, /starts with sk-ant-/],
    ["sk-ant-usr-Ab1...x9Zq", ORG, /short form/],
    [KEY, "", /Organization ID/],
    [KEY, "My Company", /Organization ID/],
  ];
  for (const [key, organization, says] of words) {
    const r = await m.claude.enter(key, organization);
    assert.equal(r.ok, false, key);
    assert.match((r as { error: string }).error, says);
  }
  assert.equal(m.wire.sent.length, 0);
});

test("paid claude: a newer personal key of his organization is taken like the older kind, also when the copy brought something along (E-1896)", async () => {
  const key = `sk-ant-usr-${"Made_up-4-tests".repeat(6)}`;
  for (const paste of [key, ` ${key}\n`, `${key.slice(0, 50)}\r\n${key.slice(50)}`, `\u200b${key}`, `"${key}"`, `ANTHROPIC_API_KEY=${key}`]) {
    const m = machine();
    assert.deepEqual(await m.claude.enter(paste, `${ORG}\u200b `), { ok: true }, JSON.stringify(paste.slice(0, 14)));
    assert.equal(m.claude.status().state, "on");
    assert.ok(!m.text("paid-claude.json").includes("sk-ant"));
  }
});

test("paid claude: the two boxes filled the wrong way round are understood", async () => {
  const m = machine();
  assert.deepEqual(await m.claude.enter(ORG, KEY), { ok: true });
  assert.equal(m.claude.status().organization, ORG);
});

test("paid claude: a key that cannot be checked is not kept, and he hears what to do", async () => {
  const cases: Array<[WireReply, RegExp]> = [
    [{ error: { status: 401, type: "authentication_error" } }, /refused/],
    [{ throws: netError("ENOTFOUND") }, /could not be reached/],
    [{ error: { status: 400, type: "invalid_request_error", message: "anthropic-workspace-id header is required" } }, /one workspace/],
    [{ org: null }, /did not say/],
  ];
  for (const [free, says] of cases) {
    const m = machine({ wire: claudeWire({ text: "ok" }, free) });
    const r = await m.claude.enter(KEY, ORG);
    assert.equal(r.ok, false);
    assert.match((r as { error: string }).error, says);
    assert.equal(m.claude.status().state, "none");
  }
});

test("paid claude: a key that has neither model is not kept; with one of them it is", async () => {
  const none = machine({ wire: claudeWire({ text: "ok" }, { error: { status: 404, type: "not_found_error" } }) });
  const r = await none.claude.enter(KEY, ORG);
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /neither/i);
  for (const lacks of [OPUS, SONNET]) {
    const one = machine({ wire: claudeWire({ text: "ok" }, (model) => (model === lacks ? { error: { status: 404, type: "not_found_error" } } : {})) });
    assert.deepEqual(await one.claude.enter(KEY, ORG), { ok: true });
    assert.deepEqual(one.claude.status().models.map((x) => x.usable), [lacks !== SONNET, lacks !== OPUS]);
  }
});

test("paid claude: the key never comes back out: not in the status, the count or the log, whatever somebody writes there", async () => {
  const m = machine();
  await m.claude.enter(KEY, ORG);
  await m.ask();
  m.claude.turnOff();
  m.logger.error("something_failed", { detail: `headers: x-api-key=${KEY}, more` });
  assert.match(m.text("log.jsonl"), /something_failed/);
  for (const text of [JSON.stringify(m.claude.status()), m.claude.line()!, m.text("log.jsonl"), m.text("claude-spend.jsonl"), m.text("usage.jsonl")]) assert.ok(!text.includes("sk-ant-api"), text);
});

test("paid claude: a key that cannot be locked is not kept, and he hears why", async () => {
  const m = machine({ lock: { close: () => { throw new Error("Windows could not seal it"); }, open: () => undefined } });
  const r = await m.claude.enter(KEY, ORG);
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /could not save this[\s\S]*Windows could not seal it[\s\S]*nothing was switched on/);
  assert.equal(m.claude.status().state, "none");
  assert.ok(!m.files().includes("paid-claude.json"));
});

test("paid claude: a key this computer cannot open any more is told once, costs nothing, and entering it again helps", async () => {
  let broken = false;
  const lock: KeyLock = { close: (k) => LINK.close(k), open: (t) => (broken ? undefined : LINK.open(t)) };
  const m = machine({ lock });
  await m.claude.enter(KEY, ORG);
  broken = true;
  const later = m.again();
  assert.equal(later.status().state, "on", "nobody needed the key yet");
  for (let i = 0; i < 3; i++) { assert.equal(await m.ask({}, later), undefined); m.clock.t += 3_600_000; }
  assert.equal(m.told.length, 1, m.told.join("\n"));
  assert.match(m.told[0]!, /cannot open the key[\s\S]*free models[\s\S]*enter it again on the Models page/i);
  assert.equal(m.wire.paid.length, 0);
  assert.equal(await m.ask({}, later), undefined);
  assert.equal(later.status().state, "resting");
  assert.match(later.status().note!, /cannot open the key/i);
  later.turnOff();
  const on = await later.turnOn();
  assert.equal(on.ok, false);
  assert.match((on as { error: string }).error, /cannot open the key[\s\S]*Enter it again/i);
  broken = false;
  assert.deepEqual(await later.enter(KEY, ORG), { ok: true });
  assert.ok(await m.ask({}, later));
});

// ---------- the switch ----------

test("paid claude: off is off at once, on asks again whose key it is", async () => {
  const m = machine();
  await m.claude.enter(KEY, ORG);
  m.claude.turnOff();
  assert.equal(m.claude.status().state, "off");
  assert.equal(await m.ask(), undefined);
  assert.equal(m.wire.paid.length, 0);
  const asked = m.wire.free.length;
  assert.deepEqual(await m.claude.turnOn(), { ok: true });
  assert.ok(m.wire.free.length > asked);
  assert.equal((await m.ask())!.text, "ok");
});

test("paid claude: after the key answered for another organization it stays off until it answers for his again", async () => {
  let org = ORG;
  const m = machine({ wire: claudeWire([{ text: "ok" }], () => ({ org })) });
  await m.claude.enter(KEY, ORG);
  org = OTHER_ORG;
  assert.equal(await m.ask(), undefined);
  assert.equal(m.wire.paid.length, 0);
  assert.equal(m.claude.status().state, "off");
  assert.match(m.claude.status().note!, /another organization/);
  assert.equal(m.told.length, 1);
  assert.match(m.told[0]!, /another organization/);
  const r = await m.claude.turnOn();
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /another organization/);
  assert.equal(m.claude.status().state, "off");
  org = ORG;
  assert.deepEqual(await m.claude.turnOn(), { ok: true });
});

test("paid claude: removed, the key is gone and the count stays", async () => {
  const m = machine();
  await m.claude.enter(KEY, ORG);
  await m.ask();
  const spent = m.claude.status().spent.totalUsd;
  assert.ok(spent > 0);
  m.claude.remove();
  assert.equal(m.claude.status().state, "none");
  assert.ok(!m.text("paid-claude.json").includes("sk-ant"));
  assert.equal(m.claude.status().spent.totalUsd, spent);
  assert.match(m.claude.line()!, /no key/i, "what was spent is still shown");
  await m.claude.enter(KEY, ORG);
  assert.equal(m.claude.status().spent.totalUsd, spent, "a new key does not begin a new count");
  assert.equal((await m.claude.turnOn()).ok, true);
});

test("paid claude: switching on without a key says so", async () => {
  const r = await machine().claude.turnOn();
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /no key/i);
});

// ---------- what he hears and sees ----------

test("paid claude: what only he can change is told once, in plain words, and shown while it lasts", async () => {
  const m = machine({ wire: claudeWire([{ error: { status: 400, type: "invalid_request_error", message: "Your credit balance is too low to access the Claude API." } }]) });
  await m.claude.enter(KEY, ORG);
  assert.equal(await m.ask(), undefined);
  assert.equal(m.told.length, 1);
  assert.match(m.told[0]!, /credit.*used up/i);
  assert.match(m.told[0]!, /free models/i);
  assert.equal(m.claude.status().state, "resting");
  assert.match(m.claude.status().note!, /credit/i);
  m.clock.t += 7 * 3_600_000; // the hold is over: asked once more, the same answer
  assert.equal(await m.ask({ task: "t2" }), undefined);
  assert.equal(m.told.length, 1);
  const later = m.again();
  assert.equal(await m.ask({ task: "t3" }, later), undefined);
  assert.equal(m.told.length, 1, "not told again after a restart");
});

test("paid claude: an alarm says in words what happened, once, also when two calls were out, and the other machine hears of it", async () => {
  const cases: Array<[WireReply, RegExp, RegExp]> = [
    [{ text: "ok", org: OTHER_ORG }, /switched Opus 5\.6 and Sonnet 5\.6 off: the key answered for another organization.*Nothing more is spent/, /another organization/],
    [{ text: "ok", usage: { output_tokens: 400_000 } }, /switched Opus 5\.6 and Sonnet 5\.6 off: a call cost more than.*counted at what it really cost/, /cost more/],
    [{ error: { status: 401, type: "authentication_error" } }, /are off: Claude refused the key.*enter a new key/, /refused the key/],
  ];
  for (const [r, says, note] of cases) {
    const m = machine({ wire: claudeWire(r) });
    let changes = 0;
    await m.claude.enter(KEY, ORG);
    m.claude.onChange(() => changes++);
    assert.deepEqual(await Promise.all([m.ask({ task: "a" }).catch(() => undefined), m.ask({ task: "b" }).catch(() => undefined)]).then((x) => x.length), 2);
    assert.equal(m.wire.paid.length, 2, "both were out at once");
    assert.equal(m.told.length, 1, m.told.join("\n"));
    assert.match(m.told[0]!, says);
    assert.deepEqual([m.claude.status().state, changes], ["off", 1]);
    assert.match(m.claude.status().note!, note);
  }
});

test("paid claude: an alarm holds, and is told, when it cannot be written down", async () => {
  const m = machine({ wire: claudeWire({ text: "ok", org: OTHER_ORG }) });
  await m.claude.enter(KEY, ORG);
  const file = path.join(m.dir, "paid-claude.json");
  fs.rmSync(file);
  fs.mkdirSync(path.join(file, "in the way"), { recursive: true }); // it can be neither read nor replaced
  assert.equal(await m.ask(), undefined);
  assert.equal(m.wire.paid.length, 1);
  assert.deepEqual([m.claude.status().state, m.told.length], ["off", 1]);
  assert.equal(await m.ask({ task: "t2" }), undefined);
  assert.equal(m.wire.paid.length, 1);
});

test("paid claude: one model that cannot be used leaves the other one on", async () => {
  const m = machine({ wire: claudeWire({ error: { status: 404, type: "not_found_error" } }) });
  await m.claude.enter(KEY, ORG);
  await m.ask();
  assert.equal(m.claude.status().state, "on");
  await m.ask({ helper: "opus" });
  assert.deepEqual([m.claude.status().state, m.claude.status().note], ["resting", "The key cannot use either model right now. I ask again tomorrow."]);
});

test("paid claude: when the lifetime limit of this computer is used up he hears it once, with the right amount", async () => {
  const m = machine({ role: "pc", wire: claudeWire({ text: "ok", usage: { output_tokens: 10_000 } }) });
  await m.claude.enter(KEY, ORG);
  for (let day = 0; day < 60; day++, m.clock.t += DAY) for (let i = 0; i < 20; i++) await m.ask({ task: `d${day}-${i}` });
  assert.equal(m.told.length, 1);
  assert.match(m.told[0]!, /Opus 5\.6 and Sonnet 5\.6 may ever cost on this computer \(\$10\.00\) is used up.*never comes to \$100.*free models/);
  await m.ask({ task: "one more" });
  const s = m.claude.status();
  assert.equal(s.state, "resting");
  assert.match(s.note!, /this computer/);
  assert.ok(s.spent.totalUsd > 9 && s.spent.totalUsd <= 10, `$${s.spent.totalUsd}`);
});

test("paid claude: once he bought credit and presses the switch, it is used at once, not hours later", async () => {
  const m = machine({ wire: claudeWire([{ error: { status: 400, type: "invalid_request_error", message: "Your credit balance is too low to access the Claude API." } }, { text: "ok" }]) });
  await m.claude.enter(KEY, ORG);
  await m.ask();
  assert.equal(m.claude.status().state, "resting");
  assert.deepEqual(await m.claude.turnOn(), { ok: true });
  assert.equal(m.claude.status().state, "on");
  assert.equal((await m.ask())!.text, "ok");
});

test("paid claude: a call that cost more than its worst case switches the help off and he is told", async () => {
  const m = machine({ wire: claudeWire([{ text: "ok", usage: { output_tokens: 400_000 } }]) });
  await m.claude.enter(KEY, ORG);
  await m.ask();
  assert.equal(m.claude.status().state, "off");
  assert.equal(m.told.length, 1);
  assert.match(m.told[0]!, /cost more/);
});

test("paid claude: a count that cannot be read is shown as that, not as zero", async () => {
  const m = machine();
  await m.claude.enter(KEY, ORG);
  await m.ask();
  fs.writeFileSync(path.join(m.dir, "claude-spend.jsonl"), "");
  const s = m.again().status();
  assert.equal(s.state, "blocked");
  assert.equal(s.counted, false);
  assert.match(s.note!, /count/);
  assert.equal(m.again().line(), "Claude (paid, stopped): the count of what it cost cannot be read, so nothing is spent.");
});

test("paid claude: a count that is gone does not begin again at zero with a press of the switch", async () => {
  const m = machine();
  await m.claude.enter(KEY, ORG);
  await m.ask();
  fs.rmSync(path.join(m.dir, "claude-spend.jsonl"));
  for (const c of [m.claude, m.again()]) { // the program that still knows what was there, and one started after it was lost
    assert.equal(c.status().state, "blocked");
    c.turnOff();
    assert.deepEqual(await c.turnOn(), { ok: true });
    assert.equal(c.status().state, "blocked");
    assert.equal(await m.ask({ task: "t2" }, c), undefined);
  }
  assert.equal(m.wire.paid.length, 1);
});

test("paid claude: a count that cannot be begun is said in words, and nothing is switched on", { skip: process.platform === "win32" ? "making links needs special rights on Windows" : false }, async () => {
  const m = machine();
  fs.symlinkSync(path.join(m.dir, "no such folder", "x"), path.join(m.dir, "claude-spend.jsonl")); // as good as a full disk, for every user
  const r = await m.claude.enter(KEY, ORG);
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /could not save/);
  assert.equal(m.claude.status().state, "none");
  assert.equal(await m.ask(), undefined);
});

test("paid claude: one line for the reports, with what was spent and the limits", async () => {
  const m = machine();
  await m.claude.enter(KEY, ORG);
  await m.ask();
  assert.equal(m.claude.line(), "Claude (paid, on): $0.0040 today of $2.00, $0.0040 of $89.00 in all.", "less than a cent is not nothing");
  m.claude.turnOff();
  assert.match(m.claude.line()!, /^Claude \(paid, off\): /);
});

// ---------- the PC and the server ----------

/** The SSH link, without SSH: what the PC reads in the server's data folder and leaves there. */
const link = (server: { dir: string }, log: string[] = []): ClaudeTransport => ({
  read: async () => { const f = (n: string) => { try { return fs.readFileSync(path.join(server.dir, n), "utf8"); } catch { return ""; } }; return { spend: f("claude-spend.jsonl"), key: f("paid-claude.json") }; },
  write: async (name, text) => { log.push(name); fs.writeFileSync(path.join(server.dir, name), text); },
});
const pair = () => {
  const clock = { t: Date.parse("2026-12-24T12:00:00Z") };
  const wire = claudeWire({ text: "ok", usage: { output_tokens: 10_000 } }); // $0.102 a call
  const pc = machine({ role: "pc", linked: true, wire, clock });
  const server = machine({ role: "server", linked: true, wire, clock });
  return { clock, wire, pc, server, sync: (log?: string[]) => exchangeClaude(pc.claude, link(server, log)) };
};

test("paid claude: entered on the PC it works on both machines, once they have met, and both show the same total", async () => {
  const k = pair();
  await k.pc.claude.enter(KEY, ORG);
  assert.equal(k.pc.claude.status().state, "waiting");
  assert.match(k.pc.claude.status().note!, /server/);
  assert.equal(await k.pc.ask(), undefined, "nothing is spent before the server's count was read");
  assert.deepEqual([k.wire.paid.length, k.pc.claude.lane.closed("sonnet", "t1")], [0, "peer"]);
  k.clock.t += 2 * 60_000;
  const sent: string[] = [];
  await k.sync(sent);
  assert.deepEqual(sent, ["claude-spend.peer.jsonl", "paid-claude.peer.json"], "the count goes first, then the key");
  assert.equal(k.pc.claude.status().state, "on");
  assert.equal(k.server.claude.status().state, "on");
  assert.ok(await k.pc.ask());
  assert.ok(await k.server.ask({ task: "s1" }));
  await k.sync();
  assert.ok(!k.server.text("claude-spend.peer.jsonl").includes("sk-ant"));
  const [a, b] = [k.pc.claude.status().spent, k.server.claude.status().spent];
  assert.equal(a.totalUsd, b.totalUsd);
  assert.equal(a.calls, 2);
  assert.deepEqual([a.hereUsd, a.otherUsd], [b.otherUsd, b.hereUsd]);
  assert.deepEqual([a.hereLimitUsd, b.hereLimitUsd], [49, 40]);
  const again: string[] = [];
  assert.deepEqual(await k.sync(again), [], "nothing new");
  assert.deepEqual(again, ["claude-spend.peer.jsonl"], "only the sign that the PC was there and what it knows");
  assert.equal(k.server.text("claude-spend.peer.jsonl").trim().split("\n").length, 1);
});

test("paid claude: after every start both compare first, and each says what it waits for", async () => {
  const k = pair();
  await k.pc.claude.enter(KEY, ORG);
  await k.sync();
  assert.ok(await k.server.ask());
  await k.sync();
  const [pc, server] = [k.pc.again(), k.server.again()];
  assert.deepEqual([pc.status().state, server.status().state], ["waiting", "waiting"]);
  assert.match(pc.status().note!, /start.*server/i);
  assert.match(server.status().note!, /start.*PC/i);
  await exchangeClaude(pc, link(k.server));
  assert.deepEqual([pc.status().state, server.status().state], ["on", "on"]);
  // The link to the server is gone from the PC's settings: it would take itself for the only machine, with a share of its own.
  const lone = k.pc.again({ role: "server", linked: false });
  assert.equal(lone.status().state, "waiting");
  assert.match(lone.status().note!, /no link/);
  assert.match(lone.line()!, /waiting for the other computer/);
});

test("paid claude: while the PC is off the server goes on for a few dollars, then rests until the PC knows of them", async () => {
  const k = pair();
  await k.pc.claude.enter(KEY, ORG);
  await k.sync();
  let made = 0;
  const day = async () => { for (let i = 0; i < 30; i++) { if (await k.server.ask({ task: `s${k.clock.t}-${i}` })) made++; k.clock.t += 5 * 60_000; } k.clock.t += DAY; };
  for (let d = 0; d < 5; d++) await day();
  assert.ok(made * 0.102 > 2 && made * 0.102 <= 3, `${made} calls`);
  assert.equal(await k.server.ask({ task: "one more" }), undefined);
  assert.equal(k.server.claude.status().state, "resting");
  assert.match(k.server.claude.status().note!, /other computer/);
  k.clock.t += 10 * 60_000;
  await k.sync();
  assert.ok(await k.server.ask({ task: "and on" }));
});

test("paid claude: what a clean-up cuts out of the count goes on counting", async () => {
  const m = machine();
  await m.claude.enter(KEY, ORG);
  for (let i = 0; i < 5; i++) assert.ok(await m.ask({ task: `t${i}` }));
  const before = m.claude.status().spent.totalUsd;
  fs.writeFileSync(path.join(m.dir, "claude-spend.jsonl"), `${m.text("claude-spend.jsonl").split("\n").slice(0, 3).join("\n")}\n`);
  assert.equal(m.again().status().spent.totalUsd, before);
});

test("paid claude: entered on the server it reaches the PC, and the server waits for the PC's count too", async () => {
  const k = pair();
  await k.server.claude.enter(KEY, ORG);
  assert.equal(k.server.claude.status().state, "waiting");
  assert.match(k.server.claude.status().note!, /PC/);
  assert.equal(await k.server.ask(), undefined);
  assert.equal(k.wire.paid.length, 0);
  k.clock.t += 2 * 60_000;
  await k.sync();
  assert.equal(k.server.claude.status().state, "on");
  assert.equal(k.pc.claude.status().state, "on");
  assert.ok(await k.server.ask());
  assert.ok(await k.pc.ask());
});

test("paid claude: switched off or removed on one machine, it is so on the other", async () => {
  const k = pair();
  await k.pc.claude.enter(KEY, ORG);
  await k.sync();
  k.clock.t += 1000;
  k.server.claude.turnOff();
  await k.sync();
  assert.equal(k.pc.claude.status().state, "off");
  k.clock.t += 1000;
  assert.deepEqual(await k.pc.claude.turnOn(), { ok: true });
  await k.sync();
  assert.equal(k.server.claude.status().state, "on");
  k.clock.t += 1000;
  k.pc.claude.remove();
  await k.sync();
  assert.equal(k.server.claude.status().state, "none");
  assert.ok(!k.server.files().some((f) => k.server.text(f).includes("sk-ant")), "the key is in no file of the server");
});

test("paid claude: what the PC left on the server is taken in without anybody asking, and lies there only once", async () => {
  const k = pair();
  await k.pc.claude.enter(KEY, ORG);
  await k.sync();
  assert.deepEqual(k.server.files().filter((f) => /claude/.test(f)), ["claude-spend.peer.jsonl", "paid-claude.peer.json"]);
  k.server.claude.refresh();
  assert.deepEqual(k.server.files().filter((f) => /paid-claude/.test(f)), ["paid-claude.json"], "the key is in one file only");
  assert.match(k.server.text("claude-spend.jsonl"), /"t":"begin"/);
  assert.match(k.server.text("claude-spend.jsonl"), /"t":"met"/);
});

test("paid claude: a new PC with an empty data folder gets the count and the key back before it spends", async () => {
  const k = pair();
  await k.pc.claude.enter(KEY, ORG);
  await k.sync();
  await k.pc.ask();
  await k.sync();
  k.server.claude.status(); // takes in what the PC left
  const anew = machine({ role: "pc", linked: true, wire: k.wire, clock: k.clock });
  assert.equal(await anew.ask(), undefined);
  await exchangeClaude(anew.claude, link(k.server));
  assert.equal(anew.claude.status().state, "on");
  assert.equal(anew.claude.status().spent.hereUsd, 0.102);
});

test("paid claude: a server that cannot be read is not taken for one without a count", async () => {
  const k = pair();
  await k.pc.claude.enter(KEY, ORG);
  await assert.rejects(exchangeClaude(k.pc.claude, { read: async () => { throw new Error("ssh exit 255"); }, write: async () => assert.fail("nothing is sent") }), /ssh/);
  assert.equal(k.pc.claude.status().state, "waiting");
  assert.equal(await k.pc.ask(), undefined);
});

test("paid claude: his change reaches whoever listens, so that the other machine hears it soon; a change that arrives does not", async () => {
  const k = pair();
  let n = 0;
  k.pc.claude.onChange(() => n++);
  let there = 0;
  k.server.claude.onChange(() => there++);
  await k.pc.claude.enter(KEY, ORG);
  assert.equal(n, 1);
  await k.sync();
  k.server.claude.status();
  assert.equal(there, 0);
  k.pc.claude.turnOff();
  k.pc.claude.turnOff(); // off already
  await k.pc.claude.turnOn();
  k.pc.claude.remove();
  k.pc.claude.remove(); // gone already
  assert.equal(n, 4);
});

test("paid claude: with two machines linked for days, all limits hold for them together", async () => {
  const k = pair();
  await k.pc.claude.enter(KEY, ORG);
  await k.sync();
  let made = 0;
  for (let day = 0; day < 30; day++) {
    for (let i = 0; i < 20; i++) {
      if (await k.pc.ask({ task: `p${day}-${i}` })) made++;
      if (await k.server.ask({ task: `s${day}-${i}` })) made++;
      if (i % 5 === 0) await k.sync();
    }
    k.clock.t += DAY;
  }
  await k.sync();
  const { totalUsd } = k.pc.claude.status().spent;
  assert.ok(totalUsd > 80, `the help really ran: $${totalUsd} in ${made} calls`);
  assert.ok(totalUsd <= 89, `$${totalUsd}`);
  assert.equal(Math.round(totalUsd * 1000), made * 102, "every call is in the total, at its real cost");
});
