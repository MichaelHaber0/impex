// iPhone shortcuts on the owner's line (ADR-0384): which messages are about them, what counts as finished, and that the file
// reaches the iPhone under its own name. Photon, the signer and the model are pretended; no network and no phone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { aboutShortcuts, asksForShortcut } from "../../src/shortcuts/asked.ts";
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
];
const ABOUT = [
  ...MAKE, "what does this do? https://www.icloud.com/shortcuts/0123456789abcdef0123456789abcdef", "explain this shortcut",
  "how do I make a shortcut that texts my mom?", "write a good description for my shortcut", "is this shortcut safe?",
  "what should I type into Describe a Shortcut to log my coffee", "my water shortcut stopped working", "(Michael sent a file, saved at: /x/photon-files/1-Water.shortcut)",
];
const OTHER = [
  "what's the keyboard shortcut for copy", "put a desktop shortcut to the app on my PC", "make a desktop shortcut for Chrome", "create a shortcut on my desktop",
  "which shortcut key opens the task manager", "don't take shortcuts on this", "is there an Excel shortcut for today's date", "add keyboard shortcuts to the web app",
  "automate my invoices", "set up an automation that emails my customers every Monday", "my phone bill is due every month", "remind me every morning to charge my phone",
  "text me when my phone is delivered", "what's new on the iPhone 18",
];

test("a message about an iPhone shortcut is known from one about a keyboard, a desktop or a phone bill", () => {
  for (const t of ABOUT) assert.equal(aboutShortcuts(t), true, t);
  for (const t of OTHER) assert.equal(aboutShortcuts(t), false, t);
});

test("asking for one to be made is known from asking about one", () => {
  for (const t of MAKE) assert.equal(asksForShortcut(t), true, t);
  for (const t of [...ABOUT.slice(MAKE.length), ...OTHER, "make a list of shortcut ideas", "suggest names for my shortcut", "write a tweet about my shortcut", "delete the shortcut"]) assert.equal(asksForShortcut(t), false, t);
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
});
