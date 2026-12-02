// New instructions while a task runs (ADR-0095): a message sent to a busy conversation joins the running task.
import { test } from "node:test";
import assert from "node:assert/strict";
import { startHttpServer } from "../../src/http/server.ts";
import { STEER_PREFIX } from "../../src/orchestrator.ts";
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

test("steering a conversation that is not working says so, and asks for a session and text", async (t) => {
  const { post } = await server([], t);
  assert.deepEqual((await post("/v1/steer", { session: "nope", text: "hi" })).data, { steered: false });
  assert.equal((await post("/v1/steer", { session: "x" })).status, 400);
});
