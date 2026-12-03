// Standing go-aheads for playbooks (ADR-0105): Michael lets a playbook's routine sends run without his word each time,
// read by plain code from his own message, a few a day, never payments, ended by his words.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyGoAheadMessage, createGoAheadStore, DEFAULT_PER_DAY, goAheadIn, goAheadNote } from "../../src/playbooks/standing.ts";
import { playbookHold, withPlaybookHolds } from "../../src/playbooks/gate.ts";
import type { ActionCall } from "../../src/directives/store.ts";

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-go-aheads-"));
const NOW = new Date(2026, 11, 2, 15, 0, 0).getTime();
const send = (to = "ap@acme.test", earlier: ActionCall["earlier"] = []): ActionCall => ({ tool: "email_send", input: { to, subject: "Invoice INV-1", body: "..." }, risk: "consequential", earlier });
const chaseRun = { said: [], unattended: "a scheduled task", objective: "Chase my overdue invoices" };

test("his words that give a standing go-ahead, and words that do not", () => {
  const g = goAheadIn("From now on send the invoice reminders automatically, don't ask me", NOW);
  assert.equal(g?.playbook.name, "chase-invoices");
  assert.deepEqual(g?.actions.sort(), ["bulk_email", "email", "messages", "posting"].sort());
  assert.ok(!g?.actions.includes("spending"), "a go-ahead never covers paying");
  assert.equal(g?.perDay, DEFAULT_PER_DAY);
  assert.equal(goAheadIn("you can reply to customer emails on your own, up to 5 a day", NOW)?.perDay, 5);
  assert.equal(goAheadIn("you can reply to customer emails on your own, up to 5 a day", NOW)?.playbook.name, "customer-inbox");
  assert.equal(goAheadIn("always post the content calendar posts automatically", NOW)?.playbook.name, "content-calendar");
  assert.equal(goAheadIn("send invoice reminders automatically, at most 900 a day", NOW)?.perDay, 50, "never more than 50 a day");

  assert.equal(goAheadIn("chase my overdue invoices", NOW), undefined, "one job is not a standing go-ahead");
  assert.equal(goAheadIn("send the invoice reminders", NOW), undefined, "a send now is not a send forever");
  assert.equal(goAheadIn("don't send invoice reminders automatically", NOW), undefined);
  assert.equal(goAheadIn("never reply to customer emails on your own", NOW), undefined);
  assert.equal(goAheadIn("from now on send emails automatically", NOW), undefined, "no playbook named: nothing is let go");
  assert.equal(goAheadIn("from now on pay supplier invoices automatically", NOW)?.actions.includes("spending") ?? false, false);
});

test("the hold gives way to a go-ahead, counts a day's sends once they ran, and holds again once they are used", () => {
  let now = NOW;
  const store = createGoAheadStore({ dataDir: dir(), now: () => now });
  const gate = withPlaybookHolds({ check: () => undefined }, () => chaseRun, store);
  // The agent loop checks a call, runs it, then reports it with ran(); only a real run counts.
  const attempt = (call: ActionCall, outcome: "ran" | "failed" | "not run" = "ran") => {
    const held = gate.check(call);
    if (!held && outcome !== "not run") gate.ran!(call, outcome === "ran");
    return held;
  };
  assert.ok(playbookHold(send(), chaseRun, store), "no go-ahead yet: held");
  const change = applyGoAheadMessage(store, "From now on send the invoice reminders automatically, at most 2 a day", { now });
  assert.equal(change?.kind, "set");
  assert.match(goAheadNote(change!), /go-ahead 1: the chase-invoices playbook .* up to 2 a day/);

  assert.equal(attempt(send("a@x.test")), undefined, "1st: runs");
  assert.equal(attempt(send("z@x.test"), "not run"), undefined, "allowed but never run (refused later, stopped): not counted");
  assert.equal(attempt(send("y@x.test"), "failed"), undefined, "a send that failed: not counted");
  assert.equal(attempt(send("b@x.test", [{ tool: "email_send", ok: true, input: { to: "a@x.test" } }])), undefined, "2nd (a bulk send): runs");
  const third = attempt(send("c@x.test"));
  assert.ok(third, "3rd: today's are used");
  assert.match(third!.text, /go-ahead 1 .* up to 2 times a day/);

  now += 86_400_000;
  assert.equal(attempt(send("c@x.test")), undefined, "a new day: room again");

  // Another playbook is not covered, and a payment never is.
  assert.ok(playbookHold(send(), { said: ["go through the customer inbox"] }, store));
  const pay: ActionCall = { tool: "pay_invoice", input: { amount: 10 }, risk: "consequential", kind: "spending" };
  assert.ok(playbookHold(pay, { said: ["review my expenses"] }, store), "spending stays held");
});

test("review: a question or a description is not a go-ahead, and a limit he named is read or nothing is saved", () => {
  assert.equal(goAheadIn("Why are you sending invoice reminders automatically?", NOW), undefined, "a question");
  assert.equal(goAheadIn("Are you replying to customer emails on your own", NOW), undefined, "a question without its mark");
  assert.equal(goAheadIn("IMPEX automatically sends invoice reminders every week", NOW), undefined, "a description, not an instruction");
  assert.equal(goAheadIn("Send invoice reminders automatically, up to two a day", NOW)?.perDay, 2, "a limit in words");
  assert.equal(goAheadIn("Send invoice reminders automatically, up to 2 per week", NOW), undefined, "a weekly limit is not read as a daily one");
  assert.equal(goAheadIn("Send invoice reminders automatically, at most a few a day", NOW), undefined, "a limit not read: nothing saved");
  assert.equal(goAheadIn("Send invoice reminders automatically", NOW)?.perDay, DEFAULT_PER_DAY, "no limit named: the default");
});

