// What a person reads when no model answered, what the talk keeps of it (E-1532), and the notes under a reply in plain words (E-1533).
// The models are pretend ones.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createChatHub } from "../../src/chat/hub.ts";
import { ModelError, plainFailure, ProviderFailure } from "../../src/models/errors.ts";
import type { AdapterRequest, AdapterResult } from "../../src/models/types.ts";
import { plainNotes } from "../../src/shared/plain-notes.ts";
import { testApp } from "./helpers.ts";

const ME = 1;
/** What a person must never be sent as an answer: error codes, provider lists, inner words. */
const INNER = /\bError\b|\b4\d\d\b|RATE_LIMIT|AUTH|\bTPM\b|All model providers|tool result|token limit|IMPEX_|artifact|receipt|empty reply/;
type Answer = string | ProviderFailure | ((req: AdapterRequest) => Promise<string>);
const LIMIT = () => new ProviderFailure("Rate limit reached for model on tokens per minute (TPM): Limit 8000, Used 7900, Requested 1200", { status: 429 });

/** A chat whose only provider answers with whatever `now.answer` holds at that moment. */
function chat(env: Record<string, string> = {}) {
  const ta = testApp({}, { IMPEX_MODEL_ORDER: "groq", ...env });
  const now: { answer: Answer } = { answer: "" };
  const calls: AdapterRequest[] = [];
  ta.groq.complete = async (req): Promise<AdapterResult> => {
    calls.push(req);
    const a = now.answer;
    if (a instanceof ProviderFailure) throw a;
    const text = typeof a === "string" ? a : await a(req);
    return { text, model: req.model.id, stopReason: "end", tokens: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0 }, native: [{ type: "text", text }] };
  };
  const sent: string[] = [];
  const hub = createChatHub<number>(ta.app, { name: "test", signal: new AbortController().signal, mapFile: path.join(ta.dataDir, "chat.json"), sendOne: async (_c, text) => void sent.push(text) });
  /** Sends a message while the models answer like this, and gives back what came for it. */
  const say = async (text: string, answer: Answer) => {
    now.answer = answer;
    calls.length = 0;
    const n = sent.length;
    hub.onMessage(ME, text);
    await hub.idle();
    return sent.slice(n).join("\n---\n");
  };
  /** What the model that answered last was shown of the talk. */
  const shown = () => calls.at(-1)!.messages.map((m) => m.text);
  return { ...ta, hub, sent, say, calls, shown, now };
}

test("every model at its limit: he reads that in plain words, not a list of providers and error codes", async () => {
  const { say } = chat();
  const reply = await say("what is the capital of peru", LIMIT());
  assert.match(reply, /^None of my models could answer that\. Every model is at its limit; the first is free again in about \d+ (?:seconds|minutes)\. Say "try again" then\.$/);
  assert.doesNotMatch(reply, INNER);
});

test("a failure that waiting does not fix is told as it is; one inside IMPEX on one line", () => {
  assert.equal(plainFailure(new ModelError("ALL_PROVIDERS_FAILED", "All model providers failed.")), 'None of my models could answer that. Say "try again" in a minute.');
  assert.equal(plainFailure(new ModelError("NO_PROVIDER", "No model provider is enabled.")), "No model provider is enabled.");
  assert.equal(plainFailure(new Error("ENOSPC: no space left on device\n    at write")), "Something went wrong on my side: ENOSPC: no space left on device");
});

for (const words of ["try again", "again", "ok try now", "retry pls", "tyr again"]) {
  test(`"${words}" after a request nobody answered goes on with that request`, async () => {
    const { say, shown, calls } = chat();
    await say("what is the capital of peru", LIMIT());
    assert.equal(await say(words, "Lima."), "Lima.");
    assert.ok(shown().includes("what is the capital of peru"), JSON.stringify(shown()));
    assert.match(shown().join("\n"), /No model could answer this/);
    assert.match(calls.at(-1)!.system, /Continuing: what is the capital of peru/);
  });
}

test("a message no model takes because of its length is not carried into the next ones, and he hears what helps", async () => {
  const { say, shown } = chat();
  const reply = await say("sum this up: " + "words and more words. ".repeat(400), new ProviderFailure("Request too large for model", { status: 413 }));
  assert.match(reply, /refused this request as too long.*Send it in smaller parts, or start a new conversation\.$/);
  assert.doesNotMatch(reply, INNER);
  assert.equal(await say("what is 2+2?", "4."), "4.");
  assert.deepEqual(shown(), ["what is 2+2?"]);
});

