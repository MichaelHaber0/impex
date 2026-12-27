// E-355: some free tool-capable models refuse a request with more than 16 tools; with mail on the public assistant had 24.
// Mocked: scripted model records the tool list of each request, no network.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { AdapterRequest, ToolSpec } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import type { MailSender } from "../../src/public/mail/outbound.ts";
import type { Candidate, ProviderPolicy } from "../../src/public/model-gate.ts";
import { hashPasswordSync } from "../../src/public/passwords.ts";
import { createPlatform } from "../../src/public/platform.ts";
import { MAX_OFFERED_TOOLS, aboutMail, offerTools } from "../../src/public/tool-offer.ts";

const spec = (name: string): ToolSpec => ({ name, description: name, inputSchema: { type: "object", properties: {} } });
const NAMES = ["calculate", "remember", "search_memory", "research", "web_search", "read_page", "make_document", "make_spreadsheet", "set_reminder", "list_reminders", "cancel_reminder",
  "email_address", "email_list", "email_search", "email_read", "email_thread", "email_attachment_text", "email_compose", "email_send", "email_organize", "email_settings", "email_follow_up", "email_status", "submit_feedback"];

test("over the limit, a mail question keeps every mail tool and an ordinary one keeps the general tools", () => {
  const all = NAMES.map(spec);
  const mail = offerTools(all, "Reply to the email from Bob", []).map((s) => s.name);
  assert.ok(mail.length <= MAX_OFFERED_TOOLS);
  for (const n of NAMES.filter((x) => x.startsWith("email_"))) assert.ok(mail.includes(n), n);
  const plain = offerTools(all, "What is the capital of France?", []).map((s) => s.name);
  assert.ok(plain.length <= MAX_OFFERED_TOOLS);
  for (const n of ["calculate", "remember", "web_search", "read_page", "set_reminder", "research", "make_document", "submit_feedback"]) assert.ok(plain.includes(n), n);
  assert.ok(plain.includes("email_list") && !plain.includes("email_send"));
});

test("a short list is sent as it is, and a mail turn is recognised from the last few messages", () => {
  assert.equal(offerTools(NAMES.slice(0, 10).map(spec), "hi").length, 10);
  assert.equal(aboutMail("yes, send it", ["Here is your draft email to Bob"]), true);
  assert.equal(aboutMail("what's 2+2", ["hello"]), false);
  // Review of PR 126: a new, complete request after a mail exchange is not a mail turn and keeps the general tools.
  const earlier = ["Here is your draft email to Bob", "Do you want me to send it?"];
  assert.equal(aboutMail("calculate 18% of 84", earlier), false);
  assert.equal(aboutMail("make a spreadsheet of Q3 sales", earlier), false);
  const names = offerTools(NAMES.map(spec), "make a spreadsheet of Q3 sales", earlier).map((s) => s.name);
  for (const n of ["make_spreadsheet", "make_document", "calculate", "research"]) assert.ok(names.includes(n), n);
  assert.equal(aboutMail("make it shorter", earlier), true);
  assert.ok(offerTools(Array.from({ length: 40 }, (_, i) => spec(`t${i}`)), "x").length <= MAX_OFFERED_TOOLS);
});

test("E-1629: on a line without mail, a word about mail takes no other tool away", () => {
  // Seen live on 2026-12-23: a cover letter with "[Email]" in it, then "change it so it says 3 years": four tools were left of
  // seventeen, and the answer was "I can't create or attach a PDF file from here".
  const line = [...NAMES.filter((n) => !n.startsWith("email_")), "read_file", "start_job", "schedule_job", "list_jobs", "cancel_job"].map(spec);
  const names = offerTools(line, "change it so it says 3 years", ["write a cover letter for a barista job, every line of it", "Here it is: [Phone], [Email]"]).map((s) => s.name);
  assert.equal(names.length, MAX_OFFERED_TOOLS);
  for (const n of ["read_file", "make_document", "web_search", "remember"]) assert.ok(names.includes(n), n);
});

test("the public assistant never sends a model more than 16 tools, even with mail on", async () => {
  const accounts = new Accounts(":memory:", randomBytes(32));
  const requests: AdapterRequest[] = [];
  const policies: ProviderPolicy[] = [{ provider: "fake", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 10_000, tokensPerDay: 100_000_000 } }];
  const candidates: Candidate[] = [{ provider: "fake", model: "m", price: { input: 0, output: 0 }, tier: "efficient", context: 128_000, tools: true }];
  const sender: MailSender = { name: "stub", async available() { return true; }, async send() { return { status: "sent", provider: "photon", id: "x" } as never; } };
  const platform = createPlatform({
    accounts, dataDir: mkdtempSync(join(tmpdir(), "impex-offer-")), memoryLimit: 1e12, policies, candidates,
    webFetch: (async () => { throw new Error("no network in tests"); }) as typeof fetch,
    mail: { domain: "impex.dpdns.org", sender },
    providers: () => ({ async complete(req) {
      requests.push(structuredClone(req));
      if (req.tools && req.tools.length > MAX_OFFERED_TOOLS) { const e = new Error("400 maximum of 16 tools exceeded") as Error & { status: number }; e.status = 400; throw e; }
      return { text: "ok", toolCalls: [], model: "m", stopReason: "end", tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, native: null };
    } }),
  });
  const id = accounts.createPasswordAccount("a@example.test", hashPasswordSync("correct horse battery"), Date.now())!;
  platform.store.provision(id);
  platform.mail!.store.ensureAddress(id, Date.now(), "a");
  const conv = platform.store.tenant(id).conversations()[0]!.id;
  for (const text of ["What is the capital of France?", "Read my latest email"]) {
    const r = await platform.chat.turn(id, conv, text);
    assert.equal(r.reply, "ok", text);
  }
  assert.ok(requests.length >= 2 && requests.every((r) => (r.tools?.length ?? 0) <= MAX_OFFERED_TOOLS));
  assert.ok(requests.at(-1)!.tools!.some((t) => t.name === "email_read"));
});

test("the song tool goes with a message about a song, a bare line that could be out of one, and the short words after it (ADR-0378)", () => {
  const all = [...NAMES, "find_song"].map(spec);
  const offered = (text: string, recent: string[] = []) => offerTools(all, text, recent).some((s) => s.name === "find_song");
  const line = "take me out to the ball game, take me out with the crowd";
  for (const [text, recent] of [["who sings take me out to the ball game", []], [line, []], ["continue", [line, "A baseball classic!"]], ["whats next", [line, "A baseball classic!"]]] as const) assert.ok(offered(text, [...recent]), text);
  for (const [text, recent] of [["what is the capital of peru", []], ["play a song on spotify", []], ["continue", ["what is the capital of peru", "Lima."]], ["what is the weather in boston right now and will it rain in the afternoon", [line, "A baseball classic!"]]] as const) assert.ok(!offered(text, [...recent]), text);
});