test("his standing rules still come first: a go-ahead never runs what a rule holds", () => {
  const store = createGoAheadStore({ dataDir: dir(), now: () => NOW });
  applyGoAheadMessage(store, "From now on send the invoice reminders automatically", { now: NOW });
  const rule = { directive: undefined, rule: "R1", text: "no email until I say so" };
  const gate = withPlaybookHolds({ check: () => rule }, () => chaseRun, store);
  assert.equal(gate.check(send()), rule);
});

test("his words end a go-ahead: by number, by naming the job, or all automatic sending", () => {
  const store = createGoAheadStore({ dataDir: dir(), now: () => NOW });
  applyGoAheadMessage(store, "From now on send the invoice reminders automatically", { now: NOW });
  applyGoAheadMessage(store, "you can reply to customer emails on your own", { now: NOW });
  assert.equal(store.active().length, 2);

  assert.equal(applyGoAheadMessage(store, "thanks, that's great", { now: NOW }), undefined);
  const byName = applyGoAheadMessage(store, "stop sending the invoice reminders automatically", { now: NOW });
  assert.equal(byName?.kind, "lift");
  assert.deepEqual(store.active().map((g) => g.playbook), ["customer-inbox"]);
  assert.ok(playbookHold(send(), chaseRun, store), "held again");

  const byNumber = applyGoAheadMessage(store, "lift go-ahead 2", { now: NOW });
  assert.equal(byNumber?.kind, "lift");
  assert.equal(store.active().length, 0);

  applyGoAheadMessage(store, "From now on send the invoice reminders automatically", { now: NOW });
  applyGoAheadMessage(store, "always reply to customer emails without asking me", { now: NOW });
  assert.equal(applyGoAheadMessage(store, "stop sending things automatically", { now: NOW })?.kind, "lift");
  assert.equal(store.active().length, 0);
});

test("a newer go-ahead for the same job replaces the old one; one with an end date runs out", () => {
  let now = NOW;
  const store = createGoAheadStore({ dataDir: dir(), now: () => now });
  applyGoAheadMessage(store, "From now on send the invoice reminders automatically", { now });
  applyGoAheadMessage(store, "From now on send the invoice reminders automatically, up to 3 a day", { now });
  assert.deepEqual(store.active().map((g) => g.perDay), [3]);

  const s2 = createGoAheadStore({ dataDir: dir(), now: () => now });
  applyGoAheadMessage(s2, "reply to customer emails automatically for 2 days", { now });
  assert.equal(s2.active().length, 1);
  now += 3 * 86_400_000;
  assert.equal(s2.active().length, 0);
});

test("review: drafting is not sending, and a draft-only wording holds back even under a go-ahead", () => {
  assert.equal(goAheadIn("Automatically draft invoice reminders every week", NOW), undefined, "a go-ahead to draft lets nothing go out");
  assert.equal(goAheadIn("from now on chase overdue invoices automatically", NOW), undefined, "no send word: nothing is let go");
  assert.ok(goAheadIn("From now on draft the invoice reminders and send them automatically", NOW), "draft and send: a go-ahead");

  const store = createGoAheadStore({ dataDir: dir(), now: () => NOW });
  applyGoAheadMessage(store, "From now on send the invoice reminders automatically", { now: NOW });
  assert.ok(playbookHold(send(), { said: ["Chase my overdue invoices, drafts only"] }, store), "drafts only wins over the go-ahead");
  assert.ok(playbookHold(send(), { said: ["chase my overdue invoices but don't send anything yet"] }, store));
  assert.equal(playbookHold(send(), { said: ["chase my overdue invoices"] }, store), undefined, "silence about sending: the go-ahead applies");
});

test("review: an end he named is read exactly, or nothing is saved", () => {
  const dec4 = goAheadIn("Send invoice reminders automatically until December 4, 2026", NOW);
  assert.equal(dec4?.until, new Date(2026, 11, 5).toISOString(), "to the end of December 4");
  assert.equal(goAheadIn("send invoice reminders automatically until 4 December", NOW)?.until, new Date(2026, 11, 5).toISOString());
  assert.equal(goAheadIn("send invoice reminders automatically until 2026-12-10", NOW)?.until, new Date(2026, 11, 11).toISOString());
  assert.equal(goAheadIn("send invoice reminders automatically until the end of the quarter", NOW), undefined, "an end not read: not saved");
  assert.equal(goAheadIn("send invoice reminders automatically until February 30", NOW), undefined, "no such day");
  assert.equal(goAheadIn("send invoice reminders automatically until December 1, 2026", NOW), undefined, "already over");
  assert.equal(goAheadIn("from now on send invoice reminders automatically until I say so", NOW)?.until, undefined, "until he says so: no end, saved");

  let now = NOW;
  const store = createGoAheadStore({ dataDir: dir(), now: () => now });
  applyGoAheadMessage(store, "Send invoice reminders automatically until December 4, 2026", { now });
  assert.equal(store.active().length, 1);
  now = new Date(2026, 11, 10).getTime();
  assert.equal(store.active().length, 0, "over by December 10");
});
