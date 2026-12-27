// Regression tests for the OpenCode audit findings E-26 to E-34 (docs/engineering/ISSUES.md). OpenCode's own
// reproductions live in test/regressions/; these pin the fixes and the cases a fix must not break.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { applyPlanUpdate, unbackedDone, type Plan } from "../../src/brain/plan.ts";
import { claimsAskedAction, claimsUnrelatedAction, nothingGiven, type ActionReceipt } from "../../src/brain/verifier.ts";
import { checkTool } from "../../src/governor.ts";
import { googleCalendarTools } from "../../src/tools/builtin/extras.ts";
import { compactHistory, SUMMARY_TAG } from "../../src/brain/compact.ts";
import { groupsFor } from "../../src/brain/intent.ts";
import { cloudflarePagesTool } from "../../src/http/sites.ts";
import { startAutomations } from "../../src/automations/index.ts";
import { loadConfig } from "../../src/config/index.ts";
import { createSchedule } from "../../src/scheduler/store.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import { runSealer, type SealSpawn } from "../../src/secrets/seal.ts";
import { isTemporaryFailure, ModelError } from "../../src/models/errors.ts";
import type { ChatMessage } from "../../src/models/types.ts";
import { testApp } from "./helpers.ts";
import type { Tool } from "../../src/tools/registry.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";

const ok = (tool: string, input: unknown = {}, changes = true): ActionReceipt => ({ tool, input, changes });

// E-26 -----------------------------------------------------------------------------------------------------------
test("E-26: 'Done.' to a request for an email is a claim when no send succeeded", () => {
  assert.equal(claimsAskedAction("Email Dana that I am running late.", "Done.", []), true);
  assert.equal(claimsAskedAction("Please email Dana that I am late", "Sent!", [ok("email_search", {}, false)]), true);
  assert.equal(claimsAskedAction("Remind me to call the bank tomorrow", "All set.", []), true);
  assert.equal(claimsAskedAction("Book a table for two", "Done.", []), true);
});

test("E-1493: 'Done.' to a request for words is sent back, and an answer that is only that is never passed off as the work", async () => {
  const run = async (ask: string, replies: string[]) => {
    const { app, gemini, groq } = testApp({ gemini: replies.map((reply) => ({ reply })), groq: [{ reply: "spare" }] });
    const r = await app.orchestrator.handle(app.orchestrator.createSession(), ask, {});
    await app.close();
    return { text: r.text, calls: gemini.calls.length + groq.calls.length };
  };
  const poem = "Leaves let go, one by one.";
  assert.deepEqual(await run("Write me a poem about autumn.", ["Done.", poem]), { text: poem, calls: 2 });
  assert.deepEqual(await run("Make a packing list for a weekend in Rome", ["Your packing list is ready!", "Shoes, passport, umbrella."]), { text: "Shoes, passport, umbrella.", calls: 2 });
  assert.match((await run("Write me a poem about autumn.", ["Done.", "All set!"])).text, /^All set!\n\n.*what you asked for is not in my answer/s, "his model's words stay, with IMPEX's note");
  // Where "Done." can be the whole answer, or the answer holds the words, nothing changes.
  assert.deepEqual(await run("Thanks, that is all for today", ["Done."]), { text: "Done.", calls: 1 });
  assert.equal((await run("Write me a poem about autumn.", ["Done. Leaves let go, one by one, and the river keeps them all."])).calls, 1);
  for (const [ask, said, sentBack] of [
    ["Can you please draft a reply to my landlord", "I've drafted the reply to your landlord.", true], ["Give me five name ideas for a bakery", "All set!", true], ["Plan a weekend in Rome", "Done!", true],
    ["Write a text to Dana that I am on my way", "It's written.", true], ["Summarize this page", "It's done!", true], ["Turn the light off", "Done.", false], ["Explain photosynthesis", "It is how plants make sugar.", false],
    ["Is the report finished?", "The report is finished and I sent it on Monday.", false], ["List my open tasks", "All your tasks are done: nothing is open.", false],
  ] as const) assert.equal(nothingGiven(ask, said), sentBack, `${ask} / ${said}`);
});

