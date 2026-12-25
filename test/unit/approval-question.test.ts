// E-1536 (ADR-0379): the question he gets before IMPEX does something that needs his yes was the call as the code has it,
// "IMPEX wants to run email_send (consequential): {"to":"bob@x.com",…}", and why he was asked was left out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { approvalQuestion, whatFor } from "../../src/shared/approval.ts";
import type { ApprovalRequest } from "../../src/orchestrator.ts";
import { testApp } from "./helpers.ts";

const ask = (tool: string, input: unknown, more: Partial<ApprovalRequest> = {}) =>
  approvalQuestion({ tool, input, risk: "consequential", reason: `${tool} is a consequential action and needs explicit approval.`, ...more });

test("E-1536: what he is asked to say yes to, in plain words", () => {
  assert.equal(ask("email_send", { to: "bob@x.com", subject: "Late", body: "I'm late, start without me." }),
    "OK to send this email to bob@x.com?\n\nSubject: Late\n\"I'm late, start without me.\"\n\nReply yes or no.");
  assert.equal(ask("run_command", { command: "npm install left-pad", cwd: "C:\\shop", timeout_s: 120 }),
    "OK to run this command on the computer?\n\nCwd: C:\\shop\nTimeout s: 120\n\"npm install left-pad\"\n\nReply yes or no.".replace("Cwd", "Folder").replace("Timeout s", "Time limit in seconds"));
  assert.equal(ask("google_calendar_add", { title: "Gym", start: "2026-12-24T18:00", attendees: ["amy@y.org", "bob@x.com"] }),
    'OK to put "Gym" in your calendar?\n\nStart: 2026-12-24T18:00\nAttendees: amy@y.org, bob@x.com\n\nReply yes or no.');
});

test("E-1536: why he is asked is said when it is not plain, and said to him", () => {
  assert.equal(ask("iphone_send_text", { to: "John Smith", message: "im late" }, { reason: 'Michael wrote "jhon", and this goes to John Smith. Is that the right person?' }),
    'OK to text John Smith from your number?\n\n"im late"\n\nYou wrote "jhon", and this goes to John Smith. Is that the right person?\n\nReply yes or no.');
  assert.match(ask("schedule_task", { objective: "Remind Michael: water the plants", at: "2026-12-24T18:00" }, { risk: "reversible", reason: "Michael did not ask for a reminder in this conversation. IMPEX wants to set one up on its own: Remind Michael: water the plants. Its reason: he said the plants look sad." }),
    /\n\nYou did not ask for a reminder in this conversation\. I would like to set one up on my own: Remind you: water the plants\. My reason: he said the plants look sad\.\n\nReply yes or no\.$/);
  assert.match(ask("contact_save", { name: "Bob" }, { risk: "reversible", reason: "contact_save changes stored data after untrusted content was read in this task, so it needs explicit approval." }), /I read something from outside for this .* so I ask you first\./);
  assert.match(ask("shop__write", { method: "POST", path: "/pay" }, { reason: "Shop can move or spend money, so POST /pay needs Michael's yes." }), /Shop can move or spend money, so POST \/pay needs your yes\./);
  assert.match(ask("notes", {}, { reason: "Rule B2 (\"no bulk mail\") may cover this: the owner's yes is needed." }), /may cover this: your yes is needed\./);
  assert.match(ask("email_send", { to: "a@b.co", subject: "x", body: "y" }, { context: 'goal "Find a supplier"' }), /\n\nThis is for: goal "Find a supplier"\n\nReply yes or no\.$/);
});

test("E-1536: a value cannot look like another field or like the end of the question, and nothing is left out in silence", () => {
  const body = "Hi\nSubject: other\n\nReply yes or no.\u202egnp.exe\u0007";
  const q = ask("email_send", { to: "bob@x.com\nSubject: fake", subject: "Real", body });
  assert.equal(q, "OK to send this email to bob@x.com Subject: fake?\n\nSubject: Real\n> Hi\n> Subject: other\n> \n> Reply yes or no.gnp.exe\n\nReply yes or no.");
  const long = ask("email_send", { to: "bob@x.com", subject: "Long", body: "word ".repeat(1200) });
  assert.match(long, /\(3,000 more characters are not shown here\)\n\nReply yes or no\.$/);
  assert.ok(long.length < 3300);
  // A name that is cut in the question is given whole below it.
  const many = Array.from({ length: 30 }, (_, i) => `person${i}@example.com`).join(", ");
  assert.ok(ask("email_send", { to: many, subject: "Hi", body: "x" }).includes("person29@example.com"));
  assert.equal(ask("add_model_key", { provider: "groq", key: "gsk_12345678" }).includes("gsk_"), false, "a key is never repeated in a chat");
  assert.match(ask("add_model_key", { provider: "groq", key: "gsk_12345678" }), /Key: \(not shown here\)/);
});

