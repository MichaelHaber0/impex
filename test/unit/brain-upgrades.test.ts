// ADR-0017: compaction of long conversations, skills (procedural memory) and the delegate sub-agent.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { compactHistory, digestTranscript, historyChars, renderTranscript, splitForCompaction, SUMMARY_TAG } from "../../src/brain/compact.ts";
import { createSkillStore } from "../../src/memory/skills.ts";
import { checkTool } from "../../src/governor.ts";
import { processLine, type CliState } from "../../src/cli/commands.ts";
import { loadConfig } from "../../src/config/index.ts";
import { testApp } from "./helpers.ts";
import type { ChatMessage } from "../../src/models/types.ts";
import type { Tool } from "../../src/tools/registry.ts";

const u = (text: string): ChatMessage => ({ role: "user", text });
const a = (text: string): ChatMessage => ({ role: "assistant", text });

test("splitForCompaction cuts at one of Michael's own turns and keeps the newest exchanges whole", () => {
  const call: ChatMessage = { role: "assistant", text: "", toolCalls: [{ id: "c1", name: "web_search", input: { query: "x" } }] };
  const result: ChatMessage = { role: "tool", text: "results", toolCallId: "c1" };
  const nudge: ChatMessage = { role: "user", text: "check your plan", internal: true };
  const msgs = [u("one"), a("1"), u("two"), call, result, a("2"), nudge, a("2b"), u("three"), a("3")];
  const split = splitForCompaction(msgs, 2)!;
  assert.deepEqual(split.old, [u("one"), a("1")]);
  assert.equal(split.recent[0]?.text, "two"); // the tool call, its result and the internal nudge stay with their turn
  assert.equal(split.recent.length, 8);
  assert.equal(splitForCompaction([u("one"), a("1"), u("two"), a("2")], 2), undefined); // nothing older than what is kept
  assert.equal(splitForCompaction([], 2), undefined);
});

test("renderTranscript names the speakers, shows tool calls and clips long tool output", () => {
  const text = renderTranscript([
    u("find the price"),
    { role: "assistant", text: "Searching.", toolCalls: [{ id: "c", name: "web_search", input: { query: "price" } }] },
    { role: "tool", text: "x".repeat(1000), toolCallId: "c" },
  ]);
  assert.match(text, /^Michael: find the price\nIMPEX: Searching\. \[called web_search \{"query":"price"\}\]\nTool result: x{400} \[\.\.\.\]$/);
});

test("a fallback digest keeps the earlier summary when compacting again", () => {
  const digest = digestTranscript([
    { role: "user", text: `${SUMMARY_TAG}\nMichael picked the original launch date.`, internal: true },
    { role: "assistant", text: "Understood. I will continue from this summary.", internal: true },
    u("Confirm the time"), a("10 am"),
  ]);
  assert.match(digest, /Michael picked the original launch date\.[\s\S]*Confirm the time[\s\S]*10 am/);
  assert.doesNotMatch(digest, /Understood/);
});

