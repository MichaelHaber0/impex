// ADR-0185 follow-up (E-383), mocked: the server's review findings reach the PC over the bridge route, are merged once,
// are re-masked on arrival, wait in an outbox while the PC is away, and the controller finds the live folder by a pointer.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startHttpServer } from "../../src/http/server.ts";
import { createSessionLog, readSessionPointer, writeSessionPointer } from "../../src/sessionlog/index.ts";
import { readFindings } from "../../src/sessionlog/findings.ts";
import { acceptRemoteReview, createShipper } from "../../src/sessionlog/ship.ts";
import type { Review } from "../../src/sessionlog/analyze.ts";
import { testApp } from "./helpers.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-ship-"));
const review = (id = "photon-abc123abc123-20261211T100000Z"): Review => ({
  id, channel: "photon", level: "owner", startedAt: "2026-12-11T10:00:00Z", endedAt: "2026-12-11T10:05:00Z", reason: "idle",
  stats: { requests: 1, tasks: 1, toolCalls: 1, toolFailures: 1, replies: 1, approvals: 0 },
  findings: [{ rule: "tool_failed", severity: "P2", title: "send_email failed (auth)", detail: "A call failed.", fingerprint: "tool_failed:send_email:auth",
    evidence: ["error: 401 for bob@example.test, key gsk_" + "a1B2c3D4e5F6g7H8i9J0k1L2"], acceptance: "The sign-in is renewed" }],
});

test("the PC merges a remote review once, marks its channel as remote, and masks every line again", () => {
  const dir = tmp();
  const first = acceptRemoteReview(dir, review(), "2026-12-11T11:00:00Z");
  assert.deepEqual(first, { ok: true, merged: true });
  const f = readFindings(dir)[0]!;
  assert.deepEqual(f.channels, ["remote:photon"]);
  assert.equal(f.sightings, 1);
  assert.doesNotMatch(f.evidence.join(" "), /bob@example|gsk_a1B2/, "a sender that forgot to redact does not get its text kept");
  assert.deepEqual(acceptRemoteReview(dir, review(), "2026-12-11T11:05:00Z"), { ok: true, merged: false }, "the same review again changes nothing");
  assert.equal(readFindings(dir)[0]!.sightings, 1);
  assert.equal(acceptRemoteReview(dir, { ...review("other-review-1"), findings: [] }, "2026-12-11T11:06:00Z").ok, true);
});

test("a body that is not a review, or names a path, is refused", () => {
  const dir = tmp();
  assert.equal(acceptRemoteReview(dir, { id: "x" }, "t").ok, false);
  assert.equal(acceptRemoteReview(dir, { ...review(), extra: 1 }, "t").ok, false);
  assert.equal(acceptRemoteReview(dir, { ...review("../../etc/passwd") }, "t").ok, false);
  assert.equal(acceptRemoteReview(dir, { ...review(), findings: [{ ...review().findings[0]!, title: "x".repeat(500) }] }, "t").ok, false);
  assert.equal(fs.existsSync(path.join(dir, "findings.json")), false);
});

test("the shipper keeps a review in the outbox until the PC answers, then sends it once, oldest first", async () => {
  const dir = tmp();
  let up = false;
  const got: string[] = [];
  const shipper = createShipper({ dir, send: async (r) => { if (!up) throw new Error("tunnel down"); got.push(r.id); return true; } });
  assert.equal(await shipper.ship(review("a-review-1")), false);
  assert.equal(await shipper.ship(review("b-review-2")), false);
  assert.equal(fs.readdirSync(path.join(dir, "outbox")).length, 2, "nothing is lost while the PC is away");
  assert.equal(await shipper.retry(), 0);
  up = true;
  assert.equal(await shipper.retry(), 2);
  assert.deepEqual(got, ["a-review-1", "b-review-2"]);
  assert.equal(fs.readdirSync(path.join(dir, "outbox")).length, 0);
  assert.equal(await shipper.ship({ ...review("c-review-3"), findings: [] }), true, "a clean review is not sent");
  assert.deepEqual(got.length, 2);
});

