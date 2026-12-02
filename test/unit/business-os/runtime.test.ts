// The improvement loop, the daily report and the runtime that keeps a business going (ADR-0091). Mocks only.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Improver } from "../../../src/business-os/improve.ts";
import { BusinessMemory } from "../../../src/business-os/memory.ts";
import { buildReport, reportText } from "../../../src/business-os/report.ts";
import { BusinessRuntime, importDrop, type Providers } from "../../../src/business-os/runtime.ts";
import { mockLeadSource } from "../../../src/business-os/leads.ts";
import { MockInbox, NotSent, Support } from "../../../src/business-os/support.ts";
import { createBusinessOs } from "../../../src/business-os/index.ts";
import { addSignups, DAY, HOUR, hotel, ordersCsv, OWNER, signupsCsv, T0, world, type World } from "./kit.ts";

const order = (w: World, email: string, at: number, status = "delivered", cents = 24_000) =>
  w.ctx.crm.recordOrder({ ref: `${email}:${at}`, at, status, totalCents: cents, items: [], email }, "store", at);

const providers = (w: World, inbox = new MockInbox()): Providers => ({
  marketing: w.mock, inbox, sources: [mockLeadSource([hotel(1), hotel(2)])], compose: async () => "ESCALATE",
});
function runtime(w: World, p = providers(w)) {
  const notes: Array<{ text: string; critical: boolean }> = [];
  const rt = new BusinessRuntime(w.os, { providers: () => p, notify: (text, critical) => notes.push({ text, critical }) });
  return { rt, notes, p };
}

test("growth: an unpaid order becomes a follow-up IMPEX schedules itself, and the result is measured later", () => {
  const w = world();
  order(w, "stuck@inn.example.com", T0 - 2 * DAY, "pending_payment");
  order(w, "good@inn.example.com", T0 - 3 * DAY);
  const memory = new BusinessMemory(w.ctx.db);
  const improver = new Improver(w.ctx, { policy: w.os.policy, memory });
  const first = improver.run(T0);
  assert.equal(first.executed, 1);
  assert.equal(w.ctx.crm.dueFollowUps(T0 + DAY).filter((f) => f.kind === "abandoned").length, 1);
  const running = improver.list("running");
  assert.equal(running.length, 1);
  assert.ok(running[0]!.expectedValueCents > 0);
  assert.equal(improver.run(T0 + HOUR).executed, 0, "not done twice");
  order(w, "stuck@inn.example.com", T0 + 3 * DAY, "paid");
  assert.equal(improver.run(T0 + 15 * DAY).verified, 1);
  assert.equal(improver.list("succeeded").length, 1);
  assert.ok(memory.recall("fact").some((f) => /unpaid order/i.test(f.text)));
});

test("growth: nothing is done in advisory mode or under a stop; what needs the owner is listed for him", () => {
  const w = world({ mode: "advisory" });
  order(w, "stuck@inn.example.com", T0 - 2 * DAY, "pending_payment");
  const improver = new Improver(w.ctx, { policy: w.os.policy, memory: new BusinessMemory(w.ctx.db) });
  assert.equal(improver.run(T0).executed, 0);
  assert.equal(w.ctx.crm.dueFollowUps(T0 + 30 * DAY).filter((f) => f.kind === "abandoned").length, 0);
  assert.ok(improver.list("needs_owner").length >= 1);
});

test("report: verified revenue is kept apart from unpaid orders and estimates", () => {
  const w = world();
  order(w, "a@inn.example.com", T0 - HOUR, "delivered", 10_000);
  order(w, "b@inn.example.com", T0 - HOUR, "pending_payment", 99_900);
  new Improver(w.ctx, { policy: w.os.policy, memory: new BusinessMemory(w.ctx.db) }).run(T0);
  const r = buildReport(w.ctx, w.os, T0);
  assert.equal(r.newVerifiedCents, 10_000);
  assert.equal(r.newOrders, 1);
  assert.equal(r.pendingCents, 99_900);
  assert.equal(r.profitCents, undefined, "no cost data, so no profit figure");
  const text = reportText(r);
  assert.match(text, /Verified revenue.*\$100\.00/);
  assert.match(text, /Unpaid.*\$999\.00.*not revenue/i);
  assert.match(text, /estimate/i);
  assert.doesNotMatch(text, /inn\.example\.com/, "no customer data in a notification");
});

