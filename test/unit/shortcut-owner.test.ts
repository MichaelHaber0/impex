// iPhone shortcuts on the owner's line (ADR-0384): which messages are about them, what counts as finished, and that the file
// reaches the iPhone under its own name. Photon, the signer and the model are pretended; no network and no phone.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { scopeOf } from "../../src/authz/store.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { inspectAttachment } from "../../src/photon/attachments.ts";
import { shortcutIn } from "../../src/shortcuts/file.ts";
import { readPlist, writePlist } from "../../src/shortcuts/plist.ts";
import { fitToBudget } from "../../src/models/providers/fit.ts";
import type { ToolSpec } from "../../src/models/types.ts";
import { container, pretendSigner } from "../fixtures/shortcut-container.ts";
import { testConfig } from "./helpers.ts";
import { setup } from "./photon-kit.ts";
import { aboutShortcuts, asksForShortcut } from "../../src/shortcuts/asked.ts";
import { readPlan, type Draft } from "../../src/shortcuts/plan.ts";
import { KINDS } from "../../src/shortcuts/steps.ts";
import { ask, rig, say } from "../../evals/benchmark/kit.ts";
import { groupsFor } from "../../src/brain/intent.ts";
import { deliverableNote, deliverableNudge, deliverableStatus, requestedDeliverables } from "../../src/brain/deliverables.ts";
import { askedActionUndone, claimsAskedAction, claimsUnrelatedAction, missingActionEvidence } from "../../src/brain/verifier.ts";
import { taskEvidence } from "../../src/brain/evidence.ts";
import type { StepRecord } from "../../src/brain/agent.ts";
import type { ToolGroup } from "../../src/tools/registry.ts";

const MAKE = [
  "Make me a shortcut that splits the bill", "can you create an iPhone automation that turns on low power mode at 20%",
  "I want a shortcut to log my water", "Create a tip calculator shortcut", "build a PDF shortcut",
  "Can you make a shortcut to text Sarah I'm running late", "make a shortcut: ask who, then send them my ETA",
  "a shortcut that plays my gym playlist", "turn this into a shortcut", "I need two shortcuts, one for work and one for home",
  "make my iPhone read me the weather every morning at 7", "Give me a Siri shortcut for my grocery list",
  "set up an automation on my iPhone that texts my wife when I leave work", "create another shortcut like that but for coffee",
  "Erstelle mir einen Kurzbefehl, der die Rechnung teilt", "hazme un atajo que divida la cuenta", "crée un raccourci qui partage l'addition",
  "fammi un comando rapido che divide il conto", "faz um atalho que divide a conta",
  "can u make me an automation for when i get home", "create an automation that turns off wifi when i leave home", "make me an automation for sunset",
  "i want siri to tell me the weather when i say good morning", "shortcut for turning on my lights", "Siri shortcut to log my water",
  // What it does first, then what it should be.
  "when my battery hits 20% turn on low power mode, can you make that automation for my iphone", "text my wife when I leave work, make that a shortcut",
  "every night at 10:30 remind me to lock the door, make that an iphone automation", "when my car bluetooth connects open spotify and set the volume to 40%, make that automation",
  // Nobody but the phone knows when they get home or plug it in, so what should happen then is for an automation.
  "when i leave work text my wife im on my way with the eta, make it automatic", "text my wife when I leave work", "every time I plug in my phone play my sleep playlist", "whenever I get home turn on wifi",
  "please turn on do not disturb when I get to the office", "when I arrive at the gym, start my workout playlist", "when my battery hits 20% turn on low power mode", "automatically text my mom when I get home",
  "as soon as I connect to my car open spotify", "log my mood when I get home, make it automatic",
  // Whom it texts and what it turns on are things of the phone.
  'make an automation that texts my boss "good morning" at 8am on weekdays', "make an automation that calls my mom every sunday at 5", "create an automation that plays my gym playlist at 6pm", "set up an automation that turns on do not disturb at 10pm",
];
const ABOUT = [
  ...MAKE, "what does this do? https://www.icloud.com/shortcuts/0123456789abcdef0123456789abcdef", "explain this shortcut",
  "how do I make a shortcut that texts my mom?", "write a good description for my shortcut", "is this shortcut safe?",
  "what should I type into Describe a Shortcut to log my coffee", "my water shortcut stopped working", "(Michael sent a file, saved at: /x/photon-files/1-Water.shortcut)",
  "my iphone automation doesn't run", "mein Kurzbefehl geht nicht mehr",
];
const OTHER = [
  "what's the keyboard shortcut for copy", "put a desktop shortcut to the app on my PC", "make a desktop shortcut for Chrome", "create a shortcut on my desktop",
  "which shortcut key opens the task manager", "don't take shortcuts on this", "is there an Excel shortcut for today's date", "add keyboard shortcuts to the web app",
  "automate my invoices", "set up an automation that emails my customers every Monday", "my phone bill is due every month", "remind me every morning to charge my phone",
  "text me when my phone is delivered", "what's new on the iPhone 18",
  "set my phone alarm for 7 every morning", "have my phone wake me up every morning at 7", "I want my phone to ring at 7 every day",
  "make an automation that texts me when I get an email from the bank", "ask Siri what the weather is", "when a customer writes, answer within the hour, make that automation",
  "make an automation that opens a ticket when a customer writes", "build an automation that texts my leads every morning", "create an automation that sends my clients an invoice on the 1st", "make an automation that messages me the sales numbers at 6pm",
  "when I get home remind me to call my wife", "remind me to text my mom when I leave work", "when I get home I'll call my wife", "text me when I get home", "when I leave work she calls my mom", "when I get home don't let me forget to text my boss",
  "turn off my PC when I leave the house", "when I get to the office what should I say to my boss?", "text my wife that I'm on my way", "when I arrive at the airport how do I get to the city?", "make it automatic", "play my gym playlist",
  "¿cuál es el atajo de teclado para copiar?", "quel est le raccourci clavier pour copier", "faz um atalho de teclado para isso",
];

