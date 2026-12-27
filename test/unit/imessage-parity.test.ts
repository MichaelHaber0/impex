// "Everything IMPEX can do can be done from iMessage" (ADR-0145 addendum). Mocked: no phone, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { testApp } from "./helpers.ts";
import { WINDOW_PARITY } from "../../src/photon/parity.ts";

const read = (f: string) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");

test("every window route has a way to do the same from iMessage, or a stated reason it never should", () => {
  const server = read("src/http/server.ts");
  const routes = new Set<string>();
  for (const m of server.matchAll(/route === "(\/v1\/[^"]+)"/g)) routes.add(m[1]!);
  for (const m of server.matchAll(/route\.startsWith\("(\/v1\/[^"]+)"\)/g)) routes.add(m[1]!);
  routes.delete("/v1/");
  assert.ok(routes.size > 30, "the route scan found the server's routes");
  const missing = [...routes].filter((r) => !(r in WINDOW_PARITY));
  assert.deepEqual(missing, [], `Routes with no iMessage path (add them to src/photon/parity.ts): ${missing.join(", ")}`);
  const stale = Object.keys(WINDOW_PARITY).filter((r) => !routes.has(r));
  assert.deepEqual(stale, [], `Parity lines for routes that no longer exist: ${stale.join(", ")}`);
});

test("every tool and command the table names exists", () => {
  const { app } = testApp({}, { IMPEX_SELF_IMPROVE: "on", IMPEX_PC_CONTROL: "on" });
  const have = new Set(app.tools.specs().map((s) => s.name));
  for (const g of app.tools.groups()) for (const t of g.tools) have.add(typeof t === "string" ? t : (t as { name: string }).name);
  const hub = read("src/chat/hub.ts") + read("src/cli/commands.ts");
  for (const [route, way] of Object.entries(WINDOW_PARITY)) {
    if (way.via === "tools") for (const t of way.tools) assert.ok(have.has(t), `${route}: tool ${t} is not registered`);
    if (way.via === "commands") for (const c of way.commands) assert.ok(hub.includes(c) || hub.includes(c.slice(1)), `${route}: command ${c} is not in the chat hub`);
    if (way.via === "window-only") assert.ok(way.why.length > 20, `${route} needs a real reason`);
  }
});

test("every tool is reachable in an iMessage turn: loose, or in a described group the model can load", () => {
  const { app } = testApp({}, { IMPEX_SELF_IMPROVE: "on", IMPEX_PC_CONTROL: "on" });
  const groups = app.tools.groups();
  const described = new Map(groups.map((g) => [g.name, g.description]));
  const inGroup = new Set<string>();
  for (const g of groups) {
    assert.ok(g.description && g.description.length > 5, `group ${g.name} has no description, so load_tools cannot offer it`);
    for (const t of g.tools) inGroup.add(typeof t === "string" ? t : (t as { name: string }).name);
  }
  const specs = new Set(app.tools.specs().map((s) => s.name));
  // A tool is either sent with every call (no group) or sits in a described group; none can be in neither.
  const orphans = [...inGroup].filter((n) => !specs.has(n) && !described.size);
  assert.deepEqual(orphans, []);
  assert.ok(described.has("dashboard"), "the dashboard group exists");
  assert.ok(inGroup.has("settings_change") && inGroup.has("setup_fix") && inGroup.has("log_tail"));
});

test("the owner's iMessage line runs the same hub and tool registry as every other chat", () => {
  const channel = read("src/photon/channel.ts");
  assert.match(channel, /createChatHub\(app,/);
  assert.doesNotMatch(channel, /allowedTools|toolFilter|only:\s*\[/, "the owner line must not narrow the tool list");
});

test("approvals are answered by commands only, never by a tool a model could call", () => {
  const { app } = testApp({}, { IMPEX_SELF_IMPROVE: "on", IMPEX_PC_CONTROL: "on" });
  const names = app.tools.specs().map((s) => s.name).concat(app.tools.groups().flatMap((g) => g.tools.map((t) => (typeof t === "string" ? t : (t as { name: string }).name))));
  assert.ok(!names.some((n) => /^(approve|deny|approval_(answer|decide))/.test(n)), "no tool may answer an approval");
});

// --- behaviour (mocked) ---
import path from "node:path";
import { createChatHub } from "../../src/chat/hub.ts";
import type { ToolContext } from "../../src/tools/registry.ts";

const text = async (r: string | { text: string } | Promise<string | { text: string }>): Promise<string> => { const v = await r; return typeof v === "string" ? v : v.text; };
const tickMs = () => new Promise((r) => setTimeout(r, 10));

test("/approvals lists what background work is waiting on and /approve answers it, only by command", async () => {
  const { app, dataDir } = testApp({});
  const sent: string[] = [];
  const hub = createChatHub<number>(app, { name: "t", signal: new AbortController().signal, mapFile: path.join(dataDir, "c.json"), sendOne: async (_c, t) => void sent.push(t) });
  hub.onMessage(1, "/approvals"); await tickMs();
  assert.match(sent.at(-1)!, /Nothing is waiting/);
  const answer = app.approvals.ask("background", { tool: "email_send", input: { to: "amy@x.com", subject: "Invoice", body: "Please pay." }, risk: "consequential", reason: "send the invoice" }, { context: "the invoice goal" });
  hub.onMessage(1, "/approvals"); await tickMs();
  // He sees what he approves (E-1536), not only the tool's name.
  assert.match(sent.at(-1)!, /1\. OK to send this email to amy@x\.com\?\n\nSubject: Invoice\n"Please pay\."\n\nsend the invoice\n\nThis is for: the invoice goal/);
  hub.onMessage(1, "/deny"); await tickMs();
  assert.match(sent.at(-1)!, /Declined 1 of 1/);
  assert.equal(await answer, false);
});

test("settings_change asks first for autonomy, setup_fix only changes things with apply, log_tail reads the log", async () => {
  const { app } = testApp({});
  const get = (n: string) => app.tools.get(n)!;
  assert.equal(get("settings_change").riskFor!({ changes: { autonomy: "full" } }), "consequential");
  assert.ok(get("settings_change").mustAsk!({ changes: { autonomy: "full" } }));
  assert.equal(get("settings_change").mustAsk!({ changes: { foo: 1 } }), undefined);
  assert.equal(get("setup_fix").riskFor!({ id: "env-duplicates" }), "read_only");
  assert.equal(get("setup_fix").riskFor!({ id: "env-duplicates", apply: true }), "consequential");
  const ctx = { signal: new AbortController().signal, now: () => Date.now(), fetch: globalThis.fetch } as unknown as ToolContext;
  assert.match(await text(get("log_tail").run({}, ctx)), /./);
  const shown = JSON.parse(await text(get("settings_show").run({}, ctx))) as { levels: string[] };
  assert.ok(shown.levels.includes("ask"));
});

test("workflow_manage adds, lists and removes a workflow the way the window does", async () => {
  const { app } = testApp({});
  const wf = app.tools.get("workflow_manage")!;
  const ctx = { signal: new AbortController().signal, now: () => Date.now(), fetch: globalThis.fetch } as unknown as ToolContext;
  await wf.run({ action: "add", title: "Daily digest", prompt: "Summarise my day", cron: "0 18 * * *" }, ctx);
  const list = JSON.parse(await text(wf.run({ action: "list" }, ctx))) as Array<{ id: string; title: string }>;
  assert.equal(list.length, 1);
  await wf.run({ action: "remove", id: list[0]!.id }, ctx);
  assert.equal(JSON.parse(await text(wf.run({ action: "list" }, ctx))).length, 0);
});