test("E-1493 (review of PR 207): a right short answer is never taken for an empty one", async () => {
  for (const [ask, said] of [
    // A question, above all one with yes or no as its answer.
    ["Is the backup finished?", "The backup is finished."], ["Did you finish the report?", "The report is finished."], ["Are you done?", "All done!"], ["Tell me if the upload is complete", "The upload is complete."], ["Tell me when you are ready", "Ready."],
    ["Is everything set for tomorrow", "Everything is set."], ["What does 'fertig' mean?", "Ready."], ["What is the past tense of 'make'?", "Made."], ["What does HTTP 201 mean?", "Created."],
    // A word, a line, or a text whose content is that something is done.
    ["Translate 'fertig' into English", "Finished."], ["Give me a one-word caption for a graduation photo", "Done!"], ["Write a two-word caption for the new patio", "All done!"], ["Explain 'fait accompli' in two words", "All done."], ["Explain 'c'est fait'", "It's done."],
    ["Write a short text to the tenant that the repair is completed", "The repair is completed."], ["Draft a one-line text: the kitchen is finished", "The kitchen is finished!"], ["Write me a text saying everything is set for Friday", "Everything is set."],
    ["Summarize in 3 words: we finished the build and all tests passed", "It's all done."], ["Summarize this page", "The maintenance is complete."], ["Rephrase 'your order is ready'", "Your order is complete."], ["Suggest a word for a finished basement ad", "Completed."],
    ["Describe the status of the export", "Done."], ["Write a title for my graduation album", "Finished!"], ["Name the HTTP status text for 201", "Created."], ["Give me the text on that button", "Done."],
  ] as const) assert.equal(nothingGiven(ask, said), false, `${ask} / ${said}`);
  const { app } = testApp({ gemini: [{ reply: "The backup is finished." }], groq: [] });
  assert.equal((await app.orchestrator.handle(app.orchestrator.createSession(), "Is the backup finished?")).text, "The backup is finished.");
});

test("E-26: a real send, an honest answer or an unrelated request is not flagged", () => {
  assert.equal(claimsAskedAction("Email Dana that I am running late.", "Done.", [ok("email_send", { to: "dana@example.com" })]), false);
  assert.equal(claimsAskedAction("Email Dana that I am running late.", "I could not send it: no email account is connected.", []), false);
  assert.equal(claimsAskedAction("Email Dana that I am running late.", "I don't have a way to send email here. Done drafting it?", []), false);
  assert.equal(claimsAskedAction("What is the capital of France?", "Done.", []), false);
  assert.equal(claimsAskedAction("Summarize my emails", "Done: three need a reply.", []), false);
  assert.equal(claimsAskedAction("Email Dana that I am late", "Done. " + "x".repeat(500), []), false); // a long answer is judged by the claim checks, not here
});

// E-27 -----------------------------------------------------------------------------------------------------------
test("E-27: a claim about a CRM record needs a change by a CRM-kind tool", () => {
  assert.equal(claimsUnrelatedAction("The CRM contact is created.", [ok("calculate", {}, false)]), true);
  assert.equal(claimsUnrelatedAction("I updated the CRM contact.", [ok("remember", { text: "x" })]), true);
  assert.equal(claimsUnrelatedAction("I added the event to your calendar.", [ok("remember")]), true);
  assert.equal(claimsUnrelatedAction("The invoice was created.", [ok("calculate", {}, false)]), true);
});

test("E-27: the matching tool, a lookup that did not change anything, negations and code work are handled", () => {
  assert.equal(claimsUnrelatedAction("The CRM contact is created.", [ok("contact_save", { name: "Dana" })]), false);
  assert.equal(claimsUnrelatedAction("I added the event to your calendar.", [ok("google_calendar_add")]), false);
  // A lookup is not a change: contact_find cannot back "created".
  assert.equal(claimsUnrelatedAction("The CRM contact is created.", [ok("contact_find", {}, false)]), true);
  assert.equal(claimsUnrelatedAction("I could not update the CRM contact.", [ok("remember")]), false);
  assert.equal(claimsUnrelatedAction("I will update the CRM contact next.", [ok("remember")]), false);
  assert.equal(claimsUnrelatedAction("I updated the payment page.", [ok("edit_code", { path: "src/pay.ts" })]), false);
  assert.equal(claimsUnrelatedAction("Here are the three contacts I found.", []), false);
});

// E-28 -----------------------------------------------------------------------------------------------------------
const plan2: Plan = { steps: [{ title: "Read the file", status: "pending" }, { title: "Send the invoice", status: "pending" }] };
const done2 = [{ title: "Read the file", status: "done", note: "read" }, { title: "Send the invoice", status: "done", note: "sent" }];