test("a message about an iPhone shortcut is known from one about a keyboard, a desktop or a phone bill", () => {
  for (const t of ABOUT) assert.equal(aboutShortcuts(t), true, t);
  for (const t of OTHER) assert.equal(aboutShortcuts(t), false, t);
});

test("asking for one to be made is known from asking about one", () => {
  for (const t of MAKE) assert.equal(asksForShortcut(t), true, t);
  for (const t of [...ABOUT.slice(MAKE.length), ...OTHER, "make a list of shortcut ideas", "suggest names for my shortcut", "write a tweet about my shortcut", "delete the shortcut", "make this shortcut work on my ipad", "make that shortcut shorter", "make this automation run earlier"]) assert.equal(asksForShortcut(t), false, t);
});

const GROUPS = ["shortcuts", "iphone", "pc", "contacts", "schedule", "code", "workspace", "world", "data", "browser"].map((name): ToolGroup => ({ name, description: "", tools: [] }));
test("a request to make one loads the shortcut tools and nothing else; the rest waits in load_tools", () => {
  for (const t of MAKE) assert.deepEqual(groupsFor(t, GROUPS), ["shortcuts"], t);
  for (const t of ABOUT) assert.ok(groupsFor(t, GROUPS).includes("shortcuts"), t);
  for (const t of OTHER) assert.ok(!groupsFor(t, GROUPS).includes("shortcuts"), t);
});

const step = (tool: string, input: unknown, output = "", ok = true): StepRecord => ({ tool, input, ok, output, latencyMs: 1, risk: "reversible" });
const made = (name = "Split the Bill") => step("make_shortcut", { name, description: "Works out what each person pays.", steps: [] }, `Made "${name}" (5 steps). [${name}.shortcut](/v1/artifacts/x)`);

