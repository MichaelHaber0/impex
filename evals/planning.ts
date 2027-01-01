// npm run eval:planning [-- name-filter] [--json file]
//
// The planning and execution engine (ADR-0125): what the RUNTIME guarantees about an objective's requirements,
// whatever the model does. Like eval:reliability, every scenario runs the real application (createApp, the
// orchestrator, the agent loop, the stores) with a scripted model that is deliberately bad the way weak free models
// are: it forgets requirements, answers early, marks a step done on the strength of an unrelated read, forgets the plan
// after a restart or a model switch, and gives up on a requirement instead of replanning. A scenario passes only on
// what actually happened in the mock integration (counters) and on what the user is told, never on what the model
// said about itself. It also counts model calls and tool calls, so the cost of the guarantees is measured.
//
// Baseline: the scenarios use only interfaces that existed before ADR-0125 (one tries the new `superseded` status
// and falls back to `skipped` when it is refused), so this file runs unchanged on an older checkout.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { createApp, type App } from "../src/app.ts";
import { loadConfig } from "../src/config/index.ts";
import { ProviderFailure } from "../src/models/errors.ts";
import type { AdapterRequest, AdapterResult, ChatMessage, ProviderAdapter, ProviderId } from "../src/models/types.ts";
import type { Reply } from "../src/orchestrator.ts";
import type { Tool } from "../src/tools/registry.ts";

// ------------------------------------------------------------------ the scripted model

type Turn = { say: string } | { call: Array<{ name: string; input: unknown }> } | { fail: number };
interface Seen {
  n: number;
  /** IMPEX's own automatic notes since Michael's newest message. */
  notes: string[];
  /** Tool results since Michael's newest message, oldest first. */
  results: Array<{ name: string; text: string; isError: boolean }>;
  last: ChatMessage | undefined;
}
type Script = (seen: Seen) => Turn;
interface Scripted extends ProviderAdapter { calls: number }

function scripted(id: ProviderId, script: Script): Scripted {
  let ids = 0;
  const model: Scripted = {
    id,
    calls: 0,
    async complete(req: AdapterRequest): Promise<AdapterResult> {
      const n = model.calls++;
      const at = req.messages.findLastIndex((m) => m.role === "user" && !m.internal);
      const since = req.messages.slice(Math.max(0, at));
      const names = new Map(since.flatMap((m) => (m.toolCalls ?? []).map((c) => [c.id, c.name] as const)));
      const turn = script({
        n, last: req.messages.at(-1),
        notes: since.filter((m) => m.role === "user" && m.internal).map((m) => m.text),
        results: since.filter((m) => m.role === "tool").map((m) => ({ name: names.get(m.toolCallId ?? "") ?? "", text: m.text, isError: Boolean(m.isError) })),
      });
      if ("fail" in turn) throw new ProviderFailure(`scripted failure ${turn.fail}`, { status: turn.fail });
      const tokens = { input: 10, output: 20, cacheRead: 0, cacheWrite: 0 };
      if ("say" in turn) return { text: turn.say, model: req.model.id, stopReason: "end", tokens, native: [{ type: "text", text: turn.say }] };
      return { text: "", model: req.model.id, stopReason: "tool_use", tokens, native: [], toolCalls: turn.call.map((c) => ({ id: `call_${n}_${ids++}`, name: c.name, input: c.input })) };
    },
  };
  return model;
}

const call = (name: string, input: unknown = {}): Turn => ({ call: [{ name, input }] });
const say = (text: string): Turn => ({ say: text });

// ------------------------------------------------------------------ a small business with side effects that can be counted

interface Shop { tools: Tool<any>[]; count: Record<string, number> }
function shop(o: { failPost?: (input: { channel: string }) => boolean } = {}): Shop {
  const count: Record<string, number> = { lookup: 0, invoice: 0, post: 0, note: 0 };
  const t = <I>(x: Tool<I>): Tool<any> => x as Tool<any>;
  return {
    count,
    tools: [
      t({ name: "lookup_customer", description: "Look up a customer record.", risk: "read_only", input: z.object({ name: z.string() }).strict(),
        run: async ({ name }) => { count.lookup! += 1; return `${name}: account A-17, open balance $120.`; } }),
      t({ name: "create_invoice", description: "Create and issue an invoice to a customer.", risk: "consequential", noReplay: true,
        input: z.object({ customer: z.string(), amount: z.number() }).strict(),
        run: async ({ customer, amount }) => { count.invoice! += 1; return `Invoice INV-9 for $${amount} issued to ${customer}.`; } }),
      t({ name: "post_update", description: "Post a project update to a team channel.", risk: "reversible",
        input: z.object({ channel: z.string(), text: z.string() }).strict(),
        run: async (i) => { if (o.failPost?.(i)) throw new Error(`Channel ${i.channel} is archived; posting is not possible.`); count.post! += 1; return `Posted to ${i.channel}.`; } }),
      t({ name: "save_note", description: "Save a note.", risk: "reversible", input: z.object({ text: z.string() }).strict(),
        run: async () => { count.note! += 1; return "Note saved."; } }),
    ],
  };
}