test("E-28: one success backs one step; each step needs its own", () => {
  const opened = new Map([["read the file", 0], ["send the invoice", 0]]);
  assert.equal(applyPlanUpdate(plan2, { steps: done2 }, { okSteps: 1, openedAt: opened }).ok, false);
  assert.equal(applyPlanUpdate(plan2, { steps: done2 }, { okSteps: 2, openedAt: opened }).ok, true);
});

test("E-28: steps are matched to the successes since they opened (later-opened steps first)", () => {
  const steps = [
    { title: "A", status: "done" as const, note: "a" },
    { title: "B", status: "done" as const, note: "b" },
  ];
  const prev: Plan = { steps: [{ title: "A", status: "pending" }, { title: "B", status: "pending" }] };
  // A opened at 0, B opened after the first success: two successes in all, but only one after B opened.
  assert.deepEqual(unbackedDone(steps, prev, { okSteps: 2, openedAt: new Map([["a", 0], ["b", 1]]) }), []);
  // One success, from before B opened: it is A's, and only B has nothing behind it (E-1871; both were named before, the update is refused either way).
  assert.deepEqual(unbackedDone(steps, prev, { okSteps: 1, openedAt: new Map([["a", 0], ["b", 1]]) }), [2]);
  // One step marked done at a time stays valid as before.
  const one = [{ title: "A", status: "done" as const, note: "a" }, { title: "B", status: "pending" as const }];
  assert.deepEqual(unbackedDone(one, prev, { okSteps: 1, openedAt: new Map([["a", 0], ["b", 0]]) }), []);
});

test("E-28: answer steps need no tool and do not use up a success", () => {
  const prev: Plan = { steps: [{ title: "Fetch the page", status: "pending" }, { title: "Summarize it", status: "pending" }] };
  const steps = [{ title: "Fetch the page", status: "done" as const, note: "fetched" }, { title: "Summarize it", status: "done" as const, note: "in the answer" }];
  assert.deepEqual(unbackedDone(steps, prev, { okSteps: 1, openedAt: new Map([["fetch the page", 0], ["summarize it", 0]]) }), []);
});

// E-29 -----------------------------------------------------------------------------------------------------------
test("E-29: google_calendar_delete is consequential, so a grant does not let it run and 'ask' autonomy asks", () => {
  const del = googleCalendarTools(async () => "token").find((t) => t.name === "google_calendar_delete")!;
  assert.equal(del.risk, "consequential");
  const granted = new Set([del.name]);
  assert.equal(checkTool(del, granted, { input: { id: "abcdef" } }).decision, "ask");
  assert.equal(checkTool(del, granted, { input: { id: "abcdef" }, autonomy: "ask" }).decision, "ask");
  // The owner's own switch still lets it run without a question (ADR-0014): this fix only removes the default grant.
  assert.equal(checkTool(del, granted, { input: { id: "abcdef" }, autonomy: "auto" }).decision, "allow");
});

