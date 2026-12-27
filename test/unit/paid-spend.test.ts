// ADR-0401: the count of what the two paid Claude models cost, for good. The owner's rule (2026-12-23): never $100, ever.
// Every call is written down at the most it can cost before it is sent; the PC and the server each have their own share, so
// the bound holds without contact between them; a count that cannot be read allows nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { CLAUDE_CAPS, usdToMicro } from "../../src/config/paid.ts";
import { SpendRefused, createSpend, type SpendCaps, type SpendOptions, type SpendRefusal } from "../../src/models/paid/spend.ts";

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-spend-"));
const $ = usdToMicro;
const SONNET = "claude-sonnet-5-6";
const OPUS = "claude-opus-5-6";

/** Small caps, so that a test reaches them: PC $5, server $4, together $9, $2 a day. What a machine may spend unseen has tests of its own. */
const caps: SpendCaps = { share: { pc: $(5), server: $(4) }, alone: $(5), total: $(9), day: $(2), call: $(1), unseen: $(100) };
const fresh = (over: Partial<SpendOptions> = {}) => {
  const d = dir();
  const file = path.join(d, "claude-spend.jsonl");
  const spend = createSpend({ file, role: "pc", caps, ...over });
  return { d, file, spend };
};
const ask = (over: Partial<Parameters<ReturnType<typeof createSpend>["reserve"]>[0]> = {}) =>
  ({ model: SONNET, worst: $(0.5), likely: $(0.05), task: "t1", taskCap: $(0.5), why: "checks", ...over });
/** A clock that stands still, for tests that compare two exports: each carries the time it was made. */
const noon = () => Date.parse("2026-12-24T12:00:00.000Z");
const refused = (why: SpendRefusal) => (e: unknown) => e instanceof SpendRefused && e.why === why;
/** The lines of a file, or of a text that is one already. */
const lines = (file: string) => (file.includes("\n") ? file : fs.readFileSync(file, "utf8")).split("\n").filter(Boolean);

test("paid spend: the real caps keep any two machines together under $100, even two that never hear from each other", () => {
  const { share, alone, total, day, call, unseen } = CLAUDE_CAPS;
  assert.equal(share.pc + share.server, total);
  assert.ok(total <= $(90), "at least $10 of room is left for what cannot be counted");
  assert.ok(2 * Math.max(share.pc, share.server) < $(100), "two machines that both take the bigger share stay under $100");
  assert.ok(total + 3 * unseen < $(100), "three times what one machine knows can be lost, or three copies of a machine can run");
  assert.ok(total + alone < $(100), "a new computer that was never joined with the other two");
  assert.ok(unseen >= 1.5 * call, "an ordinary day's work goes on between two exchanges");
  assert.ok(day <= $(2));
  assert.ok(call < $(2));
});

test("paid spend: nothing may be spent before the count was begun", () => {
  const { spend, file } = fresh();
  assert.throws(() => spend.reserve(ask()), refused("unreadable"));
  assert.equal(fs.existsSync(file), false, "asking does not begin a count by itself");
  assert.equal(spend.state().ok, false);
  spend.begin();
  assert.equal(spend.state().ok, true);
  spend.reserve(ask());
});

test("paid spend: a call counts at its worst case until its real cost is known", () => {
  const { spend } = fresh();
  spend.begin();
  const r = spend.reserve(ask({ worst: $(0.5) }));
  assert.equal(spend.state().total, $(0.5));
  assert.equal(spend.state().open, $(0.5));
  r.settle($(0.031));
  assert.equal(spend.state().total, $(0.031));
  assert.equal(spend.state().open, 0);
  assert.equal(spend.state().calls, 1);
  assert.deepEqual(spend.state().byModel, { [SONNET]: $(0.031) });
});

test("paid spend: a call that never left costs nothing", () => {
  const { spend } = fresh();
  spend.begin();
  spend.reserve(ask()).settle(0);
  assert.deepEqual([spend.state().total, spend.state().calls], [0, 0]);
});

test("paid spend: a real cost above the reservation is written down as it is, and a second, lower word does not undo it", () => {
  const { spend } = fresh();
  spend.begin();
  const r = spend.reserve(ask({ worst: $(0.1) }));
  r.settle($(0.3));
  r.settle($(0.01));
  assert.equal(spend.state().total, $(0.3));
});

test("paid spend: a cost whose call is not in the list still counts, on this machine", () => {
  const { spend, file } = fresh();
  spend.begin();
  fs.appendFileSync(file, `${JSON.stringify({ t: "cost", id: "gone", at: "2026-12-24T12:00:00.000Z", cost: $(0.3) })}\n`);
  assert.deepEqual([spend.state().total, spend.state().mine], [$(0.3), $(0.3)]);
});

test("paid spend: this machine's share is a hard end: the last cent that fits is allowed, one more is not", () => {
  const { spend, file } = fresh({ caps: { ...caps, day: $(1000) } });
  spend.begin();
  spend.met("");
  for (let i = 0; i < 9; i++) spend.reserve(ask({ task: `t${i}` }));
  assert.equal(spend.state().total, $(4.5));
  assert.throws(() => spend.reserve(ask({ task: "x", worst: $(0.5) + 1 })), refused("lifetime"));
  spend.reserve(ask({ task: "y", worst: $(0.5) }));
  assert.equal(spend.state().total, $(5));
  const before = lines(file);
  assert.throws(() => spend.reserve(ask({ task: "z", worst: 1, likely: 1 })), refused("lifetime"));
  assert.deepEqual(lines(file), before, "a refused call is not even written down");
});

test("paid spend: the end stays the end after a restart and on another day", () => {
  let at = Date.parse("2026-12-24T12:00:00Z");
  const { spend, file } = fresh({ caps: { ...caps, alone: $(1), day: $(1000) }, now: () => at });
  spend.begin();
  spend.reserve(ask({ worst: $(1) }));
  at += 40 * 86_400_000;
  const again = createSpend({ file, role: "pc", caps: { ...caps, alone: $(1), day: $(1000) }, now: () => at });
  assert.throws(() => again.reserve(ask({ worst: 1, likely: 1 })), refused("lifetime"));
});

test("paid spend: a day has its own limit, and the next day starts at zero", () => {
  let at = Date.parse("2026-12-24T12:00:00Z");
  const { spend } = fresh({ now: () => at });
  spend.begin();
  for (let i = 0; i < 4; i++) spend.reserve(ask({ task: `t${i}` })).settle($(0.49));
  assert.equal(spend.state().today, $(1.96));
  assert.throws(() => spend.reserve(ask({ task: "n", likely: $(0.04) + 1 })), refused("day"));
  spend.reserve(ask({ task: "n", likely: $(0.04) })).settle($(0.01));
  at += 86_400_000;
  assert.equal(spend.state().today, 0);
  spend.reserve(ask({ task: "n", likely: $(0.05) }));
});

