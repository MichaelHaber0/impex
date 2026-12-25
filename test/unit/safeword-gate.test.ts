// The gate of full access on its own (ADR-0404): which steps it never touches, and what becomes of a hold, a refusal and a question.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { z } from "zod";
import { createBusinessOs } from "../../src/business-os/index.ts";
import { createDirectiveStore, type Hold } from "../../src/directives/store.ts";
import type { Verdict } from "../../src/governor.ts";
import { staysShut, withFullAccess } from "../../src/override/gate.ts";
import type { Risk, Tool } from "../../src/tools/registry.ts";

const tool = (name: string, more: Partial<Tool<any>> = {}): Tool<any> => ({ name, description: name, risk: "consequential", input: z.any(), run: async () => "ok", ...more });
const shut = (name: string, input: unknown = {}, words = "do it", more: Partial<Tool<any>> = {}, risk: Risk = "consequential") => staysShut(tool(name, more), input, risk, words);

test("money: every tool that spends stays as it is, whatever its name looks like", () => {
  for (const name of ["pay_invoice", "stripe__create_payment_intent", "createPaymentIntent", "shopify__refund_order", "place_order", "paypal_transfer", "upgrade_plan", "domain_renew", "business_spend_purchase"]) assert.ok(shut(name), name);
  for (const name of ["send_email", "delete_file", "edit_code", "display_message", "reorder_list", "calendar_create_event"]) assert.ok(!shut(name), name);
  assert.ok(!shut("payment_history", {}, "show my payments", { risk: "read_only" }, "read_only"), "looking costs nothing");
});

test("money on a screen: the control's name decides, or his own words when nothing names the control", () => {
  const browser = { interaction: { descriptive: ["element"], labelsOf: (i: { ref?: string }) => (i.ref === "e9" ? ["Pay now"] : []) } };
  assert.ok(shut("browser_click", { element: "Buy now", ref: "e5" }, "open the page", browser));
  assert.ok(shut("browser_click", { element: "Next", ref: "e9" }, "open the page", browser), "the page's own name for it counts too");
  assert.ok(!shut("browser_click", { element: "Next", ref: "e5" }, "open the page", browser));
  assert.ok(shut("browser_click", { element: "Next", ref: "e5" }, "buy the blue shoes for me", browser));
  assert.ok(shut("mouse", { x: 1, y: 2 }, "order a pizza"), "a click by position says nothing, his words do");
  assert.ok(!shut("mouse", { x: 1, y: 2 }, "close the window"));
  assert.ok(shut("screen_act", { action: "click", name: "Place order" }, "finish it"));
  const broken = { interaction: { descriptive: [], labelsOf: () => { throw new Error("no page"); } } };
  assert.ok(shut("browser_click", { ref: "e5" }, "open the page", broken), "in doubt it stays shut");
});

test("stored passwords and keys stay as they are: files of secrets and commands that touch them", () => {
  assert.ok(shut("read_file", { path: "C:/x/.env" }, "read it", { risk: "read_only" }));
  assert.ok(shut("run_command", { command: "cat /home/u/impex/.env" }));
  assert.ok(shut("run_command", { command: "type data\\vault.json" }));
  assert.ok(!shut("run_command", { command: "npm test" }));
});

const step = (more: Partial<Parameters<typeof withFullAccess>[0]>) =>
  withFullAccess({ tool: tool("send_email"), input: { to: "bob@store.com", body: "Hi Bob" }, tainted: false, userText: "write to Bob", verdict: { decision: "allow" }, agreed: new Set(), ...more });
const ruled: Hold = { rule: "B3", text: "Not run", his: "Rule B3 says never to email that address." };

test("a hold without a reason of his stays a hold", () => {
  for (const rule of ["stop", "controls", "credentials", "private-route", "playbook invoice-chaser", undefined]) {
    const held: Hold = { ...(rule ? { rule } : {}), text: "Not run" };
    assert.deepEqual(step({ held }).held, held, String(rule));
  }
});

test("his yes to a rule covers the request, but not after outside text", () => {
  const asked = step({ held: ruled });
  assert.equal(asked.verdict.decision, "ask");
  assert.match((asked.verdict as { why?: string }).why!, /never to email that address\. Your yes counts for this whole request/);
  assert.deepEqual(asked.aside, ["business rule B3"]);
  assert.equal(step({ held: ruled, agreed: new Set(["business rule B3"]) }).verdict.decision, "allow");
  const read = step({ held: ruled, tainted: true, agreed: new Set(["business rule B3"]) });
  assert.equal(read.verdict.decision, "ask");
  assert.doesNotMatch((read.verdict as { why?: string }).why!, /whole request/);
});

