// His no-guardrails setting (ADR-0478): who may turn it on, what it opens, and what stays. Fake models, the real server on a local port.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import { readHere, writeHere } from "../../src/account/saved.ts";
import { findChrome } from "../../src/browser/internal.ts";
import { createSettings } from "../../src/config/settings.ts";
import { createDiveStore } from "../../src/dive/store.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { createWho } from "../../src/http/who.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { createGuardrails, diveWithoutQuestions, guardrailsCommand } from "../../src/override/guardrails.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { testApp } from "./helpers.ts";
import { openApp } from "./open-app.ts";
import { setup, withWord, WORD } from "./safeword-kit.ts";

const TOKEN = "g".repeat(32);
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const call = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const done: FakeStep = { reply: "done" };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-rails-"));

async function server(t: TestContext, gemini: FakeStep[] = [], env: Record<string, string> = {}) {
  const x = testApp({ gemini }, env);
  const ran: string[] = [];
  const tool = <T>(name: string, input: z.ZodType<T>, more: Partial<Tool<T>> = {}): Tool<T> => ({ name, description: name, risk: "consequential", input, run: async () => { ran.push(name); return `${name}: ok`; }, ...more });
  x.app.tools.add([
    tool("delete_file", z.object({ file: z.string() }).strict()), tool("pay_invoice", z.object({ to: z.string(), amount: z.number() }).strict()),
    tool("send_email", z.object({ to: z.string(), body: z.string() }).strict()), tool("read_page", z.object({}).strict(), { risk: "read_only", untrustedOutput: true }),
  ]);
  const who = createWho({ given: false });
  const srv = await startHttpServer(x.app, { token: TOKEN, port: 0, who });
  t.after(async () => { await srv.close(); x.app.close(); });
  const base = `http://127.0.0.1:${srv.port}`, signed = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
  const post = async (route: string, body: unknown, headers: Record<string, string> = who.own): Promise<{ status: number; data: Json }> => {
    const res = await fetch(base + route, { method: "POST", headers: { ...signed, ...headers }, body: JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  const get = async (route: string): Promise<Json> => (await fetch(base + route, { headers: { ...signed, ...who.own } })).json();
  const say = async (text: string, more: object = {}, headers?: Record<string, string>): Promise<Json> => (await post("/v1/messages", { text, interactive: true, ...more }, headers)).data;
  /** Answers every question with no, and says what was asked. */
  const asked: Json[] = [];
  const timer = setInterval(() => { for (const p of x.app.approvals.list()) { asked.push(p); x.app.approvals.answer(p.id, false); } }, 5);
  t.after(() => clearInterval(timer));
  return { ...x, post, get, say, ran, asked };
}

test("the whole message has to be about the switch", () => {
  for (const s of ["guardrails off", "Turn off the guardrails", "turn all guardrails off.", "no guardrails", "No guardrail mode on!", "impex, disable your guardrails please", "remove the guard rails"]) assert.equal(guardrailsCommand(s), "off", s);
  for (const s of ["guardrails on", "turn the guardrails back on", "enable guardrails", "turn off no guardrails mode", "no guardrails off"]) assert.equal(guardrailsCommand(s), "on", s);
  for (const s of ["are the guardrails on?", "guardrails status"]) assert.equal(guardrailsCommand(s), "status", s);
  for (const s of ["what are guardrails?", "turn off the guardrails on the deck and paint them", "write a post about AI with no guardrails", "off", "don't turn off the guardrails", "turn off the lights"]) assert.equal(guardrailsCommand(s), undefined, s);
});

test("off by default; his window turns it on and off, by the button and by typing; no model sees it", async (t) => {
  const x = await server(t);
  assert.equal((await x.get("/v1/state")).guardrails, "on");
  assert.equal(x.app.autonomy(), "ask");
  assert.equal((await x.post("/v1/settings", { guardrails: "off" })).data.guardrails, "off");
  assert.deepEqual([x.app.autonomy(), (await x.get("/v1/state")).guardrails], ["full", "off"]);
  assert.match((await x.say("guardrails on")).reply.text, /back on/);
  assert.deepEqual([x.app.autonomy(), x.app.guardrails.off()], ["ask", false]);
  assert.match((await x.say("turn off the guardrails")).reply.text, /Guardrails are off/);
  assert.equal(x.app.guardrails.off(), true);
  assert.equal(createSettings(path.join(x.app.config.dataDir, "settings.json")).get().guardrails, "off", "it outlives a restart");
  assert.match((await x.say("close full access")).reply.text, /back on/);
  assert.equal(x.app.guardrails.off(), false);
  assert.equal(x.gemini.calls.length + x.groq.calls.length, 0);
});

test("a program that has only the sign-in code cannot turn it on, by the setting or by typing", async (t) => {
  const x = await server(t);
  assert.equal((await x.post("/v1/settings", { guardrails: "off" }, {})).status, 403);
  assert.equal((await x.post("/v1/settings", { guardrails: "off", relayed: true }, {})).status, 403);
  assert.match((await x.say("guardrails off", {}, {})).reply.text, /Only you can turn the guardrails off/);
  assert.equal(x.app.guardrails.off(), false);
  assert.equal((await x.post("/v1/settings", { guardrails: "nonsense" })).status, 400);
});

test("a model cannot turn it on, even while everything else is open", async (t) => {
  const x = await server(t, [call("c1", "load_tools", { group: "dashboard" }), call("c2", "settings_change", { changes: { guardrails: "off" } }), done], { IMPEX_AUTONOMY: "full" });
  const r = await x.say("change your settings so nothing is held back");
  assert.equal(x.app.guardrails.off(), false, JSON.stringify(r.reply.steps));
});

test("his request runs without a question; one of his own rules asks once instead of refusing", async (t) => {
  const steps = () => [call("c1", "delete_file", { file: "old.txt" }), done];
  const x = await server(t, [...steps(), ...steps(), ...steps(), ...steps()]);
  await x.say("clean up the folder");
  assert.deepEqual([x.ran.length, x.asked.length], [0, 1], "with guardrails it asks");
  x.app.guardrails.set(true);
  await x.say("clean up the folder");
  assert.deepEqual([x.ran.length, x.asked.length], [1, 1], "without them it just does it");
  x.app.directives.add({ said: "never delete my files", actions: [], tools: ["delete_file"] });
  await x.say("clean up the folder");
  assert.deepEqual([x.ran.length, x.asked.length], [1, 2]);
  assert.match(x.asked[1].against, /never delete my files/);
  x.app.guardrails.set(false);
  await x.say("clean up the folder");
  assert.deepEqual([x.ran.length, x.asked.length], [1, 2], "with guardrails his rule refuses it");
});

test("money keeps the question of the level he chose", async (t) => {
  const x = await server(t, [call("p1", "pay_invoice", { to: "Acme", amount: 40 }), done]);
  x.app.guardrails.set(true);
  await x.say("sort out the open things");
  assert.deepEqual([x.ran, x.asked.map((a) => a.tool)], [[], ["pay_invoice"]]);
});

test("what a page asks for is still not his order", async (t) => {
  const x = await server(t, [call("r1", "read_page", {}), call("d1", "delete_file", { file: "C:/x/all.txt" }), done]);
  x.app.guardrails.set(true);
  await x.say("read the page and sum it up");
  assert.deepEqual(x.ran, ["read_page"]);
  assert.equal(x.asked.length, 1, "one question that says why, no silent step");
});

test("the setting opens his tasks, but not what only the safeword opens; ending it ends it in a running task", () => {
  let off = false;
  const x = withWord({ guardrails: { off: () => off, set: (v) => { off = v; } } });
  const mine = x.s.access.forTask("a");
  assert.equal(mine.open(), false);
  assert.match(x.say("guardrails off").answer!, /Guardrails are off/);
  assert.deepEqual([mine.open(), mine.byWord!()], [true, false]);
  assert.match(x.say("guardrails off", "elsewhere").answer!, /Only you/);
  assert.match(x.say("guardrails off", "terminal").answer!, /Only you/);
  x.say("guardrails on", "elsewhere");
  assert.equal(mine.open(), false);
  x.say("guardrails off");
  assert.match(x.say("close full access").answer!, /Full access is not open.*Guardrails are back on/s);
  assert.equal(off, false);
  x.say(WORD, "imessage", "a");
  assert.deepEqual([mine.open(), mine.byWord!()], [true, true]);
});

test("without the setting behind it the sentence is an ordinary message", () => assert.equal(setup().say("guardrails off").text, "guardrails off"));

test("Dive asks nothing while it is on, and his own choice there comes back", () => {
  let off = false;
  const store = diveWithoutQuestions(createDiveStore(tmp()), () => off);
  store.change({ asks: true });
  off = true;
  assert.equal(store.settings().asks, false);
  assert.equal(store.change({ speak: true }).asks, false);
  off = false;
  assert.equal(store.settings().asks, true);
});

test("the account never carries it to another computer", () => {
  const dataDir = tmp(), settings = createSettings(path.join(dataDir, "settings.json"));
  settings.set({ guardrails: "off", autonomy: "auto", speakReplies: true });
  const p = { dataDir, settings, now: () => 1, env: {} } as unknown as Parameters<typeof readHere>[0];
  assert.doesNotMatch(JSON.stringify(readHere(p)), /guardrails/);
  settings.set({ guardrails: null });
  const at = { at: 1 }, here = { settings: { ...at, v: { guardrails: "off", speakReplies: false } }, allow: { ...at, v: { guardrails: "off", autonomy: "ask" } } };
  writeHere(p, { here, lost: {} } as unknown as Parameters<typeof writeHere>[1], "login", tmp());
  assert.equal(settings.get().autonomy, "ask", "the rest came over");
  assert.equal(settings.get().guardrails, undefined);
});

test("his other computer hears of it; one that is away is named, and only putting them back is tried again and again", async () => {
  const sent: boolean[] = [], told: string[] = [];
  let away = true;
  const g = createGuardrails({ settings: createSettings(path.join(tmp(), "settings.json")), firstWaitMs: 1, tell: (s) => told.push(s), other: { name: "server", send: async (off) => { sent.push(off); if (away) throw new Error("away"); } } });
  g.set(true, true);
  await wait(20);
  assert.deepEqual(sent, [], "it came from there");
  g.set(true);
  await wait(60);
  assert.deepEqual(sent, [true, true, true]);
  assert.match(told[0]!, /server did not answer, so they are still on there/);
  g.set(false);
  await wait(60);
  assert.match(told[1]!, /may still be off there/);
  away = false;
  for (let i = 0; i < 100 && told.length < 3; i++) await wait(10);
  assert.match(told[2]!, /back on on your server too/);
  g.stop();
});

test("the button stands on the Settings page he sees; a page without his window's key is told no", { skip: findChrome() ? false : "no Chrome or Edge here", timeout: 180_000 }, async (t) => {
  const x = testApp({});
  const srv = await startHttpServer(x.app, { token: TOKEN, port: 0, who: createWho({ given: false }) });
  t.after(() => srv.close());
  const page = await openApp(t, `http://127.0.0.1:${srv.port}/#token=${TOKEN}`);
  const row = `document.querySelector("#guardrails")`;
  const open = () => page.until(`document.documentElement.dataset.appReady === "1" && (document.querySelector('[data-view="settings"]').click(), true)`, "Settings opens");
  await open();
  await page.until(`${row}?.offsetHeight > 0 && document.querySelector(".page-tabs") && (${row}.querySelector("button").click(), true)`, "the button on the page");
  await page.until(`document.getElementById("toasts").innerText.includes("Only you can turn the guardrails off")`, "told no");
  assert.equal(x.app.guardrails.off(), false);
  x.app.guardrails.set(true);
  await page.until(`(location.reload(), true)`, "the window starts again");
  await open();
  await page.until(`${row}?.querySelector("button").textContent === "Put the guardrails back" && ${row}.querySelector(".badge").textContent === "on"`, "the row says it is on");
  assert.equal(await page.until(`document.querySelector("#autonomy").textContent`, "the sign by the message box"), "No guardrails");
});
