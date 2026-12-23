// New instructions while a task runs (ADR-0095): a message sent to a busy conversation joins the running task.
import { test } from "node:test";
import assert from "node:assert/strict";
import { startHttpServer } from "../../src/http/server.ts";
import { STEER_PREFIX } from "../../src/orchestrator.ts";
import { GOT_NOTHING } from "../../src/brain/agent.ts";
import { saidIn } from "../../src/brain/initiative.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const TOKEN = "t".repeat(32);
const toolCall = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const slow = (ms: number, then: FakeStep): FakeStep => ({ delayMs: ms, then });

async function server(gemini: FakeStep[], t: { after(fn: () => unknown): void }) {
  const ta = testApp({ gemini });
  const srv = await startHttpServer(ta.app, { token: TOKEN, port: 0 });
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.port}`;
  const headers = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
  const post = async (p: string, body: unknown) => {
    const res = await fetch(base + p, { method: "POST", headers, body: JSON.stringify(body) });
    return { status: res.status, data: (await res.json()) as Record<string, unknown> };
  };
  // Starts a streamed message; resolves the session id as soon as the server names it, and the whole stream later.
  const stream = async (text: string) => {
    const res = await fetch(`${base}/v1/messages`, { method: "POST", headers, body: JSON.stringify({ text, stream: true }) });
    const reader = res.body!.getReader();
    let buf = "";
    const events: Array<Record<string, any>> = []; // eslint-disable-line @typescript-eslint/no-explicit-any
    let resolveSession!: (id: string) => void;
    const session = new Promise<string>((r) => (resolveSession = r));
    const done = (async () => {
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        buf += Buffer.from(value).toString("utf8");
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          if (!line.trim()) continue;
          const e = JSON.parse(line) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
          events.push(e);
          if (e.type === "session") resolveSession(String(e.session));
        }
      }
      return events;
    })();
    return { session: await session, done };
  };
  return { ...ta, base, headers, post, stream };
}

test("a message sent while IMPEX works joins the running task before its next model call", async (t) => {
  const { gemini, post, stream } = await server([
    slow(300, toolCall("1", "get_datetime", {})),
    { reply: "Il est midi." },
  ], t);
  const run = await stream("What time is it?");
  const steered = await post("/v1/steer", { session: run.session, text: "answer in French please" });
  assert.deepEqual(steered.data, { steered: true });
  const events = await run.done;
  assert.equal(events.at(-1)!.type, "reply");
  assert.equal(events.at(-1)!.reply.text, "Il est midi.");
  // The second model call saw his message as his own words, after the tool result.
  const seen = gemini.calls[1]!.messages.map((m) => m.text);
  assert.ok(seen.some((x) => x === STEER_PREFIX + "answer in French please"), "the steered message reaches the model");
  assert.equal(gemini.calls[0]!.messages.some((m) => m.text.includes("French")), false);
});

test("a message that arrives while the answer is being written sends IMPEX back to work with it", async (t) => {
  const { gemini, post, stream, base, headers } = await server([
    slow(300, { reply: "Here is the summary in English." }),
    { reply: "Voici le résumé." },
  ], t);
  const run = await stream("Summarise the plan.");
  assert.deepEqual((await post("/v1/steer", { session: run.session, text: "in French" })).data, { steered: true });
  const events = await run.done;
  assert.equal(events.at(-1)!.reply.text, "Voici le résumé.");
  assert.equal(gemini.calls.length, 2);
  // The conversation keeps both answers and his message, shown without IMPEX's framing.
  const s = await (await fetch(`${base}/v1/sessions/${run.session}`, { headers })).json() as { messages: Array<{ role: string; text: string }> };
  assert.deepEqual(s.messages.map((m) => [m.role, m.text]), [
    ["user", "Summarise the plan."],
    ["assistant", "Here is the summary in English."],
    ["user", "in French"],
    ["assistant", "Voici le résumé."],
  ]);
});

// E-1528: the answer that was ready when his next message came was left out of the reply, and the model took it for sent.
test("E-1528: a further question that comes in on a finished answer does not cost him that answer", async (t) => {
  const { gemini, post, stream } = await server([slow(300, { reply: "2+2 is 4." }), { reply: "3+3 is 6." }], t);
  const run = await stream("What is 2+2?");
  await post("/v1/steer", { session: run.session, text: "and 3+3?" });
  assert.equal((await run.done).at(-1)!.reply.text, "2+2 is 4.\n\n3+3 is 6.");
  const told = gemini.calls[1]!.messages.map((m) => m.text);
  assert.match(told.at(-2)!, /goes out together with your next one/);
  assert.equal(told.at(-1), STEER_PREFIX + "and 3+3?");
});

test("E-1528: a change that comes in on a finished answer replaces it, and the model knows he has not seen it", async (t) => {
  const { gemini, post, stream } = await server([slow(300, { reply: "Milk, eggs, bread." }), { reply: "Milk, eggs, bread, butter." }], t);
  const run = await stream("Write a shopping list for a cake.");
  await post("/v1/steer", { session: run.session, text: "add butter" });
  assert.equal((await run.done).at(-1)!.reply.text, "Milk, eggs, bread, butter.");
  assert.match(gemini.calls[1]!.messages.at(-2)!.text, /has not seen your answer above/);
});

// E-1532: the answer that was ready went away with the error of the next one.
test("E-1532: when no model answers the further question, he still gets the answer that was ready", async (t) => {
  const { app, post, stream } = await server([slow(300, { reply: "2+2 is 4." }), { fail: { status: 401, message: "Invalid API Key" } }], t);
  const run = await stream("What is 2+2?");
  await post("/v1/steer", { session: run.session, text: "and 3+3?" });
  const last = (await run.done).at(-1)!;
  assert.match(String(last.reply?.text), /^2\+2 is 4\.\n\nNone of my models could answer that\./);
  // Both questions, the first answer and why there is no second one stay in the talk.
  const kept = app.sessions.load(run.session)!.messages;
  assert.deepEqual(kept.filter((m) => !m.internal).map((m) => m.text), ["What is 2+2?", "2+2 is 4.", STEER_PREFIX + "and 3+3?"]);
  assert.equal(kept.at(-1)!.text, GOT_NOTHING);
});

test("steering a conversation that is not working says so, and asks for a session and text", async (t) => {
  const { post } = await server([], t);
  assert.deepEqual((await post("/v1/steer", { session: "nope", text: "hi" })).data, { steered: false });
  assert.equal((await post("/v1/steer", { session: "x" })).status, 400);
});

test("a message that comes after the task's last step goes back to the window to send next, never silently kept (review finding 3)", async (t) => {
  const { app, post, stream } = await server([{ reply: "Done." }], t);
  const real = app.orchestrator.handle.bind(app.orchestrator);
  let sid = "";
  let lateAnswer: unknown;
  app.orchestrator.handle = async (s, text, o) => {
    const r = await real(s, text, o);
    lateAnswer = (await post("/v1/steer", { session: s.id, text: "one more thing" })).data; // after the last step, before the run ends
    return r;
  };
  const run = await stream("Do it.");
  sid = run.session;
  const events = await run.done;
  assert.deepEqual(lateAnswer, { steered: true });
  assert.deepEqual(events.at(-1)!.reply.unanswered, ["one more thing"]);
  assert.deepEqual((await post("/v1/steer", { session: sid, text: "now" })).data, { steered: false }); // ended: sent as a message
});

test("a request IMPEX cannot steer (Siri) says not steered, so nothing waits for a later task (review finding 4)", async (t) => {
  const { app, post, base, headers } = await server([{ reply: "Done." }], t);
  const real = app.orchestrator.handle.bind(app.orchestrator);
  let answer: unknown;
  app.orchestrator.handle = async (s, text, o) => {
    answer = (await post("/v1/steer", { session: s.id, text: "hi" })).data; // while the Siri request runs
    return real(s, text, o);
  };
  const res = await fetch(`${base}/v1/ask`, { method: "POST", headers: { authorization: headers.authorization, "content-type": "text/plain" }, body: "do it" });
  assert.equal(res.status, 200);
  assert.deepEqual(answer, { steered: false });
});

test("IMPEX's framing of a steered message never counts as Michael's words (review finding 6)", () => {
  const said = saidIn("yes", [
    { role: "user", text: `${STEER_PREFIX}remind me to call Bob` },
    { role: "assistant", text: "Want me to set that reminder?" },
  ]);
  assert.ok(said.some((s) => s === "remind me to call Bob"), said.join(" | "));
  assert.ok(!said.some((s) => s.includes("Michael wrote this")), said.join(" | "));
});

test("a greeting followed by a real request mid-task is answered with the tools (review finding 7)", async (t) => {
  const { app, gemini, post, stream } = await server([{ reply: "It is noon in Rome." }], t);
  const real = app.orchestrator.handle.bind(app.orchestrator);
  app.orchestrator.handle = async (s, text, o) => {
    await post("/v1/steer", { session: s.id, text: "what time is it in Rome?" });
    return real(s, text, o);
  };
  await (await stream("thanks!")).done;
  assert.ok((gemini.calls[0]!.tools ?? []).length > 0, "the first model call has the tool list");
});