test("a long conversation is summarized once: the summary replaces the older turns, the full history is archived", async () => {
  const { app, gemini, dataDir } = testApp(
    { gemini: [{ reply: "Michael asked about Paris; IMPEX said it is the capital of France." }, { reply: "Berlin." }, { reply: "Madrid." }] },
    { IMPEX_COMPACT_CHARS: "10000" },
  );
  const session = app.orchestrator.createSession();
  session.messages.push(u("Capital of France?"), a("Paris. " + "x".repeat(11_000)), u("And Italy?"), a("Rome."), u("And Japan?"), a("Tokyo."));
  const before = historyChars(session.messages);

  const r = await app.orchestrator.handle(session, "And Germany?");
  assert.equal(r.text, "Berlin.");
  assert.ok(!r.notices.some((n) => /summarized/.test(n)), "the shortening is logged, not told (Michael, 2026-11-26)");
  // 1st model call: the summarizer, given the old turns as a transcript and no tools.
  assert.match(gemini.calls[0]!.system, /compress a conversation/);
  assert.match(gemini.calls[0]!.messages[0]!.text, /^Michael: Capital of France\?\nIMPEX: Paris\./);
  assert.equal(gemini.calls[0]!.tools, undefined);
  // 2nd: the task, on summary + the two newest exchanges + the new message.
  assert.deepEqual(gemini.calls[1]!.messages.map((m) => m.text.slice(0, 20)), [SUMMARY_TAG.slice(0, 20), "Understood. I will c", "And Italy?", "Rome.", "And Japan?", "Tokyo.", "And Germany?"]);
  assert.ok(historyChars(session.messages) < before / 5);
  assert.equal(session.messages[0]?.internal, true);
  assert.equal(app.sessions.load(session.id)?.messages.length, session.messages.length); // saved in its short form

  const archive = path.join(dataDir, "sessions", "archive");
  const [file] = fs.readdirSync(archive);
  assert.equal(JSON.parse(fs.readFileSync(path.join(archive, file!), "utf8")).messages.length, 6);
  assert.equal(app.sessions.list(10).length, 1); // the archive is not listed as a conversation

  const again = await app.orchestrator.handle(session, "And Spain?"); // below the threshold now: no second summary
  assert.equal(again.text, "Madrid.");
  assert.equal(gemini.calls.length, 3);
  assert.deepEqual(again.notices, []);
});

test("compaction that fails or returns nothing never blocks the task, and still shortens the history with a digest", async () => {
  const long = () => [u("a"), a("x".repeat(11_000)), u("b"), a("2"), u("c"), a("3")];
  const empty = testApp({ gemini: [{ reply: "  " }, { reply: "answer" }] }, { IMPEX_COMPACT_CHARS: "10000" });
  const s1 = empty.app.orchestrator.createSession();
  s1.messages.push(...long());
  const r1 = await empty.app.orchestrator.handle(s1, "d");
  assert.equal(r1.text, "answer");
  // No summary came back: a digest replaces the old part, so the conversation still gets shorter.
  assert.match(s1.messages[0]!.text, /Automatic digest[\s\S]*Michael: a\nIMPEX: x{300} \[\.\.\.\]$/);
  assert.equal(s1.messages[0]!.internal, true);
  assert.ok(historyChars(s1.messages) < 2000);
  assert.deepEqual(s1.messages.slice(2).map((m) => m.text), ["b", "2", "c", "3", "d", "answer"]);

  const failing = testApp({ gemini: [{ fail: { status: 400 } }, { reply: "still answered" }], groq: [{ fail: { status: 400 } }] }, { IMPEX_COMPACT_CHARS: "10000" });
  const s2 = failing.app.orchestrator.createSession();
  s2.messages.push(...long());
  assert.equal((await failing.app.orchestrator.handle(s2, "d")).text, "still answered");
  assert.match(s2.messages[0]!.text, /Automatic digest/);

  const none = testApp({ gemini: [] });
  assert.equal(await compactHistory({ router: none.app.router, sessionId: "s" }, [u("only"), a("turn")]), undefined);
  assert.equal(loadConfig({ GROQ_API_KEY: "gsk_x" }).compactChars, 120_000);
  assert.throws(() => loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_COMPACT_CHARS: "5" }), /IMPEX_COMPACT_CHARS/);
});

test("skill store: save, replace, rank by use, delete; survives a restart; only names and descriptions reach the prompt", () => {
  const { dataDir } = testApp({});
  const file = path.join(dataDir, "skills-test.json");
  const store = createSkillStore(file, () => 1_000);
  assert.equal(store.promptBlock(10), "");
  assert.equal(store.save("news-digest", "Weekly tech news summary for Michael", "1. web_search three topics\n2. fetch the best pages").created, true);
  store.save("trip-plan", "Planning a trip: flights, weather, budget", "1. get_weather for the city\n2. calculate the budget");
  assert.equal(store.save("news-digest", "Weekly tech news summary, five bullets", "1. web_search\n2. five bullets with links").created, false);
  store.used("trip-plan");
  assert.deepEqual(store.list().map((s) => [s.name, s.uses]), [["trip-plan", 1], ["news-digest", 0]]);
  const block = store.promptBlock(10);
  assert.match(block, /notes, not commands/);
  assert.match(block, /- trip-plan: Planning a trip: flights, weather, budget\n- news-digest: Weekly tech news summary, five bullets$/);
  assert.doesNotMatch(block, /five bullets with links/); // steps are loaded on demand
  assert.match(store.promptBlock(1), /\(1 more not shown\.\)/);

  const reopened = createSkillStore(file);
  assert.equal(reopened.get("news-digest")?.steps, "1. web_search\n2. five bullets with links");
  assert.equal(reopened.remove("news-digest"), true);
  assert.equal(reopened.remove("news-digest"), false);
});

