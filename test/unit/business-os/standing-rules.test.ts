// E-2280: the standing rules hold for the Business OS's own workers too. Mocks only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDirectiveStore } from "../../../src/directives/store.ts";
import { applyOwnerMessage } from "../../../src/directives/owner.ts";
import { MockInbox, Support } from "../../../src/business-os/support.ts";
import { decideApproval, listApprovals } from "../../../src/business-os/marketing.ts";
import { previewCampaign } from "../../../src/business-os/review-package.ts";
import { addSignups, T0, world } from "./kit.ts";

const say = (w: ReturnType<typeof world>, text: string) => applyOwnerMessage(createDirectiveStore({ dataDir: w.dataDir, now: () => T0 }), text, { businesses: [w.ctx.id, "other"], now: T0 });

test("E-2280: a campaign does not go out against his standing rule, and goes once he opens it", async () => {
  for (const rule of ["Don't email anyone until I say so", "Don't bulk email until I say so", "No emails for ID until I say so"]) {
    const w = world();
    addSignups(w, 2);
    say(w, rule.replace("ID", w.ctx.id));
    const send = () => w.marketing.dispatch({ audience: w.ctx.crm.segments(T0).prospective, label: "A", now: T0 });
    const r = await send();
    assert.deepEqual([r.status, w.mock.allSent.length], ["refused", 0], rule);
    assert.match("reason" in r ? r.reason : "", /standing rule/);
    say(w, `resume emails for ${w.ctx.id}`);
    assert.equal((await send()).status, "sent", `opened again: ${rule}`);
  }
  const w = world();
  addSignups(w, 2);
  say(w, "Don't email customers for other until I say so");
  assert.equal((await w.marketing.dispatch({ audience: w.ctx.crm.segments(T0).prospective, label: "A", now: T0 })).status, "sent", "a rule about another business holds nothing here");
});

const question = (id: string) => ({ id, from: `${id}@inn.example.com`, subject: "Shipping", text: "How fast do you ship?", receivedAt: T0 - 5, authenticated: true });
test("E-2280: a customer's question gets a draft, not a mail, while the rule holds; his yes to it waits for the rule and he is told once", async () => {
  const w = world(), inbox = new MockInbox(), told: string[] = [];
  const support = new Support(w.ctx, { inbox, policy: w.os.policy, compose: async () => "Hello, orders ship within 3 business days. Acme Linens Sales", notify: (t) => void told.push(t) });
  say(w, "Don't email anyone until I say so");
  inbox.messages.push(question("q1"));
  assert.equal((await support.poll(T0)).drafted, 1);
  const [waiting] = listApprovals(w.ctx);
  assert.match(waiting!.reason, /standing rule/);
  decideApproval(w.ctx, waiting!.id, true, "dashboard", T0);
  told.length = 0;
  for (let i = 1; i <= 3; i++) await support.poll(T0 + i * 60_000);
  assert.equal(inbox.replies.length, 0);
  assert.equal(told.filter((t) => /approved waits.*rule 1/.test(t)).length, 1);
  say(w, "resume emails");
  await support.poll(T0 + 300_000);
  assert.deepEqual(inbox.replies.map((r) => r.to), ["q1@inn.example.com"], "the reply he approved goes once the rule is lifted");
});

test("E-2280: a preview says the rule and counts nothing as held; bulk rules leave single replies alone; no spending means none", async () => {
  const w = world(), rules = createDirectiveStore({ dataDir: w.dataDir, now: () => T0 });
  addSignups(w, 1);
  say(w, "Don't bulk email until I say so");
  assert.ok(previewCampaign(w.ctx, w.os.policy, T0).blockers.some((b) => /standing rule/.test(b)));
  assert.deepEqual(rules.followUps(), [], "only looked at");
  await w.marketing.dispatch({ audience: w.ctx.crm.segments(T0).prospective, label: "A", now: T0 });
  assert.match(rules.followUps().join(), /1 action .*an Acme outreach email/);
  const inbox = new MockInbox();
  inbox.messages.push(question("q2"));
  await new Support(w.ctx, { inbox, policy: w.os.policy, compose: async () => "Hello, orders ship within 3 business days. Acme Linens Sales" }).poll(T0);
  assert.equal(inbox.replies.length, 1);
  const spend = () => w.os.policy.decide({ business: "acme", kind: "spend", tool: "business_spend", input: {}, risk: "consequential", reserved: true, recurring: false, origin: "owner" });
  assert.equal(spend().decision, "allow");
  say(w, "Stop spending until I say so");
  assert.equal(spend().decision, "deny");
});