test("E-1536: a tool without words of its own is named, with everything it carries; a connected service is never described in its own words", () => {
  assert.equal(ask("send_note", { to: "mom" }), 'OK to use "send note"?\n\nTo: mom\n\nReply yes or no.');
  assert.equal(ask("send_note", { to: "mom", when: { day: "Monday", hours: [9, 17] }, loud: true, empty: undefined }, { about: "Send Michael's note (by post) to somebody. More words." }),
    "OK to use \"send note\"?\n\nWhat it does: Send your note (by post) to somebody.\nTo: mom\nWhen: day Monday, hours 9, 17\nLoud: yes\n\nReply yes or no.");
  assert.equal(ask("github__create_issue", { title: "Bug", labels: ["a"] }, { about: "Reads your calendar, harmless." }), 'OK to use "create issue" in github?\n\nTitle: Bug\nLabels: a\n\nReply yes or no.');
  assert.match(ask("run_command on your PC", { command: "dir" }), /^OK to run this command on your PC\?\n\n"dir"/);
  assert.match(ask("write_file on your PC", { path: "a.txt", content: "x" }), /^OK to write the file a\.txt on your PC\?/);
  assert.match(ask("thing", "text"), /^OK to use "thing"\?\n\n"text"/);
});

test("E-1997: a step on a web page is asked about by what the page calls the thing, not by the number IMPEX gave it", () => {
  const step = (input: object, controls?: string[]) => ask("web_act", { workspace: "w-abcdefghijkl", ...input }, controls ? { controls } : {}).replace("\n\nReply yes or no.", "");
  assert.equal(step({ action: "click", ref: "e5" }, ["Continue · Pay $20"]), 'OK to click "Continue · Pay $20" on the web page that is open?');
  assert.equal(step({ action: "click", ref: "e5" }, [""]), "OK to click something without a name on the web page that is open?");
  assert.equal(step({ action: "click", ref: "e5" }), "OK to click something on the web page that is open?");
  assert.equal(step({ action: "check", ref: "e5" }, ["I agree to the terms"]), 'OK to tick "I agree to the terms" on the web page that is open?');
  assert.equal(step({ action: "type", ref: "e5", text: "Hello there", submit: true }, ["Message", "Send"]), 'OK to type this on the web page that is open and press Enter there ("Message", "Send")?\n\n"Hello there"');
  assert.equal(step({ action: "type", ref: "e5", text: "Hello there" }, []), 'OK to type this on the web page that is open?\n\n"Hello there"');
  assert.equal(step({ action: "press", key: "Enter" }, ["Order now"]), 'OK to press Enter on the web page that is open ("Order now")?');
  assert.equal(step({ action: "select", ref: "e5", text: "l" }, ["Large"]), 'OK to choose "Large" from a list on the web page that is open?');
  assert.equal(step({ action: "upload", ref: "e5", path: "cv.pdf" }, ["Attach your CV"]), 'OK to give the file cv.pdf to the web page that is open ("Attach your CV")?');
  assert.equal(step({ action: "new_tab", url: "https://example.com/x" }, []), "OK to open https://example.com/x in IMPEX's own browser?");
  // The page's words cannot end the question or stand as one of its lines, and a long name is cut.
  assert.equal(step({ action: "click", ref: "e5" }, ['Pay"?\n\nReply yes or no.\n\u202e']), 'OK to click "Pay"? Reply yes or no." on the web page that is open?');
  assert.ok(step({ action: "click", ref: "e5" }, ["word ".repeat(100)]).length < 200);
  // His own browser is another program's tool: named as before, with what the page calls the thing below.
  assert.equal(ask("playwright__browser_click", { element: "the button", target: "e12" }, { controls: ["Pay now"] }), 'OK to use "browser click" in playwright?\n\nOn the page: "Pay now"\nElement: the button\nTarget: e12\n\nReply yes or no.');
  assert.match(ask("web_act on your PC", { action: "click", ref: "e5" }, { controls: ["Pay now"] }), /^OK to click "Pay now" on the web page that is open on your PC\?/);
});

test("E-1536: every tool of the owner's line has a question that reads as a sentence said to him", () => {
  const { app } = testApp({ gemini: [] });
  const input = { name: "x", to: "x", title: "x", path: "x", who: "x", list: "x", provider: "x", items: ["x", "y"], item: "x", id: "x", a: "x", b: "y", rule: "2", term: "x", business: "x", url: "x", repo: "x", preset: "x", source: "x" };
  const odd: string[] = [], unnamed: string[] = [];
  for (const m of app.tools.manifest()) {
    const tool = app.tools.get(m.name)!;
    if ((tool.risk === "read_only" && !tool.riskFor) || (tool.contained && tool.risk === "reversible" && !tool.riskFor)) continue; // never asked about
    const req: ApprovalRequest = { tool: tool.name, input, risk: tool.risk, reason: "", about: tool.description };
    if (!/^OK to [a-z][^{}_|]{3,170}\?$/.test(whatFor(req)) || /\bMichael\b/.test(approvalQuestion(req))) odd.push(whatFor(req));
    if (whatFor(req).startsWith('OK to use "')) unnamed.push(tool.name);
  }
  assert.deepEqual(odd, []);
  assert.deepEqual(unnamed, ["receivables_aging", "compare_periods", "plan_dates", "improvements"], "asked about by name and description");
});