test("a request for a shortcut is finished when a shortcut was made, not when code or a document was", () => {
  for (const t of ["Create a tip calculator shortcut", "build a PDF shortcut", "Make me a shortcut that opens a spreadsheet of my water"]) {
    assert.deepEqual(requestedDeliverables(t).map((d) => d.kind), ["shortcut"], t);
    const code = deliverableNudge(deliverableStatus(t, [step("workspace_write", { path: "tip.js", content: "export const tip = 1;" }, "Wrote tip.js")])) ?? "";
    assert.match(code, /make_shortcut/);
    assert.doesNotMatch(code, /workspace_|write_/, "the model is not sent off to write code");
    assert.equal(deliverableNudge(deliverableStatus(t, [made()])), undefined);
    assert.equal(deliverableNote(deliverableStatus(t, [made()])), "", "nothing is added under a good answer");
  }
  assert.match(deliverableNote(deliverableStatus(MAKE[0]!, [], false)), /not made/, "a setup without the tool says so");
  assert.deepEqual(requestedDeliverables("Build me a tip calculator app").map((d) => d.kind), ["app"]);
});

test("what a shortcut will do is no order to do it now", () => {
  for (const t of ["Make a shortcut to send a text to Mom when I land", "make a shortcut to set an alarm for 7", "Make my iPhone send a message to Dana every morning", "When I get home send a text to Mom, make that into a shortcut"])
    assert.equal(askedActionUndone(t, []), false, t);
  assert.equal(askedActionUndone("Text Mom I'm late", []), true);
  assert.equal(askedActionUndone("Text Mom whenever I leave work", [made()]), false, "an automation was made of it");
  assert.equal(claimsAskedAction("Text Mom whenever I leave work", "Done. It texts Mom when you leave work.", [made()]), false);
});

test("an answer may say a shortcut was made and sent, never that what it does has happened", () => {
  const says = (answer: string, name?: string) => missingActionEvidence(answer, [made(name)]) || claimsUnrelatedAction(answer, [made(name)]);
  for (const [t, name] of [
    ["I made Morning Alarm.", "Morning Alarm"], ["I've created \"Log Payment\" for you.", "Log Payment"], ["I made a shortcut called morning alarm.", "Morning Alarm"],
    ["I've sent you the shortcut."], ["I sent it to you as a file."], ["I've set up an automation that sets your alarm for 7."], ["I've created a shortcut that adds the event to your calendar."],
  ] as const) assert.equal(says(t, name), false, t);
  for (const t of ["I've set your alarm for 7.", "I've scheduled it for 7:00 every day.", "I've sent Mom the text.", "I sent the shortcut to Dana.", "I've sent Dana the shortcut.", "I've added the event to your calendar.", "I emailed you the shortcut."])
    assert.equal(says(t), true, t);
});

test("a plan that was refused and then put right counts as done, also under a better name", () => {
  const refused: StepRecord = { ...step("make_shortcut", { name: "Bill", steps: [] }, "Nothing was made yet.", false), rejected: true };
  assert.equal(taskEvidence([refused, made()]).ok, true);
  assert.equal(taskEvidence([refused]).ok, false);
  assert.equal(taskEvidence([refused, made("Morning Alarm")]).ok, false, "another shortcut is not this one");
});

// ---------------------------------------------------------------- the paired iMessage line, Photon and the signer pretended

const BILL = {
  name: "Split the Bill", description: "Works out the tip and what each person pays.",
  steps: [
    { do: "ask", question: "How much is the bill?", type: "number", save_as: "bill" },
    { do: "ask", question: "How many people?", type: "number", value: "2", save_as: "people" },
    { do: "math", value: "{bill} * 1.2 / {people}", save_as: "share" },
    { do: "show", text: "Each person pays ${share}" },
  ],
};
const call = (name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id: name, name, input }] });
const settle = async (channel: { kick(): Promise<unknown> | unknown; idle(): Promise<unknown> }) => { await channel.kick(); await channel.idle(); await new Promise((r) => setTimeout(r, 50)); };
/** What went out for his request, without the note a fresh pairing sends first. */
const replies = (sent: { content: { type: string; text?: string } }[]) => sent.map((s) => s.content).filter((c) => !c.text?.startsWith("Heads up: you can now control your PC"));
const toolNames = (request: { tools?: { name: string }[] | undefined } | undefined) => (request?.tools ?? []).map((t) => t.name);