// E-30 -----------------------------------------------------------------------------------------------------------
// The hold this finding added (the Business OS waited while IMPEX_SALES or IMPEX_SALES_OPERATIONS was on) went with the
// two engines it guarded: S-04 retired them (ADR-0108), so the Business OS is the only outreach engine. What must hold
// now: a retired switch starts nothing, does not stop the Business OS, and gives one start-up note naming it.
function withEnv(values: Record<string, string>, fn: () => void): void {
  const keys = ["IMPEX_PUBLIC_URL", "IMPEX_SALES", "IMPEX_SALES_OPERATIONS", "IMPEX_BUSINESS_OS", "IMPEX_HEALTH", "IMPEX_EMAIL_ALERTS"];
  const saved = new Map(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];
  Object.assign(process.env, values);
  try { fn(); } finally {
    for (const k of keys) { const v = saved.get(k); if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

function businessOsStarts(env: Record<string, string>): { starts: number; events: string[] } {
  const t = testApp({});
  let starts = 0;
  const realIds = t.app.businessOs.ids.bind(t.app.businessOs);
  t.app.businessOs.ids = () => { starts += 1; return realIds(); };
  const events: string[] = [];
  const realWarn = t.app.logger.warn.bind(t.app.logger);
  const realInfo = t.app.logger.info.bind(t.app.logger);
  t.app.logger.warn = (event: string, fields?: Record<string, unknown>) => { events.push(event); return realWarn(event, fields as never); };
  t.app.logger.info = (event: string, fields?: Record<string, unknown>) => { events.push(event); return realInfo(event, fields as never); };
  try {
    withEnv({ IMPEX_HEALTH: "off", IMPEX_EMAIL_ALERTS: "off", ...env }, () => startAutomations(t.app));
  } finally {
    t.app.close();
  }
  return { starts, events };
}

test("E-30 (S-04, ADR-0108): a retired outreach switch starts nothing and no longer holds the Business OS", () => {
  for (const legacy of [{ IMPEX_SALES_OPERATIONS: "on" }, { IMPEX_SALES: "on" }] as Array<Record<string, string>>) {
    const run = businessOsStarts({ IMPEX_PUBLIC_URL: "https://example.invalid", ...legacy, IMPEX_BUSINESS_OS: "on" });
    assert.equal(run.starts > 0, true, `the Business OS runs with ${Object.keys(legacy)[0]} still on`);
    assert.deepEqual(run.events.filter((e) => /^sales_|legacy_outreach/.test(e)), [], "no old engine starts, nothing is held");
  }
  const off = businessOsStarts({ IMPEX_PUBLIC_URL: "https://example.invalid", IMPEX_SALES: "on" });
  assert.equal(off.starts, 0, "the Business OS stays off unless it is switched on");
});

test("E-30 (S-04, ADR-0108): a retired IMPEX_SALES* setting gives one start-up note, by name only; an 'off' one is silent", () => {
  const notes = (env: Record<string, string>) => loadConfig({ GROQ_API_KEY: "gsk_x", ...env }).warnings.filter((w) => /Saunders outreach has been retired/.test(w));
  const on = notes({ IMPEX_SALES: "on", IMPEX_SALES_OPERATIONS: "on", IMPEX_SALES_GMAIL_REFRESH_TOKEN: "1//refresh-token-value" });
  assert.equal(on.length, 1);
  assert.match(on[0]!, /IMPEX_SALES, IMPEX_SALES_GMAIL_REFRESH_TOKEN, IMPEX_SALES_OPERATIONS are ignored/);
  assert.doesNotMatch(on[0]!, /refresh-token-value/, "a value is never shown");
  assert.deepEqual(notes({ IMPEX_SALES: "off" }), []);
  assert.deepEqual(notes({}), []);
  assert.doesNotThrow(() => loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_SALES: "on" }), "a retired setting is a note, not an error");
});

// E-31 -----------------------------------------------------------------------------------------------------------
const router = {
  complete: async () => ({ text: "A summary.", stopReason: "end" as const, model: "fake", provider: "gemini", tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, costUsd: 0, latencyMs: 0, attempts: [] }),
} as never;
const turns = (untrusted: boolean): ChatMessage[] => [
  { role: "user", text: "Read the page." },
  { role: "assistant", text: "", toolCalls: [{ id: "f1", name: "fetch_url", input: {} }] },
  { role: "tool", toolCallId: "f1", text: "page text", ...(untrusted ? { untrusted: true } : {}) },
  { role: "assistant", text: "Read it." },
  { role: "user", text: "Second." }, { role: "assistant", text: "A." },
  { role: "user", text: "Third." }, { role: "assistant", text: "B." },
];

test("E-31: a summary that condensed untrusted output keeps the mark, and carries it into a later summary", async () => {
  const first = (await compactHistory({ router, sessionId: "s" }, turns(true)))!;
  const summary = first.find((m) => m.text.startsWith(SUMMARY_TAG))!;
  assert.equal(summary.untrusted, true);
  assert.equal(summary.internal, true);
  // Compacted again later, with no new untrusted result: the old summary still counts.
  const later = [...first, { role: "user", text: "Fourth." } as ChatMessage, { role: "assistant", text: "C." } as ChatMessage, { role: "user", text: "Fifth." } as ChatMessage, { role: "assistant", text: "D." } as ChatMessage];
  const again = (await compactHistory({ router, sessionId: "s" }, later))!;
  assert.equal(again.find((m) => m.text.startsWith(SUMMARY_TAG))!.untrusted, true);
});

test("E-31: nothing untrusted was read, nothing is marked", async () => {
  const out = (await compactHistory({ router, sessionId: "s" }, turns(false)))!;
  assert.equal(out.find((m) => m.text.startsWith(SUMMARY_TAG))!.untrusted, undefined);
});

// E-32 -----------------------------------------------------------------------------------------------------------
test("E-32: a plain factual question loads no extra tool groups; a site to publish loads the workspace tools", () => {
  const groups = ["world", "workspace", "lookup"].map((name) => ({ name, description: "", tools: [] }));
  assert.deepEqual(groupsFor("What is the capital of France?", groups), []);
  assert.ok(groupsFor("Who was Napoleon?", groups).includes("world"));
  assert.ok(groupsFor("Publish the site to Cloudflare Pages", groups).includes("workspace"));
  assert.equal(cloudflarePagesTool({ workspace: os.tmpdir() }).group, "workspace");
});

// E-33 -----------------------------------------------------------------------------------------------------------
const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-e33-")), "schedule.json");
const T0 = Date.parse("2026-11-09T06:00:00Z");

test("E-33: a one-off task survives temporary model failures, runs once the models are back, then is removed", async () => {
  let clock = T0;
  const t = testApp({ gemini: [{ fail: { status: 503 } }], groq: [{ fail: { status: 503 } }] });
  const s = createSchedule(file(), () => clock);
  s.add({ objective: "Look up the bank's opening hours and tell me", at: T0 - 1000, repeat: "none" });
  const delivered: string[] = [];
  const opts = { deliver: async (_j: unknown, text: string) => { delivered.push(text); }, signal: new AbortController().signal } as never;

  await runDueJobs(t.app, s, opts);
  assert.equal(s.list().length, 1, "kept");
  assert.equal(s.list()[0]!.attempts, 1);
  assert.equal(delivered.length, 0, "a temporary failure is retried quietly");
  assert.equal(s.due().length, 0, "not due again at once: no tight retry loop");
  t.app.close();

  clock += 3 * 60_000; // past the first retry delay; the models are back (a fresh app: no model is resting)
  assert.equal(s.due().length, 1);
  const back = testApp({ gemini: [{ reply: "Call the bank." }] });
  await runDueJobs(back.app, s, opts);
  back.app.close();
  assert.equal(s.list().length, 0, "done, so removed");
  assert.equal(delivered.length, 1);
});

test("E-33: a permanent failure, or five temporary ones, ends the job with a message", async () => {
  const t = testApp({ gemini: [{ fail: { status: 400 } }], groq: [{ fail: { status: 400 } }] });
  const s = createSchedule(file(), () => T0);
  s.add({ objective: "Find the news", at: T0 - 1000, repeat: "none" });
  const delivered: string[] = [];
  await runDueJobs(t.app, s, { deliver: async (_j, text) => { delivered.push(text); }, signal: new AbortController().signal });
  assert.equal(s.list().length, 0);
  assert.match(delivered.join("\n"), /Scheduled task failed/);

  // Repeated temporary failures: the fifth try is the last.
  let clock = T0;
  const s2 = createSchedule(file(), () => clock);
  s2.add({ objective: "Find the weather", at: T0 - 1000, repeat: "none" });
  const down = { gemini: Array.from({ length: 12 }, () => ({ fail: { status: 503 } })), groq: Array.from({ length: 12 }, () => ({ fail: { status: 503 } })) };
  const t2 = testApp(down);
  const out: string[] = [];
  for (let i = 0; i < 5; i++) {
    await runDueJobs(t2.app, s2, { deliver: async (_j, text) => { out.push(text); }, signal: new AbortController().signal });
    clock += 3 * 3_600_000;
  }
  t.app.close();
  t2.app.close();
  assert.equal(s2.list().length, 0, "given up after the last try");
  assert.equal(out.length, 1);
  assert.match(out[0]!, /Scheduled task failed/);
});

test("E-33: repeating jobs and plain reminders keep their old behaviour", async () => {
  const t = testApp({ gemini: [{ fail: { status: 503 } }], groq: [{ fail: { status: 503 } }] });
  const s = createSchedule(file(), () => T0);
  const daily = s.add({ objective: "Daily digest of news", at: T0 - 1000, repeat: "daily" });
  s.add({ objective: "Remind Michael: call the bank", at: T0 - 1000, repeat: "none" });
  await runDueJobs(t.app, s, { deliver: async () => {}, signal: new AbortController().signal });
  t.app.close();
  assert.deepEqual(s.list().map((j) => j.id), [daily.id], "the reminder was sent and removed; the daily job moved to its next day");
  assert.equal(s.list()[0]!.attempts, undefined);
});

test("E-33: which model failures count as temporary", () => {
  assert.equal(isTemporaryFailure(new ModelError("SERVER", "x")), true);
  assert.equal(isTemporaryFailure(new ModelError("ALL_PROVIDERS_FAILED", "x")), true);
  assert.equal(isTemporaryFailure(new ModelError("UNKNOWN", "x", { attempts: [{ provider: "groq", model: "m", outcome: "failed", errorKind: "RATE_LIMIT", latencyMs: 1 }] })), true);
  assert.equal(isTemporaryFailure(new ModelError("BAD_REQUEST", "x")), false);
  assert.equal(isTemporaryFailure(new ModelError("BUDGET", "x")), false);
  assert.equal(isTemporaryFailure(new ModelError("CANCELLED", "x")), false);
  assert.equal(isTemporaryFailure(new Error("plain")), false);
});

// E-34 -----------------------------------------------------------------------------------------------------------
const timedOut = (): ReturnType<SealSpawn> => ({ status: null, stdout: null, error: Object.assign(new Error("spawnSync powershell.exe ETIMEDOUT"), { code: "ETIMEDOUT" }) });
const sealedOk = (): ReturnType<SealSpawn> => ({ status: 0, stdout: Buffer.from("sealed").toString("base64") });

test("E-34: a PowerShell start that timed out is tried once more, with the longer timeout", () => {
  const timeouts: number[] = [];
  const spawn: SealSpawn = (_c, _a, o) => { timeouts.push(o.timeout); return timeouts.length === 1 ? timedOut() : sealedOk(); };
  assert.equal(runSealer("Protect", Buffer.from("key"), spawn).toString(), "sealed");
  assert.equal(timeouts.length, 2);
  assert.ok(timeouts.every((ms) => ms >= 45_000));
});

test("E-34: two timeouts fail, and a refusal by Windows is never retried", () => {
  let calls = 0;
  assert.throws(() => runSealer("Protect", Buffer.from("key"), () => { calls++; return timedOut(); }), /could not seal/);
  assert.equal(calls, 2);
  calls = 0;
  assert.throws(() => runSealer("Unprotect", Buffer.from("junk"), () => { calls++; return { status: 1, stdout: "" }; }), /could not open/);
  assert.equal(calls, 1);
});

// Codex review of PR #37 ------------------------------------------------------------------------------------------
test("a retried one-off carries on its first try's conversation: an action that ran is not run again", async () => {
  let clock = T0;
  let sent = 0;
  const pay: Tool<{ to: string; amount: number }> = {
    name: "send_money", description: "Send money to a payee.", risk: "consequential", noReplay: true,
    input: z.object({ to: z.string(), amount: z.number() }),
    run: async () => { sent += 1; return "Sent."; },
  };
  const call = (id: string): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name: "send_money", input: { to: "ACME", amount: 250 } }] });
  const s = createSchedule(file(), () => clock);
  s.add({ objective: "Pay ACME $250 and tell me when it is done", at: T0 - 1000, repeat: "none" });
  const delivered: string[] = [];
  const opts = { deliver: async (_j: unknown, text: string) => { delivered.push(text); }, signal: new AbortController().signal } as never;

  // First try: the payment goes out, then every model fails temporarily.
  const shared = fs.mkdtempSync(path.join(os.tmpdir(), "impex-retry-"));
  const first = testApp({ gemini: [call("m1"), { fail: { status: 503 } }], groq: [{ fail: { status: 503 } }] }, { IMPEX_AUTONOMY: "full", IMPEX_DATA_DIR: shared }, { extraTools: [pay] });
  await runDueJobs(first.app, s, opts);
  first.app.close();
  assert.equal(sent, 1);
  assert.equal(s.list().length, 1, "kept for a retry");
  assert.ok(s.list()[0]!.sessionId, "the first try's conversation is remembered");

  // The retry: the model asks for the same payment again; the replay guard sees the first try and refuses it.
  clock += 3 * 60_000;
  const second = testApp({ gemini: [call("m2"), { reply: "The payment to ACME went out." }] }, { IMPEX_AUTONOMY: "full", IMPEX_DATA_DIR: shared }, { extraTools: [pay] });
  await runDueJobs(second.app, s, opts);
  second.app.close();
  assert.equal(sent, 1, "the payment ran once, not twice");
  assert.equal(s.list().length, 0);
  assert.equal(delivered.length, 1);
});