test("a change of its own guard is one question for the request; its other files are asked about only after outside text", () => {
  const guard = tool("edit_code", { ownPart: () => ({ guard: "src/tools/builtin/trust.ts" }) }), other = tool("edit_code", { ownPart: () => ({ program: "src/hello.ts" }) });
  const own = (t: Tool<any>, more: Parameters<typeof step>[0] = {}) => step({ tool: t, input: { path: "x", new_text: "y" }, userText: "make yourself better", ...more });
  const why = (r: ReturnType<typeof own>) => (r.verdict as { why?: string }).why ?? "";
  const first = own(guard);
  assert.equal(first.verdict.decision, "ask");
  assert.match(why(first), /trust\.ts.*holds me to your rules.*Your yes counts for this whole request/s);
  const agreed = new Set(first.aside);
  assert.equal(own(guard, { agreed }).verdict.decision, "allow");
  assert.equal(own(guard, { agreed, tainted: true }).verdict.decision, "ask", "after outside text each time");
  assert.doesNotMatch(why(own(guard, { agreed, tainted: true })), /whole request/);
  assert.equal(own(other).verdict.decision, "allow");
  assert.equal(own(other, { heardOutside: true }).verdict.decision, "ask", "the page may have come in an earlier message");
  assert.equal(own(other, { heardOutside: true, agreed: new Set(own(other, { heardOutside: true }).aside) }).verdict.decision, "allow");
  assert.equal(own(other, { tainted: true, agreed }).verdict.decision, "ask");
  assert.equal(own(other, { tainted: true, agreed: new Set(["a change of its own program"]) }).verdict.decision, "ask");
});

test("a click carries no words of his, so a rule against the browser is asked about", () => {
  const click = tool("browser_click", { interaction: { descriptive: ["element"] } });
  assert.equal(step({ tool: click, input: { ref: "e5" }, held: ruled, userText: "look it up" }).verdict.decision, "ask");
});

test("a rule and a doubt about the same step are one question that says both", () => {
  const deny: Verdict = { decision: "deny", reason: "Refused", why: "I may have made the address up." };
  const r = step({ held: ruled, verdict: deny });
  assert.equal(r.verdict.decision, "ask");
  assert.match((r.verdict as { why?: string }).why!, /never to email.*made the address up/s);
  assert.equal(step({ verdict: { decision: "deny", reason: "Refused" } }).verdict.decision, "deny", "a refusal that says nothing for him stays one");
});

test("a business that wants his yes for a step has it, unless the task read outside text", () => {
  assert.equal(step({ review: "Rule B2 needs the owner's yes" }).verdict.decision, "allow");
  assert.equal(step({ review: "Rule B2 needs the owner's yes", tainted: true }).verdict.decision, "ask");
  assert.equal(step({ review: "Rule B2 needs the owner's yes", tainted: true, userText: "write \"Hi Bob\" to bob@store.com" }).verdict.decision, "allow");
});

function business() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-gate-"));
  const os_ = createBusinessOs({ dataDir });
  os_.registry.create({ id: "acme", name: "Acme Lamps", website: "https://acmelamps.test" });
  const directives = createDirectiveStore({ dataDir });
  return { os: os_, directives, dataDir, gate: os_.gate(directives, () => "owner") };
}

test("the Business OS says itself what he may set aside: his rules, never money, the stop, a password or its own controls", () => {
  const b = business();
  b.os.constitution.add("Never email boss@rivalgroup.com", { owner: { via: "dashboard" } });
  const mail = (to: string, body = "Hello") => ({ tool: "send_email", input: { to, body: `Acme Lamps: ${body}` }, risk: "consequential" as const });
  const rival = b.gate.check(mail("boss@rivalgroup.com"));
  assert.match(rival?.his ?? "", /never to email that address/);
  assert.equal(b.gate.check(mail("x@shop.test", "password: hunter2hunter2"))?.his, undefined);
  assert.equal(b.gate.check({ tool: "pay_invoice", input: { to: "Acme Lamps", amount: 4 }, risk: "consequential" })?.his, undefined);
  assert.ok(b.gate.check({ tool: "pay_invoice", input: { to: "Acme Lamps", amount: 4 }, risk: "consequential" }), "and it is held");
  const controls = b.gate.check({ tool: "run_command", input: { command: "echo x > data/businesses/acme/stop.json" }, risk: "consequential" });
  assert.equal(controls?.rule, "controls");
  assert.equal(controls?.his, undefined);
  b.os.stop.stop({ business: "acme", reason: "test", by: "test" });
  const stopped = b.gate.check(mail("x@shop.test"));
  assert.equal(stopped?.rule, "stop");
  assert.equal(stopped?.his, undefined);
});

test("a rule of his that is only asked about is not counted as holding something back", () => {
  const b = business();
  b.directives.add({ said: "don't email anyone", actions: ["email"] });
  const call = { tool: "send_email", input: { to: "bob@store.com" }, risk: "consequential" as const };
  assert.match(b.gate.check({ ...call, his: true })!.his!, /standing rule 1/);
  assert.ok(!fs.existsSync(path.join(b.dataDir, "directives-held.json")));
  b.gate.check(call);
  assert.ok(fs.existsSync(path.join(b.dataDir, "directives-held.json")));
});
