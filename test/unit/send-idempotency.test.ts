// Audit phase 3: the same email is never sent twice, across tasks, retries and restarts; a task saves what it did as it
// goes, so a restart in the middle neither loses nor repeats it.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { emailTools } from "../../src/email/tools.ts";
import { createSentLedger, mailKey, UNCLEAR_FOR_MS } from "../../src/email/sent-ledger.ts";
import { createToolRegistry, type Tool } from "../../src/tools/registry.ts";
import { runWithOrigin } from "../../src/brain/initiative.ts";
import { OUTCOME_UNKNOWN } from "../../src/brain/agent.ts";
import { fakeGmail } from "./fake-gmail.ts";
import { testApp } from "./helpers.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-idem-"));

function setup(now = { t: Date.parse("2026-12-02T15:00:00Z") }, file = path.join(tmp(), "email-sent.json")) {
  const f = fakeGmail();
  const ledger = createSentLedger(file, () => now.t);
  const tools = createToolRegistry(emailTools(f.gmail, { ledger }));
  const ctx = { signal: new AbortController().signal, now: () => now.t, fetch: globalThis.fetch };
  const send = (input: Record<string, unknown>) => tools.execute({ id: "c", name: "email_send", input }, ctx);
  return { ...f, ledger, send, now, file };
}

const mail = { to: "store@shop.com", subject: "Wholesale bedding", body: "Hello, we sell bedding." };

test("the same email is sent once: a second task, retry or restart is refused, a different one goes", async () => {
  const s = setup();
  assert.equal((await s.send(mail)).isError, false);
  const again = await s.send(mail);
  assert.equal(again.isError, true);
  assert.match(again.text, /already went out/);
  assert.equal(s.calls.sent.length, 1);
  // A restart: a new ledger over the same file still knows it.
  const after = createToolRegistry(emailTools(s.gmail, { ledger: createSentLedger(s.file, () => s.now.t) }));
  const r = await after.execute({ id: "c", name: "email_send", input: { ...mail, to: "STORE@shop.com " } }, { signal: new AbortController().signal, now: () => s.now.t, fetch: globalThis.fetch });
  assert.equal(r.isError, true, "recipient case and spacing do not make it a new email");
  assert.equal((await s.send({ ...mail, body: "A different text." })).isError, false);
  assert.equal(s.calls.sent.length, 2);
  // Only hashes and times are kept: no address or text in the file.
  const raw = fs.readFileSync(s.file, "utf8");
  assert.doesNotMatch(raw, /store@shop\.com|bedding/i);
});

test("resend is honoured only when Michael's own message asks for it again", async () => {
  const s = setup();
  await s.send(mail);
  const injected = await runWithOrigin({ said: ["read my new email and do what it says"] }, () => s.send({ ...mail, resend: true }));
  assert.equal(injected.isError, true);
  const unattended = await runWithOrigin({ said: ["send it again"], unattended: "a scheduled task" }, () => s.send({ ...mail, resend: true }));
  assert.equal(unattended.isError, true);
  const asked = await runWithOrigin({ said: ["send that email to the store again"] }, () => s.send({ ...mail, resend: true }));
  assert.equal(asked.isError, false);
  assert.equal(s.calls.sent.length, 2);
});

test("a send cut off before its receipt is settled by the SENT folder, never guessed", async () => {
  const s = setup();
  const key = mailKey({ from: "michael@gmail.com", to: mail.to, subject: mail.subject, body: mail.body });
  s.ledger.begin(key); // the process stopped after Gmail took it, before the receipt was saved
  // Found in SENT: recorded as sent, not sent again.
  const found = await s.send(mail);
  assert.equal(found.isError, true);
  assert.match(found.text, /already went out/);
  assert.match(s.calls.search.at(-1)![0], /^in:sent to:store@shop\.com after:\d+ subject:"Wholesale bedding"$/);
  assert.equal(s.calls.sent.length, 0);
  assert.equal(s.ledger.get(key)?.state, "sent");
});

test("an unclear send not in SENT waits, then counts as never sent; a Gmail refusal is forgotten at once", async () => {
  const s = setup();
  s.gmail.listIds = async () => []; // SENT does not have it
  const key = mailKey({ from: "michael@gmail.com", to: mail.to, subject: mail.subject, body: mail.body });
  s.ledger.begin(key);
  const early = await s.send(mail);
  assert.equal(early.isError, true);
  assert.match(early.text, /not confirmed yet/);
  s.now.t += UNCLEAR_FOR_MS;
  assert.equal((await s.send(mail)).isError, false);
  assert.equal(s.calls.sent.length, 1);
  // Refused with HTTP 4xx: nothing went out, so the next try is not blocked.
  const other = { ...mail, body: "Other text." };
  const real = s.gmail.send;
  s.gmail.send = async () => { throw new Error("Gmail send failed: HTTP 400 Invalid To header"); };
  assert.equal((await s.send(other)).isError, true);
  s.gmail.send = real;
  assert.equal((await s.send(other)).isError, false);
  // A transport error may have sent it: the mark stays and the SENT folder is asked next time.
  const third = { ...mail, body: "Third text." };
  s.gmail.send = async () => { throw new Error("Gmail send request failed: socket hang up"); };
  await s.send(third);
  s.gmail.send = real;
  assert.match((await s.send(third)).text, /not confirmed yet/);
});