test("a finished conversation on the server is reviewed locally and its findings are posted to the PC", async () => {
  const dir = tmp();
  const posted: Review[] = [];
  const log = createSessionLog({ dir, idleMs: 60_000, redact: (t) => t, ship: async (r) => { posted.push(r); return true; } });
  log.note({ channel: "photon", chat: "me", level: "owner" }, { t: "in", len: 3, text: "hi" });
  await log.end({ channel: "photon", chat: "me" }, "new");
  assert.equal(posted.length, 1, "an unanswered request is a finding, so it was posted");
  assert.equal(posted[0]!.findings[0]!.fingerprint, "unanswered_request:any");
  assert.equal(readFindings(dir).length, 1, "and kept on the server too");
});

test("the PC's local API takes a review over the bridge token, merges it, and refuses a stranger and a bad body", async (t) => {
  const { app, dataDir } = testApp({});
  const token = "ship-test-token".repeat(3);
  const server = await startHttpServer(app, { token, port: 0 });
  t.after(async () => { await server.close(); app.close(); });
  const url = `http://127.0.0.1:${server.port}/v1/session-findings`;
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  assert.equal((await fetch(url, { method: "POST", body: JSON.stringify(review()) })).status, 401);
  const ok = await fetch(url, { method: "POST", headers, body: JSON.stringify(review()) });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: true, merged: true });
  assert.equal(readFindings(path.join(dataDir, "session-reports")).length, 1, "in the folder the live IMPEX and the controller use");
  assert.equal((await fetch(url, { method: "POST", headers, body: "{nope" })).status, 400);
  assert.equal((await fetch(url, { method: "POST", headers, body: JSON.stringify({ id: "x" }) })).status, 400);
});

test("the server's IMPEX posts to the PC through the bridge with the PC token; a Windows PC itself posts nowhere", async () => {
  if (process.platform === "win32") return;
  const before = process.env.IMPEX_PC_TOKEN;
  process.env.IMPEX_PC_TOKEN = "pc-token-for-test-0123456789";
  const calls: Array<{ url: string; auth: string | null; body: string }> = [];
  const stub = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), auth: new Headers(init?.headers).get("authorization"), body: String(init?.body ?? "") });
    return Response.json({ ok: true, merged: true });
  }) as typeof fetch;
  try {
    const { app } = testApp({}, {}, { fetch: stub });
    app.sessionLog!.note({ channel: "photon", chat: "me", level: "owner" }, { t: "in", len: 3, text: "hi" });
    await app.sessionLog!.end({ channel: "photon", chat: "me" }, "new");
    app.close();
    const post = calls.find((c) => c.url.endsWith("/v1/session-findings"));
    assert.ok(post, "posted to the bridge route");
    assert.equal(post!.url, "http://127.0.0.1:17700/v1/session-findings");
    assert.equal(post!.auth, "Bearer pc-token-for-test-0123456789");
    assert.match(post!.body, /unanswered_request:any/);
  } finally {
    if (before === undefined) delete process.env.IMPEX_PC_TOKEN; else process.env.IMPEX_PC_TOKEN = before;
  }
});

test("the live IMPEX leaves a pointer to its reviews that the controller reads; a missing folder is no pointer", () => {
  const home = tmp();
  const dir = path.join(tmp(), "data", "session-reports");
  assert.equal(readSessionPointer(home), undefined);
  writeSessionPointer(dir, home);
  assert.equal(readSessionPointer(home), undefined, "the folder does not exist yet");
  fs.mkdirSync(dir, { recursive: true });
  assert.equal(readSessionPointer(home), dir);
  writeSessionPointer(dir, home);
  writeSessionPointer(path.join(dir, "elsewhere"), home);
  assert.equal(readSessionPointer(home), undefined, "the newest pointer wins, and it is checked");
});
