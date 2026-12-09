// ADR-0180: the device relay and the PC's client, end to end over a loopback server (no outside network).
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { createDeviceRelay, maskAccount, type DeviceRelayOptions } from "../../src/devicelink/relay.ts";
import { checkRelayUrl, createDeviceLink, readCredentials, type DeviceLinkOptions } from "../../src/devicelink/client.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "devicelink-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
let n = 0;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!f()) { if (Date.now() > end) throw new Error("timed out"); await wait(10); }
}

async function setup(opts: Partial<DeviceRelayOptions> = {}) {
  const pushed: { account: string; text: string }[] = [];
  const relay = createDeviceRelay({ dbFile: ":memory:", push: async (account, text) => { pushed.push({ account, text }); }, pollWaitMs: 150, replyWaitMs: 2000, ...opts });
  const server = http.createServer((req, res) => { void relay.http(req, res).then((ok) => { if (!ok) { res.writeHead(404); res.end(); } }); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const ctl = new AbortController();
  const stop = async () => { ctl.abort(); server.closeAllConnections(); await new Promise((r) => server.close(r)); relay.close(); };
  const device = (o: Partial<DeviceLinkOptions> = {}) => {
    const asked: string[] = [];
    const link = createDeviceLink({ relay: origin, file: path.join(dir, `cred-${++n}.json`), backoffMs: 20,
      onMessage: async (text) => `pc says: ${text}`, onPairRequest: async (label) => { asked.push(label); return true; }, ...o });
    return { link, asked };
  };
  return { relay, origin, pushed, ctl, stop, device };
}

async function linked(s: Awaited<ReturnType<typeof setup>>, account: string, o: Partial<DeviceLinkOptions> = {}) {
  const d = s.device(o);
  const { code } = await d.link.pairingCode();
  const running = d.link.run(s.ctl.signal);
  const r = await s.relay.handle(account, `pair ${code.slice(0, 4)} ${code.slice(4)}`);
  assert.deepEqual(r, { handled: true, reply: "Almost done: on your PC, click Confirm in IMPEX to finish linking." });
  await until(() => s.pushed.some((p) => p.account === account && p.text.startsWith("Linked.")));
  return { ...d, running };
}

test("pairing needs the code from the PC and a confirm on the PC; texts then reach that PC and its answer comes back", async () => {
  const s = await setup();
  try {
    const d = await linked(s, "+15550001111");
    assert.deepEqual(d.asked, [maskAccount("+15550001111")]);
    assert.equal(d.asked[0], "•••• 1111");
    assert.deepEqual(await s.relay.handle("+15550001111", "list my downloads"), { handled: true, reply: "pc says: list my downloads" });
    assert.deepEqual(await s.relay.handle("+15550002222", "hello"), { handled: false }, "an account with no PC goes to the public assistant");
  } finally { await s.stop(); }
});

test("declining on the PC links nothing", async () => {
  const s = await setup();
  try {
    const d = s.device({ onPairRequest: async () => false });
    const { code } = await d.link.pairingCode();
    void d.link.run(s.ctl.signal);
    await s.relay.handle("+15550001111", `pair ${code}`);
    await until(() => s.pushed.some((p) => p.text === "Linking was declined on the PC."));
    assert.deepEqual(await s.relay.handle("+15550001111", "hi"), { handled: false });
  } finally { await s.stop(); }
});

test("codes are single use, expire, and five wrong ones lock the account for 15 minutes", async () => {
  let t = 1_000_000;
  const s = await setup({ now: () => t });
  try {
    const d = s.device();
    const { code } = await d.link.pairingCode();
    t += 11 * 60_000;
    assert.match((await s.relay.handle("+1555", `pair ${code}`) as { reply: string }).reply, /not valid or has expired/);
    const fresh = (await d.link.pairingCode()).code;
    assert.match((await s.relay.handle("+1555", `pair ${fresh}`) as { reply: string }).reply, /Almost done/);
    assert.match((await s.relay.handle("+1666", `pair ${fresh}`) as { reply: string }).reply, /not valid/, "used once");
    for (let i = 0; i < 5; i++) await s.relay.handle("+1777", "pair 00000000");
    const fresh2 = (await s.device().link.pairingCode()).code;
    assert.match((await s.relay.handle("+1777", `pair ${fresh2}`) as { reply: string }).reply, /Too many wrong codes/);
    t += 16 * 60_000;
    const fresh3 = (await s.device().link.pairingCode()).code;
    assert.match((await s.relay.handle("+1777", `pair ${fresh3}`) as { reply: string }).reply, /Almost done/);
  } finally { await s.stop(); }
});

test("one account per PC and one PC per account", async () => {
  const s = await setup();
  try {
    await linked(s, "+1111");
    const other = s.device();
    const { code } = await other.link.pairingCode();
    assert.match((await s.relay.handle("+1111", `pair ${code}`) as { reply: string }).reply, /already linked to a PC/);
  } finally { await s.stop(); }
});

test("two PCs never see each other's texts or answer for each other", async () => {
  const s = await setup();
  try {
    const seenA: string[] = [], seenB: string[] = [];
    await linked(s, "+1aaa", { onMessage: async (t) => { seenA.push(t); return "A"; } });
    await linked(s, "+1bbb", { onMessage: async (t) => { seenB.push(t); return "B"; } });
    assert.deepEqual(await s.relay.handle("+1aaa", "for a"), { handled: true, reply: "A" });
    assert.deepEqual(await s.relay.handle("+1bbb", "for b"), { handled: true, reply: "B" });
    assert.deepEqual(seenA, ["for a"]);
    assert.deepEqual(seenB, ["for b"]);
  } finally { await s.stop(); }
});

test("a PC cannot answer another PC's message id", async () => {
  let release!: () => void;
  const hold = new Promise<void>((r) => { release = r; });
  const s = await setup({ replyWaitMs: 300 });
  try {
    await linked(s, "+1aaa", { onMessage: async () => { await hold; return "late A"; } });
    const b = await linked(s, "+1bbb");
    const pending = s.relay.handle("+1aaa", "slow job");
    await wait(100);
    // B's secret, guessing at A's in-flight id space: every id it is not holding is a 404.
    const creds = readCredentials(path.join(dir, `cred-${n}.json`))!;
    const res = await fetch(`${s.origin}/device/v1/reply`, { method: "POST", headers: { authorization: `Bearer ${creds.secret}`, "content-type": "application/json" }, body: JSON.stringify({ id: "anything", text: "spoof" }) });
    assert.equal(res.status, 404);
    assert.deepEqual(await pending, { handled: true, reply: "Working on it on your PC. I'll text you when it's done." });
    release();
    await until(() => s.pushed.some((p) => p.account === "+1aaa" && p.text === "late A"));
    assert.ok(!s.pushed.some((p) => p.text === "spoof"));
    void b;
  } finally { await s.stop(); }
});

test("stop from iMessage cuts the link at once: the PC stops and forgets its secret", async () => {
  const s = await setup();
  try {
    let revoked = false;
    const d = await linked(s, "+1aaa", { onRevoked: () => { revoked = true; } });
    assert.match((await s.relay.handle("+1aaa", "STOP") as { reply: string }).reply, /^Disconnected/);
    assert.equal(await d.running, "unlinked");
    assert.equal(revoked, true);
    assert.equal(d.link.registered(), false);
    assert.deepEqual(await s.relay.handle("+1aaa", "delete my files"), { handled: false }, "nothing reaches the PC any more");
  } finally { await s.stop(); }
});

test("disconnect from the app tells the phone and works offline", async () => {
  const s = await setup();
  try {
    const d = await linked(s, "+1aaa");
    await d.link.disconnect();
    assert.ok(s.pushed.some((p) => p.account === "+1aaa" && /disconnected from IMPEX/.test(p.text)));
    assert.equal(await d.running, "unlinked");
    const offline = createDeviceLink({ relay: "http://127.0.0.1:9", file: path.join(dir, "gone.json"), onMessage: async () => "", onPairRequest: async () => false });
    await offline.disconnect();
  } finally { await s.stop(); }
});

test("a PC that stopped polling is reported offline; a text that waited past its TTL is dropped, never run later", async () => {
  let t = 5_000_000;
  const s = await setup({ now: () => t, replyWaitMs: 50 });
  try {
    const ran: string[] = [];
    const d = await linked(s, "+1aaa", { onMessage: async (x) => { ran.push(x); return "ok"; } });
    s.ctl.abort();
    await d.running;
    t += 60_000;
    // Still recently seen: the text is queued.
    assert.match((await s.relay.handle("+1aaa", "old job") as { reply: string }).reply, /Working on it/);
    t += 11 * 60_000;
    assert.match((await s.relay.handle("+1aaa", "anything") as { reply: string }).reply, /offline/);
    const again = new AbortController();
    const run = createDeviceLink({ relay: s.origin, file: path.join(dir, `cred-${n}.json`), onMessage: async (x) => { ran.push(x); return "ok"; }, onPairRequest: async () => true }).run(again.signal);
    try { await until(() => s.pushed.some((p) => /did not pick up/.test(p.text))); }
    finally { again.abort(); await run; }
    assert.deepEqual(ran, [], "the expired text never ran");
  } finally { await s.stop(); }
});

test("an item handed to a poll that never acknowledged it is offered again, and runs once", async () => {
  let t = 7_000_000;
  const s = await setup({ now: () => t, replyWaitMs: 50 });
  try {
    const ran: string[] = [];
    const d = await linked(s, "+1aaa", { onMessage: async (x) => { ran.push(x); return "done"; } });
    s.ctl.abort();
    await d.running;
    const creds = readCredentials(path.join(dir, `cred-${n}.json`))!;
    await wait(200); // the relay notices the PC's last poll closed
    await s.relay.handle("+1aaa", "job");
    // A poll that receives the item and then vanishes without acknowledging it.
    const lost = await (await fetch(`${s.origin}/device/v1/poll`, { headers: { authorization: `Bearer ${creds.secret}` } })).json() as { items: { text?: string }[] };
    assert.equal(lost.items[0]?.text, "job");
    t += 31_000;
    const again = new AbortController();
    const run = createDeviceLink({ relay: s.origin, file: path.join(dir, `cred-${n}.json`), onMessage: async (x) => { ran.push(x); return "done"; }, onPairRequest: async () => true }).run(again.signal);
    try { await until(() => s.pushed.some((p) => p.text === "done")); }
    finally { again.abort(); await run; }
    assert.deepEqual(ran, ["job"]);
  } finally { await s.stop(); }
});

test("the model route is for linked PCs only, with a daily quota", async () => {
  const calls: string[] = [];
  const s = await setup({ model: async (id) => { calls.push(id); return { choices: [{ message: { content: "hi" } }] }; }, modelPerDevice: 2 });
  try {
    const lonely = s.device();
    await lonely.link.pairingCode();
    const lonelyCreds = readCredentials(path.join(dir, `cred-${n}.json`))!;
    const post = (secret: string) => fetch(`${s.origin}/device/v1/model`, { method: "POST", headers: { authorization: `Bearer ${secret}` }, body: "{}" });
    assert.equal((await post(lonelyCreds.secret)).status, 403);
    await linked(s, "+1aaa");
    const creds = readCredentials(path.join(dir, `cred-${n}.json`))!;
    assert.equal((await post(creds.secret)).status, 200);
    assert.equal((await post(creds.secret)).status, 200);
    assert.equal((await post(creds.secret)).status, 429);
    assert.equal((await post("x".repeat(43))).status, 401);
    assert.equal(calls.length, 2);
  } finally { await s.stop(); }
});

test("registrations are rate limited per address", async () => {
  const s = await setup();
  try {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await fetch(`${s.origin}/device/v1/register`, { method: "POST" })).status);
    assert.deepEqual(statuses.slice(0, 10), Array(10).fill(200));
    assert.equal(statuses[10], 429);
  } finally { await s.stop(); }
});

test("the relay must be https, except on this computer", () => {
  assert.throws(() => checkRelayUrl("http://theimpex.example"), /https/);
  assert.equal(checkRelayUrl("https://theimpex.example/x"), "https://theimpex.example");
  assert.equal(checkRelayUrl("http://127.0.0.1:7000"), "http://127.0.0.1:7000");
});

test("devices silent for 30 days and never-linked registrations are swept", async () => {
  let t = 9_000_000_000;
  const s = await setup({ now: () => t });
  try {
    await s.device().link.pairingCode();
    t += 2 * 86_400_000;
    assert.equal(s.relay.sweep(), 1);
  } finally { await s.stop(); }
});