test("asked for by iMessage: the signed file arrives under its own name, and one message says what it does and how to add it", async (t) => {
  const signer = pretendSigner();
  const { channel, ingest, sent, uploads, groq } = setup(t, [call("make_shortcut", BILL), "Here's your shortcut!"], signer.fetch as typeof fetch);
  ingest({ type: "text", text: "Make me a shortcut that splits the bill." });
  await settle(channel);
  assert.ok(toolNames(groq.calls[0]).includes("make_shortcut"), "the tool is there at once");
  assert.ok(!toolNames(groq.calls[0]).some((n) => n.startsWith("iphone_")), "the ones that act on his phone now are not");
  assert.deepEqual(signer.calls.map((c) => new URL(c.url).hostname), ["sign.shortcuty.app"]);
  const out = replies(sent);
  assert.deepEqual(out.map((c) => c.type), ["text", "attachment"], "no question first: a file for him changes nothing");
  assert.match(out[0]!.text!, /^Here's your shortcut!\n\nSplit the Bill\.shortcut\n\nSplit the Bill: Works out the tip and what each person pays\.\nTap the file, then Add Shortcut\./);
  assert.doesNotMatch(out[0]!.text!, /v1\/artifacts|IMPEX's check/);
  assert.deepEqual(uploads.map((u) => u.name), ["Split the Bill.shortcut"]);
  assert.match(JSON.stringify(readPlist(shortcutIn(uploads[0]!.bytes))), /is\.workflow\.actions\.showresult/);
});

test("with signing switched off he gets the words for Apple's builder, and what he pastes is a message of its own", async (t) => {
  const signer = pretendSigner();
  const { channel, ingest, sent, uploads } = setup(t, [call("make_shortcut", BILL), "Here are the words for it."], signer.fetch as typeof fetch, {}, { IMPEX_SHORTCUT_SIGNER: "off" });
  ingest({ type: "text", text: "Make me a shortcut that splits the bill." });
  await settle(channel);
  assert.deepEqual([signer.calls.length, uploads.length], [0, 0]);
  const out = replies(sent).map((c) => c.text!);
  assert.equal(out.length, 3);
  assert.match(out[0]!, /^Here are the words for it\.\n\nSplit the Bill: .+\nOpen Shortcuts .+ paste this:$/);
  assert.match(out[1]!, /^Make a shortcut named "Split the Bill"\.\nAsk "How much is the bill\?" \(a number\) and call it Bill\.\n/);
  assert.match(out[2]!, /^That needs an iPhone 15 Pro/);
});

test("a shortcut somebody sent him is explained from the file, whatever the file is called", async (t) => {
  const plist = writePlist({ WFWorkflowActions: [{ WFWorkflowActionIdentifier: "is.workflow.actions.sendmessage", WFWorkflowActionParameters: { WFSendMessageContent: "I'm home" } }] });
  const file = { name: "Home Safe.shortcut", type: "application/octet-stream", bytes: container(plist) };
  assert.deepEqual([inspectAttachment(file.bytes, file.name).kind, inspectAttachment(file.bytes, "x.bin").name], ["shortcut", "x.shortcut"]);
  assert.equal(inspectAttachment(plist, "x").kind, "shortcut", "an unsigned one too");
  assert.equal(inspectAttachment(writePlist({ a: 1 }), "x").kind, "unknown", "a settings file is no shortcut");
  const { channel, ingest, sent, groq } = setup(t, [call("read_shortcut", { shortcut: "Home Safe.shortcut" }), "It texts \"I'm home\" to whoever you pick."], fetch, { att1: file });
  ingest({ type: "attachment", attachmentId: "att1" });
  ingest({ type: "text", text: "What does this do?" });
  await settle(channel);
  assert.match(groq.calls[0]!.messages.at(-1)!.text, /saved at: \S+-Home Safe\.shortcut/);
  assert.ok(toolNames(groq.calls[0]).includes("read_shortcut"));
  const answer = groq.calls[1]!.messages.findLast((m) => m.role === "tool")!;
  assert.equal(answer.isError, undefined, answer.text);
  assert.match(answer.text, /I'm home/);
  assert.equal(sent.at(-1)!.content.text, "It texts \"I'm home\" to whoever you pick.");
});

test("a model with a small window gets every step in a short form that fits, and both forms show a plan that works", async () => {
  const GMAIL = { GMAIL_CLIENT_ID: "id", GMAIL_CLIENT_SECRET: "secret", GMAIL_REFRESH_TOKEN: "token" };
  const offered = async (room: number | undefined, env: Record<string, string> = {}) => {
    const r = rig(() => say("ok"), { env });
    if (room) (r.model as { maxRequestChars?: number }).maxRequestChars = room;
    try { await ask(r.app, "Make me a shortcut that splits the bill."); return r.model.firstRequest!; } finally { r.close(); }
  };
  const specOf = (req: { tools?: ToolSpec[] | undefined }) => req.tools!.find((t) => t.name === "make_shortcut")!;
  // 15,000 characters: Groq's free 8,000 tokens a minute (ADR-0282). 28,000 and 60,000: the next larger free ones.
  const sizes = [[15_000, {}], [15_000, GMAIL], [28_000, GMAIL], [60_000, GMAIL], [undefined, GMAIL]] as const;
  for (const [room, env] of sizes) {
    const req = await offered(room, env);
    // What the adapter of such a model sends (the scripted model shows the request before that).
    const sent = fitToBudget(req.system, req.messages, req.tools, room ?? Infinity);
    const { description } = specOf(sent);
    for (const step of Object.keys(KINDS)) assert.match(description, new RegExp(`(?:^|[ ,:])${step}(?:[(→ ,.\n]|$)`, "m"), `${step} at ${room}`);
    if (room) assert.ok(sent.chars <= room - 900, `${sent.chars} characters for a model that takes ${room}`); // room left for its next steps
    const example = JSON.parse(/^Example: (.+)$/m.exec(description)![1]!) as Draft;
    const plan = readPlan(example);
    assert.deepEqual([plan.changes, plan.limits], [[], []], "the example needs nothing put right");
  }
  assert.ok(specOf(await offered(15_000)).description.length <= 3_150);
});

test("the signing service is a setting: any https address or off, nothing else", () => {
  assert.equal(testConfig().shortcutSigner, "https://sign.shortcuty.app/api/v1/sign");
  assert.equal(testConfig({ IMPEX_SHORTCUT_SIGNER: "off" }).shortcutSigner, "off");
  assert.equal(testConfig({ IMPEX_SHORTCUT_SIGNER: "https://sign.example/x" }).shortcutSigner, "https://sign.example/x");
  assert.throws(() => testConfig({ IMPEX_SHORTCUT_SIGNER: "http://sign.example/x" }), /IMPEX_SHORTCUT_SIGNER/);
});

test("a standing authorization for making files covers a shortcut; the server's fence lets the services through", () => {
  assert.equal(scopeOf({ tool: "make_shortcut", input: BILL, risk: "reversible" }), "create_artifacts");
  const allowed = /^Environment=IMPEX_EGRESS_ALLOW=(.+)$/m.exec(fs.readFileSync("deploy/impex-egress.service", "utf8"))![1]!.split(",");
  for (const host of ["sign.shortcuty.app", "www.icloud.com", "cvws.icloud-content.com"]) assert.ok(allowed.includes(host), host);
});