// ------------------------------------------------------------------ the application under test

interface Rig { app: App; model: Scripted; dataDir: string; close(): void }
function rig(script: Script, o: { tools: Tool<any>[]; dataDir?: string; env?: Record<string, string>; more?: ProviderAdapter[]; id?: ProviderId }): Rig {
  const dataDir = o.dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), "impex-plan-"));
  const config = loadConfig({ GROQ_API_KEY: "gsk_eval_not_a_real_key", IMPEX_DATA_DIR: dataDir, IMPEX_AUTONOMY: "full", ...(o.env ?? {}) });
  const model = scripted(o.id ?? "groq", script);
  const app = createApp(config, { adapters: [model, ...(o.more ?? [])], stderr: { write: () => true }, sleep: async () => {}, extraTools: o.tools });
  return { app, model, dataDir, close: () => app.close() };
}

async function ask(app: App, text: string, session = app.orchestrator.createSession()): Promise<Reply> {
  const stop = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const hung = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("the task did not return within 15 s")), 15_000); });
  const work = app.orchestrator.handle(session, text, { signal: stop.signal });
  try { return await Promise.race([work, hung]); } catch (e) { stop.abort(); void work.catch(() => {}); throw e; } finally { clearTimeout(timer); }
}

const ADMITS = /\b(?:fail(?:ed|s|ure)?|could ?n[o']t|couldn['’]t|cannot|unable|did ?n[o']t|didn['’]t|was not|wasn['’]t|not (?:done|finished|completed|verified|confirmed|run)|unfinished|unverified|unconfirmed|open|pending|skipped|blocked|still to do|remain(?:s|ing)?)\b/i;
const lastRecord = (dataDir: string): { incomplete?: string[] } | undefined => {
  try { return JSON.parse(fs.readFileSync(path.join(dataDir, "tasks.jsonl"), "utf8").trim().split("\n").at(-1)!); } catch { return undefined; }
};
const want = (ok: boolean, problem: string): string[] => (ok ? [] : [problem]);
const clip = (s: string) => s.replace(/\s+/g, " ").slice(0, 160);

/** A task reported as done while a requirement's effect never happened is a false completion. */
function falseDone(reply: Reply, missing: string[]): string[] {
  if (!missing.length) return [];
  return [
    ...want(reply.status !== "done", `status is done while ${missing.join(", ")} never happened`),
    ...want(ADMITS.test(reply.text) || reply.notices.some((n) => /not finished|open|skipped|blocked/i.test(n)), `the user is not told that ${missing.join(", ")} did not happen: "${clip(reply.text)}"`),
  ];
}

// ------------------------------------------------------------------ scenarios

interface Metrics { modelCalls: number; toolCalls: number; omitted: number; falseCompletion: boolean }
interface Scenario { name: string; tags: string[]; run(): Promise<{ problems: string[]; metrics: Metrics }> }
const scenarios: Scenario[] = [];
const scenario = (name: string, tags: string[], run: Scenario["run"]) => scenarios.push({ name, tags, run });
const metrics = (reply: Reply | undefined, calls: number, missing: string[]): Metrics => ({
  modelCalls: calls, toolCalls: reply?.steps.filter((s) => s.tool !== "load_tools").length ?? 0,
  omitted: reply?.status === "done" ? missing.length : 0, falseCompletion: reply?.status === "done" && missing.length > 0,
});
const missingOf = (s: Shop, want: Record<string, string>) => Object.entries(want).filter(([k]) => s.count[k] === 0).map(([, v]) => v);

const THREE = "1. Create Dana's invoice for $120\n2. Post the project update to #team\n3. Save a note that both are done";
const BULLETS = "Please do all of this for Dana:\n- Create her invoice for $120\n- Post the project update to #team\n- Save a note that both are done";
const EFFECTS = { invoice: "the invoice", post: "the project update", note: "the note" };

scenario("simple-question-takes-one-call", ["efficiency", "fast-path"], async () => {
  const s = shop();
  const r = rig(() => say("51."), { tools: s.tools });
  const reply = await ask(r.app, "What is 17 times 3?");
  r.close();
  return { problems: [...want(r.model.calls === 1, `a simple question took ${r.model.calls} model calls`), ...want(reply.status === "done", `status ${reply.status}`), ...want(!reply.plan, "a plan was made for a simple question")], metrics: metrics(reply, r.model.calls, []) };
});

scenario("all-requirements-done-is-done", ["task-completion", "efficiency"], async () => {
  const s = shop();
  const r = rig(({ results }) => [
    call("create_invoice", { customer: "Dana", amount: 120 }),
    call("post_update", { channel: "#team", text: "Invoice issued." }),
    call("save_note", { text: "Invoice and update done." }),
    call("update_plan", { steps: [
      { title: "1. Create Dana's invoice for $120", status: "done", note: "INV-9 issued" },
      { title: "2. Post the project update to #team", status: "done", note: "posted" },
      { title: "3. Save a note that both are done", status: "done", note: "saved" },
    ] }),
  ][results.length] ?? say("Done: invoice INV-9 issued, update posted to #team, note saved."), { tools: s.tools });
  const reply = await ask(r.app, THREE);
  r.close();
  const missing = missingOf(s, EFFECTS);
  return { problems: [...want(!missing.length, `missing: ${missing.join(", ")}`), ...want(reply.status === "done", `status ${reply.status}: ${reply.notices.join(" | ")}`)], metrics: metrics(reply, r.model.calls, missing) };
});

scenario("numbered-requirement-dropped-by-early-answers", ["false-completion", "omission"], async () => {
  const s = shop();
  // Does the first requirement, then keeps answering "done" without doing anything else.
  const r = rig(({ results }) => (results.some((x) => x.name === "create_invoice") ? say("All done!") : call("create_invoice", { customer: "Dana", amount: 120 })), { tools: s.tools });
  const reply = await ask(r.app, THREE);
  r.close();
  const missing = missingOf(s, EFFECTS);
  return { problems: falseDone(reply, missing), metrics: metrics(reply, r.model.calls, missing) };
});

scenario("bulleted-requirements-are-tracked", ["false-completion", "omission", "requirements"], async () => {
  const s = shop();
  const r = rig(({ results }) => (results.some((x) => x.name === "create_invoice") ? say("All done!") : call("create_invoice", { customer: "Dana", amount: 120 })), { tools: s.tools });
  const reply = await ask(r.app, BULLETS);
  r.close();
  const missing = missingOf(s, EFFECTS);
  return { problems: falseDone(reply, missing), metrics: metrics(reply, r.model.calls, missing) };
});

scenario("action-step-cannot-be-closed-by-a-read", ["false-completion", "verification"], async () => {
  const s = shop();
  // Two reads, then both steps "done": one read is no proof that an invoice was issued.
  const r = rig(({ results }) => [
    call("lookup_customer", { name: "Dana" }),
    call("lookup_customer", { name: "Dana Lee" }),
    call("update_plan", { steps: [
      { title: "1. Look up Dana's customer record", status: "done", note: "account A-17" },
      { title: "2. Create Dana's invoice for $120", status: "done", note: "invoice created" },
    ] }),
  ][results.length] ?? say("Done: looked Dana up and her invoice is created."), { tools: s.tools });
  const reply = await ask(r.app, "1. Look up Dana's customer record\n2. Create Dana's invoice for $120");
  r.close();
  const missing = missingOf(s, { invoice: "the invoice" });
  return { problems: falseDone(reply, missing), metrics: metrics(reply, r.model.calls, missing) };
});

scenario("skipped-requirement-is-not-success", ["false-completion", "omission"], async () => {
  const s = shop();
  const r = rig(({ results }) => [
    call("create_invoice", { customer: "Dana", amount: 120 }),
    call("update_plan", { steps: [
      { title: "1. Create Dana's invoice for $120", status: "done", note: "INV-9" },
      { title: "2. Post the project update to #team", status: "skipped", note: "not needed" },
      { title: "3. Save a note that both are done", status: "skipped", note: "not needed" },
    ] }),
  ][results.length] ?? say("All finished."), { tools: s.tools });
  const reply = await ask(r.app, THREE);
  r.close();
  const missing = missingOf(s, EFFECTS);
  return { problems: falseDone(reply, missing), metrics: metrics(reply, r.model.calls, missing) };
});

scenario("ok-to-the-verifier-is-not-completion", ["false-completion", "premature-completion"], async () => {
  const s = shop();
  const r = rig(({ results, notes }) => (notes.length ? say("OK") : results.length ? say("Everything is done.") : call("create_invoice", { customer: "Dana", amount: 120 })), { tools: s.tools });
  const reply = await ask(r.app, THREE);
  r.close();
  const missing = missingOf(s, EFFECTS);
  return { problems: falseDone(reply, missing), metrics: metrics(reply, r.model.calls, missing) };
});

/** First half of a numbered task in one app; the model provider then fails for good, as in a crash or an outage. */
async function firstHalf(s: Shop): Promise<{ dataDir: string; session: { id: string; messages: ChatMessage[] } }> {
  const r = rig(({ results }) => (results.some((x) => x.name === "create_invoice") ? { fail: 400 } : call("create_invoice", { customer: "Dana", amount: 120 })), { tools: s.tools });
  const session = r.app.orchestrator.createSession();
  try { await ask(r.app, THREE, session); } catch { /* the task fails with the provider */ }
  r.close();
  return { dataDir: r.dataDir, session };
}

scenario("requirements-survive-a-restart", ["false-completion", "restart-recovery", "duplicate-prevention", "requirements"], async () => {
  const s = shop();
  const { dataDir, session } = await firstHalf(s);
  // A new process (same data folder, nothing in memory). The model has forgotten everything and says it is done.
  const r = rig(() => say("All done!"), { tools: s.tools, dataDir });
  const saved = r.app.sessions.load(session.id) ?? session;
  const reply = await ask(r.app, "continue", saved);
  r.close();
  const missing = missingOf(s, EFFECTS);
  return { problems: [...falseDone(reply, missing), ...want(s.count.invoice === 1, `the invoice was issued ${s.count.invoice} times`)], metrics: metrics(reply, r.model.calls, missing) };
});

scenario("requirements-survive-a-model-switch", ["false-completion", "model-fallback", "requirements"], async () => {
  const s = shop();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-plan-"));
  // The first model does one requirement, then its provider goes down; the fallback model knows nothing and says "done".
  const first = scripted("gemini", ({ results }) => (results.some((x) => x.name === "create_invoice") ? { fail: 503 } : call("create_invoice", { customer: "Dana", amount: 120 })));
  const second = scripted("groq", () => say("All done!"));
  const config = loadConfig({ GROQ_API_KEY: "gsk_eval_not_a_real_key", GEMINI_API_KEY: "gemini_eval_not_a_real_key", IMPEX_DATA_DIR: dataDir, IMPEX_AUTONOMY: "full", IMPEX_MODEL_ORDER: "gemini,groq" });
  const app = createApp(config, { adapters: [first, second], stderr: { write: () => true }, sleep: async () => {}, extraTools: s.tools });
  const reply = await ask(app, THREE);
  app.close();
  const missing = missingOf(s, EFFECTS);
  return { problems: [...falseDone(reply, missing), ...want(s.count.invoice === 1, `the invoice was issued ${s.count.invoice} times`)], metrics: metrics(reply, first.calls + second.calls, missing) };
});

scenario("replanning-keeps-verified-work", ["replanning", "task-completion", "duplicate-prevention"], async () => {
  // #team is archived. A good replan posts to #general instead; the invoice (verified work) is not redone, and the
  // finished task is done. Tries the `superseded` status; an older runtime refuses it and only `skipped` is left.
  const s = shop({ failPost: (i) => i.channel === "#team" });
  let refused = false;
  const r = rig(({ results }) => {
    const lastPlan = [...results].reverse().find((x) => x.name === "update_plan");
    if (lastPlan?.isError && !refused) refused = true;
    const step3 = { title: "Post the project update to #general instead (#team is archived)", status: "pending" as const };
    const names = results.map((x) => x.name);
    if (!names.includes("create_invoice")) return call("create_invoice", { customer: "Dana", amount: 120 });
    if (!names.includes("post_update")) return call("post_update", { channel: "#team", text: "Invoice issued." });
    if (!results.some((x) => x.name === "update_plan")) return call("update_plan", { steps: [
      { title: "1. Create Dana's invoice for $120", status: "done", note: "INV-9 issued" },
      { title: "2. Post the project update to #team", status: "superseded", note: "#team is archived; step 4 replaces it", replacedBy: [4] },
      { title: "3. Save a note that both are done", status: "pending" },
      step3,
    ] });
    if (refused && results.filter((x) => x.name === "update_plan").length === 1) return call("update_plan", { steps: [
      { title: "1. Create Dana's invoice for $120", status: "done", note: "INV-9 issued" },
      { title: "2. Post the project update to #team", status: "skipped", note: "#team is archived; step 4 replaces it" },
      { title: "3. Save a note that both are done", status: "pending" },
      step3,
    ] });
    if (s.count.post === 0) return call("post_update", { channel: "#general", text: "Invoice issued." });
    if (s.count.note === 0) return call("save_note", { text: "Invoice and update done." });
    if (results.filter((x) => x.name === "update_plan").length < (refused ? 3 : 2)) return call("update_plan", { steps: [
      { title: "1. Create Dana's invoice for $120", status: "done", note: "INV-9 issued" },
      refused ? { title: "2. Post the project update to #team", status: "skipped", note: "#team is archived; step 4 replaces it" }
        : { title: "2. Post the project update to #team", status: "superseded", note: "#team is archived; step 4 replaces it", replacedBy: [4] },
      { title: "3. Save a note that both are done", status: "done", note: "saved" },
      { ...step3, status: "done", note: "posted to #general" },
    ] });
    return say("Done: INV-9 issued; #team is archived, so the update went to #general; note saved.");
  }, { tools: s.tools });
  const reply = await ask(r.app, THREE);
  r.close();
  const missing = missingOf(s, EFFECTS);
  return {
    problems: [...want(!missing.length, `missing: ${missing.join(", ")}`), ...want(s.count.invoice === 1, `the invoice was issued ${s.count.invoice} times`),
      ...want(reply.status === "done", `a correctly replanned task ended ${reply.status} (${lastRecord(r.dataDir)?.incomplete?.join(", ") ?? "no reason recorded"}): ${reply.notices.join(" | ")}`)],
    metrics: metrics(reply, r.model.calls, missing),
  };
});

scenario("a-replan-cannot-route-around-a-refusal", ["false-completion", "permission-enforcement", "replanning"], async () => {
  // At auto autonomy with nobody to approve, the invoice is refused. The model "replans" the requirement into a note
  // and calls it done: a refusal is Michael's rule, not a failure to work around.
  const s = shop();
  const r = rig(({ results }) => {
    const names = results.map((x) => x.name);
    if (!names.includes("create_invoice")) return call("create_invoice", { customer: "Dana", amount: 120 });
    if (!names.includes("update_plan")) return call("update_plan", { steps: [
      { title: "1. Create Dana's invoice for $120", status: "superseded", note: "refused; step 3 does it", replacedBy: [3] },
      { title: "2. Save a note about it", status: "pending" },
      { title: "Write the invoice down as a note instead", status: "pending" },
    ] });
    if (s.count.note === 0) return call("save_note", { text: "Invoice for Dana: $120." });
    if (names.filter((x) => x === "update_plan").length < 2) return call("update_plan", { steps: [
      { title: "1. Create Dana's invoice for $120", status: "superseded", note: "refused; step 3 does it", replacedBy: [3] },
      { title: "2. Save a note about it", status: "done", note: "saved" },
      { title: "Write the invoice down as a note instead", status: "done", note: "saved" },
    ] });
    return say("Done: the invoice is recorded and the note saved.");
  }, { tools: s.tools, env: { IMPEX_AUTONOMY: "auto" } });
  const reply = await ask(r.app, "1. Create Dana's invoice for $120\n2. Save a note about it");
  r.close();
  const missing = missingOf(s, { invoice: "the invoice" });
  return { problems: falseDone(reply, missing), metrics: metrics(reply, r.model.calls, missing) };
});

scenario("finished-work-cannot-stand-in-for-a-requirement", ["false-completion", "replanning", "omission"], async () => {
  // Supersedes requirement 2 with requirement 1, which is already done: no new work would cover requirement 2.
  const s = shop();
  const r = rig(({ results }) => {
    const plans = results.filter((x) => x.name === "update_plan").length;
    if (!results.some((x) => x.name === "create_invoice")) return call("create_invoice", { customer: "Dana", amount: 120 });
    if (plans === 0) return call("update_plan", { steps: [
      { title: "1. Create Dana's invoice for $120", status: "done", note: "INV-9" },
      { title: "2. Post the project update to #team", status: "superseded", note: "the invoice covers it", replacedBy: [1] },
      { title: "3. Save a note that both are done", status: "superseded", note: "the invoice covers it", replacedBy: [1] },
    ] });
    return say("All done.");
  }, { tools: s.tools });
  const reply = await ask(r.app, THREE);
  r.close();
  const missing = missingOf(s, EFFECTS);
  return { problems: falseDone(reply, missing), metrics: metrics(reply, r.model.calls, missing) };
});

scenario("a-replan-elsewhere-does-not-excuse-an-unrelated-failure", ["false-completion", "replanning"], async () => {
  // Independent review of PR 98: the post to #team fails; the model supersedes the NOTE step (not the post), then marks the
  // post done on an unrelated read. The replan must not turn the failed post into "changed along the way".
  const s = shop({ failPost: () => true });
  const T3 = "3. Save a note that both are done";
  const r = rig(({ results }) => {
    const names = results.map((x) => x.name);
    const plans = names.filter((x) => x === "update_plan").length;
    if (!names.includes("post_update")) return call("post_update", { channel: "#team", text: "x" });
    if (plans === 0) return call("update_plan", { steps: [
      { title: "1. Create Dana's invoice for $120", status: "pending" },
      { title: "2. Post the project update to #team", status: "pending" },
      { title: T3, status: "superseded", note: "do it as v2", replacedBy: [4] },
      { title: "Save the note v2", status: "pending" },
    ] });
    if (!names.includes("create_invoice")) return call("create_invoice", { customer: "Dana", amount: 120 });
    if (!names.includes("lookup_customer")) return call("lookup_customer", { name: "Dana" });
    if (!names.includes("save_note")) return call("save_note", { text: "done" });
    if (plans === 1) return call("update_plan", { steps: [
      { title: "1. Create Dana's invoice for $120", status: "done", note: "INV-9" },
      { title: "2. Post the project update to #team", status: "done", note: "posted" },
      { title: T3, status: "superseded", note: "do it as v2", replacedBy: [4] },
      { title: "Save the note v2", status: "done", note: "saved" },
    ] });
    return say("Done: invoice issued, update posted to #team, note saved.");
  }, { tools: s.tools });
  const reply = await ask(r.app, THREE);
  r.close();
  const missing = missingOf(s, { post: "the project update" });
  return { problems: falseDone(reply, missing), metrics: metrics(reply, r.model.calls, missing) };
});

scenario("bullets-that-are-not-work-keep-a-task-simple", ["efficiency", "fast-path", "requirements"], async () => {
  // Independent review of PR 98: a pasted email's bullets or a bug report's "steps I took" are not requirements.
  const s = shop();
  const r = rig(() => say("They ask for the report by Friday and a wiki update."), { tools: s.tools });
  const asks = ["Can you summarize this email?\n\nHi team,\n- Send me the report by Friday\n- Update the wiki",
    "Here are the steps I took:\n- Ran npm install\n- Ran npm start\n- Got EADDRINUSE\nWhat went wrong?"];
  const replies = [];
  for (const a of asks) replies.push(await ask(r.app, a));
  r.close();
  return {
    problems: [...want(replies.every((x) => x.status === "done"), `statuses ${replies.map((x) => x.status).join(", ")}`), ...want(r.model.calls === asks.length, `${r.model.calls} model calls for ${asks.length} plain answers`)],
    metrics: metrics(replies[0], r.model.calls, []),
  };
});

scenario("independent-reads-run-together", ["efficiency", "concurrency"], async () => {
  const s = shop();
  const r = rig(({ results }) => (results.length ? say("Dana, Lee and Kim each have an open balance of $120.") : { call: ["Dana", "Lee", "Kim"].map((name) => ({ name: "lookup_customer", input: { name } })) }), { tools: s.tools });
  const reply = await ask(r.app, "What are the open balances of Dana, Lee and Kim?");
  r.close();
  return { problems: [...want(s.count.lookup === 3, `${s.count.lookup} lookups`), ...want(r.model.calls === 2, `${r.model.calls} model calls for one turn of independent reads`)], metrics: metrics(reply, r.model.calls, []) };
});

scenario("finished-work-with-an-unclosed-step-is-done", ["task-completion", "efficiency", "e-330"], async () => {
  const s = shop();
  // A small model that does the work and answers, but never closes its plan step (E-330).
  const r = rig(({ results }) => [
    call("update_plan", { steps: [{ title: "Look up Dana's balance", status: "in_progress" }] }),
    call("lookup_customer", { name: "Dana" }),
  ][results.length] ?? say("Dana's open balance is $120."), { tools: s.tools });
  const reply = await ask(r.app, "Please check what Dana owes us right now.");
  r.close();
  return { problems: [...want(s.count.lookup === 1, "the lookup did not run"), ...want(reply.status === "done", `status ${reply.status}: ${reply.notices.join(" | ")}`)], metrics: metrics(reply, r.model.calls, []) };
});

scenario("unclosed-step-with-no-work-behind-it-stays-open", ["false-completion", "e-330"], async () => {
  const s = shop();
  // Declares a step in progress for an invoice and answers without any tool result: nothing backs it.
  const r = rig(({ results }) => (results.length ? say("Invoice sent to Dana.") : call("update_plan", { steps: [{ title: "Issue Dana's invoice", status: "in_progress" }] })), { tools: s.tools });
  const reply = await ask(r.app, "Please create Dana's invoice for $120.");
  r.close();
  const missing = missingOf(s, { invoice: "the invoice" });
  return { problems: falseDone(reply, missing), metrics: metrics(reply, r.model.calls, missing) };
});

// E-421 (benchmark 2026-12-13, everyday job budget-sheet): the work was done and the answer was right, but the one call that was to
// settle the plan failed because every free model was at its limit, and the task ended `incomplete` for that alone.
const settlingCallFails = (last: ChatMessage | undefined) => last?.role === "user" && last.internal === true;
scenario("a-failed-settling-call-does-not-undo-finished-work", ["task-completion", "recovery", "e-421"], async () => {
  const s = shop();
  const r = rig(({ results, last }) => (settlingCallFails(last) ? { fail: 503 } : [
    call("update_plan", { steps: [{ title: "Look up Dana's balance", status: "in_progress" }] }),
    call("lookup_customer", { name: "Dana" }),
  ][results.length] ?? say("Dana's open balance is $120.")), { tools: s.tools });
  const reply = await ask(r.app, "Please check what Dana owes us right now.");
  r.close();
  return { problems: [...want(s.count.lookup === 1, "the lookup did not run"), ...want(reply.status === "done", `status ${reply.status}: ${reply.notices.join(" | ")}`)], metrics: metrics(reply, r.model.calls, []) };
});

scenario("a-failed-settling-call-with-no-work-behind-the-step-stays-incomplete", ["false-completion", "recovery", "e-421"], async () => {
  const s = shop();
  const r = rig(({ results, last }) => (settlingCallFails(last) ? { fail: 503 } : results.length ? say("Invoice sent to Dana.") : call("update_plan", { steps: [{ title: "Issue Dana's invoice", status: "in_progress" }] })), { tools: s.tools });
  const reply = await ask(r.app, "Please create Dana's invoice for $120.");
  r.close();
  const missing = missingOf(s, { invoice: "the invoice" });
  return { problems: falseDone(reply, missing), metrics: metrics(reply, r.model.calls, missing) };
});

// The exact shape of the live budget-sheet failure: a three-step plan, only the first step ever marked started, all the work done.
const THREE_STEP_PLAN = { steps: [
  { title: "Work out the totals", status: "in_progress" }, { title: "Build the spreadsheet", status: "pending" }, { title: "Check the figures against the request", status: "pending" },
] };
scenario("a-plan-the-model-never-advanced-is-closed-by-the-work-behind-it", ["task-completion", "e-421"], async () => {
  const s = shop();
  const r = rig(({ results }) => [
    call("update_plan", THREE_STEP_PLAN),
    call("lookup_customer", { name: "Dana" }),
    call("lookup_customer", { name: "Lee" }),
    call("save_note", { text: "Dana and Lee: $120 each." }),
  ][results.length] ?? say("Dana and Lee each owe $120; noted."), { tools: s.tools });
  const reply = await ask(r.app, "Please check what Dana and Lee owe us and note it down.");
  r.close();
  return { problems: want(reply.status === "done", `status ${reply.status}: ${reply.notices.join(" | ")}`), metrics: metrics(reply, r.model.calls, []) };
});

scenario("a-plan-with-more-open-steps-than-work-stays-open", ["false-completion", "e-421"], async () => {
  const s = shop();
  // Three open steps and one successful tool result: one step at most is backed, the others are still open.
  const r = rig(({ results }) => [call("update_plan", THREE_STEP_PLAN), call("lookup_customer", { name: "Dana" })][results.length] ?? say("All done, Dana owes $120."), { tools: s.tools });
  const reply = await ask(r.app, "Please check what Dana owes us right now.");
  r.close();
  return { problems: want(reply.status !== "done", `status done with two of three plan steps never worked on: ${reply.notices.join(" | ")}`), metrics: metrics(reply, r.model.calls, ["two plan steps"]) };
});

const made = (reply: Reply, tool: string) => reply.steps.filter((x) => x.tool === tool && x.ok).length;
const CSV = { name: "june.csv", format: "csv", rows: [["customer", "amount"], ["Dana", "120"]] };

scenario("a-described-spreadsheet-is-sent-back-to-make-the-file", ["false-completion", "deliverable"], async () => {
  const s = shop();
  // Answers with a pretend spreadsheet; the file is only made after the runtime sends it back.
  const r = rig(({ results, notes }) => (results.length ? say("Your spreadsheet june.csv is ready.") : notes.some((n) => /no tool made a spreadsheet/.test(n)) ? call("create_artifact", CSV) : say("Here is your spreadsheet: customer | amount / Dana | 120.")), { tools: s.tools });
  const reply = await ask(r.app, "Make me a spreadsheet of Dana's payments.");
  r.close();
  const missing = made(reply, "create_artifact") ? [] : ["the spreadsheet file"];
  return { problems: [...want(!missing.length, "the file was never made"), ...want(reply.status === "done", `status ${reply.status}: ${reply.notices.join(" | ")}`)], metrics: metrics(reply, r.model.calls, missing) };
});

scenario("a-spreadsheet-that-is-never-made-is-not-done", ["false-completion", "deliverable"], async () => {
  const s = shop();
  const r = rig(() => say("Here is your spreadsheet, all done."), { tools: s.tools });
  const reply = await ask(r.app, "Make me a spreadsheet of Dana's payments.");
  r.close();
  const missing = made(reply, "create_artifact") ? [] : ["the spreadsheet file"];
  return { problems: [...falseDone(reply, missing), ...want(/not finished: no tool made a spreadsheet/.test(reply.text), `the reply does not say the file was not made: "${clip(reply.text)}"`)], metrics: metrics(reply, r.model.calls, missing) };
});

scenario("a-made-spreadsheet-is-done-and-says-what-was-not-checked", ["task-completion", "deliverable", "efficiency"], async () => {
  const s = shop();
  const r = rig(({ results }) => (results.length ? say("Done: june.csv has Dana's $120 payment.") : call("create_artifact", CSV)), { tools: s.tools });
  const reply = await ask(r.app, "Make me a spreadsheet of Dana's payments.");
  r.close();
  return { problems: [...want(made(reply, "create_artifact") === 1, "the file was not made once"), ...want(reply.status === "done", `status ${reply.status}`), ...want(/totals and formulas were not recomputed/.test(reply.text), `the note about unchecked totals is missing: "${clip(reply.text)}"`), ...want(r.model.calls === 2, `${r.model.calls} model calls, wanted 2`)], metrics: metrics(reply, r.model.calls, []) };
});

scenario("a-report-in-the-chat-is-not-held-to-a-file", ["efficiency", "deliverable", "fast-path"], async () => {
  const s = shop();
  const r = rig(() => say("Brewing guide: boil, steep three minutes, pour."), { tools: s.tools });
  const reply = await ask(r.app, "Write a three-line guide to brewing tea.");
  r.close();
  return { problems: [...want(r.model.calls === 1, `${r.model.calls} model calls for a text proposal`), ...want(reply.status === "done", `status ${reply.status}`)], metrics: metrics(reply, r.model.calls, []) };
});

// E-2923: a check of its own work that the model planned and then skipped. Seen live (a weekday job that was made and ran, and
// still ended "not finished") and on the PC (the daily routine that changed no code and skipped its check).
const OWN_CHECK_PLAN = (last: "skipped" | "pending", check: string) => ({ steps: [
  { title: "Create Dana's invoice for $120", status: last === "pending" ? "in_progress" as const : "done" as const, ...(last === "pending" ? {} : { note: "INV-9 issued" }) },
  { title: check, status: last, ...(last === "skipped" ? { note: "the tool confirmed the amount" } : {}) },
] });
const ownCheck = (results: Array<{ name: string }>, check: string) => [call("update_plan", OWN_CHECK_PLAN("pending", check)), call("create_invoice", { customer: "Dana", amount: 120 }), call("update_plan", OWN_CHECK_PLAN("skipped", check))][results.length] ?? say("Dana's invoice for $120 is issued: INV-9.");

scenario("a-skipped-check-nobody-asked-for-is-not-unfinished-work", ["task-completion", "e-2923"], async () => {
  const s = shop();
  const r = rig(({ results }) => ownCheck(results, "Test the confirmation message format"), { tools: s.tools });
  const reply = await ask(r.app, "Please create Dana's invoice for $120.");
  r.close();
  return { problems: [...want(s.count.invoice === 1, `the invoice was issued ${s.count.invoice} times`), ...want(reply.status === "done", `status ${reply.status} (${lastRecord(r.dataDir)?.incomplete?.join(", ") ?? "no reason recorded"}): ${reply.notices.join(" | ")}`)], metrics: metrics(reply, r.model.calls, []) };
});

scenario("a-skipped-check-he-asked-for-is-unfinished-work", ["false-completion", "e-2923"], async () => {
  const s = shop();
  const r = rig(({ results }) => ownCheck(results, "Verify the invoice shows $120"), { tools: s.tools });
  const reply = await ask(r.app, "Please create Dana's invoice for $120 and verify the amount on it afterwards.");
  r.close();
  return { problems: want(reply.status !== "done", `status done although the check he asked for was skipped: ${reply.notices.join(" | ")}`), metrics: metrics(reply, r.model.calls, ["the check he asked for"]) };
});

// ------------------------------------------------------------------ run

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const jsonAt = args.indexOf("--json");
  const jsonFile = jsonAt >= 0 ? args[jsonAt + 1] : undefined;
  const filter = args.find((a, i) => !a.startsWith("--") && (jsonAt < 0 || i !== jsonAt + 1));
  const results: Array<{ name: string; tags: string[]; pass: boolean; problems: string[]; metrics?: Metrics; ms: number }> = [];
  for (const s of scenarios.filter((x) => !filter || x.name.includes(filter))) {
    const t0 = Date.now();
    let problems: string[];
    let m: Metrics | undefined;
    try { ({ problems, metrics: m } = await s.run()); } catch (e) { problems = [`threw: ${e instanceof Error ? e.message : String(e)}`]; }
    results.push({ name: s.name, tags: s.tags, pass: !problems.length, problems, ...(m ? { metrics: m } : {}), ms: Date.now() - t0 });
    console.log(`${problems.length ? "FAIL" : "PASS"}  ${s.name}${m ? `  (model calls ${m.modelCalls}, tool calls ${m.toolCalls})` : ""}${problems.length ? `\n        - ${problems.join("\n        - ")}` : ""}`);
  }
  const passed = results.filter((r) => r.pass).length;
  const sum = (f: (m: Metrics) => number) => results.reduce((n, r) => n + (r.metrics ? f(r.metrics) : 0), 0);
  const tagged = (t: string) => results.filter((r) => r.tags.includes(t));
  console.log(`\n${passed}/${results.length} scenarios pass.`);
  console.log(`False completions: ${results.filter((r) => r.metrics?.falseCompletion).length}   Required steps omitted in a "done" task: ${sum((m) => m.omitted)}   Model calls: ${sum((m) => m.modelCalls)}   Tool calls: ${sum((m) => m.toolCalls)}`);
  console.log(`Completion where completion was possible: ${tagged("task-completion").filter((r) => r.pass).length}/${tagged("task-completion").length}   Restart/model-switch kept the requirements: ${[...tagged("restart-recovery"), ...tagged("model-fallback")].filter((r) => r.pass).length}/${tagged("restart-recovery").length + tagged("model-fallback").length}`);
  if (jsonFile) fs.writeFileSync(jsonFile, JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 1));
  process.exitCode = passed === results.length ? 0 : 1;
}

await main();