test("paid spend: a task has its own limit, and a call lost on the way counts in full there", () => {
  const { spend } = fresh();
  spend.begin();
  spend.reserve(ask({ worst: $(0.4) })); // timed out: nothing came back
  assert.throws(() => spend.reserve(ask({ likely: $(0.1) + 1 })), refused("task"));
  spend.reserve(ask({ likely: $(0.1) })).settle($(0.02));
  spend.reserve(ask({ task: "t2", likely: $(0.11) }));
});

test("paid spend: what one task may spend is counted for each model by itself", () => {
  const { spend } = fresh();
  spend.begin();
  spend.reserve(ask()).settle($(0.48));
  assert.throws(() => spend.reserve(ask()), refused("task"));
  spend.reserve(ask({ model: OPUS })).settle($(0.3));
  assert.equal(spend.taskSpent("t1", SONNET), $(0.48));
  assert.equal(spend.taskSpent("t1", OPUS), $(0.3));
});

test("paid spend: an amount that is not a whole number of millionths, or more than one call may cost, is refused, never counted as less", () => {
  const { spend } = fresh();
  spend.begin();
  for (const worst of [Number.NaN, Number.POSITIVE_INFINITY, -1, 0, 0.5, caps.call + 1]) {
    assert.throws(() => spend.reserve(ask({ worst })), refused("amount"), String(worst));
  }
  for (const n of [Number.NaN, -1, 0.5]) {
    assert.throws(() => spend.reserve(ask({ likely: n })), refused("amount"), String(n));
    assert.throws(() => spend.reserve(ask({ taskCap: n })), refused("amount"), String(n));
  }
  const r = spend.reserve(ask({ worst: $(0.5) }));
  for (const cost of [Number.NaN, Number.POSITIVE_INFINITY, -1]) r.settle(cost);
  assert.equal(spend.state().total, $(0.5), "a cost that makes no sense leaves the full reservation");
});

test("paid spend: a missing, emptied or zero-filled count allows nothing", () => {
  for (const harm of [
    (f: string) => fs.rmSync(f),
    (f: string) => fs.writeFileSync(f, ""),
    (f: string) => fs.writeFileSync(f, Buffer.alloc(8192)),
    (f: string) => fs.writeFileSync(f, "not a count at all\n"),
  ]) {
    const { spend, file } = fresh();
    spend.begin();
    spend.reserve(ask()).settle($(0.2));
    harm(file);
    assert.throws(() => spend.reserve(ask()), refused("unreadable"));
    assert.equal(spend.state().ok, false);
    assert.match(spend.state().problem ?? "", /count/);
    const later = createSpend({ file, role: "pc", caps });
    assert.throws(() => later.reserve(ask()), refused("unreadable"));
    if (!fs.existsSync(file)) continue;
    later.begin(); // entering the key again does not set a damaged count back to zero
    assert.throws(() => later.reserve(ask()), refused("unreadable"));
  }
});

test("paid spend: a line cut off by a power cut counts as the dearest call, and the next line starts on its own", () => {
  const { spend, file } = fresh();
  spend.begin();
  spend.reserve(ask()).settle($(0.2));
  fs.appendFileSync(file, '{"t":"call","id":"abc","at":"2026-12-2');
  assert.equal(spend.state().total, $(0.2) + caps.call);
  spend.reserve(ask({ task: "t2" })).settle($(0.1));
  assert.equal(spend.state().total, $(0.3) + caps.call);
  assert.equal(lines(file).filter((l) => { try { JSON.parse(l); return false; } catch { return true; } }).length, 1);
});

test("paid spend: a line that lacks a part, or says an amount that cannot be, counts as the dearest call at least", () => {
  const call = { t: "call", id: "a", on: "pc", day: "2026-12-24", task: "t1", model: SONNET, max: $(0.1) };
  for (const bad of [{ ...call, id: undefined }, { ...call, id: "" }, { ...call, max: undefined }, { ...call, max: -$(3) }, { ...call, on: "phone" }, { ...call, day: undefined }, { t: "cost", id: "a", cost: -$(3) }, { t: "refund", id: "a" }]) {
    const { spend, file } = fresh();
    spend.begin();
    fs.appendFileSync(file, `${JSON.stringify(call)}\n${JSON.stringify(bad)}\n${JSON.stringify(bad)}\n`);
    const { total, mine } = spend.state();
    assert.ok(total >= $(0.1) + 2 * caps.call && mine === total, `${JSON.stringify(bad)}: ${total}, ${mine}`);
  }
});

test("paid spend: neither the order of the lines nor a line that stands there twice changes the count", () => {
  const { spend, file } = fresh();
  spend.begin();
  spend.reserve(ask()).settle($(0.2));
  spend.reserve(ask({ task: "t2" })); // no reply came
  const before = spend.state();
  assert.equal(before.total, $(0.7));
  const said = lines(spend.export()).length;
  fs.writeFileSync(file, `${[...lines(file), ...lines(file)].reverse().join("\n")}\n`);
  const again = createSpend({ file, role: "pc", caps });
  assert.deepEqual(again.state(), before);
  assert.equal(lines(again.export()).length, said, "it is handed over once");
});

test("paid spend: a damaged stretch counts for every call it could hide, towards this machine's share and towards the total", () => {
  const { spend, file } = fresh();
  spend.begin();
  fs.appendFileSync(file, `${"x".repeat(450)}\n`); // room for five calls: $5, the whole share
  assert.deepEqual([spend.state().total, spend.state().open], [$(5), $(5)]);
  assert.throws(() => spend.reserve(ask()), refused("lifetime"));
  const both = { caps: { ...caps, total: $(6), day: $(1000) } };
  const pc = fresh(both);
  const server = fresh({ ...both, role: "server" });
  pc.spend.begin();
  server.spend.begin();
  for (let i = 0; i < 6; i++) server.spend.reserve(ask({ task: `s${i}` }));
  pc.spend.merge(server.spend.export()); // $3 there, nothing here
  fs.appendFileSync(pc.file, `${"x".repeat(250)}\n`); // and $3 of damage here
  assert.throws(() => pc.spend.reserve(ask({ worst: 1, likely: 1 })), refused("lifetime"));
});

