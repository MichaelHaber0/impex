// E-2324 (GitHub 234): what automated mails say of money and days. Pure: made-up mails, no network and no model.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readBill, sameMerchant, sayMoney, senderOf, type MailWords } from "../../src/email/bill-words.ts";

const DAY = "2026-12-28"; // a Monday
const mail = (from: string, subject: string, text: string, o: Partial<MailWords> = {}): MailWords => ({ from, subject, text, day: DAY, ...o });
/** "bill Con Edison $84.20 2027-01-05", the parts that are there. */
const said = (m: MailWords, us = true): string => {
  const r = readBill(m, us);
  if (!r) return "-";
  if (r.is !== "due") return `${r.is} ${r.merchant}${"money" in r && r.money ? ` ${sayMoney(r.money)}` : ""}${"kind" in r && r.kind ? ` ${r.kind}` : ""}`;
  const f = r.found;
  return [f.kind, f.merchant, f.money && sayMoney(f.money), f.due ?? f.written, f.time !== undefined ? `@${f.time}` : "", f.auto ? "auto" : "", f.maybe ? "maybe" : ""].filter(Boolean).join(" ");
};
const CONED = "Con Edison <no-reply@coned.example>";

test("bills: the day, the sum and who sends it", () => {
  for (const [m, want] of [
    [mail(CONED, "Your electricity bill", "Your bill of $84.20 is due January 5, 2027."), "bill Con Edison $84.20 2027-01-05"],
    [mail(CONED, "Your bill is ready", "Amount due:\n$84.20\nDue date:\nJan 5, 2027\nPay online."), "bill Con Edison $84.20 2027-01-05"],
    [mail("City Water Billing <billing@citywater.example>", "Statement available", "New balance: $1,204.55\nMinimum payment due: $35.00\nPayment due date: 01/12/2027"), "bill City Water $1,204.55 2027-01-12"],
    [mail("Card Services <alerts@bank.example>", "Payment due soon", "Your payment is due in 10 days. Total due: €35,50"), "bill Card Services €35.50 2027-01-07"],
    [mail("Gas Co <notify@gas.example>", "Autopay reminder", "Your automatic payment of $61.00 is scheduled for Friday, January 8."), "bill Gas $61.00 2027-01-08 auto"],
    [mail("Rent <no-reply@rent.example>", "Rent", "Hi! Please pay $1,500.00 by Jan 1."), "bill Rent $1,500.00 2027-01-01"],
    [mail("Phone <no-reply@phone.example>", "Your bill is overdue", "Your bill of $40.00 was due on Dec 20."), "bill Phone $40.00 2026-12-20"],
    [mail("Acme <invoices@acme.example>", "Invoice #4411 from Acme", "Please see attached.", { attachments: ["inv-4411.pdf"] }), "bill Acme maybe"],
  ] as const) assert.equal(said(m), want.replace("Gas $", senderOf("Gas Co <x@gas.example>").merchant + " $"), m.subject);
});

test("renewals, appointments, deliveries and returns", () => {
  for (const [m, want] of [
    [mail("Namely <no-reply@namely.example>", "Domain renewal notice", "impex.example will renew on Feb 1 for $12.00."), "renewal Namely $12.00 2027-02-01"],
    [mail("StreamIt <info@streamit.example>", "Your free trial ends soon", "Your free trial ends on January 3. After that you will be charged $9.99 a month."), "renewal StreamIt $9.99 2027-01-03 auto"],
    [mail("Smile Dental <office@smile.example>", "Appointment confirmation", "Your appointment is confirmed for Friday, January 8 at 9:30 AM."), "appointment Smile Dental 2027-01-08 @570"],
    [mail("Shop <shipping@shop.example>", "Out for delivery", "Your package arrives tomorrow by 8pm. Order #112-4455"), "delivery Shop 2026-12-29 @1200"],
    [mail("Shop <returns@shop.example>", "Return reminder", "Your return window closes on Jan 10 for order 4411."), "return_due Shop 2027-01-10"],
  ] as const) assert.equal(said(m), want, m.subject);
});

