import { test } from "node:test";
import assert from "node:assert/strict";
import { emailTools } from "../../src/email/tools.ts";
import { fakeGmail } from "./fake-gmail.ts";
import { createToolRegistry } from "../../src/tools/registry.ts";
import { checkTool } from "../../src/governor.ts";

const ctx = { signal: new AbortController().signal, now: () => 0, fetch: globalThis.fetch };

function setup() {
  const f = fakeGmail();
  const tools = createToolRegistry(emailTools(f.gmail));
  const run = (name: string, input: unknown) => tools.execute({ id: "c", name, input }, ctx);
  return { ...f, tools, run };
}

test("risks: search/read are read-only and untrusted; draft and send change Gmail, so both are consequential and always ask", () => {
  const { tools } = setup();
  assert.equal(tools.get("email_search")?.risk, "read_only");
  assert.equal(tools.get("email_search")?.untrustedOutput, true);
  assert.equal(tools.get("email_read")?.risk, "read_only");
  assert.equal(tools.get("email_read")?.untrustedOutput, true);
  assert.equal(tools.get("email_draft")?.risk, "consequential");
  assert.equal(tools.get("email_send")?.risk, "consequential");
  const grants = new Set<string>(["email_draft", "email_send"]); // even if someone lists them in IMPEX_GRANTS
  const input = { to: "bob@x.com", subject: "s", body: "b" };
  assert.equal(checkTool(tools.get("email_send")!, grants, { input }).decision, "ask");
  assert.equal(checkTool(tools.get("email_draft")!, grants, { input }).decision, "ask");
});

test("email_search passes the Gmail query and lists results with ids", async () => {
  const { run, calls } = setup();
  const r = await run("email_search", { query: "from:bob is:unread" });
  assert.equal(r.isError, false);
  assert.deepEqual(calls.search, [["from:bob is:unread", 10]]);
  assert.match(r.text, /\[m1\] Mon, 9 Nov 2026 08:00:00 \+0000 \| Bob <bob@x\.com> \| Invoice \(unread\)/);
  assert.match(r.text, /Please pay\./);
  await run("email_search", { query: "x", max: 3 });
  assert.deepEqual(calls.search[1], ["x", 3]);
  assert.match((await run("email_search", { query: "nothing" })).text, /No messages match/);
  // An out-of-range max on a read-only tool is clamped, not refused.
  const clamped = await run("email_search", { query: "x", max: 50 });
  assert.equal(clamped.isError, false, clamped.text);
  assert.ok((calls.search.at(-1)?.[1] as number) < 50);
});

test("email_read shows headers, attachments and the text", async () => {
  const { run } = setup();
  const r = await run("email_read", { id: "m1" });
  assert.match(r.text, /^From: Bob <bob@x\.com>$/m);
  assert.match(r.text, /^Subject: Invoice$/m);
  assert.match(r.text, /^Attachments: invoice\.pdf$/m);
  assert.match(r.text, /Please pay\./);
  assert.equal((await run("email_read", { id: "nope" })).isError, true);
});

test("email_send sends; replyTo threads the reply using the original's ids", async () => {
  const { run, calls } = setup();
  const r = await run("email_send", { to: "bob@x.com", subject: "Re: Invoice", body: "Paid.", replyTo: "m1" });
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(calls.sent[0], { to: "bob@x.com", subject: "Re: Invoice", body: "Paid.", replyTo: { threadId: "t1", messageId: "<abc@x.com>", references: "<r0@x.com>" } });
  assert.match(r.text, /Sent from main <michael@gmail\.com>: Gmail accepted the email to bob@x\.com/);
  assert.match(r.text, /not confirmed/); // accepted is not delivered (audit P28)
});

test("email_draft saves a draft and says nothing was sent", async () => {
  const { run, calls } = setup();
  const r = await run("email_draft", { to: "bob@x.com", subject: "Hi", body: "Draft text" });
  assert.equal(r.isError, false, r.text);
  assert.equal(calls.drafts.length, 1);
  assert.equal(calls.sent.length, 0);
  assert.match(r.text, /Draft saved .* not sent/);
});

test("bad addresses and header injection are tool errors, never sent", async () => {
  const { run, calls } = setup();
  assert.equal((await run("email_send", { to: "nobody", subject: "s", body: "b" })).isError, true);
  assert.equal((await run("email_send", { to: "a@b.co", subject: "s\nBcc: eve@evil.com", body: "b" })).isError, true);
  assert.equal(calls.sent.length, 0);
});

test("the app registers email tools only when Gmail is connected; none of them is granted", async () => {
  const { testApp } = await import("./helpers.ts");
  const without = testApp({});
  assert.equal(without.app.tools.get("email_send"), undefined);
  assert.equal(without.app.gmail, undefined);
  const f = fakeGmail();
  const withGmail = testApp({}, {}, { gmail: f.gmail });
  for (const name of ["email_search", "email_read", "email_draft", "email_send"]) assert.ok(withGmail.app.tools.get(name), name);
  assert.ok(!withGmail.app.grants.has("email_draft"));
  assert.ok(!withGmail.app.grants.has("email_send"));
  assert.equal(withGmail.app.gmail, f.gmail);
});

test("Gmail secrets are redacted from logs", async () => {
  const { testApp } = await import("./helpers.ts");
  const { app, dataDir } = testApp({}, { GMAIL_CLIENT_ID: "id.apps", GMAIL_CLIENT_SECRET: "GOCSPX-TOPSECRET", GMAIL_REFRESH_TOKEN: "1//REFRESHSECRET" });
  app.logger.warn("probe", { detail: "GOCSPX-TOPSECRET and 1//REFRESHSECRET" });
  const fs = await import("node:fs");
  const path = await import("node:path");
  const log = fs.readFileSync(path.join(dataDir, "log.jsonl"), "utf8");
  assert.doesNotMatch(log, /TOPSECRET|REFRESHSECRET/);
  assert.ok(app.tools.get("email_search"), "real client is created from config");
});

test("a custom IMPEX address (IMPEX_EMAIL_ADDRESS) is refused as a recipient too", async () => {
  const f = fakeGmail();
  const tools = createToolRegistry(emailTools(f.gmail, { selfAddress: "bot@corp.com" }));
  const r = await tools.execute({ id: "c", name: "email_draft", input: { to: "Bot <BOT@corp.com>", subject: "s", body: "b" } }, ctx);
  assert.equal(r.isError, true);
  assert.equal(f.calls.drafts.length, 0);
});