test("paid spend: a count that cannot be written allows nothing", { skip: process.platform === "win32" || process.getuid?.() === 0 ? "file permissions do not bind this user" : false }, () => {
  const { spend, file } = fresh();
  spend.begin();
  fs.chmodSync(file, 0o400);
  assert.throws(() => spend.reserve(ask()), refused("unreadable"));
});

test("paid spend: a count whose line did not reach the disk allows nothing", () => {
  const { file } = fresh();
  createSpend({ file, role: "pc", caps }).begin();
  const lost = createSpend({ file, role: "pc", caps, append: () => { /* says yes, writes nothing */ } });
  assert.throws(() => lost.reserve(ask()), refused("unreadable"));
  const full = createSpend({ file, role: "pc", caps, append: () => { throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" }); } });
  assert.throws(() => full.reserve(ask()), (e) => refused("unreadable")(e) && /ENOSPC/.test((e as Error).message));
});

test("paid spend: a call is flushed to the disk before it may be made; one that cannot be flushed may not be", (t) => {
  const { spend } = fresh();
  spend.begin();
  const flush = t.mock.method(fs, "fsyncSync");
  spend.reserve(ask());
  assert.equal(flush.mock.callCount(), 1);
  flush.mock.mockImplementation(() => { throw Object.assign(new Error("input/output error"), { code: "EIO" }); });
  assert.throws(() => spend.reserve(ask({ task: "t2" })), refused("unreadable"));
});

test("paid spend: a program that finds another one's call beside its own over the limit steps back and is not counted", () => {
  const one = { ...caps, alone: $(1) };
  const { file, spend: other } = fresh({ caps: one });
  other.begin();
  let both = true;
  const spend = createSpend({ file, role: "pc", caps: one, append: (f, text) => {
    if (both) { both = false; other.reserve(ask({ task: "t2", worst: $(0.6) })); } // it asks at the very same moment
    fs.appendFileSync(f, text);
  } });
  assert.throws(() => spend.reserve(ask({ worst: $(0.6) })), refused("lifetime"));
  assert.deepEqual([spend.state().total, spend.state().calls], [$(0.6), 1]);
});

test("paid spend: a cost that cannot be written leaves the reservation and does not lose the reply", () => {
  const { file } = fresh();
  createSpend({ file, role: "pc", caps }).begin();
  let broken = false;
  const spend = createSpend({ file, role: "pc", caps, append: (f, text) => { if (broken) throw new Error("disk gone"); fs.appendFileSync(f, text); } });
  const r = spend.reserve(ask());
  broken = true;
  r.settle($(0.01));
  assert.equal(spend.state().total, $(0.5));
});

test("paid spend: the file is for this user only and holds no words of a task", { skip: process.platform === "win32" ? "no such permissions on Windows" : false }, () => {
  const { spend, file } = fresh();
  spend.begin();
  spend.reserve(ask()).settle($(0.1));
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  for (const l of lines(file)) assert.deepEqual(Object.keys(JSON.parse(l)).filter((k) => !["t", "id", "at", "day", "on", "model", "task", "why", "max", "cost"].includes(k)), []);
});

// --- Two machines -----------------------------------------------------------------------------------------------------

test("paid spend: the other machine's calls count towards the total, not towards this machine's share or day", () => {
  const pc = fresh();
  const server = fresh({ role: "server" });
  pc.spend.begin();
  server.spend.begin();
  for (let i = 0; i < 4; i++) server.spend.reserve(ask({ task: `s${i}` })).settle($(0.4));
  assert.equal(pc.spend.merge(server.spend.export()), true, "something new came in");
  assert.equal(pc.spend.merge(server.spend.export()), false, "the same again adds nothing");
  const s = pc.spend.state();
  assert.deepEqual([s.total, s.mine, s.other, s.today], [$(1.6), 0, $(1.6), 0]);
  pc.spend.reserve(ask({ likely: $(0.5) })).settle(0); // $1.60 there and $0.50 here is more than one machine's day
  assert.equal(server.spend.merge(pc.spend.export()), true);
  assert.deepEqual([server.spend.state().total, server.spend.state().mine], [$(1.6), $(1.6)]);
});

test("paid spend: all machines together never pass the total", () => {
  const over = { caps: { ...caps, share: { pc: $(5), server: $(5) }, total: $(6), day: $(1000) } };
  const pc = fresh(over);
  const server = fresh({ ...over, role: "server" });
  pc.spend.begin();
  server.spend.begin();
  for (let i = 0; i < 10; i++) server.spend.reserve(ask({ task: `s${i}` }));
  pc.spend.merge(server.spend.export());
  pc.spend.reserve(ask({ task: "a" }));
  assert.throws(() => pc.spend.reserve(ask({ task: "b", worst: $(0.5) + 1, likely: 1 })), refused("lifetime"), "what it could cost, not what it will");
  pc.spend.reserve(ask({ task: "b" }));
  assert.throws(() => pc.spend.reserve(ask({ task: "c", worst: 1, likely: 1 })), refused("lifetime"));
});

test("paid spend: where another machine exists, nothing is spent before both counts were compared, after every start again", () => {
  const d = dir();
  const file = path.join(d, "claude-spend.jsonl");
  const make = () => createSpend({ file, role: "pc", caps, needsPeer: () => true });
  const spend = make();
  spend.begin();
  assert.equal(spend.state().waiting, true);
  assert.throws(() => spend.reserve(ask()), refused("peer"));
  spend.met(""); // the server was asked: it has no count yet
  assert.equal(spend.state().waiting, false);
  const once = fs.readFileSync(file, "utf8");
  spend.met(""); // and again every quarter of an hour
  assert.equal(fs.readFileSync(file, "utf8"), once, "it is written down one time");
  spend.reserve(ask());
  const again = make();
  assert.equal(again.state().waiting, true, "an old list may have been put in its place meanwhile");
  assert.throws(() => again.reserve(ask({ task: "t2" })), refused("peer"));
  again.met(fs.readFileSync(file, "utf8"));
  again.reserve(ask({ task: "t2" }));
});

test("paid spend: a machine that met another one is never alone again, whatever became of its settings", () => {
  const p = pair();
  const pc = p.open.pc();
  pc.begin();
  p.exchange(pc);
  pc.reserve(ask()).settle($(0.4));
  // The link to the server is gone from the settings, so it takes itself for the server, or for the only machine.
  const lone = (role: "pc" | "server") => {
    const spend = createSpend({ file: p.at.pc, mark: path.join(p.pcDir, "claude-spend.json"), role, caps, needsPeer: () => false });
    assert.deepEqual([spend.state().waiting, spend.state().share], [true, caps.share[role]]);
    assert.throws(() => spend.reserve(ask({ task: "t2" })), refused("peer"));
  };
  lone("server");
  lone("pc");
  fs.writeFileSync(p.at.pc, lines(p.at.pc).filter((l) => !l.includes('"met"')).map((l) => `${l}\n`).join(""));
  lone("server"); // also when the line that says so was cut out of the list
});

test("paid spend: a machine that never met another one has a small share of its own", () => {
  const { spend } = fresh({ caps: { ...caps, alone: $(1) } });
  spend.begin();
  assert.equal(spend.state().share, $(1));
  spend.reserve(ask()).settle($(0.5));
  spend.reserve(ask({ task: "t2" })).settle($(0.5));
  assert.throws(() => spend.reserve(ask({ task: "t3", worst: 1, likely: 1 })), refused("lifetime"));
  spend.met("");
  assert.equal(spend.state().share, $(5));
  spend.reserve(ask({ task: "t3" }));
});

/** A PC and a server as they are: the PC reads the server's list and leaves in its inbox what it lacks. */
const pair = (over: Partial<SpendCaps> = {}, now = Date.now) => {
  const c = { ...caps, ...over };
  const [pcDir, serverDir] = [dir(), dir()];
  const at = { pc: path.join(pcDir, "claude-spend.jsonl"), server: path.join(serverDir, "claude-spend.jsonl") };
  const inbox = path.join(serverDir, "claude-spend.peer.jsonl");
  const open = {
    pc: (folder = pcDir) => createSpend({ file: path.join(folder, "claude-spend.jsonl"), mark: path.join(folder, "claude-spend.json"), role: "pc", caps: c, needsPeer: () => true, now }),
    server: () => createSpend({ file: at.server, mark: path.join(serverDir, "claude-spend.json"), inbox, role: "server", caps: c, needsPeer: () => true, now }),
  };
  const there = () => fs.existsSync(at.server) ? fs.readFileSync(at.server, "utf8") : "";
  const exchange = (pc: ReturnType<typeof createSpend>) => {
    const text = there();
    pc.merge(text);
    pc.met(text);
    fs.writeFileSync(inbox, pc.export(text));
  };
  return { at, inbox, open, exchange, pcDir, serverDir };
};

test("paid spend: a machine of a pair stops soon when the other one does not learn what it spends", () => {
  const p = pair({ unseen: $(1) });
  const pc = p.open.pc();
  pc.begin();
  p.exchange(pc);
  pc.reserve(ask({ task: "a" })).settle($(0.4));
  pc.reserve(ask({ task: "b" })).settle($(0.4));
  assert.throws(() => pc.reserve(ask({ task: "c", worst: $(0.2) + 1 })), refused("peer"), "with what this call could cost at worst it would be more than the $1");
  assert.equal(pc.state().waiting, false, "they have compared; it only has to catch up");
  p.exchange(pc);
  assert.throws(() => pc.reserve(ask({ task: "c" })), refused("peer"), "it was only left there: the server has not taken it in");
  const server = p.open.server();
  assert.equal(server.state().total, $(0.8));
  p.exchange(pc);
  pc.reserve(ask({ task: "c" }));
});

test("paid spend: the server spends only after a sign from the PC that came since its own start, and stops soon without the next one", () => {
  const p = pair({ unseen: $(1) });
  const pc = p.open.pc();
  pc.begin();
  let server = p.open.server();
  p.exchange(pc);
  server.reserve(ask({ task: "a" })).settle($(0.4));
  assert.deepEqual([server.state().mine, server.state().open], [$(0.4), 0], "the sign is no damaged line");
  assert.ok(!fs.readFileSync(p.at.server, "utf8").includes('"here"'), "the sign is not part of the count");
  server = p.open.server();
  assert.equal(server.state().waiting, true, "this sign lay there before it started");
  assert.throws(() => server.reserve(ask({ task: "b" })), refused("peer"));
  p.exchange(pc); // nothing new from the PC, but a new sign
  server.reserve(ask({ task: "b" })).settle($(0.5));
  server.reserve(ask({ task: "c", worst: $(0.5) })).settle($(0.4));
  assert.throws(() => server.reserve(ask({ task: "d" })), refused("peer"), "the PC is off: $0.90 it does not know of");
  p.exchange(pc);
  server.reserve(ask({ task: "d" }));
  assert.equal(pc.state().other, $(1.3));
});

test("paid spend: a count put back from an old backup before a start is whole again before anything is spent", () => {
  for (const role of ["pc", "server"] as const) {
    const p = pair({ day: $(1000) });
    const m = { pc: p.open.pc(), server: p.open.server() };
    m.pc.begin();
    p.exchange(m.pc);
    m[role].reserve(ask({ task: "a" })).settle($(0.1));
    const folder = p[`${role}Dir`];
    const old = fs.readdirSync(folder).map((f) => [f, fs.readFileSync(path.join(folder, f))] as const);
    for (let i = 0; i < 5; i++) m[role].reserve(ask({ task: `t${i}` })).settle($(0.5));
    p.exchange(m.pc);
    m.server.state(); // takes in what was left there
    for (const f of fs.readdirSync(folder)) fs.rmSync(path.join(folder, f));
    for (const [f, was] of old) fs.writeFileSync(path.join(folder, f), was);
    m[role] = p.open[role]();
    assert.equal(m[role].state().mine, $(0.1), `${role}: the old count`);
    assert.throws(() => m[role].reserve(ask({ task: "x" })), refused("peer"), role);
    p.exchange(m.pc);
    m[role].reserve(ask({ task: "x" })).settle($(0.2));
    assert.equal(m[role].state().mine, $(2.8), role);
  }
});

test("paid spend: lines the other machine has seen and that vanish while IMPEX runs are waited for, not counted twice", () => {
  const p = pair();
  const pc = p.open.pc();
  pc.begin();
  p.exchange(pc);
  const before = fs.readFileSync(p.at.pc);
  pc.reserve(ask({ task: "a" })).settle($(0.4));
  p.exchange(pc);
  p.open.server().state();
  p.exchange(pc);
  fs.writeFileSync(p.at.pc, before);
  assert.throws(() => pc.reserve(ask({ task: "b" })), refused("peer"));
  p.exchange(pc);
  pc.reserve(ask({ task: "b" })).settle($(0.1));
  assert.equal(pc.state().mine, $(0.5));
});

test("paid spend: what is cut out of the list goes on counting, after a restart and on several nights", () => {
  const d = dir();
  const file = path.join(d, "claude-spend.jsonl");
  const mark = path.join(d, "claude-spend.json");
  const open = () => createSpend({ file, mark, role: "server", caps: { ...caps, alone: $(4), day: $(1000) } });
  let spend = open();
  spend.begin();
  let billed = 0;
  const night: Array<(all: string[]) => string[]> = [(all) => all.slice(0, 3), (all) => all.slice(-3), (all) => all.slice(0, 1), (all) => all.slice(-1)];
  for (const cut of night) {
    for (let i = 0; i < 3; i++) { spend.reserve(ask({ task: `${billed}` })).settle($(0.2)); billed += $(0.2); }
    fs.writeFileSync(file, cut(lines(file)).map((l) => `${l}\n`).join(""));
    for (const s of [spend, open()]) if (s.state().ok) assert.equal(s.state().mine, billed);
    spend = open();
    if (!spend.state().ok) { // its beginning was cut off too: he entered the key again
      fs.rmSync(file);
      spend.begin();
      assert.equal(spend.state().mine, billed);
    }
  }
  assert.throws(() => { for (;;) { spend.reserve(ask({ task: `${billed}` })).settle($(0.2)); billed += $(0.2); } }, refused("lifetime"));
  assert.ok(billed <= $(4) && billed > $(3.4), `${billed} was billed`);
});

test("paid spend: two programs that see the same hole in the list fill it once", () => {
  const { file, spend, d } = fresh();
  const mark = path.join(d, "claude-spend.json");
  const [a, b] = [1, 2].map(() => createSpend({ file, mark, role: "pc", caps }));
  spend.begin();
  a!.reserve(ask({ task: "t0" })).settle($(0.4));
  const begin = lines(file)[0];
  fs.writeFileSync(file, `${begin}\n`);
  let other = false;
  const c = createSpend({ file, mark, role: "pc", caps, append: (f, text) => {
    if (!other) { other = true; b!.reserve(ask({ task: "t1" })).settle($(0.1)); }
    fs.appendFileSync(f, text);
  } });
  c.reserve(ask({ task: "t2" })).settle($(0.1));
  assert.equal(c.state().mine, $(0.6));
});

test("paid spend: a call whose reply never came is known to the other machine after an hour, by any clock", () => {
  let at = noon();
  const p = pair({ unseen: $(1), day: $(1000) }, () => at);
  const pc = p.open.pc();
  const server = p.open.server();
  const meet = () => { p.exchange(pc); server.state(); p.exchange(pc); };
  pc.begin();
  meet();
  pc.reserve(ask({ task: "a", worst: $(0.6) }));
  meet();
  assert.throws(() => pc.reserve(ask({ task: "b", worst: $(0.6) })), refused("peer"), "it may still come in at less");
  at += 61 * 60_000;
  meet();
  pc.reserve(ask({ task: "b", worst: $(0.6) })).settle($(0.1));
  at -= 3 * 86_400_000; // the clock was set back
  meet();
  pc.reserve(ask({ task: "c", worst: $(0.6) }));
  assert.equal(pc.state().mine, $(1.3));
});

test("paid spend: costs that are cut out of the list and come back leave no trace in it", () => {
  let at = noon();
  const p = pair({ day: $(1000) }, () => at);
  const pc = p.open.pc();
  const server = p.open.server();
  pc.begin();
  p.exchange(pc);
  for (const task of ["a", "b", "c"]) pc.reserve(ask({ task })).settle($(0.1));
  p.exchange(pc);
  server.state();
  fs.writeFileSync(p.at.pc, lines(p.at.pc).filter((l) => !l.includes('"cost":')).map((l) => `${l}\n`).join(""));
  assert.ok(pc.state().mine >= $(1.5), "until then every call counts at its worst");
  at += 2 * 3_600_000;
  assert.ok(pc.state().mine >= $(1.5));
  p.exchange(pc);
  pc.reserve(ask({ task: "d" })).settle($(0.1));
  assert.equal(pc.state().mine, $(0.4));
});

test("paid spend: a mark that cannot be read or written stops nothing and lowers nothing", () => {
  const d = dir();
  const [file, mark] = [path.join(d, "claude-spend.jsonl"), path.join(d, "claude-spend.json")];
  const spend = createSpend({ file, mark, role: "pc", caps });
  spend.begin();
  for (const text of ["", "null", "[]", "{", '{"pc":-5}', '{"pc":"9"}', '{"pc":1.5}']) {
    fs.writeFileSync(mark, text);
    spend.reserve(ask({ task: text, worst: $(0.1) })).settle($(0.1));
    assert.equal(JSON.parse(fs.readFileSync(mark, "utf8")).pc, spend.state().mine, text);
  }
  fs.rmSync(mark);
  fs.mkdirSync(mark);
  spend.reserve(ask({ task: "last" })).settle($(0.1));
  assert.equal(spend.state().mine, $(0.8));
});

test("paid spend: a data folder lost and set up anew gets its old count back before it may spend", () => {
  const old = fresh();
  const server = fresh({ role: "server" });
  old.spend.begin();
  server.spend.begin();
  for (let i = 0; i < 4; i++) old.spend.reserve(ask({ task: `p${i}` })).settle($(0.45));
  server.spend.merge(old.spend.export());
  const anew = fresh({ needsPeer: () => true });
  anew.spend.begin();
  assert.throws(() => anew.spend.reserve(ask()), refused("peer"));
  anew.spend.merge(server.spend.export());
  assert.equal(anew.spend.state().mine, $(1.8), "the same machine's share goes on where it was");
});

test("paid spend: a count that arrives from the other machine is begun by it", () => {
  const pc = fresh();
  pc.spend.begin();
  pc.spend.reserve(ask()).settle($(0.2));
  const d = dir();
  const inbox = path.join(d, "claude-spend.peer.jsonl");
  const server = createSpend({ file: path.join(d, "claude-spend.jsonl"), inbox, role: "server", caps });
  assert.throws(() => server.reserve(ask()), refused("unreadable"));
  fs.writeFileSync(inbox, pc.spend.export());
  server.reserve(ask()).settle($(0.1));
  assert.deepEqual([server.state().total, server.state().mine], [$(0.3), $(0.1)]);
  pc.spend.reserve(ask({ task: "t9" })).settle($(0.3));
  fs.writeFileSync(inbox, pc.spend.export());
  assert.equal(server.state().total, $(0.6), "a newer copy is taken in by itself");
});

test("paid spend: a server set up anew does not spend before its PC has brought it the old count", () => {
  const pc = fresh();
  const old = fresh({ role: "server" });
  pc.spend.begin();
  old.spend.begin();
  for (let i = 0; i < 4; i++) old.spend.reserve(ask({ task: `s${i}` })).settle($(0.45));
  pc.spend.merge(fs.readFileSync(old.file, "utf8")); // what the PC reads there
  const anew = fresh({ role: "server", needsPeer: () => true });
  anew.spend.begin(); // he entered the key again on the new server
  assert.throws(() => anew.spend.reserve(ask()), refused("peer"));
  anew.spend.merge(pc.spend.export(fs.readFileSync(anew.file, "utf8")));
  assert.equal(anew.spend.state().waiting, false, "they have compared");
  assert.equal(anew.spend.state().mine, $(1.8));
});

test("paid spend: only what the other machine lacks is handed over", () => {
  const pc = fresh({ now: noon });
  const server = fresh({ role: "server", needsPeer: () => true });
  /** Without the sign that ends every hand-over. */
  const news = (text: string) => { const all = text.trim().split("\n"); assert.match(all.pop()!, /"t":"here"/); return all; };
  const there = () => { try { return fs.readFileSync(server.file, "utf8"); } catch { return ""; } };
  assert.equal(pc.spend.export(there()), "", "no count here: nothing to hand over");
  pc.spend.begin();
  pc.spend.reserve(ask()).settle($(0.2));
  server.spend.merge(pc.spend.export(there()));
  assert.equal(server.spend.state().total, $(0.2));
  server.spend.reserve(ask({ task: "s1" })).settle($(0.1));
  assert.deepEqual(news(pc.spend.export(there())), [], "it has all of it");
  pc.spend.reserve(ask({ task: "t2" })).settle($(0.3));
  const more = pc.spend.export(there());
  assert.equal(news(more).length, 2, "one call and its cost, not the whole list again");
  server.spend.merge(more);
  assert.equal(server.spend.state().total, $(0.6));
  fs.writeFileSync(server.file, "nothing of it can be read");
  assert.deepEqual(news(pc.spend.export(there())), news(pc.spend.export()), "a damaged list there gets all of it");
});

test("paid spend: a count that lost its first line is mended by the other machine without losing one of its own lines", () => {
  const pc = fresh();
  const server = fresh({ role: "server" });
  pc.spend.begin();
  pc.spend.reserve(ask()).settle($(0.2));
  server.spend.merge(pc.spend.export());
  server.spend.reserve(ask({ task: "s1" })).settle($(0.1)); // the PC has not heard of this one
  fs.writeFileSync(server.file, fs.readFileSync(server.file, "utf8").replace("{", "x"));
  const again = createSpend({ file: server.file, role: "server", caps });
  assert.equal(again.state().ok, false);
  assert.equal(again.merge(pc.spend.export(fs.readFileSync(server.file, "utf8"))), true);
  assert.deepEqual([again.state().total, again.state().mine], [$(0.3), $(0.1)]);
  assert.deepEqual([createSpend({ file: server.file, role: "server", caps }).state().total], [$(0.3)], "also after a restart");
});

test("paid spend: a copy outside the data folder brings back a lost or emptied count, and one put back from an old backup", () => {
  for (const harm of ["gone", "emptied", "damaged", "first line", "old backup"] as const) {
    const d = dir();
    const file = path.join(d, "data", "claude-spend.jsonl");
    const copy = path.join(d, "home", "claude-spend.jsonl");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const first = createSpend({ file, copy, role: "pc", caps });
    first.begin();
    first.reserve(ask()).settle($(0.2));
    const backup = fs.readFileSync(file);
    first.reserve(ask({ task: "t2" })).settle($(0.3));
    if (harm === "gone") fs.rmSync(path.dirname(file), { recursive: true });
    if (harm === "emptied") fs.writeFileSync(file, "");
    if (harm === "damaged") fs.writeFileSync(file, "x".repeat(2000));
    if (harm === "first line") fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("{", "x"));
    if (harm === "old backup") fs.writeFileSync(file, backup);
    if (harm !== "gone") {
      assert.equal(first.state().total, $(0.5), `${harm}: also while IMPEX runs`);
      assert.deepEqual(lines(copy), lines(file), `${harm}: no line twice`);
    }
    const next = createSpend({ file, copy, role: "pc", caps });
    if (harm === "gone") next.begin(); // he entered the key again
    assert.equal(next.state().total, $(0.5), harm);
    next.reserve(ask({ task: "t3" })).settle($(0.1));
    assert.equal(createSpend({ file, role: "pc", caps }).state().total, $(0.6), `${harm}: the file itself is whole again`);
    assert.equal(fs.readdirSync(path.dirname(file)).some((f) => f.includes(".corrupt-")), harm === "damaged" || harm === "first line", "what was damaged is kept beside it");
  }
});

test("paid spend: a copy that was lost is written again in full with the next call", () => {
  const d = dir();
  const copy = path.join(d, "home", "claude-spend.jsonl");
  const spend = createSpend({ file: path.join(d, "claude-spend.jsonl"), copy, role: "pc", caps });
  spend.begin();
  spend.reserve(ask()).settle($(0.2));
  for (const again of [spend, createSpend({ file: path.join(d, "claude-spend.jsonl"), copy, role: "pc", caps })]) {
    fs.rmSync(copy);
    again.reserve(ask({ task: "t2" })).settle($(0.1));
    assert.equal(createSpend({ file: copy, role: "pc", caps }).state().total, again.state().total);
  }
  assert.equal(spend.state().total, $(0.4));
});

test("paid spend: a copy that lacks lines gets all of them with the next call, after a restart and after a write that failed", (t) => {
  const d = dir();
  const file = path.join(d, "claude-spend.jsonl");
  const copy = path.join(d, "home", "claude-spend.jsonl");
  const start = () => createSpend({ file, copy, role: "pc", caps });
  const spend = start();
  spend.begin();
  spend.reserve(ask()).settle($(0.2));
  fs.writeFileSync(copy, `${lines(copy)[0]}\n`); // an old copy
  start().reserve(ask({ task: "t2" })).settle($(0.1));
  assert.deepEqual(lines(copy), lines(file));

  const open = fs.openSync;
  const held = t.mock.method(fs, "openSync", (...a: Parameters<typeof open>) => {
    if (a[0] === copy) throw Object.assign(new Error("input/output error"), { code: "EIO" });
    return open(...a);
  });
  const next = start();
  next.reserve(ask({ task: "t3" })); // the copy cannot be written for a moment
  held.mock.restore();
  assert.equal(lines(copy).length, lines(file).length - 1);
  next.reserve(ask({ task: "t4" })).settle($(0.1));
  assert.deepEqual(lines(copy), lines(file));
});

test("paid spend: a copy that cannot be written never stops the count", () => {
  const d = dir();
  fs.writeFileSync(path.join(d, "blocked"), "a file where a folder should be");
  const spend = createSpend({ file: path.join(d, "claude-spend.jsonl"), copy: path.join(d, "blocked", "claude-spend.jsonl"), role: "server", caps });
  spend.begin();
  spend.reserve(ask()).settle($(0.1));
  assert.equal(spend.state().total, $(0.1));
});

test("paid spend: text that is not a count is not taken in from the other machine", () => {
  const { spend, file } = fresh();
  spend.begin();
  const before = lines(file);
  for (const text of ["", "bash: data/claude-spend.jsonl: No such file or directory\n", "{}\n", '{"t":"call","id":"a","max":-5}\n']) assert.equal(spend.merge(text), false);
  assert.deepEqual(lines(file), before);
  // On a machine that has no count yet, a list without its beginning leaves nothing behind that would block the real one.
  const bare = fresh();
  assert.equal(bare.spend.merge(`${JSON.stringify({ t: "cost", id: "a", at: "2026-12-24T12:00:00.000Z", cost: 5 })}\n`), false);
  bare.spend.begin();
  assert.equal(bare.spend.state().ok, true);
});

// --- Any order of events ----------------------------------------------------------------------------------------------

/** A small deterministic random source, so a failure can be run again. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// Every write is flushed to the disk, which takes Windows about 40 times as long: there a part of the histories runs, on Linux all of them.
const histories = (all: number) => (process.platform === "win32" ? Math.ceil(all / 5) : all);

test("paid spend: whatever happens in whatever order, two machines never pass the total and never count less than was spent", () => {
  for (let seed = 1; seed <= histories(40); seed++) {
    const rnd = random(seed);
    const big: SpendCaps = { ...caps, day: $(1000) };
    let at = Date.parse("2026-12-24T08:00:00Z");
    const now = () => (at += 1000);
    const files = { pc: path.join(dir(), "s.jsonl"), server: path.join(dir(), "s.jsonl") };
    const open = (role: "pc" | "server") => createSpend({ file: files[role], role, caps: big, now });
    const m = { pc: open("pc"), server: open("server") };
    m.pc.begin();
    m.server.begin();
    let billed = 0; // what the bank would say: the real cost of every call that was sent
    for (let i = 0; i < 150; i++) {
      const role = rnd() < 0.5 ? "pc" as const : "server" as const;
      const what = rnd();
      if (what < 0.75) {
        const worst = Math.ceil(rnd() * $(0.6)) + 1;
        try {
          const r = m[role].reserve({ model: rnd() < 0.7 ? SONNET : OPUS, worst, likely: 1, task: `t${i}`, taskCap: $(100), why: "checks" });
          const cost = Math.ceil(rnd() * worst);
          billed += cost;
          if (rnd() < 0.8) r.settle(cost); // otherwise the process died, or the reply was lost
        } catch (e) {
          assert.ok(e instanceof SpendRefused);
        }
      } else if (what < 0.85) m[role] = open(role); // a restart
      else if (what < 0.95) { m.pc.merge(m.server.export()); m.server.merge(m.pc.export()); }
      else m[role].merge(m[role === "pc" ? "server" : "pc"].export());
      assert.ok(billed <= big.total, `seed ${seed}, step ${i}: ${billed} was billed`);
    }
    m.pc.merge(m.server.export());
    m.server.merge(m.pc.export());
    assert.equal(m.pc.state().total, m.server.state().total, "both machines end with one count");
    assert.ok(m.pc.state().total >= billed, `seed ${seed}: counted ${m.pc.state().total}, billed ${billed}`);
    assert.ok(m.pc.state().total <= big.total);
  }
});

test("paid spend: however the list is damaged, again and again, with its copy the count is never less than was spent", () => {
  for (let seed = 1; seed <= histories(15); seed++) {
    const rnd = random(seed);
    const d = dir();
    const file = path.join(d, "data", "s.jsonl");
    const copy = path.join(d, "home", "s.jsonl");
    const open = () => createSpend({ file, copy, role: "pc", caps: { ...caps, share: { pc: $(1000), server: $(1000) }, alone: $(1000), total: $(2000), day: $(2000) } });
    let spend = open();
    spend.begin();
    const older = [fs.readFileSync(file)];
    let billed = 0;
    for (let i = 0; i < 60; i++) {
      const whole = fs.readFileSync(file);
      const from = Math.floor(rnd() * whole.length);
      const crossed = (a: number) => Buffer.from(whole).fill("x", a, Math.min(whole.length, a + Math.ceil(rnd() * 400)));
      const harm: Array<() => void> = [
        () => fs.rmSync(file),
        () => fs.writeFileSync(file, ""),
        () => fs.writeFileSync(file, whole.subarray(0, from)),
        () => fs.writeFileSync(file, Buffer.from(whole).fill(0, from)),
        () => fs.writeFileSync(file, crossed(from)),
        () => fs.writeFileSync(file, crossed(0)),
        () => fs.writeFileSync(file, lines(file).filter((_, n, all) => n !== from % all.length).map((l) => `${l}\n`).join("")),
        () => fs.writeFileSync(file, older[Math.floor(rnd() * older.length)]!),
      ];
      if (rnd() < 0.4) harm[Math.floor(rnd() * harm.length)]!();
      if (rnd() < 0.3) spend = open(); // a restart
      if (rnd() < 0.3) older.push(fs.readFileSync(copy));
      const cost = Math.ceil(rnd() * $(0.6));
      try {
        const r = spend.reserve(ask({ worst: $(0.6), likely: 1, task: `t${i}`, taskCap: $(100) }));
        billed += cost;
        if (rnd() < 0.8) r.settle(cost);
      } catch (e) {
        assert.ok(e instanceof SpendRefused);
      }
      const now = spend.state();
      assert.ok(now.ok && now.total >= billed, `seed ${seed}, step ${i}: counted ${now.total}, billed ${billed}, ${now.problem ?? "readable"}`);
    }
  }
});

test("paid spend: lost links, old backups, cut lists and a second PC: what is billed never passes the total by more than was unseen each time", () => {
  let most = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const rnd = random(seed);
    const any = <T>(of: readonly T[]) => of[Math.floor(rnd() * of.length)]!;
    let at = Date.parse("2026-12-24T08:00:00Z");
    const now = () => at;
    const c = { ...caps, day: $(1000), unseen: $(1) };
    const p = pair(c, now);
    const clone = dir();
    const folders = { pc: p.pcDir, pc2: clone, server: p.serverDir };
    type Name = keyof typeof folders;
    let linked = true; // the PC's settings name the server
    const open = (n: Name) => n === "server" ? p.open.server()
      : linked ? p.open.pc(folders[n])
        : createSpend({ file: path.join(folders[n], "claude-spend.jsonl"), mark: path.join(folders[n], "claude-spend.json"), inbox: path.join(folders[n], "claude-spend.peer.jsonl"), role: "server", caps: c, needsPeer: () => false, now });
    const m: Partial<Record<Name, ReturnType<typeof createSpend>>> = { pc: open("pc"), server: open("server") };
    m.pc!.begin();
    p.exchange(m.pc!);
    const backups: Array<{ n: Name; files: Array<readonly [string, Buffer]> }> = [];
    let billed = 0;
    let lost = 0; // how often what one machine alone knew was thrown away, or a second copy of it began to run
    for (let i = 0; i < 250; i++) {
      at += 61 * 60_000; // a call whose reply never came is over at the next step
      const names = Object.keys(m) as Name[];
      const n = any(names);
      const what = rnd();
      if (what < 0.7) {
        const worst = Math.ceil(rnd() * $(0.5)) + 1;
        try {
          const r = m[n]!.reserve({ model: SONNET, worst, likely: 1, task: `t${i}`, taskCap: $(100), why: "checks" });
          const cost = Math.ceil(rnd() * worst);
          billed += cost;
          if (rnd() < 0.9) r.settle(cost);
        } catch (e) {
          assert.ok(e instanceof SpendRefused, String(e));
        }
      } else if (what < 0.85) { if (linked && n !== "server") p.exchange(m[n]!); else m.server!.state(); }
      else if (what < 0.89) m[n] = open(n);
      else if (what < 0.91) { linked = !linked; for (const k of names) if (k !== "server") m[k] = open(k); }
      else if (what < 0.94) backups.push({ n, files: fs.readdirSync(folders[n]).map((f) => [f, fs.readFileSync(path.join(folders[n], f))] as const) });
      else if (what < 0.95 && backups.length) {
        const b = any(backups);
        for (const f of fs.readdirSync(folders[b.n])) fs.rmSync(path.join(folders[b.n], f));
        for (const [f, was] of b.files) fs.writeFileSync(path.join(folders[b.n], f), was);
        m[b.n] = open(b.n);
        lost++;
      } else if (what < 0.98) { // a clean-up of long lists, at night or under a running IMPEX
        const file = path.join(folders[n], "claude-spend.jsonl");
        if (!fs.existsSync(file)) continue;
        const all = lines(file);
        const kept = rnd() < 0.5 ? all.slice(0, 5) : [all[0]!, ...all.slice(-5)];
        fs.writeFileSync(file, kept.map((l) => `${l}\n`).join(""));
        const id = (l: string) => (JSON.parse(l) as { id: string }).id;
        const costs = new Set(all.filter((l) => l.includes('"t":"cost"')).map(id));
        if (all.some((l) => l.includes('"t":"call"') && !kept.includes(l) && !costs.has(id(l)))) lost++; // a call whose cost nobody ever knew
        if (rnd() < 0.5) m[n] = open(n);
      } else if (!m.pc2 && linked) {
        for (const f of fs.readdirSync(p.pcDir)) fs.copyFileSync(path.join(p.pcDir, f), path.join(clone, f));
        m.pc2 = open("pc2");
        lost++;
      }
      assert.ok(billed <= c.total + lost * c.unseen, `seed ${seed}, step ${i}: ${billed} was billed, ${lost} losses`);
    }
    most = Math.max(most, billed);
  }
  assert.ok(most > $(8), `the machines do get to spend: ${most}`);
});

// --- Real processes ---------------------------------------------------------------------------------------------------

const MODULE = pathToFileURL(path.resolve("src/models/paid/spend.ts")).href;
const run = (code: string) => {
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (b) => void (out += String(b)));
  child.stderr.on("data", (b) => void (err += String(b)));
  const exited = new Promise<{ out: string; err: string; code: number | null }>((resolve) => child.once("close", (c) => resolve({ out, err, code: c })));
  const said = (word: string) => new Promise<void>((resolve, reject) => {
    const look = () => { if (out.includes(word)) resolve(); };
    child.stdout.on("data", look);
    look();
    void exited.then((e) => reject(new Error(`ended before it said ${word}: ${e.err.slice(0, 500)}`)));
  });
  return { child, exited, said };
};

test("paid spend: several programs of one computer spending at the same time never pass its share together", async () => {
  const { file, spend } = fresh({ caps: { ...caps, alone: $(3), day: $(1000) } });
  spend.begin();
  const code = `
    import { createSpend, SpendRefused } from ${JSON.stringify(MODULE)};
    const caps = { share: { pc: 3000000, server: 1000000 }, alone: 3000000, total: 9000000, day: 1000000000, call: 1000000, unseen: 0 };
    const spend = createSpend({ file: ${JSON.stringify(file)}, role: "pc", caps });
    let sent = 0;
    for (let i = 0; i < 60; i++) {
      try { spend.reserve({ model: "claude-sonnet-5-6", worst: 70000, likely: 1, task: process.pid + "-" + i, taskCap: 1000000, why: "checks" }); sent += 70000; }
      catch (e) { if (!(e instanceof SpendRefused)) throw e; }
    }
    console.log(sent);`;
  const all = await Promise.all(Array.from({ length: 4 }, () => run(code).exited));
  for (const a of all) assert.equal(a.code, 0, a.err);
  const sent = all.reduce((n, a) => n + Number(a.out), 0);
  assert.ok(sent <= $(3), `${sent} was sent`);
  assert.ok(sent >= $(2.5), "the share is used, not blocked by the others");
  const s = createSpend({ file, role: "pc", caps: { ...caps, share: { pc: $(3), server: $(1) } } }).state();
  assert.equal(s.total, sent, "every allowed call is in the count, every refused one is not");
});

test("paid spend: a program killed while its call is out leaves the call counted in full", async () => {
  const { file, spend } = fresh();
  spend.begin();
  const p = run(`
    import { createSpend } from ${JSON.stringify(MODULE)};
    const spend = createSpend({ file: ${JSON.stringify(file)}, role: "pc", caps: ${JSON.stringify(caps)} });
    spend.reserve({ model: "claude-opus-5-6", worst: 700000, likely: 1, task: "t", taskCap: 1000000, why: "checks" });
    console.log("sent");
    setInterval(() => {}, 1000);`);
  await p.said("sent");
  p.child.kill("SIGKILL");
  await p.exited;
  assert.equal(spend.state().total, $(0.7));
  assert.equal(spend.state().open, $(0.7));
});