test("paid, and taken back", () => {
  assert.equal(said(mail(CONED, "Payment received", "Thank you for your payment of $84.20 on Jan 3.")), "paid Con Edison $84.20");
  assert.equal(said(mail(CONED, "Thanks", "We've received your payment. Amount: $84.20")), "paid Con Edison $84.20");
  const both = readBill(mail(CONED, "Your January bill", "Thank you for your payment of $84.20 on Dec 3. Amount due: $91.00. Due date: Jan 5, 2027."), true);
  assert.ok(both?.is === "paid" && both.money!.cents === 8420 && both.next!.money!.cents === 9100 && both.next!.due === "2027-01-05");
  assert.equal(said(mail(CONED, "Receipt", "Your payment of $84.20 was received. Your next payment of $84.20 is due Feb 5.")), "paid Con Edison $84.20");
  assert.match(said(mail(CONED, "Reminder", "We have not received your payment of $84.20, due Jan 5.")), /^bill /);
  assert.match(said(mail(CONED, "Payment failed", "We could not process your payment. Amount due $84.20 by Jan 5.")), /^bill /);
  for (const words of ["Once your payment is received, $84.20 is credited.", "Service ends unless payment is received by Jan 5.", "If your payment has been received, ignore this.", "Your payment of $84.20 was received but returned by your bank.", "Your payment will be processed automatically."]) assert.doesNotMatch(said(mail(CONED, "A note", words)), /^paid/, words);
  assert.equal(said(mail("Smile Dental <office@smile.example>", "Your appointment has been cancelled", "See you another time.")), "off Smile Dental appointment");
});

test("no bill: a person, an advertisement, a code, a receipt, news", () => {
  for (const m of [
    mail("Bob Stone <bob@example.com>", "Rent", "Your half of the bill is due January 5, $84.20."),
    mail("Shop <news@shop.example>", "Renew now and save", "Renew now and save 20%!"),
    mail("Shop <news@shop.example>", "Big sale", "This offer expires Jan 5. Save $20 today."),
    mail("Bank <no-reply@bank.example>", "Your code", "Your verification code expires in 10 minutes."),
    mail("News <news@paper.example>", "Morning news", "The senate votes on Tuesday. A bill about $3 billion."),
    mail("Shop <no-reply@shop.example>", "Your points", "Your points expire on Jan 31."),
  ]) assert.equal(said(m), "-", m.subject);
  assert.match(said(mail("Shop <news@shop.example>", "Membership", "Your membership renews on Jan 31 for $5.00.", { promotion: true })), /maybe$/);
  assert.match(said(mail(`Norton <norton.billing77@${"gmail"}.com>`, "Invoice", "Your renewal of $499.99 will be charged on Dec 30. Call now.")), /maybe$/, "a firm does not write from Gmail");
  assert.match(said(mail(CONED, "Bill", "Your bill of $84.20 is due January 5, 2027.", { unproved: true })), /maybe$/);
});

test("a day that reads in two ways is not guessed", () => {
  const m = mail("Strom <rechnung-no-reply@strom.example>", "Your bill", "Your bill of €30.00 is due 03/04/2027.");
  assert.equal(said(m, true), "bill Strom €30.00 2027-03-04");
  assert.equal(said(m, false), "bill Strom €30.00 03/04/2027 maybe");
  assert.equal(said(mail("Strom <no-reply@strom.example>", "Your bill", "Your bill of €30.00 is due 25/01/2027."), false), "bill Strom €30.00 2027-01-25");
});

test("the same firm is known again, and two that send through one service are two", () => {
  const f = (from: string) => senderOf(from);
  assert.ok(sameMerchant(f("Con Edison Billing <billing@coned.example>"), f("Con Edison Payments <no-reply@mail.coned.example>")));
  assert.ok(!sameMerchant(f("Acme via Stripe <invoice@stripe.com>"), f("Bolt via Stripe <invoice@stripe.com>")));
  assert.equal(f("\"Acme\" <billing@acme.co.uk>").domain, "acme.co.uk");
  assert.equal(f("no-reply@citywater.example").merchant, "Citywater");
});

test("a long mail made to be slow is read quickly", () => {
  for (const unit of ["payment due ", "$1,000,000 ", "jan 5 ", "expires ", "due on 1/2/3/4/", "<a@", "a.", "invoice #A-", "your payment of ", "1.000.", " ".repeat(20) + "."]) {
    const t = performance.now();
    readBill(mail(CONED, unit.repeat(200), unit.repeat(40_000)), true);
    const ms = performance.now() - t;
    assert.ok(ms < 400, `${unit}: ${Math.round(ms)} ms`);
    const u = performance.now();
    senderOf(unit.repeat(20_000));
    assert.ok(performance.now() - u < 400, `sender ${unit}`);
  }
});