test("a new question after one that got no answer is a question of its own", async () => {
  const { say, calls } = chat();
  await say("what is the capital of peru", LIMIT());
  assert.equal(await say("and what is 3+3?", "6."), "6.");
  assert.doesNotMatch(calls.at(-1)!.system, /Continuing:/);
});

test("nothing but empty replies: he is told so in plain words, and 'try again' knows the request", async () => {
  const { say, shown } = chat();
  const reply = await say("what is the capital of peru", "");
  assert.equal(reply, 'None of my models gave me an answer to that. Say "try again" and I\'ll ask them once more.');
  assert.equal(await say("try again", "Lima."), "Lima.");
  assert.ok(shown().includes("what is the capital of peru"), JSON.stringify(shown()));
});

test("a request he stopped before its answer can still be picked up", async () => {
  const { hub, say, shown, now, sent } = chat();
  now.answer = (req) => new Promise((_r, reject) => req.signal.addEventListener("abort", () => reject(new ProviderFailure("Request was aborted.", { transport: "abort" })), { once: true }));
  hub.onMessage(ME, "write a haiku about rain");
  await new Promise((r) => setTimeout(r, 40));
  hub.onMessage(ME, "stop");
  await hub.idle();
  assert.ok(sent.includes("Stopped."), sent.join("|"));
  assert.equal(await say("actually go on", "Soft rain on the roof"), "Soft rain on the roof");
  assert.ok(shown().includes("write a haiku about rain"), JSON.stringify(shown()));
  assert.match(shown().join("\n"), /stopped this before/);
});

test("a run nobody waits for keeps nothing of a try that failed: it is tried again with the same words", async () => {
  const { app, now } = chat();
  now.answer = LIMIT();
  const s = app.orchestrator.createSession();
  await assert.rejects(app.orchestrator.handle(s, "Send me the weather for today.", { unattended: "schedule" }));
  assert.equal(s.messages.length, 0);
});

test("every note IMPEX writes about a task has plain words for a chat", () => {
  const source = fs.readFileSync(new URL("../../src/brain/agent.ts", import.meta.url), "utf8");
  const literal = (m: RegExpMatchArray) => (m[1] ?? m[2])!.replace(/\$\{describeOpen[^}]*\}/, "step 2 (pending), step 4 (in_progress)").replace(/\$\{[^`]*?\}(?=[^}]|$)/g, "Groq");
  const written = [
    ...source.matchAll(/notices\.push\((?:"([^"]+)"|`([^`]+)`)\)/g), // about the task and the model call
    ...source.matchAll(/^const \w*(?:_EVIDENCE|UNFETCHED) = (?:"([^"]+)")/gm), // why an answer was held back
    ...source.matchAll(/return "((?:The|A separate) source review [^"]+)"/g),
  ].map(literal);
  assert.ok(written.length >= 20, `${written.length} found`);
  for (const note of written) assert.doesNotMatch(plainNotes([note]), /token|IMPEX|\bmodel \(|evidence|requirement|tool result|artifact|\bplan\b|verification|outcome|receipt|source fetch|reply\./i, note);
});

test("the notes under a reply: worded once, the ones the reply already says left out, an unknown one kept", () => {
  assert.equal(plainNotes(["The claimed action has no matching successful tool result.", "Groq returned an empty reply."]), "");
  assert.equal(plainNotes(["Plan not finished: step 2 (pending), step 4 (in_progress).", "The weather service was slow."]), "! This is not finished yet: 2 steps are still open.\n! The weather service was slow.");
  assert.equal(plainNotes(["Reply cut off at the token limit (IMPEX_MAX_TOKENS)."]), '! That answer got too long and was cut off. Say "go on" for the rest.');
});

test("an answer held back for claiming what nobody did comes without IMPEX's inner words", async () => {
  const { say } = chat();
  const reply = await say("email dan@example.com that i am late", "I've sent the email to Dan.");
  assert.match(reply, /^That is not done: nothing was sent, saved or changed for this\./);
  assert.doesNotMatch(reply, INNER);
});

test("an order that nothing carried out, and a promise nothing will keep, are told once and in plain words (E-1877)", async () => {
  const { say } = chat();
  const order = await say("remind me on monday at 8 to call the dentist", "I'll remind you on Monday at 8.");
  assert.equal(order, "That is not done: no reminder is set. Say \"try again\" and I'll do it.");
  const promise = await say("i have an interview tomorrow", "Good luck! I'll check in with you tomorrow evening.");
  assert.equal(promise, "Good luck!\n\nNothing is set up to do that later. Say \"set it up\" and I will.");
});