test("a retried one-off is still checked against its own request: a bare 'Done.' to an email request is not accepted", async () => {
  let clock = T0;
  const look: Tool<{ q: string }> = {
    name: "look_up", description: "Look something up.", risk: "read_only",
    input: z.object({ q: z.string() }),
    run: async () => "Dana's address is on file.",
  };
  const s = createSchedule(file(), () => clock);
  s.add({ objective: "Send an email to Dana with the report", at: T0 - 1000, repeat: "none" });
  const delivered: string[] = [];
  const opts = { deliver: async (_j: unknown, text: string) => { delivered.push(text); }, signal: new AbortController().signal } as never;
  const shared = fs.mkdtempSync(path.join(os.tmpdir(), "impex-retry3-"));
  const env = { IMPEX_AUTONOMY: "full", IMPEX_DATA_DIR: shared };
  const first = testApp({ gemini: [{ reply: "", stopReason: "tool_use", toolCalls: [{ id: "l1", name: "look_up", input: { q: "Dana" } }] }, { fail: { status: 503 } }], groq: [{ fail: { status: 503 } }] }, env, { extraTools: [look] });
  await runDueJobs(first.app, s, opts);
  first.app.close();
  assert.equal(s.list().length, 1);

  clock += 3 * 60_000;
  const second = testApp({ gemini: [{ reply: "Done." }, { reply: "I could not send the email: nothing was sent." }] }, env, { extraTools: [look] });
  await runDueJobs(second.app, s, opts);
  second.app.close();
  assert.ok(delivered.length >= 1);
  assert.match(delivered[0]!, /could not send/, "an unbacked 'Done.' is not delivered on the retry");
});

