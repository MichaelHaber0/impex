import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Mail } from "../../src/email/gmail.ts";
import { gmailSalesInbox } from "../../src/business/sales-adapters.ts";
import { analyzeSalesHistory, readSalesCsv } from "../../src/business/sales-history.ts";
import { readSalesOps, salesOpsStatus, startSalesOperations } from "../../src/business/sales-runtime.ts";
import type { App } from "../../src/app.ts";
import { SalesLedger } from "../../src/business/sales-ledger.ts";
import { createSalesOperations, type Campaign, type OperationsConfig } from "../../src/business/sales-operations.ts";
import { nyTime } from "../../src/business/sales.ts";

test("historical data deduplicates submissions and recognizes explicit case packs", () => {
  const header = "Date,Name,Email,Phone,Status,Items,Total,Shipping Paid,Tracking,Ship To";
  const order = "11/1/2026,Buyer,buyer@example.com,9085550666,delivered,2x Bamboo 2000 Sheet Set (Queen) Case of 12,$336.00,$0.00,tracking123,\"Address line\nOrlando, FL 32801\"";
  const orders = [header, order, order.replace("delivered", "pending_payment").replace("tracking123", "")].join("\r\n");
  const signups = "Date,Phone,Email,Name\n10/25/2026,9085550666,buyer@example.com,\"Buyer, LLC\"\n10/25/2026,9085550666,BUYER@EXAMPLE.COM,Buyer";
  const data = analyzeSalesHistory(orders, signups);
  assert.equal(data.report.fulfilled, 1);
  assert.equal(data.report.basketCases.total, 2);
  assert.equal(data.report.families["Bamboo 2000"]?.explicitPackUnits, 24);
  assert.equal(data.report.signups.signupOnOrBeforeFirstFulfilled, 1);
  assert.equal(data.report.signups.unique, 1);
  assert.equal(data.report.states.FL?.totalCents, 33_600);
  assert.deepEqual(data.historicalIdentities.map((key) => key.length), [64, 64]);
  assert.throws(() => readSalesCsv("Email,Name\n\"bad", ["Email"]), /Malformed CSV/);
});

test("Gmail adapter pins the approved account, sender, label and thread before replying", async () => {
  const startAt = Date.parse("2026-11-27T15:00:00Z");
  const approved = "sales@shop.example";
  const valid: Mail = { id: "1", threadId: "thread", from: "Buyer <buyer@customer.example>", to: approved, cc: "",
    date: "", receivedAt: startAt, subject: "Wholesale case quote", authResults: "mx.google.com;\r\n dmarc=pass (p=none) header.from=customer.example",
    messageId: "<1@customer.example>", attachments: [], labels: ["Label_42"], unread: true, text: "Quote please" };
  let mailbox = approved;
  let latest = "1";
  let sent = 0;
  const requests: URL[] = [];
  const reader = async (id: string) => {
    if (id === "2") return { ...valid, id, authResults: "mx.google.com; dmarc=fail header.from=customer.example" };
    if (id === "3") return { ...valid, id, automated: true };
    return valid;
  };
  const box = gmailSalesInbox({
    async profile() { return { emailAddress: mailbox }; },
    async token() { return "fake-token"; }, read: reader,
    async send(mail) {
      sent++;
      assert.equal(mail.to, "buyer@customer.example");
      assert.equal(mail.replyTo?.threadId, "thread");
      assert.equal(mail.subject, "Re: Wholesale case quote");
      return { id: "sent", threadId: "thread" };
    },
  }, { address: approved, label: "Label_42", startAt }, async (input) => {
    const url = new URL(String(input));
    requests.push(url);
    return url.pathname.endsWith("/messages") ? Response.json({ messages: [{ id: "1" }, { id: "2" }, { id: "3" }], nextPageToken: "next" }) :
      Response.json({ messages: [{ id: "1" }, ...(latest !== "1" ? [{ id: latest }] : [])] });
  }, () => startAt + 60_000);
  const page = await box.pull(undefined);
  assert.equal(requests[0]?.searchParams.get("labelIds"), "Label_42");
  assert.equal(JSON.parse(page.next!).token, "next");
  assert.deepEqual(page.records.map(({ id, authenticated }) => ({ id, authenticated })), [{ id: "1", authenticated: true }, { id: "2", authenticated: false }]);
  assert.equal(await box.reply(page.records[0]!, "Test"), "sent");
  latest = "a human replied";
  await assert.rejects(box.reply(page.records[0]!, "Test"), /identify the Gmail thread/);
  mailbox = "other@example.com";
  await assert.rejects(box.pull(page.next), /approved sales mailbox/);
  assert.equal(sent, 1);
});