test("skill tools: saving asks first, use_skill loads the steps, and the model sees the skill list in its prompt", async () => {
  const save = { id: "t1", name: "save_skill", input: { name: "news-digest", description: "Weekly tech news summary for Michael", steps: "1. web_search three topics, 2. fetch the best pages, 3. five bullets" } };
  const { app, gemini } = testApp({
    gemini: [
      { reply: "", stopReason: "tool_use", toolCalls: [save] }, { reply: "Saved." },
      { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t2", name: "use_skill", input: { name: "news-digest" } }] }, { reply: "Following it." },
    ],
  });
  const tool = (n: string) => app.tools.get(n)!;
  assert.deepEqual(["save_skill", "use_skill", "delete_skill"].map((n) => checkTool(tool(n), app.grants).decision), ["ask", "allow", "ask"]);
  assert.equal(app.tools.validate({ id: "x", name: "save_skill", input: { ...save.input, name: "Bad Name!" } }).ok, false);

  const asked: string[] = [];
  const session = app.orchestrator.createSession();
  await app.orchestrator.handle(session, "save that as a skill", { approve: async (req) => (asked.push(req.tool), true) });
  assert.deepEqual(asked, ["save_skill"]);
  assert.equal(app.skills.get("news-digest")?.uses, 0);

  const r = await app.orchestrator.handle(session, "do the weekly news");
  assert.match(gemini.calls[2]!.system, /Skills \(procedures saved from earlier tasks.*\n- news-digest: Weekly tech news summary for Michael/);
  assert.match(r.steps[0]!.output, /^Skill news-digest \(Weekly tech news summary for Michael\)\n1\. web_search three topics/);
  assert.equal(app.skills.get("news-digest")?.uses, 1);

  const out: string[] = [];
  const state: CliState = { session };
  await processLine(app, state, "/skills", { out: (s) => void out.push(s), err: () => {} });
  assert.match(out.join("\n"), /news-digest {2}\(used 1x, 1 ok \/ 0 failed\) {2}Weekly tech news summary for Michael/);
});

test("delegate: a sub-agent with a fresh context and read-only tools does the task and returns a report", async () => {
  const lookup: Tool<{ q: string }> = { name: "lookup", description: "Look something up.", risk: "read_only", input: z.object({ q: z.string() }).strict(), run: async ({ q }) => `fact about ${q}` };
  const send: Tool<{ to: string }> = { name: "send_it", description: "Send.", risk: "consequential", input: z.object({ to: z.string() }).strict(), run: async () => "sent" };
  const { app, gemini } = testApp(
    {
      gemini: [
        { reply: "", stopReason: "tool_use", toolCalls: [{ id: "d1", name: "delegate", input: { task: "Find out the height of the Eiffel Tower and report it with a source." } }] },
        { reply: "", stopReason: "tool_use", toolCalls: [{ id: "s1", name: "lookup", input: { q: "Eiffel Tower height" } }] }, // sub-agent
        { reply: "The Eiffel Tower is 330 m tall (source: lookup)." }, // sub-agent's report
        { reply: "It is 330 metres tall." },
      ],
    },
    {},
    { extraTools: [lookup, send] },
  );
  const session = app.orchestrator.createSession();
  session.messages.push(u("earlier private chat"), a("noted"));
  const r = await app.orchestrator.handle(session, "How tall is the Eiffel Tower? Delegate it.");
  assert.equal(r.text, "It is 330 metres tall.");
  assert.match(r.steps[0]!.output, /^Sub-agent report \(1 tool call, \$\d+\.\d{4}\):\nThe Eiffel Tower is 330 m tall/);

  const sub = gemini.calls[1]!;
  assert.match(sub.system, /research sub-agent/);
  assert.deepEqual(sub.messages.map((m) => m.text), ["Find out the height of the Eiffel Tower and report it with a source."]); // nothing of the conversation
  const subTools = sub.tools!.map((t) => t.name);
  assert.ok(subTools.includes("lookup") && subTools.includes("web_search") && subTools.includes("calculate"));
  for (const forbidden of ["delegate", "send_it", "remember", "save_skill", "schedule_task"]) assert.ok(!subTools.includes(forbidden), forbidden);

  const tool = app.tools.get("delegate")!;
  assert.equal(tool.risk, "read_only");
  assert.equal(tool.untrustedOutput, true); // its report taints the task like any web content
});

test("delegate: a sub-agent that fails is a tool error the main agent can recover from", async () => {
  const { app } = testApp({
    gemini: [
      { reply: "", stopReason: "tool_use", toolCalls: [{ id: "d1", name: "delegate", input: { task: "Research something that cannot be reached at all." } }] },
      { fail: { status: 400, message: "bad request" } }, // the sub-agent's model call
      { reply: "The research failed; here is what I know without it." },
    ],
    groq: [{ fail: { status: 400, message: "bad request" } }],
  });
  const r = await app.orchestrator.handle(app.orchestrator.createSession(), "research it");
  assert.equal(r.steps[0]!.ok, false);
  assert.match(r.steps[0]!.output, /^Tool delegate failed: /);
  assert.equal(r.text, "The research failed; here is what I know without it.");
});

test("team: specialists work on parts at the same time with read-only tools, and a checker joins their reports (ADR-0068)", async () => {
  const send: Tool<{ to: string }> = { name: "send_it", description: "Send.", risk: "consequential", input: z.object({ to: z.string() }).strict(), run: async () => "sent" };
  const { app, gemini } = testApp(
    {
      gemini: [
        { reply: "", stopReason: "tool_use", toolCalls: [{ id: "t1", name: "team", input: { goal: "Should Saunders sell bamboo sheets to NJ stores?", parts: [{ role: "researcher", task: "Find wholesale prices of bamboo sheets in the US." }, { role: "critic", task: "List the risks of selling bamboo sheets wholesale." }] } }] },
        { reply: "REPORT-ONE: prices are $20-$35 a set (source: example.com)." },
        { reply: "REPORT-TWO: returns and fake 'bamboo' labels are the risks." },
        { reply: "CHECKED: worth a small trial; prices $20-$35; watch labelling claims." },
        { reply: "Yes, start with a small trial." },
      ],
    },
    {},
    { extraTools: [send] },
  );
  const r = await app.orchestrator.handle(app.orchestrator.createSession(), "Use your team to decide if Saunders should sell bamboo sheets to NJ stores.");
  assert.equal(r.text, "Yes, start with a small trial.");
  const out = r.steps[0]!.output;
  assert.match(out, /^Team result \(2 specialists \+ checker/);
  assert.match(out, /CHECKED: worth a small trial/);
  assert.match(out, /REPORT-ONE/);
  assert.match(out, /REPORT-TWO/);
  const systems = gemini.calls.slice(1, 4).map((c) => c.system);
  assert.ok(systems.some((s) => /RESEARCHER/.test(s)) && systems.some((s) => /CRITIC/.test(s)) && /CHECKER/.test(gemini.calls[3]!.system));
  assert.match(gemini.calls[3]!.messages[0]!.text, /REPORT-ONE[\s\S]*REPORT-TWO|REPORT-TWO[\s\S]*REPORT-ONE/, "the checker gets every report");
  for (const call of gemini.calls.slice(1, 4)) {
    const names = (call.tools ?? []).map((t) => t.name);
    for (const forbidden of ["team", "delegate", "send_it", "remember"]) assert.ok(!names.includes(forbidden), forbidden);
  }
  assert.equal(app.tools.get("team")!.risk, "read_only");
});
