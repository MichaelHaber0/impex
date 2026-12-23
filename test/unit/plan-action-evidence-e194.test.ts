import { test } from "node:test";
import assert from "node:assert/strict";
import { applyPlanUpdate } from "../../src/brain/plan.ts";
import { testApp } from "./helpers.ts";

// E-194: one successful tool step of any kind backed one plan step, so a READ backed "Send the update" and the plan said
// done. A step that names an outward action needs a successful tool step that changes something (not read-only).

const step = (title: string, status: string, note?: string) => ({ title, status, ...(note ? { note } : {}) });
const ev = (okSteps: number, okChanges: number, opened = 0) => ({
  okSteps, okChanges,
  openedAt: new Map<string, number>([["send the update to the team", opened], ["check the inbox", opened]]),
  changeOpenedAt: new Map<string, number>([["send the update to the team", opened], ["check the inbox", opened]]),
});

test("E-194: a read does not back a step that sends something", () => {
  const open = applyPlanUpdate(undefined, { steps: [step("Send the update to the team", "in_progress")] });
  assert.ok(open.ok);
  const done = { steps: [step("Send the update to the team", "done", "sent")] };
  const refused = applyPlanUpdate(open.plan, done, ev(3, 0));
  assert.equal(refused.ok, false);
  assert.match(!refused.ok ? refused.error : "", /Step 1 cannot be marked done/);
  assert.match(!refused.ok ? refused.error : "", /changes something|send|post/i);
  assert.ok(applyPlanUpdate(open.plan, done, ev(3, 1)).ok, "a successful changing tool step backs it");
  assert.equal(applyPlanUpdate(open.plan, done, ev(5, 1, 0)).ok, true);
  assert.equal(applyPlanUpdate(open.plan, done, ev(5, 1, 1)).ok, false, "a change made before the step opened does not count");
});

test("E-194: steps that read, or only sound like actions, are not held to it", () => {
  const open = applyPlanUpdate(undefined, { steps: [step("Check the inbox", "in_progress"), step("Order the results by date", "pending")] });
  assert.ok(open.ok);
  const done = { steps: [step("Check the inbox", "done", "3 new"), step("Order the results by date", "pending")] };
  assert.ok(applyPlanUpdate(open.plan, done, ev(1, 0)).ok);
  const two = applyPlanUpdate(undefined, { steps: [step("Post office opening hours", "in_progress")] });
  assert.ok(two.ok);
  assert.ok(applyPlanUpdate(two.plan, { steps: [step("Post office opening hours", "done", "9 to 5")] }, { okSteps: 1, okChanges: 0, openedAt: new Map([["post office opening hours", 0]]), changeOpenedAt: new Map([["post office opening hours", 0]]) }).ok);
});

test("E-194: without change counts (a saved plan replayed, older callers) nothing new is refused", () => {
  const open = applyPlanUpdate(undefined, { steps: [step("Send the update to the team", "in_progress")] });
  assert.ok(open.ok);
  assert.ok(applyPlanUpdate(open.plan, { steps: [step("Send the update to the team", "done", "sent")] }, { okSteps: 2, openedAt: new Map([["send the update to the team", 0]]) }).ok);
});

/** The step was open and is now marked done; the task had this many successful tool steps, of which this many changed something. */
const accepted = (title: string, okSteps: number, okChanges: number, sendsHeld = false): boolean => {
  const at = new Map([[title.toLowerCase(), 0]]);
  const open = applyPlanUpdate(undefined, { steps: [step(title, "in_progress")] });
  assert.ok(open.ok, title);
  return applyPlanUpdate(open.plan, { steps: [step(title, "done", "done")] }, { okSteps, okChanges, openedAt: at, changeOpenedAt: at, sendsHeld }).ok;
};

test("E-983: a step that goes to somebody else needs a tool that changes something, whatever word it starts with", () => {
  for (const title of [
    "Email Bob the report", "2. Email Bob the report", "Email Dana that the order shipped", "Email the summary to books@x.com", "Text Rita", "Message the team on Slack", "Send Bob the file",
    "Send the summary to Dana", "Reply to Dana's email", "Reply to the customer's question", "Respond to Dana with the price", "Let Dana know the order shipped", "Tell Dana the order shipped", "Ask the supplier for a price",
    "Forward Bob's invoice to books@x.com", "Share the file with Dana", "Invite Rita to the call", "Write to Dana", "Finally, email the supplier", "Publish the report", "Post the summary on LinkedIn",
  ]) {
    assert.equal(accepted(title, 3, 0), false, `${title}: three reads do not show it happened`);
    assert.equal(accepted(title, 3, 1), true, title);
  }
});

test("E-983: a step whose result is the answer, or that only sounds like a message, is not held to it", () => {
  for (const title of [
    "Send the report", "Send the user the summary", "Reply to the user with the summary", "Respond to Michael", "Tell Michael the result", "Tell him the answer", "Reply to Michael's question", "Reply with the answer",
    "Report back to Michael", "Post the summary in the chat",
  ]) assert.equal(accepted(title, 0, 0), true, `${title}: the reply is its result`);
  for (const title of [
    "Email validation regex", "Email settings page", "Text analysis of the reviews", "Message format for the API", "Contact Form Handler", "Call Notion to list pages", "Draft an email to Dana", "Check the email from Dana",
    "Find Dana's email", "Read the message from Bob", "Text file with the results", "Ask Michael which file he means", "Send requests to the API",
  ]) assert.equal(accepted(title, 1, 0), true, `${title}: one successful step backs it`);
});

test("E-983 (review of PR 207): writing a text for somebody is not sending it, and what he wants kept back is not held to a send", async () => {
  for (const title of [
    "Write the reply to the landlord", "Write a thank-you note to grandma", "Write an answer to Dana's questions", "Write a short message to the team", "Respond to the customer's complaint in a draft", "Reply to Dana (draft only)",
  ]) assert.equal(accepted(title, 1, 0), true, title);
  for (const title of ["Write to Dana", "Write back to Dana", "Reply to the landlord", "Email Bob the report"]) {
    assert.equal(accepted(title, 3, 0), false, title);
    assert.equal(accepted(title, 1, 0, true), true, `${title}: he said not to send it`);
  }
  assert.equal(accepted("Delete the old files", 3, 0, true), false, "other changes are still held to their own tool");
  // End to end: "don't send it" was answered with a push to send, and the task ended "incomplete".
  const plan = (id: string, a: string, b: string) => ({ reply: "", stopReason: "tool_use" as const, toolCalls: [{ id, name: "update_plan", input: { steps: [step("Read the landlord's mail", a, a === "done" ? "read" : undefined), step("Reply to the landlord", b, b === "done" ? "the reply is written" : undefined)] } }] });
  const script = [plan("a", "in_progress", "pending"), { reply: "", stopReason: "tool_use" as const, toolCalls: [{ id: "b", name: "get_datetime", input: {} }] }, plan("c", "done", "in_progress"), plan("d", "done", "done"), { reply: "Here is the reply:\n\nHello,\nFriday at 10 suits me." }];
  const { app } = testApp({ gemini: script, groq: [] });
  const r = await app.orchestrator.handle(app.orchestrator.createSession(), "Read my landlord's last mail and write me a reply to it. Don't send it.");
  assert.equal(r.status, "done");
});