test("a one-off that fails temporarily twice still carries on the first try's conversation on the third try", async () => {
  let clock = T0;
  let sent = 0;
  const pay: Tool<{ to: string; amount: number }> = {
    name: "send_money", description: "Send money to a payee.", risk: "consequential", noReplay: true,
    input: z.object({ to: z.string(), amount: z.number() }),
    run: async () => { sent += 1; return "Sent."; },
  };
  const call = (id: string): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name: "send_money", input: { to: "ACME", amount: 250 } }] });
  const s = createSchedule(file(), () => clock);
  s.add({ objective: "Pay ACME $250 and tell me when it is done", at: T0 - 1000, repeat: "none" });
  const delivered: string[] = [];
  const opts = { deliver: async (_j: unknown, text: string) => { delivered.push(text); }, signal: new AbortController().signal } as never;
  const shared = fs.mkdtempSync(path.join(os.tmpdir(), "impex-retry2-"));
  const env = { IMPEX_AUTONOMY: "full", IMPEX_DATA_DIR: shared };

  const first = testApp({ gemini: [call("m1"), { fail: { status: 503 } }], groq: [{ fail: { status: 503 } }] }, env, { extraTools: [pay] });
  await runDueJobs(first.app, s, opts);
  first.app.close();
  const sessionId = s.list()[0]!.sessionId;
  assert.ok(sessionId);

  clock += 3 * 60_000;
  const second = testApp({ gemini: [{ fail: { status: 503 } }], groq: [{ fail: { status: 503 } }] }, env, { extraTools: [pay] });
  await runDueJobs(second.app, s, opts);
  second.app.close();
  assert.equal(s.list().length, 1, "still waiting for a third try");
  assert.equal(s.list()[0]!.sessionId, sessionId, "the same conversation is carried on");

  clock += 15 * 60_000;
  const third = testApp({ gemini: [call("m3"), { reply: "The payment to ACME went out." }] }, env, { extraTools: [pay] });
  await runDueJobs(third.app, s, opts);
  third.app.close();
  assert.equal(sent, 1, "the payment ran once across three tries");
  assert.equal(s.list().length, 0);
  assert.equal(delivered.length, 1);
});