test("runtime: the day's jobs are queued once, run through the policy, and the next day alternates", async () => {
  const w = world({ start: T0 });
  addSignups(w, 3);
  const { rt, notes, p } = runtime(w);
  await rt.tick(T0);
  await rt.tick(T0 + 60_000);
  assert.equal(w.mock.sent.length, 1);
  assert.equal(w.ctx.db.get<{ kind: string }>("cycle_last")!.kind, "A");
  assert.equal(w.leads.list({ status: "new" }).length, 2);
  assert.equal(notes.filter((n) => /Daily report/.test(n.text)).length, 1);
  order(w, "buyer@shop.example.com", T0 - 90 * DAY);
  await rt.tick(T0 + DAY);
  assert.equal(w.ctx.db.get<{ kind: string }>("cycle_last")!.kind, "B");
  assert.equal(w.mock.sent.length, 2);
  assert.equal((p.sources[0] as ReturnType<typeof mockLeadSource>).calls.length > 0, true);
});

test("runtime: a due abandoned-order follow-up is part of the next customer day and closes when sent", async () => {
  const w = world();
  order(w, "stuck@inn.example.com", T0 - 2 * DAY, "pending_payment");
  w.ctx.crm.scheduleFollowUp(w.ctx.crm.find({ email: "stuck@inn.example.com" })!.id, "abandoned", T0, "unpaid order", T0);
  w.ctx.db.set("cycle_last", { kind: "A", day: "2026-12-01" });
  const { rt } = runtime(w);
  await rt.tick(T0);
  assert.deepEqual(w.mock.allSent, ["stuck@inn.example.com"]);
  assert.equal(w.ctx.crm.dueFollowUps(T0).filter((f) => f.kind === "abandoned").length, 0);
});

test("runtime: a failing provider retries with backoff and a restart picks the work up without sending twice", async () => {
  const w = world();
  addSignups(w, 2);
  w.mock.failNext.createCampaign = new Error("Brevo 503");
  const first = runtime(w);
  await first.rt.tick(T0);
  assert.equal(w.mock.sent.length, 0);
  w.os.close();
  const os = createBusinessOs({ dataDir: w.dataDir, now: w.clk.now });
  const again = new BusinessRuntime(os, { providers: () => first.p, notify: () => {} });
  await again.tick(T0 + HOUR);
  await again.tick(T0 + 2 * HOUR);
  assert.equal(w.mock.sent.length, 1);
  os.close();
});

test("runtime: the emergency stop cancels what is queued and nothing runs until the owner resumes", async () => {
  const w = world();
  addSignups(w, 2);
  const { rt } = runtime(w);
  rt.schedule(T0);
  w.os.stop.stop({ reason: "halt", by: "test" });
  assert.equal(w.ctx.queue.list({ status: ["queued"] }).length, 0);
  assert.equal((await rt.tick(T0 + HOUR)).ran, 0);
  assert.equal(w.mock.sent.length, 0);
  w.os.stop.resume({ owner: OWNER });
  // The same day: what the stop cancelled is queued again, not lost until tomorrow.
  await rt.tick(T0 + 2 * HOUR);
  assert.equal(w.mock.sent.length, 1);
  await rt.tick(T0 + 3 * HOUR);
  assert.equal(w.mock.sent.length, 1, "and still only once");
});

test("runtime: a business that is not switched on gets no jobs", async () => {
  const w = world();
  w.os.registry.update("acme", { enabled: false }, OWNER);
  assert.equal(runtime(w).rt.schedule(T0), 0);
});

test("import: files dropped in the business folder are read once; a broken file is reported, not fatal", () => {
  const w = world();
  const dir = path.join(w.ctx.dir, "import");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "orders.csv"), ordersCsv([{ date: "2026-11-30", email: "x@inn.example.com" }]));
  fs.writeFileSync(path.join(dir, "signups.csv"), signupsCsv([{ date: "2026-11-30", email: "y@inn.example.com" }, { date: "2026-11-30", phone: "5125550100" }]));
  fs.writeFileSync(path.join(dir, "junk.csv"), "a,b\n1,2\n");
  const first = importDrop(w.ctx, T0);
  assert.deepEqual([first.orders, first.signups, first.failed], [1, 2, 1]);
  const second = importDrop(w.ctx, T0 + 1);
  assert.deepEqual([second.orders, second.signups, second.failed], [0, 0, 0]);
});

test("support: a send the mailbox refused before trying is held and sent later, not called uncertain", async () => {
  const w = world();
  const inbox = new MockInbox();
  inbox.failNext = new NotSent("Saturday hold");
  inbox.messages.push({ id: "m1", from: "o@inn.example.com", subject: "Shipping", text: "How fast do you ship?", receivedAt: T0 - 1, authenticated: true });
  const support = new Support(w.ctx, { inbox, policy: w.os.policy, compose: async () => "Hello, orders ship within 3 business days. Acme Linens Sales" });
  await support.poll(T0);
  assert.equal(inbox.replies.length, 0);
  assert.equal(w.ctx.db.openActions().length, 0);
  assert.equal((await support.poll(T0 + DAY)).replied, 1);
});