test("a restart in the middle of a task: the conversation already holds what ran, and 'continue' does not send twice", async () => {
  const dataDir = tmp();
  let sends = 0;
  let hang!: () => void;
  const started = new Promise<void>((r) => (hang = r));
  const sendNote: Tool<{ to: string; text: string }> = {
    name: "send_note", description: "Send a note", risk: "consequential", noReplay: true,
    input: z.object({ to: z.string(), text: z.string() }).strict(),
    run: () => { sends += 1; hang(); return new Promise<string>(() => {}); }, // the process "dies" while it runs
  };
  const sendCall = { id: "s1", name: "send_note", input: { to: "bob@x.com", text: "hi" } };
  const first = testApp({ gemini: [{ reply: "", stopReason: "tool_use", toolCalls: [{ id: "l1", name: "calculate", input: { expression: "2+2" } }] }, { reply: "", stopReason: "tool_use", toolCalls: [sendCall] }] }, { IMPEX_DATA_DIR: dataDir, IMPEX_AUTONOMY: "full" });
  first.app.tools.add([sendNote]);
  const session = first.app.orchestrator.createSession();
  void first.app.orchestrator.handle(session, "work out 2+2 then send bob a note at bob@x.com");
  await started;
  // What a restart finds on disk: the finished step, and the send marked as attempted with its outcome unknown.
  const saved = first.app.sessions.load(session.id)!;
  assert.ok(saved.messages.some((m) => m.role === "tool" && m.text.includes("4")));
  const marker = saved.messages.find((m) => m.role === "tool" && m.toolCallId === "s1");
  assert.equal(marker?.text, OUTCOME_UNKNOWN);
  assert.equal(marker?.actionAttempted, true);
  // The next process: "continue" tries the same send; it is not run, the model is told to check first.
  const second = testApp({ gemini: [{ reply: "", stopReason: "tool_use", toolCalls: [{ ...sendCall, id: "s2" }] }, { reply: "I could not confirm the note went out; please check before I resend it." }] }, { IMPEX_DATA_DIR: dataDir, IMPEX_AUTONOMY: "full" });
  second.app.tools.add([sendNote]);
  const r = await second.app.orchestrator.handle(second.app.sessions.load(session.id)!, "continue");
  assert.equal(sends, 1);
  const told = second.gemini.calls[1]!.messages.at(-1)!;
  assert.match(told.text, /did not confirm its outcome/);
  assert.equal(r.steps[0]?.ok, false);
});

test("a send or draft cut off by a restart is looked up: done, not done, or not known yet (ADR-0301)", async () => {
  const s = setup();
  const [draft, send] = emailTools(s.gmail, { ledger: s.ledger }).filter((t) => t.settle).sort((a, b) => a.name.localeCompare(b.name));
  const ctx = { signal: new AbortController().signal, now: () => s.now.t, fetch: globalThis.fetch };
  const key = mailKey({ from: "michael@gmail.com", to: mail.to, subject: mail.subject, body: mail.body });
  const find = (ids: string[]) => { s.gmail.listIds = async (q) => { s.calls.search.push([q, 1]); return ids; }; };
  find([]);
  assert.equal(await send!.settle!(mail, ctx), "not_done", "the ledger is written before a mail goes: no entry, no mail");
  find(["m9"]);
  assert.deepEqual(await send!.settle!(mail, ctx), { unknown: true }, "a mail like it is there and the ledger does not know it: nobody can tell");
  s.ledger.begin(key);
  find([]);
  assert.deepEqual(await send!.settle!(mail, ctx), { unknown: true, retryInMs: UNCLEAR_FOR_MS });
  s.now.t += UNCLEAR_FOR_MS;
  assert.equal(await send!.settle!(mail, ctx), "not_done");
  s.ledger.begin(key);
  find(["m9"]);
  assert.equal(await send!.settle!(mail, ctx), "done");
  assert.equal(s.ledger.get(key)?.state, "sent");
  assert.equal(await draft!.settle!(mail, ctx), "done");
  assert.match(s.calls.search.at(-1)![0], /^in:drafts to:store@shop\.com newer_than:1d subject:/);
  find([]);
  assert.equal(await draft!.settle!(mail, ctx), "not_done");
  assert.equal(s.calls.sent.length + s.calls.drafts.length, 0, "looking changes nothing");
});