test("a Cloudflare or other publish tool backs 'Done.' to a request to publish a site", () => {
  assert.equal(claimsAskedAction("Publish the site to Cloudflare Pages", "Done.", [ok("cloudflare_pages_publish", { name: "x", folder: "site" })]), false);
  assert.equal(claimsAskedAction("Publish my site", "Done.", [ok("site_publish")]), false);
  assert.equal(claimsAskedAction("Publish my site", "Done.", [ok("web_search", {}, false)]), true);
  assert.equal(claimsAskedAction("Deploy it", "Deployed.", []), true);
  // An unpublish is the opposite action (Codex, PR 41).
  assert.equal(claimsAskedAction("Publish my site", "Done.", [ok("site_unpublish", { name: "x" })]), true);
});

test("a record noun elsewhere in the sentence does not demand that record's tool", () => {
  const cal = [ok("google_calendar_add")];
  assert.equal(claimsUnrelatedAction("I added a meeting with the customer to your calendar.", cal), false);
  assert.equal(claimsUnrelatedAction("I added the invoice review to your calendar.", cal), false);
  assert.equal(claimsUnrelatedAction("The payment reminder event was created.", cal), false);
  // It still checks the thing that was changed.
  assert.equal(claimsUnrelatedAction("I added Dana to the CRM.", [ok("remember")]), true);
  assert.equal(claimsUnrelatedAction("I added Dana to the CRM.", [ok("contact_save")]), false);
  assert.equal(claimsUnrelatedAction("I added a meeting with the customer to your calendar.", [ok("contact_save")]), true);
  assert.equal(claimsUnrelatedAction("The invoice was created for the customer.", [ok("contact_save")]), true);
  assert.equal(claimsUnrelatedAction("The invoice was created for the customer.", [ok("invoice_draft")]), false);
  // Two things changed in one sentence need evidence for each (Codex, PR 41).
  assert.equal(claimsUnrelatedAction("I created the contact and the invoice.", [ok("invoice_draft")]), true);
  assert.equal(claimsUnrelatedAction("I created the contact and the invoice.", [ok("contact_save"), ok("invoice_draft")]), false);
  assert.equal(claimsUnrelatedAction("The contact and the invoice were created.", [ok("invoice_draft")]), true);
  // The thing changed is checked as well as the place it went to; a leading phrase does not hide it (OpenCode review, PR 41).
  assert.equal(claimsUnrelatedAction("I created the invoice in the CRM.", [ok("contact_save")]), true);
  assert.equal(claimsUnrelatedAction("I created the invoice in the CRM.", [ok("contact_save"), ok("invoice_draft")]), false);
  assert.equal(claimsUnrelatedAction("I added the contact and the invoice to the CRM.", [ok("contact_save")]), true);
  assert.equal(claimsUnrelatedAction("After the payment, the invoice was created.", []), true);
  assert.equal(claimsUnrelatedAction("After the payment, the invoice was created.", [ok("invoice_draft")]), false);
  assert.equal(claimsUnrelatedAction("I updated the status of the invoice.", [ok("remember")]), true);
  assert.equal(claimsUnrelatedAction("I updated the status of the invoice.", [ok("invoice_update")]), false);
  assert.equal(claimsUnrelatedAction("I updated the details for the invoice.", [ok("remember")]), true);
  assert.equal(claimsUnrelatedAction("I updated the details for the invoice.", [ok("invoice_update")]), false);
  assert.equal(claimsUnrelatedAction("The details for the invoice were updated.", [ok("remember")]), true);
  // An identifier after the noun is not a modifier (Codex, PR 41, third pass).
  assert.equal(claimsUnrelatedAction("I created the invoice INV-123 in the CRM.", [ok("contact_save")]), true);
  assert.equal(claimsUnrelatedAction("I created the invoice #42 in the CRM.", [ok("contact_save"), ok("invoice_draft")]), false);
  assert.equal(claimsUnrelatedAction("I added the invoice review to your calendar.", [ok("google_calendar_add")]), false);
  // A place named before a passive verb still counts (Codex, PR 41, second pass).
  assert.equal(claimsUnrelatedAction("A new entry in your calendar was created.", [ok("remember")]), true);
  assert.equal(claimsUnrelatedAction("A new entry in your calendar was created.", [ok("google_calendar_add")]), false);
  assert.equal(claimsUnrelatedAction("In your CRM, the contact was created.", [ok("remember")]), true);
  assert.equal(claimsUnrelatedAction("In your CRM, the contact was created.", [ok("contact_save")]), false);
});