test("shadow worker starts and persists the daily status through its normal server adapter", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-sales-shadow-"));
  const settingsDir = path.join(dir, "sales-operations");
  fs.mkdirSync(settingsDir);
  fs.writeFileSync(path.join(settingsDir, "operations.json"), JSON.stringify({ mode: "shadow" }));
  const config = readSalesOps(dir)!;
  let finish: () => void;
  const reported = new Promise<void>((resolve) => { finish = resolve; });
  const messages: string[] = [];
  const app = {
    config: { dataDir: dir, secrets: {} },
    logger: {
      info(event: string) { messages.push(event); if (event === "sales_operations_daily_report") finish(); },
      warn(event: string) { messages.push(event); },
    },
  } as App;
  const stop = startSalesOperations(app, config);
  try {
    await reported;
    const status = salesOpsStatus(dir);
    assert.equal(status.mode, "shadow");
    assert.equal(status.ledger, true);
    assert.ok(status.lastReport);
    assert.ok(messages.includes("sales_operations_started"));
  } finally {
    stop();
    await new Promise<void>((resolve) => setImmediate(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});



test("approved Brevo drafts dispatch once each Sunday through Friday and hold on Saturday", async () => {
  const monday = Date.parse("2026-11-16T14:00:00Z");
  const oneDay = 86_400_000;
  let now = monday;
  const plans = Array.from({ length: 7 }, (_unused, i) => ({ id: 10 + i, list: 20 + i, cap: 1, fingerprint: "approved-" + i, sendOn: nyTime(monday + i * oneDay).date }));
  const mondayFallback = { id: 50, list: 60, cap: 1, fingerprint: "approved-fallback" };
  const all = [mondayFallback, ...plans];
  const campaigns = new Map(all.map((plan) => [plan.id, { id: plan.id, status: "draft", fingerprint: plan.fingerprint, lists: [plan.list], segmented: false, sent: 0, delivered: 0, hardBounces: 0, softBounces: 0, complaints: 0, unsubscribes: 0 } satisfies Campaign]));
  const consentRecords = plans.map((plan, i) => ({ email: "owner" + i + "@retailer.example", consentId: "consent-" + plan.id, source: "https://forms.example/consent", verifiedAt: new Date(monday - oneDay).toISOString(), marketingEmail: true as const, doubleOptIn: true as const, revoked: false }));
  const members = new Map<number, string>();
  const sends: Array<{ id: number; date: string }> = [];
  const suspensions: number[] = [];
  const settings: OperationsConfig = { target: 300, minScore: 68, markets: [], searchPerDay: 0, searchPerMonth: 0, concurrency: 1, replyPerDay: 10,
    campaigns: all, consentOrigin: "https://forms.example", allowCampaignSend: true, allowInboxReplies: false, allowCheckout: false,
    maxCases: 0, maxOrderCents: 0, maxDiscountBps: 0, minContributionCents: 0, discountMinCases: 1, factsMaxAgeMs: 0, checkoutOrigin: "" };
  const db = new SalesLedger(":memory:");
  try {
    const ops = createSalesOperations(db, settings, { clock: () => now, consent: { async pull() { return { next: "end", caughtUp: true, records: consentRecords }; } }, marketing: {
      async campaign(id) { return campaigns.get(id)!; },
      async members(list) { const email = members.get(list); return email ? [{ email, eligible: true }] : []; },
      async priorSend() { return false; },
      async enroll(email, list) { members.set(list, email); return "enrolled"; },
      async send(id) { sends.push({ id, date: nyTime(now).date }); campaigns.get(id)!.status = id === 14 ? "queued" : "sent"; },
      async pause(id) { suspensions.push(id); campaigns.get(id)!.status = "suspended"; },
    } });
    assert.equal(await ops.marketing(), undefined);
    assert.deepEqual(sends, [{ id: 10, date: plans[0]!.sendOn }]);
    for (let i = 0; i < 7; i++) {
      now = monday + i * oneDay;
      await Promise.all([ops.marketing(), ops.marketing()]);
      await ops.marketing();
    }
    assert.deepEqual(sends, plans.filter((plan) => plan.id !== 15).map((plan) => ({ id: plan.id, date: plan.sendOn })));
    assert.deepEqual(suspensions, [14]);
    assert.equal(members.has(plans[5]!.list), false);
    assert.equal(db.auditSince(monday).filter((entry) => entry.event === "campaign_dispatched").length, 6);
  } finally { db.close(); }
});
